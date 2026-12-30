'use strict';

const { Op } = require('sequelize');

// Sharing a project, area or goal writes an 'inherited' permission row for
// every task and note under it at that moment. When a task or note leaves
// that project or goal, those rows must go for everyone who does not hold
// the item's new parent, or a former collaborator keeps access to it, even
// after the share is revoked (revoking walks the project's current
// contents, which no longer include the moved item).

function models() {
    return require('../models');
}

// The project a task lives in (its own or the nearest ancestor's), or, for
// a task with no project up the chain, the goal its top task is filed
// under. Matches how getAccess and calculateGoalPerms find a task's parent.
async function taskContainer(taskId, transaction) {
    const { Task, Project, Goal } = models();
    let current = await Task.findByPk(taskId, {
        attributes: ['id', 'project_id', 'goal_id', 'parent_task_id'],
        transaction,
        raw: true,
    });
    const seen = new Set();
    while (current && !current.project_id && current.parent_task_id) {
        if (seen.has(current.id)) break;
        seen.add(current.id);
        current = await Task.findByPk(current.parent_task_id, {
            attributes: ['id', 'project_id', 'goal_id', 'parent_task_id'],
            transaction,
            raw: true,
        });
    }
    if (!current) return null;
    if (current.project_id) {
        const project = await Project.findByPk(current.project_id, {
            attributes: ['uid'],
            transaction,
            raw: true,
        });
        return project ? { type: 'project', uid: project.uid } : null;
    }
    if (current.goal_id) {
        const goal = await Goal.findByPk(current.goal_id, {
            attributes: ['uid'],
            transaction,
            raw: true,
        });
        return goal ? { type: 'goal', uid: goal.uid } : null;
    }
    return null;
}

// Users who hold the container directly or through a group, whatever the
// status of their grant.
async function containerHolderIds(container, transaction) {
    if (!container) return [];
    const { Permission, GroupPermission } = models();
    const where = {
        resource_type: container.type,
        resource_uid: container.uid,
    };
    const [direct, viaGroup] = await Promise.all([
        Permission.findAll({
            where,
            attributes: ['user_id'],
            transaction,
            raw: true,
        }),
        GroupPermission.findAll({
            where,
            attributes: ['user_id'],
            transaction,
            raw: true,
        }),
    ]);
    return [...new Set([...direct, ...viaGroup].map((row) => row.user_id))];
}

async function dropInheritedRows(resourceType, uids, holderIds, transaction) {
    if (uids.length === 0) return;
    const { Permission, GroupPermission } = models();
    const where = {
        resource_type: resourceType,
        resource_uid: { [Op.in]: uids },
        propagation: 'inherited',
    };
    if (holderIds.length > 0) where.user_id = { [Op.notIn]: holderIds };
    await Permission.destroy({ where, transaction });
    await GroupPermission.destroy({ where, transaction });
}

async function taskSubtreeIds(taskId, transaction) {
    const { Task } = models();
    const ids = [taskId];
    const seen = new Set(ids);
    for (let i = 0; i < ids.length; i++) {
        const children = await Task.findAll({
            where: { parent_task_id: ids[i] },
            attributes: ['id'],
            transaction,
            raw: true,
        });
        for (const child of children) {
            if (!seen.has(child.id)) {
                seen.add(child.id);
                ids.push(child.id);
            }
        }
    }
    return ids;
}

// A task (with its subtasks) moved: keep inherited rows only for people
// who hold the parent each one now sits under.
async function pruneMovedTask(taskId, transaction) {
    const { Task } = models();
    const ids = await taskSubtreeIds(taskId, transaction);
    const tasks = await Task.findAll({
        where: { id: { [Op.in]: ids } },
        attributes: ['id', 'uid'],
        transaction,
        raw: true,
    });
    const holdersByContainer = new Map();
    for (const task of tasks) {
        const container = await taskContainer(task.id, transaction);
        const key = container ? `${container.type}:${container.uid}` : '';
        if (!holdersByContainer.has(key)) {
            holdersByContainer.set(
                key,
                await containerHolderIds(container, transaction)
            );
        }
        await dropInheritedRows(
            'task',
            [task.uid],
            holdersByContainer.get(key),
            transaction
        );
    }
}

// Notes moved out of a project (or into another one).
async function pruneMovedNotes(noteIds, transaction) {
    if (noteIds.length === 0) return;
    const { Note, Project } = models();
    const notes = await Note.findAll({
        where: { id: { [Op.in]: noteIds } },
        attributes: ['uid', 'project_id'],
        transaction,
        raw: true,
    });
    for (const note of notes) {
        let container = null;
        if (note.project_id) {
            const project = await Project.findByPk(note.project_id, {
                attributes: ['uid'],
                transaction,
                raw: true,
            });
            if (project) container = { type: 'project', uid: project.uid };
        }
        const holders = await containerHolderIds(container, transaction);
        await dropInheritedRows('note', [note.uid], holders, transaction);
    }
}

module.exports = { pruneMovedTask, pruneMovedNotes };
