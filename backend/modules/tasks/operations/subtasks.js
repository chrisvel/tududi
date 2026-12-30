const { Task, Tag, Project } = require('../../../models');
const { pruneMovedTask } = require('../../../services/itemShareCleanup');
const taskRepository = require('../repository');
const permissionsService = require('../../../services/permissionsService');
const { logError } = require('../../../services/logService');
const { serializeTask } = require('../core/serializers');
const { parsePriority, parseStatus } = require('../core/parsers');

// Reading a parent does not open every subtask under it: one may have been
// moved somewhere the caller cannot see.
async function readableSubtasks(userId, subtasks) {
    const access = await Promise.all(
        subtasks.map((subtask) =>
            subtask.user_id === userId
                ? permissionsService.ACCESS.RW
                : permissionsService.getAccess(userId, 'task', subtask.uid)
        )
    );
    return subtasks.filter(
        (_, i) => access[i] !== permissionsService.ACCESS.NONE
    );
}

async function getSubtasks(parentTaskId, userId, timezone) {
    const parent = await taskRepository.findById(parentTaskId);
    if (!parent) {
        return { error: 'Not found', subtasks: [] };
    }

    const pAccess = await permissionsService.getAccess(
        userId,
        'task',
        parent.uid
    );
    if (pAccess === 'none') {
        return { error: 'Forbidden', subtasks: null };
    }

    const subtasks = await taskRepository.findAll(
        { parent_task_id: parentTaskId },
        {
            include: [
                {
                    model: Tag,
                    attributes: ['id', 'name', 'uid', 'color'],
                    through: { attributes: [] },
                },
                {
                    model: Project,
                    attributes: ['id', 'name', 'uid', 'color'],
                    required: false,
                },
            ],
            order: [
                ['order', 'ASC NULLS FIRST'],
                ['created_at', 'ASC'],
            ], // Order by order field, fallback to created_at
        }
    );

    const readable = await readableSubtasks(userId, subtasks);
    const serializedSubtasks = await Promise.all(
        readable.map((subtask) => serializeTask(subtask, timezone))
    );

    return { error: null, subtasks: serializedSubtasks };
}

// A subtask is a step of its parent, so it lives in the parent's project,
// area and goal. That keeps it reachable through the same sharing checks
// and project filters as its parent (#1425, #2152).
function placementOf(parent) {
    return {
        project_id: parent?.project_id ?? null,
        area_id: parent?.area_id ?? null,
        goal_id: parent?.goal_id ?? null,
    };
}

function samePlacement(a, b) {
    return (
        a.project_id === b.project_id &&
        a.area_id === b.area_id &&
        a.goal_id === b.goal_id
    );
}

// Call after a task was saved, with its placement from before the save:
// when the task moved, its subtasks move with it.
async function moveSubtasksWithParent(task, placementBefore, options = {}) {
    const placement = placementOf(task);
    if (samePlacement(placement, placementBefore)) return;
    await taskRepository.bulkUpdate(placement, {
        where: { parent_task_id: task.id },
        transaction: options.transaction,
    });
    // The bulk update runs no model hooks, so drop share rows the subtasks
    // no longer have a parent for here.
    await pruneMovedTask(task.id, options.transaction);
}

async function createSubtasks(parentTaskId, subtasks, userId) {
    if (!subtasks || !Array.isArray(subtasks)) return;

    // Get the highest order value for existing subtasks
    const existingSubtasks = await taskRepository.findAll(
        { parent_task_id: parentTaskId },
        {
            attributes: ['order'],
            order: [['order', 'DESC NULLS LAST']],
            limit: 1,
        }
    );
    const maxOrder = existingSubtasks[0]?.order ?? 0;

    const parent = await taskRepository.findById(parentTaskId, {
        attributes: ['id', 'project_id', 'area_id', 'goal_id', 'priority'],
    });

    const subtasksData = subtasks
        .filter((subtask) => subtask.name && subtask.name.trim())
        .map((subtask, index) => ({
            name: subtask.name.trim(),
            parent_task_id: parentTaskId,
            ...placementOf(parent),
            user_id: userId,
            priority:
                subtask.priority !== undefined
                    ? parsePriority(subtask.priority)
                    : (parent?.priority ?? null),
            status: parseStatus(subtask.status),
            completed_at:
                subtask.status === 'done' || subtask.status === Task.STATUS.DONE
                    ? subtask.completed_at
                        ? new Date(subtask.completed_at)
                        : new Date()
                    : null,
            recurrence_type: 'none',
            completion_based: false,
            order: maxOrder + index + 1, // Assign sequential order values
        }));

    await taskRepository.createMany(subtasksData);
}

async function updateSubtasks(taskId, subtasks, userId) {
    if (!subtasks || !Array.isArray(subtasks)) return;

    const existingSubtasks = await taskRepository.findChildren(taskId, userId);

    const subtasksToKeep = subtasks.filter((s) => s.id && !s.isNew);
    const subtasksToDelete = existingSubtasks.filter(
        (existing) => !subtasksToKeep.find((keep) => keep.id === existing.id)
    );

    if (subtasksToDelete.length > 0) {
        if (
            subtasksToDelete.length === existingSubtasks.length &&
            subtasks.length === 0
        ) {
            logError(
                'WARNING: Attempting to delete all subtasks with empty array:',
                {
                    taskId,
                    userId,
                    existingCount: existingSubtasks.length,
                    providedCount: subtasks.length,
                    subtasksToDelete: subtasksToDelete.map((s) => ({
                        id: s.id,
                        name: s.name,
                        parent_task_id: s.parent_task_id,
                    })),
                }
            );
        }

        await taskRepository.destroyMany({
            where: {
                id: subtasksToDelete.map((s) => s.id),
                user_id: userId,
            },
        });
    }

    // Update order for all subtasks to reflect their position in the array
    const allSubtasksToUpdate = subtasks.filter((s) => s.id);

    const subtasksToUpdate = subtasks.filter(
        (s) =>
            s.id &&
            ((s.isEdited && s.name && s.name.trim()) || s._statusChanged)
    );

    if (subtasksToUpdate.length > 0 || allSubtasksToUpdate.length > 0) {
        const updatePromises = allSubtasksToUpdate.map((subtask, index) => {
            const updateData = {
                order: index + 1, // Update order based on position in array
            };

            if (subtasksToUpdate.includes(subtask)) {
                if (subtask.isEdited && subtask.name && subtask.name.trim()) {
                    updateData.name = subtask.name.trim();
                }

                if (subtask._statusChanged || subtask.status !== undefined) {
                    updateData.status = parseStatus(subtask.status);

                    if (
                        updateData.status === Task.STATUS.DONE &&
                        !subtask.completed_at
                    ) {
                        updateData.completed_at = new Date();
                    } else if (updateData.status !== Task.STATUS.DONE) {
                        updateData.completed_at = null;
                    }
                }

                if (subtask.priority !== undefined) {
                    updateData.priority = parsePriority(subtask.priority);
                }
            }

            return taskRepository.bulkUpdate(updateData, {
                where: { id: subtask.id, user_id: userId },
            });
        });

        await Promise.all(updatePromises);
    }

    const newSubtasks = subtasks.filter(
        (s) => s.isNew && s.name && s.name.trim()
    );

    if (newSubtasks.length > 0) {
        await createSubtasks(taskId, newSubtasks, userId);
    }
}

module.exports = {
    placementOf,
    moveSubtasksWithParent,
    getSubtasks,
    readableSubtasks,
    createSubtasks,
    updateSubtasks,
};
