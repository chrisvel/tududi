'use strict';

const { Op } = require('sequelize');
const {
    sequelize,
    Permission,
    GroupPermission,
    GroupShare,
    Area,
    Goal,
    Project,
    Task,
    Note,
} = require('../models');
const { applyPerms } = require('./applyPerms');
const { projectSubtreeChanges } = require('./permissionsCalculators');
const { mirrorContainerGrants } = require('./groupSharing');
const { unassignAfterAccessLoss } = require('./assignmentCleanup');
const { logError } = require('./logService');

async function findContainers(tx, { area_id, goal_id }) {
    const containers = [];

    if (area_id) {
        const area = await Area.findByPk(area_id, {
            attributes: ['uid'],
            transaction: tx,
        });
        if (area) containers.push({ type: 'area', uid: area.uid });
    }

    if (goal_id) {
        const goal = await Goal.findByPk(goal_id, {
            attributes: ['uid'],
            transaction: tx,
        });
        if (goal) containers.push({ type: 'goal', uid: goal.uid });
    }

    return containers;
}

// Only an area or goal the project's owner can edit passes its sharing on
// to the project. A collaborator may have filed the project under a goal of
// their own; that must not let them choose who else sees the project.
async function ownerEditableContainers(tx, ownerId, containers) {
    const permissionsService = require('./permissionsService');
    const editable = [];
    for (const container of containers) {
        const Model = container.type === 'area' ? Area : Goal;
        const row = await Model.findOne({
            where: { uid: container.uid },
            attributes: ['user_id'],
            transaction: tx,
            raw: true,
        });
        if (!row) continue;
        if (row.user_id === ownerId) {
            editable.push(container);
            continue;
        }
        const access = await permissionsService.getAccess(
            ownerId,
            container.type,
            container.uid
        );
        if (access === 'rw' || access === 'admin') editable.push(container);
    }
    return editable;
}

async function mirrorDirectShares(tx, project, containers) {
    const containerPerms = [];
    for (const container of containers) {
        containerPerms.push(
            ...(await Permission.findAll({
                where: {
                    resource_type: container.type,
                    resource_uid: container.uid,
                },
                transaction: tx,
                raw: true,
            }))
        );
    }

    if (containerPerms.length === 0) return;

    // One grant per target user: highest access wins, an accepted grant
    // beats a pending one.
    const byUser = new Map();
    for (const perm of containerPerms) {
        if (perm.user_id === project.user_id) continue;
        const current = byUser.get(perm.user_id);
        if (!current) {
            byUser.set(perm.user_id, perm);
            continue;
        }
        const better =
            (perm.access_level === 'rw' && current.access_level !== 'rw') ||
            (perm.status === 'accepted' && current.status !== 'accepted');
        if (better) byUser.set(perm.user_id, perm);
    }

    const changes = { upserts: [], deletes: [] };
    for (const perm of byUser.values()) {
        const before = changes.upserts.length;
        await projectSubtreeChanges(
            changes,
            {
                id: project.id,
                uid: project.uid,
                user_id: project.user_id,
            },
            {
                verb: 'share_grant',
                targetUserId: perm.user_id,
                actorUserId: perm.granted_by_user_id || project.user_id,
                accessLevel: perm.access_level,
            },
            'inherited'
        );
        for (let i = before; i < changes.upserts.length; i++) {
            changes.upserts[i].status = perm.status;
            changes.upserts[i].sourceActionId = perm.source_action_id;
        }
    }

    await applyPerms(tx, changes);
}

// When a project is created in (or moved into) a shared area or goal, mirror
// that container's shares onto the project and its task/note subtree, so a
// collaborator does not have to be re-invited for every new project. Rows are
// written with the same status and source_action_id as the container grant, so
// a still-pending invite does not leak the new project early and accepting or
// declining still moves the whole set together. Group grants on the container
// are mirrored the same way into group_permissions.
async function syncProjectSharesFromContainer(projectId) {
    try {
        await sequelize.transaction(async (tx) => {
            const project = await Project.findByPk(projectId, {
                attributes: [
                    'id',
                    'uid',
                    'user_id',
                    'area_id',
                    'goal_id',
                    'visibility',
                ],
                transaction: tx,
            });
            if (!project || project.visibility === 'restricted') return;

            const containers = await ownerEditableContainers(
                tx,
                project.user_id,
                await findContainers(tx, project)
            );
            if (containers.length === 0) return;

            await mirrorDirectShares(tx, project, containers);
            await mirrorContainerGrants(tx, project, containers);
        });
    } catch (error) {
        // A failed mirror must not fail the project write; the owner can
        // re-share the container to reconcile.
        logError(error, `Failed to sync project shares (project ${projectId})`);
    }
}

// The project's tasks (with their parents) and note uids, for dropping the rows
// a container grant wrote under it.
async function projectSubtree(tx, projectId) {
    const tasks = [];
    let level = await Task.findAll({
        where: { project_id: projectId },
        attributes: ['id', 'uid', 'parent_task_id'],
        transaction: tx,
        raw: true,
    });
    const seen = new Set();
    while (level.length > 0) {
        const fresh = level.filter((t) => !seen.has(t.id));
        fresh.forEach((t) => seen.add(t.id));
        tasks.push(...fresh);
        if (fresh.length === 0) break;
        level = await Task.findAll({
            where: { parent_task_id: { [Op.in]: fresh.map((t) => t.id) } },
            attributes: ['id', 'uid', 'parent_task_id'],
            transaction: tx,
            raw: true,
        });
    }
    const notes = await Note.findAll({
        where: { project_id: projectId },
        attributes: ['uid'],
        transaction: tx,
        raw: true,
    });
    return { tasks, noteUids: notes.map((n) => n.uid) };
}

