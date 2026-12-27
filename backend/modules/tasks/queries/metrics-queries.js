const { Task, sequelize } = require('../../../models');
const { Op } = require('sequelize');
const moment = require('moment-timezone');
const {
    getSafeTimezone,
    getTodayBoundsInUTC,
} = require('../../../utils/timezone-utils');
const { getTaskIncludeConfigLight } = require('./query-builders');
const permissionsService = require('../../../services/permissionsService');

// Statuses that indicate a task is in the "today plan" (actively being worked on)
// Used to exclude from overdue/due-today sections to avoid duplicates
const TODAY_PLAN_STATUSES = [
    Task.STATUS.IN_PROGRESS,
    Task.STATUS.WAITING,
    Task.STATUS.PLANNED,
];

// Statuses that indicate a task is finished or dropped, so it is not open
const CLOSED_STATUSES = [
    Task.STATUS.DONE,
    Task.STATUS.ARCHIVED,
    Task.STATUS.CANCELLED,
];

// Helper to check if a task is in the today plan based on status
function isTaskInTodayPlan(task) {
    return TODAY_PLAN_STATUSES.includes(task.status);
}

async function countTotalOpenTasks(visibleTasksWhere) {
    return await Task.count({
        where: {
            [Op.and]: [
                visibleTasksWhere,
                {
                    status: { [Op.notIn]: CLOSED_STATUSES },
                    parent_task_id: null,
                    recurring_parent_id: null,
                },
            ],
        },
        raw: true,
    });
}

async function countTasksPendingOverMonth(visibleTasksWhere) {
    const oneMonthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    return await Task.count({
        where: {
            [Op.and]: [
                visibleTasksWhere,
                {
                    status: { [Op.notIn]: CLOSED_STATUSES },
                    created_at: { [Op.lt]: oneMonthAgo },
                    parent_task_id: null,
                    recurring_parent_id: null,
                },
            ],
        },
        raw: true,
    });
}

