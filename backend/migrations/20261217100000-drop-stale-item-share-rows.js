'use strict';

// Tasks and notes moved out of a shared project or goal kept the
// 'inherited' share rows written when it was shared, so collaborators kept
// access to them, even after the share was revoked. From now on a move
// drops those rows (services/itemShareCleanup.js); this clears the ones
// already left behind. A row stays when its user still holds the project
// (or, for a task with no project, the goal) the item now sits under.

module.exports = {
    async up(queryInterface) {
        const { sequelize } = queryInterface;
        const select = (sql, replacements) =>
            sequelize.query(sql, {
                replacements,
                type: sequelize.QueryTypes.SELECT,
            });

        const items = await select(
            `SELECT DISTINCT resource_type, resource_uid FROM permissions
              WHERE propagation = 'inherited' AND resource_type IN ('task', 'note')
             UNION
             SELECT DISTINCT resource_type, resource_uid FROM group_permissions
              WHERE propagation = 'inherited' AND resource_type IN ('task', 'note')`
        );

        const holdersCache = new Map();
        const holders = async (container) => {
            if (!container) return [];
            const key = `${container.type}:${container.uid}`;
            if (!holdersCache.has(key)) {
                const rows = await select(
                    `SELECT user_id FROM permissions
                      WHERE resource_type = :type AND resource_uid = :uid
                     UNION
                     SELECT user_id FROM group_permissions
                      WHERE resource_type = :type AND resource_uid = :uid`,
                    container
                );
                holdersCache.set(
                    key,
                    rows.map((r) => r.user_id)
                );
            }
            return holdersCache.get(key);
        };

        const projectContainer = async (projectId) => {
            const [project] = await select(
                'SELECT uid FROM projects WHERE id = :id',
                { id: projectId }
            );
            return project ? { type: 'project', uid: project.uid } : null;
        };

        const taskContainer = async (uid) => {
            let [current] = await select(
                `SELECT id, project_id, goal_id, parent_task_id FROM tasks
                  WHERE uid = :uid`,
                { uid }
            );
            const seen = new Set();
            while (current && !current.project_id && current.parent_task_id) {
                if (seen.has(current.id)) break;
                seen.add(current.id);
                [current] = await select(
                    `SELECT id, project_id, goal_id, parent_task_id FROM tasks
                      WHERE id = :id`,
                    { id: current.parent_task_id }
                );
            }
            if (!current) return undefined;
            if (current.project_id) return projectContainer(current.project_id);
            if (current.goal_id) {
                const [goal] = await select(
                    'SELECT uid FROM goals WHERE id = :id',
                    { id: current.goal_id }
                );
                return goal ? { type: 'goal', uid: goal.uid } : null;
            }
            return null;
        };

        const noteContainer = async (uid) => {
            const [note] = await select(
                'SELECT project_id FROM notes WHERE uid = :uid',
                { uid }
            );
            if (!note) return undefined;
            return note.project_id ? projectContainer(note.project_id) : null;
        };

        for (const item of items) {
            const container =
                item.resource_type === 'task'
                    ? await taskContainer(item.resource_uid)
                    : await noteContainer(item.resource_uid);
            // The item itself is gone: leave its rows alone, they grant
            // nothing.
            if (container === undefined) continue;

            const keep = await holders(container);
            for (const table of ['permissions', 'group_permissions']) {
                await sequelize.query(
                    `DELETE FROM ${table}
                      WHERE resource_type = :type AND resource_uid = :uid
                        AND propagation = 'inherited'
                        ${keep.length > 0 ? 'AND user_id NOT IN (:keep)' : ''}`,
                    {
                        replacements: {
                            type: item.resource_type,
                            uid: item.resource_uid,
                            keep,
                        },
                    }
                );
            }
        }
    },

    async down() {
        // The rows granted access nobody should have had; nothing to restore.
    },
};
