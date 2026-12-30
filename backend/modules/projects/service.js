'use strict';

const entitlements = require('../../services/entitlementsService');
const { assertCoverImageAssignable } = require('./coverImage');
const { Op } = require('sequelize');
const projectsRepository = require('./repository');
const { validateUid, validateName, formatDate } = require('./validation');
const {
    NotFoundError,
    ValidationError,
    ForbiddenError,
} = require('../../shared/errors');
const { validateTagName } = require('../tags/tagsService');
const permissionsService = require('../../services/permissionsService');
const permissionSources = require('../../services/permissionSources');
const { isAdmin } = require('../../services/rolesService');
const scopeService = require('../../services/scopeService');
const { sortTags } = require('../tasks/core/serializers');
const {
    getBlockedCountMap,
    getBlockLinks,
} = require('../tasks/relations/service');
const {
    getSafeTimezone,
    processDueDateForResponse,
    startDateTimeToUTC,
    startForResponse,
    utcToUserDateString,
    utcToUserTimeString,
} = require('../../utils/timezone-utils');
const { uid: generateUid } = require('../../utils/uid');
const { extractUidFromSlug } = require('../../utils/slug-utils');
const { logError } = require('../../services/logService');
const {
    syncProjectSharesFromContainer,
    dropProjectSharesFromContainer,
} = require('../../services/containerShareSync');
const { Project, Area, Goal } = require('../../models');

const PRIORITY_VALUES = { low: 0, medium: 1, high: 2 };

// The UI sends priority names while the column is an integer; Postgres
// rejects the names outright, so map them before saving.
function toPriorityValue(priority) {
    if (priority === '' || priority === null || priority === undefined) {
        return null;
    }
    if (typeof priority === 'string' && priority in PRIORITY_VALUES) {
        return PRIORITY_VALUES[priority];
    }
    return priority;
}

const PROJECT_STATUSES = Project.rawAttributes.status.values;
const MAX_REORDER_PROJECTS = 5000;
const VISIBILITIES = ['area', 'restricted'];

function validateVisibility(visibility) {
    if (!VISIBILITIES.includes(visibility)) {
        throw new ValidationError(
            `Invalid visibility. Must be one of: ${VISIBILITIES.join(', ')}.`
        );
    }
    return visibility;
}

// Whether the user may restrict the project or open it back up to its area:
// its owner, or the owner of the area it is kept in.
async function mayChangeVisibility(project, userId) {
    if (project.user_id === userId) return true;
    if (!project.area_id) return false;
    const area = await Area.findByPk(project.area_id, {
        attributes: ['user_id'],
    });
    return !!area && area.user_id === userId;
}

// Checks a requested visibility change and, when restricting, takes the area
// and goal shares back before the project is saved, so a project is never
// marked restricted while those people still have it. Returns the new
// visibility, or undefined when it does not change.
async function prepareVisibilityChange(project, userId, visibility) {
    if (visibility === undefined) return undefined;
    if (validateVisibility(visibility) === project.visibility) return undefined;
    if (!(await mayChangeVisibility(project, userId))) {
        throw new ForbiddenError(
            'Only the project owner or the area owner can change who sees this project.'
        );
    }
    if (visibility === 'restricted') {
        await dropProjectSharesFromContainer(project.id);
    }
    return visibility;
}

// A project can only be filed under an area or goal the caller owns or can
// edit, the same rule as tasks and goals. Anything else, including a missing
// row, gets the same error so ids cannot be probed. Returns undefined when
// nothing was passed and null to unlink.
async function resolveContainerId(userId, type, value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const raw = String(value).trim();
    const where = /^\d+$/.test(raw) ? { id: raw } : { uid: raw };
    const Model = type === 'area' ? Area : Goal;
    const container = await Model.findOne({ where, attributes: ['id', 'uid'] });
    const access = container
        ? await permissionsService.getAccess(userId, type, container.uid)
        : 'none';
    if (access !== 'rw' && access !== 'admin') {
        throw new ValidationError(
            type === 'area' ? 'Invalid area.' : 'Invalid goal.'
        );
    }
    return container.id;
}

