'use strict';

const { Op } = require('sequelize');
const moment = require('moment-timezone');
const { Task, Tag, Project, sequelize } = require('../../models');
const searchRepository = require('./repository');
const scopeService = require('../../services/scopeService');
const permissionsService = require('../../services/permissionsService');
const { parseSearchParams, priorityToInt } = require('./validation');
const { serializeTasks } = require('../tasks/core/serializers');
const { UnauthorizedError } = require('../../shared/errors');

class SearchService {
    /**
     * Task statuses considered "completed" for the active/completed status filter.
     */
    completedTaskStatuses() {
        return [Task.STATUS.DONE, Task.STATUS.ARCHIVED, Task.STATUS.CANCELLED];
    }

    /**
     * Build date range condition for due/defer filters.
     */
    buildDateCondition(filterValue, startOfToday, fieldName) {
        if (!filterValue) return null;

        let startDate, endDate;

        switch (filterValue) {
            case 'today':
                startDate = startOfToday.clone();
                endDate = startOfToday.clone().endOf('day');
                break;
            case 'tomorrow':
                startDate = startOfToday.clone().add(1, 'day');
                endDate = startOfToday.clone().add(1, 'day').endOf('day');
                break;
            // this_week is the same rolling window as next_week, not a
            // calendar week: start of today through the end of the seventh day.
            case 'this_week':
            case 'next_week':
                startDate = startOfToday.clone();
                endDate = startOfToday.clone().add(7, 'days').endOf('day');
                break;
            case 'next_month':
                startDate = startOfToday.clone();
                endDate = startOfToday.clone().add(1, 'month').endOf('day');
                break;
            default:
                return null;
        }

        return {
            [fieldName]: {
                [Op.between]: [startDate.toDate(), endDate.toDate()],
            },
        };
    }

