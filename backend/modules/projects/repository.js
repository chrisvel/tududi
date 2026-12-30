'use strict';

const BaseRepository = require('../../shared/database/BaseRepository');
const {
    Project,
    Task,
    Tag,
    Area,
    Goal,
    Note,
    User,
    TaskAttachment,
    UserProjectArea,
    UserProjectOrder,
    sequelize,
} = require('../../models');
const { projectAttachments } = require('../../services/entityAttachments');
const permissionSources = require('../../services/permissionSources');
const { Op } = require('sequelize');
const { localCoverFilename } = require('./coverImage');
const { pruneMovedNotes } = require('../../services/itemShareCleanup');
const {
    deleteFileFromDisk,
    deleteAttachmentFiles,
} = require('../../utils/attachment-utils');
const path = require('path');
const { getConfig } = require('../../config/config');
const { logError } = require('../../services/logService');

const config = getConfig();

class ProjectsRepository extends BaseRepository {
    constructor() {
        super(Project);
    }

    /**
     * Find all projects with filters and includes.
     */
    async findAllWithFilters(whereClause) {
        return this.model.findAll({
            where: whereClause,
            include: [
                {
                    model: Task,
                    required: false,
                    attributes: ['id', 'status'],
                    where: {
                        parent_task_id: null,
                        recurring_parent_id: null,
                    },
                },
                {
                    model: Area,
                    required: false,
                    attributes: ['id', 'uid', 'name', 'color'],
                },
                {
                    model: Goal,
                    as: 'Goal',
                    required: false,
                    attributes: [
                        'id',
                        'uid',
                        'title',
                        'status',
                        'horizon',
                        'target_date',
                        'area_id',
                    ],
                },
                {
                    model: Tag,
                    attributes: ['id', 'name', 'uid', 'color'],
                    through: { attributes: [] },
                },
                {
                    model: User,
                    required: false,
                    attributes: ['uid'],
                },
            ],
            order: [['name', 'ASC']],
        });
    }

    /**
     * Get share counts for multiple projects.
     */
    async getShareCounts(projectUids) {
        if (projectUids.length === 0) return {};

        return permissionSources.countDistinctUsersByResource(
            'project',
            projectUids
        );
    }

    async getSharedProjectUids(projectUids) {
        return permissionSources.findSharedResourceUids('project', projectUids);
    }

    /**
     * Find project by UID (simple).
     */
    async findByUid(uid) {
        return this.model.findOne({
            where: { uid },
            attributes: ['id', 'uid', 'user_id'],
        });
    }

    /**
     * Find project by UID with full includes.
     */
    async findByUidWithIncludes(uid) {
        return this.model.findOne({
            where: { uid },
            include: [
                {
                    model: Task,
                    required: false,
                    where: {
                        parent_task_id: null,
                        recurring_parent_id: null,
                    },
                    include: [
                        {
                            model: Tag,
                            attributes: ['id', 'name', 'uid', 'color'],
                            through: { attributes: [] },
                            required: false,
                        },
                        {
                            model: Task,
                            as: 'Subtasks',
                            include: [
                                {
                                    model: Tag,
                                    attributes: ['id', 'name', 'uid', 'color'],
                                    through: { attributes: [] },
                                    required: false,
                                },
                            ],
                            required: false,
                        },
                    ],
                },
                {
                    model: Note,
                    required: false,
                    attributes: [
                        'id',
                        'uid',
                        'title',
                        'content',
                        'created_at',
                        'updated_at',
                    ],
                    include: [
                        {
                            model: Tag,
                            attributes: ['id', 'name', 'uid', 'color'],
                            through: { attributes: [] },
                        },
                    ],
                },
                {
                    model: Area,
                    required: false,
                    attributes: ['id', 'uid', 'name'],
                },
                {
                    model: Goal,
                    as: 'Goal',
                    required: false,
                    attributes: [
                        'id',
                        'uid',
                        'title',
                        'status',
                        'horizon',
                        'target_date',
                        'area_id',
                    ],
                },
                {
                    model: Tag,
                    attributes: ['id', 'name', 'uid', 'color'],
                    through: { attributes: [] },
                },
            ],
        });
    }

    /**
     * Find project by UID with tags and area.
     */
    async findByUidWithTagsAndArea(uid) {
        return this.model.findOne({
            where: { uid },
            include: [
                {
                    model: Tag,
                    attributes: ['id', 'name', 'uid', 'color'],
                    through: { attributes: [] },
                },
                {
                    model: Area,
                    required: false,
                    attributes: ['id', 'uid', 'name'],
                },
                {
                    model: Goal,
                    as: 'Goal',
                    required: false,
                    attributes: [
                        'id',
                        'uid',
                        'title',
                        'status',
                        'horizon',
                        'target_date',
                        'area_id',
                    ],
                },
            ],
        });
    }

    /**
     * Get share count for a single project.
     */
    async getShareCount(projectUid) {
        const counts = await permissionSources.countDistinctUsersByResource(
            'project',
            [projectUid]
        );
        return counts[projectUid] || 0;
    }

    /**
     * Find area by UID.
     */
    async findAreaByUid(uid) {
        return Area.findOne({
            where: { uid },
            attributes: ['id'],
        });
    }

    /**
     * Delete project with cascade deletion of tasks and cleanup of files.
     * Notes are orphaned (project_id set to null) as they are reference material.
     */
    async deleteWithOrphaning(project, userId) {
        await sequelize.transaction(async (transaction) => {
            try {
                await this.deleteProjectContents(project, userId, transaction);
            } catch (error) {
                logError('Error deleting project:', error);
                throw error;
            }
        });
    }