// After a project is saved: leaving an area or goal takes back what that
// container's grant gave, and moving into one (or opening a restricted project
// back up) mirrors the container's collaborators onto it. `before` holds the
// project's area_id, goal_id and visibility from before the save.
async function syncContainerShares(projectId, before, changes) {
    const left = {
        area_id:
            changes.area_id !== undefined && changes.area_id != before.area_id
                ? before.area_id
                : null,
        goal_id:
            changes.goal_id !== undefined && changes.goal_id != before.goal_id
                ? before.goal_id
                : null,
    };
    if (left.area_id || left.goal_id) {
        try {
            await dropProjectSharesFromContainer(projectId, left);
        } catch (error) {
            logError(
                error,
                `Failed to drop container shares (project ${projectId})`
            );
        }
    }
    if (
        changes.area_id !== undefined ||
        changes.goal_id !== undefined ||
        (changes.visibility === 'area' && before.visibility !== 'area')
    ) {
        await syncProjectSharesFromContainer(projectId);
    }
}

/**
 * Update project tags.
 */
async function updateProjectTags(project, tagsData, userId) {
    if (!tagsData) return;

    const validTagNames = [];
    const invalidTags = [];

    for (const tag of tagsData) {
        const validation = validateTagName(tag.name);
        if (validation.valid) {
            if (!validTagNames.includes(validation.name)) {
                validTagNames.push(validation.name);
            }
        } else {
            invalidTags.push({ name: tag.name, error: validation.error });
        }
    }

    if (invalidTags.length > 0) {
        throw new ValidationError(
            `Invalid tag names: ${invalidTags.map((t) => `"${t.name}" (${t.error})`).join(', ')}`
        );
    }

    if (validTagNames.length === 0) {
        await project.setTags([]);
        return;
    }

    const existingTags = await projectsRepository.findTagsByNames(
        userId,
        validTagNames
    );
    const existingTagNames = existingTags.map((tag) => tag.name);
    const newTagNames = validTagNames.filter(
        (name) => !existingTagNames.includes(name)
    );

    const createdTags = await Promise.all(
        newTagNames.map((name) => projectsRepository.createTag(name, userId))
    );

    await project.setTags([...existingTags, ...createdTags]);
}

/**
 * Calculate task status counts.
 */
function calculateTaskStatus(tasks) {
    const taskList = tasks || [];
    return {
        total: taskList.length,
        done: taskList.filter((t) => t.status === 2).length,
        in_progress: taskList.filter((t) => t.status === 1).length,
        not_started: taskList.filter((t) => t.status === 0).length,
    };
}

// The project's start as the user's local day and HH:mm (or null).
function startFields(project, timezone) {
    const start = startForResponse(
        project.start_date_at,
        project.start_has_time,
        getSafeTimezone(timezone)
    );
    return { start_date: start.date, start_time: start.time };
}

// Reads start_date (YYYY-MM-DD) and start_time (HH:mm) into the stored
// start_date_at. Changing start_date alone drops the time.
function applyStart(target, data, timezone, storedStart = null) {
    if (data.start_date === undefined && data.start_time === undefined) return;
    const tz = getSafeTimezone(timezone);
    const dateString =
        data.start_date !== undefined
            ? data.start_date || null
            : storedStart && utcToUserDateString(storedStart, tz);
    try {
        const { value, hasTime } = startDateTimeToUTC(
            dateString,
            data.start_time,
            tz
        );
        target.start_date_at = value;
        target.start_has_time = hasTime;
    } catch (error) {
        throw new ValidationError(error.message);
    }
}