async function fetchTasksInProgress(
    visibleTasksWhere,
    somedayExcludedIds = []
) {
    const now = new Date();
    const statusFilter = {
        status: {
            [Op.in]: [Task.STATUS.IN_PROGRESS],
        },
        parent_task_id: null,
        recurring_parent_id: null,
    };
    if (somedayExcludedIds.length > 0) {
        statusFilter.id = { [Op.notIn]: somedayExcludedIds };
    }

    return await Task.findAll({
        where: {
            [Op.and]: [
                visibleTasksWhere,
                statusFilter,
                // Exclude tasks deferred to the future
                {
                    [Op.or]: [
                        { defer_until: null },
                        { defer_until: { [Op.lte]: now } },
                    ],
                },
            ],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    });
}

async function fetchTodayPlanTasks(visibleTasksWhere, somedayExcludedIds = []) {
    const now = new Date();
    const todayPlanStatuses = TODAY_PLAN_STATUSES;

    const excludedStatuses = [
        Task.STATUS.NOT_STARTED,
        Task.STATUS.DONE,
        Task.STATUS.ARCHIVED,
        Task.STATUS.CANCELLED,
    ];

    const statusFilter = {
        status: {
            [Op.in]: todayPlanStatuses,
            [Op.notIn]: excludedStatuses,
        },
        parent_task_id: null,
    };
    if (somedayExcludedIds.length > 0) {
        statusFilter.id = { [Op.notIn]: somedayExcludedIds };
    }

    const tasks = await Task.findAll({
        where: {
            [Op.and]: [
                visibleTasksWhere,
                statusFilter,
                // Exclude tasks deferred to the future
                {
                    [Op.or]: [
                        { defer_until: null },
                        { defer_until: { [Op.lte]: now } },
                    ],
                },
                // Include non-recurring tasks, recurring parents, and recurring instances
                {
                    [Op.or]: [
                        {
                            // Non-recurring tasks
                            [Op.and]: [
                                {
                                    [Op.or]: [
                                        { recurrence_type: 'none' },
                                        { recurrence_type: null },
                                        { recurrence_type: '' },
                                    ],
                                },
                                { recurring_parent_id: null },
                            ],
                        },
                        {
                            // Recurring parent tasks
                            [Op.and]: [
                                { recurrence_type: { [Op.ne]: 'none' } },
                                { recurrence_type: { [Op.ne]: null } },
                                { recurrence_type: { [Op.ne]: '' } },
                                { recurring_parent_id: null },
                            ],
                        },
                        {
                            // Recurring instances (not parents)
                            recurring_parent_id: { [Op.ne]: null },
                        },
                    ],
                },
            ],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    });

    // Deduplicate: exclude recurring parents that already have instances in the list
    const parentIdsWithInstances = new Set(
        tasks
            .filter((t) => t.recurring_parent_id)
            .map((t) => t.recurring_parent_id)
    );

    return tasks.filter(
        (t) =>
            !parentIdsWithInstances.has(t.id) || t.recurring_parent_id !== null
    );
}

async function fetchTasksDueToday(
    visibleTasksWhere,
    userTimezone,
    userId,
    somedayExcludedIds = [],
    permissionCache = null
) {
    const safeTimezone = getSafeTimezone(userTimezone);
    const todayBounds = getTodayBoundsInUTC(safeTimezone);

    // Get project permissions
    const projectWhere = await permissionsService.ownershipOrPermissionWhere(
        'project',
        userId,
        permissionCache
    );

    // Build project access SQL condition
    let projectAccessSQL = '';
    if (projectWhere && projectWhere[Op.or]) {
        const conditions = [];
        projectWhere[Op.or].forEach((condition) => {
            const ownerId = Number(condition.user_id);
            if (Number.isInteger(ownerId)) {
                conditions.push(`projects.user_id = ${ownerId}`);
            }
            if (condition.uid && condition.uid[Op.in]) {
                const uids = condition.uid[Op.in]
                    .map((uid) => sequelize.escape(String(uid)))
                    .join(',');
                if (uids) {
                    conditions.push(`projects.uid IN (${uids})`);
                }
            }
        });
        if (conditions.length > 0) {
            projectAccessSQL = ` AND (${conditions.join(' OR ')})`;
        }
    }

    const dueTodayFilter = {
        status: {
            [Op.notIn]: [
                Task.STATUS.DONE,
                Task.STATUS.ARCHIVED,
                Task.STATUS.CANCELLED,
                ...TODAY_PLAN_STATUSES,
            ],
        },
        parent_task_id: null,
        recurring_parent_id: null,
        [Op.or]: [
            {
                due_date: {
                    [Op.and]: [
                        { [Op.gte]: todayBounds.start },
                        { [Op.lte]: todayBounds.end },
                    ],
                },
            },
            sequelize.literal(`EXISTS (
          SELECT 1 FROM projects
          WHERE projects.id = "Task"."project_id"
          AND projects.due_date_at >= ${sequelize.escape(todayBounds.start)}
          AND projects.due_date_at <= ${sequelize.escape(todayBounds.end)}${projectAccessSQL}
        )`),
        ],
    };
    if (somedayExcludedIds.length > 0) {
        dueTodayFilter.id = { [Op.notIn]: somedayExcludedIds };
    }

    return await Task.findAll({
        where: {
            [Op.and]: [visibleTasksWhere, dueTodayFilter],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    });
}

async function fetchOverdueTasks(
    visibleTasksWhere,
    userTimezone,
    userId,
    somedayExcludedIds = [],
    permissionCache = null
) {
    const safeTimezone = getSafeTimezone(userTimezone);
    const todayBounds = getTodayBoundsInUTC(safeTimezone);

    // Get project permissions
    const projectWhere = await permissionsService.ownershipOrPermissionWhere(
        'project',
        userId,
        permissionCache
    );

    // Build project access SQL condition
    let projectAccessSQL = '';
    if (projectWhere && projectWhere[Op.or]) {
        const conditions = [];
        projectWhere[Op.or].forEach((condition) => {
            const ownerId = Number(condition.user_id);
            if (Number.isInteger(ownerId)) {
                conditions.push(`projects.user_id = ${ownerId}`);
            }
            if (condition.uid && condition.uid[Op.in]) {
                const uids = condition.uid[Op.in]
                    .map((uid) => sequelize.escape(String(uid)))
                    .join(',');
                if (uids) {
                    conditions.push(`projects.uid IN (${uids})`);
                }
            }
        });
        if (conditions.length > 0) {
            projectAccessSQL = ` AND (${conditions.join(' OR ')})`;
        }
    }

    const overdueFilter = {
        status: {
            [Op.notIn]: [
                Task.STATUS.DONE,
                Task.STATUS.ARCHIVED,
                Task.STATUS.CANCELLED,
                ...TODAY_PLAN_STATUSES,
            ],
        },
        parent_task_id: null,
        recurring_parent_id: null,
        [Op.or]: [
            { due_date: { [Op.lt]: todayBounds.start } },
            sequelize.literal(`EXISTS (
          SELECT 1 FROM projects
          WHERE projects.id = "Task"."project_id"
          AND projects.due_date_at < ${sequelize.escape(todayBounds.start)}${projectAccessSQL}
        )`),
        ],
    };
    if (somedayExcludedIds.length > 0) {
        overdueFilter.id = { [Op.notIn]: somedayExcludedIds };
    }

    return await Task.findAll({
        where: {
            [Op.and]: [visibleTasksWhere, overdueFilter],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    });
}

async function fetchSomedayTaskIds(userId) {
    return await sequelize
        .query(
            `SELECT DISTINCT task_id FROM tasks_tags
       JOIN tags ON tasks_tags.tag_id = tags.id
       WHERE tags.name = 'someday' AND tags.user_id = ?`,
            {
                replacements: [userId],
                type: sequelize.QueryTypes.SELECT,
            }
        )
        .then((results) => results.map((r) => r.task_id));
}

async function fetchSomedayExcludedTaskIds(userId) {
    const directTaskIds = await fetchSomedayTaskIds(userId);

    const somedayProjectIds = await sequelize
        .query(
            `SELECT DISTINCT project_id FROM projects_tags
         JOIN tags ON projects_tags.tag_id = tags.id
         WHERE tags.name = 'someday' AND tags.user_id = ?`,
            { replacements: [userId], type: sequelize.QueryTypes.SELECT }
        )
        .then((results) => results.map((r) => r.project_id));

    if (somedayProjectIds.length === 0) {
        return directTaskIds;
    }

    const projectTaskIds = await Task.findAll({
        where: { project_id: { [Op.in]: somedayProjectIds } },
        attributes: ['id'],
        raw: true,
    }).then((tasks) => tasks.map((t) => t.id));

    return [...new Set([...directTaskIds, ...projectTaskIds])];
}

async function fetchNonProjectTasks(
    visibleTasksWhere,
    excludedTaskIds,
    somedayTaskIds,
    limit = null
) {
    const exclusionIds = [...excludedTaskIds, ...somedayTaskIds];
    const filters = {
        status: {
            [Op.in]: [Task.STATUS.NOT_STARTED, Task.STATUS.WAITING],
        },
        project_id: null,
        parent_task_id: null,
        recurring_parent_id: null,
    };

    if (exclusionIds.length > 0) {
        filters.id = { [Op.notIn]: exclusionIds };
    }

    const queryOptions = {
        where: {
            [Op.and]: [visibleTasksWhere, filters],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    };

    if (limit && Number.isInteger(limit)) {
        queryOptions.limit = limit;
    }

    return await Task.findAll(queryOptions);
}

async function fetchProjectTasks(
    visibleTasksWhere,
    excludedTaskIds,
    somedayTaskIds,
    limit = null
) {
    const exclusionIds = [...excludedTaskIds, ...somedayTaskIds];
    const filters = {
        status: {
            [Op.in]: [Task.STATUS.NOT_STARTED, Task.STATUS.WAITING],
        },
        project_id: { [Op.not]: null },
        parent_task_id: null,
        recurring_parent_id: null,
    };

    if (exclusionIds.length > 0) {
        filters.id = { [Op.notIn]: exclusionIds };
    }

    const queryOptions = {
        where: {
            [Op.and]: [visibleTasksWhere, filters],
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    };

    if (limit && Number.isInteger(limit)) {
        queryOptions.limit = limit;
    }

    return await Task.findAll(queryOptions);
}

async function fetchSomedayFallbackTasks(
    userId,
    usedTaskIds,
    somedayTaskIds,
    limit = null,
    scopeWhere = null
) {
    if (somedayTaskIds.length === 0) {
        return [];
    }

    const queryOptions = {
        where: {
            user_id: userId,
            status: {
                [Op.in]: [Task.STATUS.NOT_STARTED, Task.STATUS.WAITING],
            },
            parent_task_id: null,
            recurring_parent_id: null,
            ...(scopeWhere ? { [Op.and]: [scopeWhere] } : {}),
        },
        include: getTaskIncludeConfigLight(),
        order: [
            ['priority', 'DESC NULLS LAST'],
            ['due_date', 'ASC NULLS FIRST'],
            ['project_id', 'ASC NULLS FIRST'],
        ],
    };

    if (usedTaskIds.length > 0) {
        queryOptions.where.id = {
            [Op.notIn]: usedTaskIds,
            [Op.in]: somedayTaskIds,
        };
    } else {
        queryOptions.where.id = {
            [Op.in]: somedayTaskIds,
        };
    }

    if (limit && Number.isInteger(limit)) {
        queryOptions.limit = limit;
    }

    return await Task.findAll(queryOptions);
}

async function fetchTasksCompletedToday(
    userId,
    userTimezone,
    scopeWhere = null
) {
    const safeTimezone = getSafeTimezone(userTimezone);
    const todayBounds = getTodayBoundsInUTC(safeTimezone);

    // Fetch regular completed tasks (exclude habit tasks — those are captured via RecurringCompletion)
    const regularCompletedTasks = await Task.findAll({
        where: {
            user_id: userId,
            status: Task.STATUS.DONE,
            parent_task_id: null,
            recurring_parent_id: null,
            habit_mode: false,
            completed_at: {
                [Op.gte]: todayBounds.start,
                [Op.lte]: todayBounds.end,
            },
            ...(scopeWhere ? { [Op.and]: [scopeWhere] } : {}),
        },
        include: getTaskIncludeConfigLight(),
    });

    // Fetch recurring tasks completed today via recurring_completions table
    const { RecurringCompletion } = require('../../../models');
    const recurringCompletions = await RecurringCompletion.findAll({
        where: {
            completed_at: {
                [Op.gte]: todayBounds.start,
                [Op.lte]: todayBounds.end,
            },
            skipped: false,
        },
        include: [
            {
                model: Task,
                as: 'Task',
                where: {
                    user_id: userId,
                    parent_task_id: null,
                    ...(scopeWhere ? { [Op.and]: [scopeWhere] } : {}),
                },
                include: getTaskIncludeConfigLight(),
            },
        ],
    });

    // Extract the tasks from recurring completions and add completed_at and status
    const recurringCompletedTasks = recurringCompletions.map((rc) => {
        const task = rc.Task;
        // Add virtual completed_at and status for display purposes
        task.dataValues.completed_at = rc.completed_at;
        task.dataValues.status = Task.STATUS.DONE;
        // Also set the direct property to ensure it's accessible
        task.status = Task.STATUS.DONE;
        task.completed_at = rc.completed_at;
        return task;
    });

    // The last occurrence of a series marks the task done and also records a
    // completion, so leave out the task row when its completion is listed.
    const recurringTaskIds = new Set(
        recurringCompletions.map((rc) => rc.task_id)
    );

    // Combine both lists
    const allCompletedTasks = [
        ...regularCompletedTasks.filter(
            (task) => !recurringTaskIds.has(task.id)
        ),
        ...recurringCompletedTasks,
    ];

    // Sort by completed_at DESC
    allCompletedTasks.sort((a, b) => {
        const aTime = a.completed_at || a.dataValues.completed_at;
        const bTime = b.completed_at || b.dataValues.completed_at;
        return new Date(bTime) - new Date(aTime);
    });

    return allCompletedTasks;
}

module.exports = {
    countTotalOpenTasks,
    countTasksPendingOverMonth,
    fetchTasksInProgress,
    fetchTodayPlanTasks,
    fetchTasksDueToday,
    fetchOverdueTasks,
    fetchSomedayTaskIds,
    fetchSomedayExcludedTaskIds,
    fetchNonProjectTasks,
    fetchProjectTasks,
    fetchSomedayFallbackTasks,
    fetchTasksCompletedToday,
};