    /**
     * Build task search conditions.
     */
    buildTaskConditions(
        visibleWhere,
        params,
        dueDateCondition,
        deferDateCondition,
        nowDate,
        scopeWhere = null
    ) {
        const {
            searchQuery,
            priority,
            recurring,
            extras,
            excludeSubtasks,
            status,
            taskStatus,
        } = params;

        const conditions = {};
        // Everything the user can open: own tasks, tasks in shared projects
        // and areas, and tasks assigned to them.
        const extraConditions = [visibleWhere];
        if (scopeWhere) {
            extraConditions.push(scopeWhere);
        }

        if (excludeSubtasks) {
            conditions.parent_task_id = null;
            conditions.recurring_parent_id = null;
        }

        // A specific status (e.g. In Progress) wins over the broader
        // active/completed toggle, which would otherwise contradict it.
        if (taskStatus !== undefined) {
            conditions.status = taskStatus;
        } else if (status === 'active') {
            conditions.status = { [Op.notIn]: this.completedTaskStatuses() };
        } else if (status === 'completed') {
            conditions.status = { [Op.in]: this.completedTaskStatuses() };
        }

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            conditions[Op.or] = [
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Task.name')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Task.note')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
            ];
        }

        if (priority) {
            const priorityInt = priorityToInt(priority);
            if (priorityInt !== null) {
                conditions.priority = priorityInt;
            }
        }

        if (dueDateCondition) {
            extraConditions.push(dueDateCondition);
        }

        if (deferDateCondition) {
            extraConditions.push(deferDateCondition);
        }

        if (recurring) {
            switch (recurring) {
                case 'recurring':
                    conditions.recurrence_type = { [Op.ne]: 'none' };
                    conditions.recurring_parent_id = null;
                    break;
                case 'non_recurring':
                    conditions[Op.or] = [
                        { recurrence_type: 'none' },
                        { recurrence_type: null },
                    ];
                    conditions.recurring_parent_id = null;
                    break;
                case 'instances':
                    conditions.recurring_parent_id = { [Op.ne]: null };
                    break;
            }
        }

        if (extras.has('recurring')) {
            extraConditions.push({
                [Op.or]: [
                    { recurrence_type: { [Op.ne]: 'none' } },
                    { recurring_parent_id: { [Op.ne]: null } },
                ],
            });
        }

        if (extras.has('not_recurring')) {
            extraConditions.push({
                [Op.or]: [
                    { recurrence_type: 'none' },
                    { recurrence_type: null },
                ],
            });
            extraConditions.push({ recurring_parent_id: null });
        }

        if (extras.has('overdue')) {
            extraConditions.push({ due_date: { [Op.lt]: nowDate } });
            extraConditions.push({ completed_at: null });
        }

        if (extras.has('no_tags')) {
            extraConditions.push({
                id: {
                    [Op.notIn]: sequelize.literal(
                        '(SELECT task_id FROM tasks_tags)'
                    ),
                },
            });
        }

        if (extras.has('no_due_date')) {
            extraConditions.push({ due_date: null });
        }

        if (extras.has('has_content')) {
            extraConditions.push(
                sequelize.where(
                    sequelize.fn(
                        'LENGTH',
                        sequelize.fn('TRIM', sequelize.col('Task.note'))
                    ),
                    { [Op.gt]: 0 }
                )
            );
        }

        if (extras.has('no_content')) {
            extraConditions.push({
                [Op.or]: [
                    { note: null },
                    sequelize.where(
                        sequelize.fn(
                            'LENGTH',
                            sequelize.fn('TRIM', sequelize.col('Task.note'))
                        ),
                        0
                    ),
                ],
            });
        }

        if (extras.has('deferred')) {
            extraConditions.push({ defer_until: { [Op.gt]: nowDate } });
        }

        if (extras.has('not_deferred')) {
            extraConditions.push({
                [Op.or]: [
                    { defer_until: null },
                    { defer_until: { [Op.lte]: nowDate } },
                ],
            });
        }

        if (extras.has('assigned_to_project')) {
            extraConditions.push({ project_id: { [Op.ne]: null } });
        }

        if (extras.has('no_project')) {
            extraConditions.push({ project_id: null });
        }

        if (extras.has('no_area')) {
            extraConditions.push({ area_id: null });
        }

        conditions[Op.and] = extraConditions;

        return conditions;
    }

    /**
     * Build task include config.
     */
    buildTaskInclude(tagIds, extras) {
        const include = [
            { model: Project, attributes: ['id', 'uid', 'name'] },
            {
                model: Task,
                as: 'Subtasks',
                include: [
                    {
                        model: Tag,
                        attributes: ['id', 'name', 'uid'],
                        through: { attributes: [] },
                    },
                ],
            },
        ];

        const requireTags = tagIds.length > 0 || extras.has('has_tags');
        const tagInclude = {
            model: Tag,
            through: { attributes: [] },
            attributes: ['id', 'name', 'uid'],
            required: requireTags,
        };

        if (tagIds.length > 0) {
            tagInclude.where = { id: { [Op.in]: tagIds } };
        }

        include.push(tagInclude);
        return { include, tagInclude: requireTags ? tagInclude : undefined };
    }

    /**
     * Search tasks.
     */
    async searchTasks(
        userId,
        params,
        tagIds,
        dueDateCondition,
        deferDateCondition,
        nowDate,
        timezone,
        scope = null
    ) {
        let matchingIds = null;
        if (tagIds.length > 0) {
            matchingIds = await searchRepository.findTaskIdsWithAllTags(tagIds);
            if (matchingIds.length === 0) {
                return { count: 0, results: [] };
            }
        }

        const conditions = this.buildTaskConditions(
            await permissionsService.ownershipOrPermissionWhere('task', userId),
            params,
            dueDateCondition,
            deferDateCondition,
            nowDate,
            await scopeService.taskScopeWhere(scope)
        );
        if (matchingIds) {
            conditions.id = { [Op.in]: matchingIds };
        }
        const { include, tagInclude } = this.buildTaskInclude(
            tagIds,
            params.extras
        );

        let count = 0;
        if (params.hasPagination) {
            count = await searchRepository.countTasks(
                conditions,
                tagInclude ? [tagInclude] : undefined
            );
        }

        const tasks = await searchRepository.findTasks(
            conditions,
            include,
            params.limit,
            params.offset
        );

        const serializedTasks = await serializeTasks(tasks, timezone, {
            skipDisplayNameTransform: true,
        });

        return {
            count,
            results: serializedTasks.map((task) => ({
                type: 'Task',
                ...task,
                description: task.note,
            })),
        };
    }

    /**
     * Search projects.
     */
    async searchProjects(
        userId,
        params,
        tagIds,
        dueDateCondition,
        scope = null
    ) {
        const { searchQuery, priority, extras, hasPagination, limit, offset } =
            params;

        let matchingIds = null;
        if (tagIds.length > 0) {
            matchingIds =
                await searchRepository.findProjectIdsWithAllTags(tagIds);
            if (matchingIds.length === 0) {
                return { count: 0, results: [] };
            }
        }

        const conditions = {
            [Op.and]: [
                await permissionsService.ownershipOrPermissionWhere(
                    'project',
                    userId
                ),
            ],
        };
        if (matchingIds) {
            conditions.id = { [Op.in]: matchingIds };
        }
        const scopeWhere = await scopeService.projectScopeWhere(scope);
        if (scopeWhere) {
            conditions[Op.and].push(scopeWhere);
        }

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            conditions[Op.or] = [
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Project.name')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Project.description')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
            ];
        }

        if (priority) {
            // priority is an INTEGER column; map the label the same way tasks do
            const priorityInt = priorityToInt(priority);
            if (priorityInt !== null) {
                conditions.priority = priorityInt;
            }
        }

        if (dueDateCondition) {
            conditions.due_date_at = dueDateCondition.due_date;
        }

        const projectExtraConditions = [];
        if (extras.has('no_tags')) {
            projectExtraConditions.push({
                id: {
                    [Op.notIn]: sequelize.literal(
                        '(SELECT project_id FROM projects_tags)'
                    ),
                },
            });
        }
        if (extras.has('no_due_date')) {
            projectExtraConditions.push({ due_date_at: null });
        }
        conditions[Op.and].push(...projectExtraConditions);

        const requireTags = tagIds.length > 0 || extras.has('has_tags');
        const include = [];

        if (requireTags) {
            const tagInclude = {
                model: Tag,
                through: { attributes: [] },
                attributes: [],
                required: true,
            };
            if (tagIds.length > 0) {
                tagInclude.where = { id: { [Op.in]: tagIds } };
            }
            include.push(tagInclude);
        }

        let count = 0;
        if (hasPagination) {
            count = await searchRepository.countProjects(conditions, include);
        }

        const projects = await searchRepository.findProjects(
            conditions,
            include,
            limit,
            offset
        );

        return {
            count,
            results: projects.map((project) => ({
                type: 'Project',
                id: project.id,
                uid: project.uid,
                name: project.name,
                description: project.description,
                priority: project.priority,
                status: project.status,
            })),
        };
    }

    /**
     * Search areas.
     */
    async searchAreas(userId, params, scope = null) {
        const { searchQuery, hasPagination, limit, offset } = params;

        if (scope && scope.matchesNothing) {
            return { count: 0, results: [] };
        }
        const conditions = {
            [Op.and]: [
                await permissionsService.ownershipOrPermissionWhere(
                    'area',
                    userId
                ),
            ],
        };
        if (scope && scope.areaId !== null) {
            conditions.id = scope.areaId;
        }

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            conditions[Op.or] = [
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Area.name')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Area.description')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
            ];
        }

        let count = 0;
        if (hasPagination) {
            count = await searchRepository.countAreas(conditions);
        }

        const areas = await searchRepository.findAreas(
            conditions,
            limit,
            offset
        );

        return {
            count,
            results: areas.map((area) => ({
                type: 'Area',
                id: area.id,
                uid: area.uid,
                name: area.name,
                description: area.description,
            })),
        };
    }

    /**
     * Search notes.
     */
    async searchNotes(userId, params, tagIds, scope = null) {
        const { searchQuery, hasPagination, limit, offset } = params;

        let matchingIds = null;
        if (tagIds.length > 0) {
            matchingIds = await searchRepository.findNoteIdsWithAllTags(tagIds);
            if (matchingIds.length === 0) {
                return { count: 0, results: [] };
            }
        }

        const conditions = {
            [Op.and]: [
                await permissionsService.ownershipOrPermissionWhere(
                    'note',
                    userId
                ),
            ],
        };
        if (matchingIds) {
            conditions.id = { [Op.in]: matchingIds };
        }
        const scopeWhere = await scopeService.noteScopeWhere(scope);
        if (scopeWhere) {
            conditions[Op.and].push(scopeWhere);
        }

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            conditions[Op.or] = [
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Note.title')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Note.content')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
            ];
        }

        const include = [];
        if (tagIds.length > 0) {
            include.push({
                model: Tag,
                where: { id: { [Op.in]: tagIds } },
                through: { attributes: [] },
                attributes: [],
                required: true,
            });
        }

        let count = 0;
        if (hasPagination) {
            count = await searchRepository.countNotes(conditions, include);
        }

        const notes = await searchRepository.findNotes(
            conditions,
            include,
            limit,
            offset
        );

        return {
            count,
            results: notes.map((note) => ({
                type: 'Note',
                id: note.id,
                uid: note.uid,
                name: note.title,
                title: note.title,
                description: note.content ? note.content.substring(0, 100) : '',
            })),
        };
    }

    /**
     * Search tags.
     */
    async searchTags(userId, params, tagIds) {
        const { searchQuery, hasPagination, limit, offset } = params;

        const conditions = { user_id: userId };

        if (tagIds.length > 0) {
            conditions.id = { [Op.in]: tagIds };
        }

        if (searchQuery) {
            const lowerQuery = searchQuery.toLowerCase();
            conditions[Op.and] = [
                sequelize.where(
                    sequelize.fn('LOWER', sequelize.col('Tag.name')),
                    {
                        [Op.like]: `%${lowerQuery}%`,
                    }
                ),
            ];
        }

        let count = 0;
        if (hasPagination) {
            count = await searchRepository.countTags(conditions);
        }

        const tags = await searchRepository.findTags(conditions, limit, offset);

        return {
            count,
            results: tags.map((tag) => ({
                type: 'Tag',
                id: tag.id,
                uid: tag.uid,
                name: tag.name,
            })),
        };
    }

    /**
     * Universal search across all entity types.
     */
    async search(userId, query, timezone = 'UTC') {
        if (!userId) {
            throw new UnauthorizedError('Unauthorized');
        }

        const params = parseSearchParams(query);
        const {
            filterTypes,
            tagNames,
            due,
            defer,
            hasPagination,
            limit,
            offset,
        } = params;

        // Find tag IDs if filtering by tags
        const tagIds = await searchRepository.findTagIdsByNames(
            userId,
            tagNames
        );
        if (tagNames.length > 0 && tagIds.length === 0) {
            return { results: [] };
        }

        // A Focus scope (area and/or project) narrows live search results.
        // Tags are already handled above, so only the uids are passed on.
        const scope = await scopeService.resolveScope(
            { area_uid: params.areaUid, project_uid: params.projectUid },
            userId
        );

        // Calculate date conditions
        const nowMoment = moment().tz(timezone);
        const startOfToday = nowMoment.clone().startOf('day');
        const nowDate = nowMoment.toDate();

        const dueDateCondition = this.buildDateCondition(
            due,
            startOfToday,
            'due_date'
        );
        const deferDateCondition = this.buildDateCondition(
            defer,
            startOfToday,
            'defer_until'
        );

        const results = [];
        let totalCount = 0;

        // Search each entity type
        if (filterTypes.includes('Task')) {
            const taskResults = await this.searchTasks(
                userId,
                params,
                tagIds,
                dueDateCondition,
                deferDateCondition,
                nowDate,
                timezone,
                scope
            );
            results.push(...taskResults.results);
            totalCount += taskResults.count;
        }

        if (filterTypes.includes('Project')) {
            const projectResults = await this.searchProjects(
                userId,
                params,
                tagIds,
                dueDateCondition,
                scope
            );
            results.push(...projectResults.results);
            totalCount += projectResults.count;
        }

        if (filterTypes.includes('Area')) {
            const areaResults = await this.searchAreas(userId, params, scope);
            results.push(...areaResults.results);
            totalCount += areaResults.count;
        }

        if (filterTypes.includes('Note')) {
            const noteResults = await this.searchNotes(
                userId,
                params,
                tagIds,
                scope
            );
            results.push(...noteResults.results);
            totalCount += noteResults.count;
        }

        if (filterTypes.includes('Tag')) {
            const tagResults = await this.searchTags(userId, params, tagIds);
            results.push(...tagResults.results);
            totalCount += tagResults.count;
        }

        if (hasPagination) {
            return {
                results,
                pagination: {
                    total: totalCount,
                    limit,
                    offset,
                    hasMore: offset + results.length < totalCount,
                },
            };
        }

        return { results };
    }
}

module.exports = new SearchService();