class ProjectsService {
    /**
     * Get all projects for a user with filters.
     */
    async getAll(userId, query, userTimezone) {
        const {
            status,
            state,
            active,
            pin_to_sidebar,
            area_id,
            grouped,
            project_uid,
            tags,
        } = query;
        const statusFilter = status || state;
        // area_uid is the Focus scope's spelling of the area filter
        const area = query.area || query.area_uid;

        // Resolve area filter target ID (used after applying per-user overrides)
        let areaFilterId = null;
        if (area && area !== '') {
            const uid = extractUidFromSlug(area);
            if (uid) {
                const areaRecord = await projectsRepository.findAreaByUid(uid);
                if (areaRecord) {
                    areaFilterId = areaRecord.id;
                }
            }
        } else if (area_id && area_id !== '') {
            areaFilterId = parseInt(area_id, 10) || area_id;
        }

        let whereClause = await permissionsService.ownershipOrPermissionWhere(
            'project',
            userId
        );

        // A Focus scope narrows the list to one project and/or projects
        // carrying every given tag. The area part keeps the override-aware
        // in-memory filter below.
        const scope = await scopeService.resolveScope(
            { project_uid, tags },
            userId
        );
        const scopeWhere = await scopeService.projectScopeWhere(scope);
        if (scopeWhere) {
            whereClause = scopeService.withScope(whereClause, scopeWhere);
        }

        if (statusFilter && statusFilter !== 'all') {
            // status is an ENUM column: PostgreSQL rejects unknown labels
            // outright, so validate before they reach the query.
            const statuses = Array.isArray(statusFilter)
                ? statusFilter
                : [statusFilter];
            const invalid = statuses.filter(
                (status) => !PROJECT_STATUSES.includes(status)
            );
            if (invalid.length > 0) {
                throw new ValidationError(
                    `Invalid project status filter: ${invalid.join(', ')}`
                );
            }
            whereClause.status = Array.isArray(statusFilter)
                ? { [Op.in]: statusFilter }
                : statusFilter;
        }

        if (active === 'true') {
            whereClause.status = {
                [Op.in]: ['planned', 'in_progress', 'waiting'],
            };
        } else if (active === 'false') {
            whereClause.status = { [Op.in]: ['not_started', 'done'] };
        }

        if (pin_to_sidebar === 'true') {
            whereClause.pin_to_sidebar = true;
        } else if (pin_to_sidebar === 'false') {
            whereClause.pin_to_sidebar = false;
        }

        // When filtering by area, owned projects can be filtered at the DB level.
        // Shared projects use per-user overrides, so we apply the area filter in-memory
        // after resolving overrides. We omit the DB-level area filter here and handle
        // it below to ensure shared projects' personal area placements are respected.

        const projects =
            await projectsRepository.findAllWithFilters(whereClause);

        const projectUids = projects.map((p) => p.uid).filter(Boolean);
        const shareCountMap =
            await projectsRepository.getShareCounts(projectUids);
        const sharedUids =
            await projectsRepository.getSharedProjectUids(projectUids);

        // Load per-user area overrides (covers shared projects assigned to user's areas)
        const areaOverrides =
            await projectsRepository.getUserProjectAreaOverrides(userId);
        const positions =
            await projectsRepository.getUserProjectPositions(userId);
        // Who may list and change a project's shares: its owner or an
        // instance admin, the same rule the shares API enforces.
        const viewerIsAdmin = await isAdmin(userId);

        const enhancedProjects = projects
            .map((project) => {
                const taskStatus = calculateTaskStatus(project.Tasks);
                const projectJson = project.toJSON();
                const shareCount = shareCountMap[project.uid] || 0;

                const isOwner = project.user_id === userId;

                // Apply per-user area override for shared (non-owned) projects
                if (!isOwner && areaOverrides[project.id] !== undefined) {
                    const override = areaOverrides[project.id];
                    projectJson.area_id = override.area_id;
                    projectJson.Area = override.Area;
                }

                const isActiveStatus =
                    project.status === 'planned' ||
                    project.status === 'in_progress';
                const activeTaskCount =
                    taskStatus.in_progress + taskStatus.not_started;
                const isStalled = isActiveStatus && activeTaskCount === 0;

                return {
                    ...projectJson,
                    tags: sortTags(projectJson.Tags),
                    due_date_at: formatDate(project.due_date_at),
                    ...startFields(project, userTimezone),
                    task_status: taskStatus,
                    completion_percentage:
                        taskStatus.total > 0
                            ? Math.round(
                                  (taskStatus.done / taskStatus.total) * 100
                              )
                            : 0,
                    user_uid: projectJson.User?.uid,
                    share_count: shareCount,
                    is_shared: sharedUids.has(project.uid),
                    can_share: isOwner || viewerIsAdmin,
                    is_stalled: isStalled,
                    sort_position: positions[project.id] ?? null,
                };
            })
            .filter((project) => {
                if (areaFilterId === null) return true;
                return project.area_id == areaFilterId;
            });

        if (grouped === 'true') {
            const groupedProjects = {};
            enhancedProjects.forEach((project) => {
                const areaName = project.Area ? project.Area.name : 'No Area';
                if (!groupedProjects[areaName]) {
                    groupedProjects[areaName] = [];
                }
                groupedProjects[areaName].push(project);
            });
            return groupedProjects;
        }

        return { projects: enhancedProjects };
    }