    // Tasks still open in a project. Recurring patterns are left out: they
    // keep their own schedule and are not one-off work to finish.
    async findOpenTasks(projectId) {
        return Task.findAll({
            where: {
                project_id: projectId,
                status: { [Op.notIn]: [2, 3, 5] },
                recurrence_type: 'none',
            },
        });
    }

    // Removes a project's tasks, attachments and cover image, orphans its
    // notes and finally deletes the project row, inside the given transaction.
    async deleteProjectContents(project, userId, transaction) {
        // Find all tasks belonging to this project (parent tasks only)
        const tasks = await Task.findAll({
            where: {
                project_id: project.id,
                user_id: userId,
                parent_task_id: null, // Only get parent tasks
            },
            include: [
                {
                    model: TaskAttachment,
                    as: 'Attachments',
                    required: false,
                },
                {
                    model: Task,
                    as: 'Subtasks',
                    include: [
                        {
                            model: TaskAttachment,
                            as: 'Attachments',
                            required: false,
                        },
                    ],
                    required: false,
                },
            ],
            transaction,
        });

        // Helper function to delete attachments for a task
        const deleteTaskAttachments = async (task) => {
            if (task.Attachments && task.Attachments.length > 0) {
                await deleteAttachmentFiles(task.Attachments);
                for (const attachment of task.Attachments) {
                    await attachment.destroy({ transaction });
                }
            }
        };

        // Delete attachments for tasks and subtasks
        for (const task of tasks) {
            // Delete parent task attachments
            await deleteTaskAttachments(task);

            // Delete subtask attachments
            if (task.Subtasks && task.Subtasks.length > 0) {
                for (const subtask of task.Subtasks) {
                    await deleteTaskAttachments(subtask);
                }
            }
        }

        await projectAttachments.removeAll(project.id, { transaction });

        // Delete tasks (including subtasks)
        await Task.destroy({
            where: { project_id: project.id, user_id: userId },
            transaction,
        });

        // Orphan notes (they are reference material and may be useful without the project)
        const orphanedNotes = await Note.findAll({
            where: { project_id: project.id, user_id: userId },
            attributes: ['id'],
            transaction,
            raw: true,
        });
        await Note.update(
            { project_id: null },
            {
                where: { project_id: project.id, user_id: userId },
                transaction,
            }
        );
        // Collaborators on the project keep no access to the orphaned notes.
        await pruneMovedNotes(
            orphanedNotes.map((n) => n.id),
            transaction
        );

        // Delete project cover image if it exists
        // Only a plain file in uploads/projects, and only when no other
        // project still uses it as its cover.
        const coverFilename = localCoverFilename(project.image_url);
        if (coverFilename) {
            const othersUsingIt = await Project.count({
                where: {
                    image_url: project.image_url,
                    id: { [Op.ne]: project.id },
                },
                transaction,
            });
            if (othersUsingIt === 0) {
                const imagePath = path.join(
                    config.uploadPath,
                    'projects',
                    coverFilename
                );
                await deleteFileFromDisk(imagePath);
            }
        }

        await UserProjectOrder.destroy({
            where: { project_id: project.id },
            transaction,
        });

        // Delete the project
        await project.destroy({ transaction });
    }

    /**
     * Find existing tags by names for a user.
     */
    async findTagsByNames(userId, tagNames) {
        return Tag.findAll({
            where: { user_id: userId, name: tagNames },
        });
    }

    /**
     * Create a tag.
     */
    async createTag(name, userId) {
        return Tag.create({ name, user_id: userId });
    }

    /**
     * Upsert a per-user area override for a shared project.
     * area_id may be null to remove the project from the user's area.
     */
    async upsertUserProjectArea(userId, projectId, areaId) {
        const [record] = await UserProjectArea.upsert(
            { user_id: userId, project_id: projectId, area_id: areaId },
            { conflictFields: ['user_id', 'project_id'] }
        );
        return record;
    }

    /**
     * Get all per-user area overrides for a given user indexed by project_id.
     */
    async getUserProjectAreaOverrides(userId) {
        const rows = await UserProjectArea.findAll({
            where: { user_id: userId },
            include: [
                {
                    model: Area,
                    as: 'Area',
                    required: false,
                    attributes: ['id', 'uid', 'name', 'color'],
                },
            ],
            raw: false,
        });
        const map = {};
        rows.forEach((row) => {
            map[row.project_id] = {
                area_id: row.area_id,
                Area: row.Area ? row.Area.toJSON() : null,
            };
        });
        return map;
    }

    // Custom order positions of the Projects page for a user, by project_id.
    async getUserProjectPositions(userId) {
        const rows = await UserProjectOrder.findAll({
            where: { user_id: userId },
            attributes: ['project_id', 'position'],
            raw: true,
        });
        const map = {};
        rows.forEach((row) => {
            map[row.project_id] = row.position;
        });
        return map;
    }

    async findIdsByUids(whereClause, uids) {
        return this.model.findAll({
            where: { [Op.and]: [whereClause, { uid: { [Op.in]: uids } }] },
            attributes: ['id', 'uid'],
            raw: true,
        });
    }

    // Replaces the user's whole custom order with projectIds, in that order.
    async replaceUserProjectOrder(userId, projectIds) {
        await sequelize.transaction(async (transaction) => {
            await UserProjectOrder.destroy({
                where: { user_id: userId },
                transaction,
            });
            await UserProjectOrder.bulkCreate(
                projectIds.map((projectId, index) => ({
                    user_id: userId,
                    project_id: projectId,
                    position: index,
                })),
                { transaction }
            );
        });
    }
}

module.exports = new ProjectsRepository();