// The task uids under the project that one user only holds through a
// container, leaving out every task (and its subtasks) shared with them
// directly.
async function inheritedTaskUids(tx, userId, tasks) {
    if (tasks.length === 0) return [];
    const direct = await Permission.findAll({
        where: {
            user_id: userId,
            resource_type: 'task',
            resource_uid: { [Op.in]: tasks.map((t) => t.uid) },
            propagation: 'direct',
        },
        attributes: ['resource_uid'],
        transaction: tx,
        raw: true,
    });
    const directUids = new Set(direct.map((r) => r.resource_uid));
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const underDirect = (task) => {
        for (let t = task; t; t = byId.get(t.parent_task_id)) {
            if (directUids.has(t.uid)) return true;
        }
        return false;
    };
    return tasks.filter((t) => !underDirect(t)).map((t) => t.uid);
}

async function dropDirectShares(tx, project, containers, subtree) {
    for (const container of containers) {
        const grants = await Permission.findAll({
            where: {
                resource_type: container.type,
                resource_uid: container.uid,
            },
            transaction: tx,
            raw: true,
        });
        for (const grant of grants) {
            const projectRow = await Permission.findOne({
                where: {
                    user_id: grant.user_id,
                    resource_type: 'project',
                    resource_uid: project.uid,
                },
                transaction: tx,
                raw: true,
            });
            // Only rows this container wrote: a project shared directly, or
            // reached through another grant, stays.
            if (
                !projectRow ||
                projectRow.propagation !== 'inherited' ||
                (projectRow.source_action_id || null) !==
                    (grant.source_action_id || null)
            ) {
                continue;
            }

            const taskUids = await inheritedTaskUids(
                tx,
                grant.user_id,
                subtree.tasks
            );
            await Permission.destroy({
                where: {
                    user_id: grant.user_id,
                    [Op.or]: [
                        { resource_type: 'project', resource_uid: project.uid },
                        {
                            resource_type: 'task',
                            resource_uid: { [Op.in]: taskUids },
                            propagation: 'inherited',
                        },
                        {
                            resource_type: 'note',
                            resource_uid: { [Op.in]: subtree.noteUids },
                            propagation: 'inherited',
                        },
                    ],
                },
                transaction: tx,
            });
        }
    }
}

async function dropGroupShares(tx, project, containers, subtree) {
    for (const container of containers) {
        const shares = await GroupShare.findAll({
            where: {
                resource_type: container.type,
                resource_uid: container.uid,
            },
            attributes: ['id'],
            transaction: tx,
            raw: true,
        });
        if (shares.length === 0) continue;
        await GroupPermission.destroy({
            where: {
                group_share_id: { [Op.in]: shares.map((g) => g.id) },
                [Op.or]: [
                    { resource_type: 'project', resource_uid: project.uid },
                    {
                        resource_type: 'task',
                        resource_uid: {
                            [Op.in]: subtree.tasks.map((t) => t.uid),
                        },
                    },
                    {
                        resource_type: 'note',
                        resource_uid: { [Op.in]: subtree.noteUids },
                    },
                ],
            },
            transaction: tx,
        });
    }
}

// The users who hold the project through one of these containers, directly
// or through a group.
async function containerHolderIds(tx, project, containers) {
    const ids = new Set();
    for (const container of containers) {
        const direct = await Permission.findAll({
            where: {
                resource_type: container.type,
                resource_uid: container.uid,
            },
            attributes: ['user_id'],
            transaction: tx,
            raw: true,
        });
        direct.forEach((r) => ids.add(r.user_id));

        const shares = await GroupShare.findAll({
            where: {
                resource_type: container.type,
                resource_uid: container.uid,
            },
            attributes: ['id'],
            transaction: tx,
            raw: true,
        });
        if (shares.length === 0) continue;
        const grouped = await GroupPermission.findAll({
            where: {
                group_share_id: { [Op.in]: shares.map((g) => g.id) },
                resource_type: 'project',
                resource_uid: project.uid,
            },
            attributes: ['user_id'],
            transaction: tx,
            raw: true,
        });
        grouped.forEach((r) => ids.add(r.user_id));
    }
    return Array.from(ids);
}

// Takes back what an area or goal grant wrote onto a project, when the project
// leaves that area or goal or is restricted. `from` names the containers
// ({ area_id, goal_id }); without it, the project's current ones. Shares made
// on the project itself are kept. Throws, so a restrict that could not take
// access back is not reported as done.
async function dropProjectSharesFromContainer(projectId, from = null) {
    const pairs = await sequelize.transaction(async (tx) => {
        const project = await Project.findByPk(projectId, {
            attributes: ['id', 'uid', 'area_id', 'goal_id'],
            transaction: tx,
        });
        if (!project) return [];

        const containers = await findContainers(tx, from || project);
        if (containers.length === 0) return [];

        const holders = await containerHolderIds(tx, project, containers);
        const subtree = await projectSubtree(tx, project.id);
        await dropDirectShares(tx, project, containers, subtree);
        await dropGroupShares(tx, project, containers, subtree);
        return holders.map((userId) => ({ userId, projectUid: project.uid }));
    });
    // Whoever is now out of the project comes off its open tasks.
    await unassignAfterAccessLoss(pairs);
}

module.exports = {
    syncProjectSharesFromContainer,
    dropProjectSharesFromContainer,
};