    /**
     * Save the user's custom order of the Projects page.
     */
    async reorder(userId, projectUids) {
        if (
            !Array.isArray(projectUids) ||
            projectUids.some((uid) => typeof uid !== 'string' || !uid)
        ) {
            throw new ValidationError('project_uids must be a list of UIDs.');
        }
        if (projectUids.length > MAX_REORDER_PROJECTS) {
            throw new ValidationError(
                `Cannot order more than ${MAX_REORDER_PROJECTS} projects.`
            );
        }
        if (new Set(projectUids).size !== projectUids.length) {
            throw new ValidationError('project_uids contains duplicates.');
        }

        const whereClause = await permissionsService.ownershipOrPermissionWhere(
            'project',
            userId
        );
        const projects = projectUids.length
            ? await projectsRepository.findIdsByUids(whereClause, projectUids)
            : [];
        if (projects.length !== projectUids.length) {
            throw new NotFoundError('One or more projects not found.');
        }

        const idByUid = new Map(projects.map((p) => [p.uid, p.id]));
        await projectsRepository.replaceUserProjectOrder(
            userId,
            projectUids.map((uid) => idByUid.get(uid))
        );
        return { project_uids: projectUids };
    }

    /**
     * Get project by UID.
     */
    async getByUid(uid, userTimezone, viewerId = null) {
        const validatedUid = validateUid(uid);
        const project =
            await projectsRepository.findByUidWithIncludes(validatedUid);

        if (!project) {
            throw new NotFoundError('Project not found');
        }

        const safeTimezone = getSafeTimezone(userTimezone);
        const projectJson = project.toJSON();

        // Same blocked flags the task serializer adds, so the "Blocked" badge
        // on the project page comes from the server and survives a reload.
        const blockedCountMap = await getBlockedCountMap(
            (projectJson.Tasks || []).map((task) => task.id)
        );

        const normalizedTasks = projectJson.Tasks
            ? projectJson.Tasks.map((task) => {
                  const blockedByCount = blockedCountMap[task.id] || 0;
                  const normalizedTask = {
                      ...task,
                      blocked_by_count: blockedByCount,
                      is_blocked: blockedByCount > 0,
                      tags: sortTags(task.Tags),
                      subtasks: (task.Subtasks || []).map((subtask) => ({
                          ...subtask,
                          tags: sortTags(subtask.Tags),
                      })),
                      due_date: processDueDateForResponse(
                          task.due_date,
                          safeTimezone
                      ),
                  };
                  const start = startForResponse(
                      task.start_date,
                      task.start_has_time,
                      safeTimezone
                  );
                  normalizedTask.start_date = start.date;
                  normalizedTask.start_time = start.time;
                  normalizedTask.due_time = task.due_has_time
                      ? utcToUserTimeString(task.due_date, safeTimezone)
                      : null;
                  delete normalizedTask.Tags;
                  delete normalizedTask.Subtasks;
                  return normalizedTask;
              })
            : [];

        const normalizedNotes = projectJson.Notes
            ? projectJson.Notes.map((note) => {
                  const normalizedNote = { ...note, tags: sortTags(note.Tags) };
                  delete normalizedNote.Tags;
                  return normalizedNote;
              })
            : [];

        const shareCount = project.uid
            ? await projectsRepository.getShareCount(project.uid)
            : 0;
        const sharedUids = project.uid
            ? await projectsRepository.getSharedProjectUids([project.uid])
            : new Set();

        return {
            ...projectJson,
            tags: sortTags(projectJson.Tags),
            Tasks: normalizedTasks,
            Notes: normalizedNotes,
            due_date_at: formatDate(project.due_date_at),
            ...startFields(project, userTimezone),
            task_links: await getBlockLinks(projectJson.Tasks || []),
            user_id: project.user_id,
            share_count: shareCount,
            is_shared: sharedUids.has(project.uid),
            can_share: viewerId
                ? project.user_id === viewerId || (await isAdmin(viewerId))
                : false,
            // shared with the viewer on its own, so they may leave it
            can_leave:
                viewerId && project.user_id !== viewerId
                    ? (
                          await permissionSources.findLeavableUids(
                              viewerId,
                              'project',
                              [project.uid]
                          )
                      ).has(project.uid)
                    : false,
        };
    }

    /**
     * Check if project exists and return UID (for authorization).
     */
    async getProjectUidIfExists(uidOrSlug) {
        const uid = extractUidFromSlug(uidOrSlug);
        const project = await projectsRepository.findByUid(uid);
        return project ? project.uid : null;
    }

    /**
     * Create a new project.
     */
    async create(userId, data, userTimezone) {
        await entitlements.assertCanCreate(userId, 'project');
        const {
            name,
            description,
            area_id,
            goal_id,
            is_maintenance,
            priority,
            due_date_at,
            image_url,
            color,
            status,
            state,
            visibility,
            tags,
            Tags,
        } = data;

        const validatedName = validateName(name);
        const tagsData = tags || Tags;
        const projectUid = generateUid();
        const areaId = await resolveContainerId(
            userId,
            'area',
            area_id || null
        );
        const goalId = await resolveContainerId(
            userId,
            'goal',
            goal_id || null
        );

        await assertCoverImageAssignable(userId, image_url || null);

        const projectData = {
            uid: projectUid,
            name: validatedName,
            description: description || '',
            area_id: areaId,
            goal_id: goalId,
            is_maintenance: is_maintenance || false,
            pin_to_sidebar: false,
            priority: toPriorityValue(priority),
            due_date_at: due_date_at || null,
            image_url: image_url || null,
            color: color || null,
            status: status || state || 'not_started',
            visibility:
                visibility === undefined
                    ? 'area'
                    : validateVisibility(visibility),
            user_id: userId,
        };
        applyStart(projectData, data, userTimezone);

        const project = await projectsRepository.create(projectData);

        try {
            await updateProjectTags(project, tagsData, userId);
        } catch (tagError) {
            logError(
                'Tag update failed, but project created successfully:',
                tagError.message
            );
        }

        if (projectData.area_id || projectData.goal_id) {
            await syncProjectSharesFromContainer(project.id);
        }

        return {
            ...project.toJSON(),
            uid: projectUid,
            tags: [],
            due_date_at: formatDate(project.due_date_at),
            ...startFields(project, userTimezone),
        };
    }

    /**
     * Update a project.
     */
    async update(userId, uid, data, userTimezone) {
        const validatedUid = validateUid(uid);
        const project = await projectsRepository.findOne({ uid: validatedUid });

        if (!project) {
            throw new NotFoundError('Project not found.');
        }

        const isOwner = project.user_id === userId;

        const {
            name,
            description,
            area_id,
            goal_id,
            is_maintenance,
            pin_to_sidebar,
            priority,
            due_date_at,
            image_url,
            color,
            status,
            state,
            visibility,
            tags,
            Tags,
        } = data;

        const tagsData = tags || Tags;
        const updateData = {};
        const before = {
            area_id: project.area_id,
            goal_id: project.goal_id,
            visibility: project.visibility,
        };
        const nextVisibility = await prepareVisibilityChange(
            project,
            userId,
            visibility
        );
        if (nextVisibility !== undefined)
            updateData.visibility = nextVisibility;

        if (name !== undefined) updateData.name = name;
        if (description !== undefined) updateData.description = description;
        // Keeping the current area or goal is always allowed, so a project
        // whose container is no longer shared with the caller stays editable.
        if (goal_id !== undefined && goal_id != project.goal_id && !isOwner) {
            throw new ForbiddenError(
                'Only the project owner can change its goal.'
            );
        }
        if (goal_id !== undefined)
            updateData.goal_id =
                goal_id == project.goal_id
                    ? project.goal_id
                    : await resolveContainerId(userId, 'goal', goal_id);
        if (is_maintenance !== undefined)
            updateData.is_maintenance = is_maintenance;
        if (pin_to_sidebar !== undefined)
            updateData.pin_to_sidebar = pin_to_sidebar;
        if (priority !== undefined)
            updateData.priority = toPriorityValue(priority);
        if (due_date_at !== undefined)
            updateData.due_date_at = due_date_at === '' ? null : due_date_at;
        applyStart(updateData, data, userTimezone, project.start_date_at);
        if (image_url !== undefined) {
            updateData.image_url = image_url === '' ? null : image_url;
            await assertCoverImageAssignable(
                userId,
                updateData.image_url,
                project
            );
        }
        if (color !== undefined) updateData.color = color === '' ? null : color;
        if (status !== undefined) updateData.status = status;
        else if (state !== undefined) updateData.status = state;

        if (area_id !== undefined) {
            const resolvedAreaId =
                isOwner && area_id == project.area_id
                    ? project.area_id
                    : await resolveContainerId(userId, 'area', area_id);
            if (isOwner) {
                // Owner controls the canonical area for all users
                updateData.area_id = resolvedAreaId;
            } else {
                // Non-owners store their personal area placement without touching the project
                await projectsRepository.upsertUserProjectArea(
                    userId,
                    project.id,
                    resolvedAreaId
                );
            }
        }

        await projectsRepository.update(project, updateData);
        await updateProjectTags(project, tagsData, userId);

        // Only the owner moves the project itself; other people's area
        // choice is their own placement and changes nobody's access.
        await syncContainerShares(project.id, before, {
            area_id: isOwner ? updateData.area_id : undefined,
            goal_id: isOwner ? updateData.goal_id : undefined,
            visibility: updateData.visibility,
        });

        const projectWithAssociations =
            await projectsRepository.findByUidWithTagsAndArea(validatedUid);
        const projectJson = projectWithAssociations.toJSON();

        return {
            ...projectJson,
            tags: sortTags(projectJson.Tags),
            due_date_at: formatDate(projectWithAssociations.due_date_at),
            ...startFields(projectWithAssociations, userTimezone),
        };
    }

    // Marks a project done, optionally finishing its open tasks too.
    async complete(userId, uid, { completeOpenTasks = false } = {}) {
        const validatedUid = validateUid(uid);
        const project = await projectsRepository.findOne({ uid: validatedUid });

        if (!project) {
            throw new NotFoundError('Project not found.');
        }

        let completedTasks = 0;
        if (completeOpenTasks) {
            const openTasks = await projectsRepository.findOpenTasks(
                project.id
            );
            // One by one so task hooks (webhooks, history) still run
            for (const task of openTasks) {
                await task.update({ status: 2, completed_at: new Date() });
            }
            completedTasks = openTasks.length;
        }

        const updated = await this.update(userId, validatedUid, {
            status: 'done',
        });
        return { project: updated, completed_tasks: completedTasks };
    }

    /**
     * Delete a project.
     */
    async delete(userId, uid) {
        const validatedUid = validateUid(uid);
        const project = await projectsRepository.findOne({ uid: validatedUid });

        if (!project) {
            throw new NotFoundError('Project not found.');
        }

        await projectsRepository.deleteWithOrphaning(project, userId);
        return { message: 'Project successfully deleted' };
    }
}

module.exports = new ProjectsService();
module.exports.updateProjectTags = updateProjectTags;
module.exports.validateVisibility = validateVisibility;
module.exports.prepareVisibilityChange = prepareVisibilityChange;
module.exports.syncContainerShares = syncContainerShares;
module.exports.resolveContainerId = resolveContainerId;
