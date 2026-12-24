const {
    getAccess,
    getSharedUidsForUser,
    ownershipOrPermissionWhere,
    ACCESS,
} = require('../../../services/permissionsService');
const {
    User,
    Project,
    Task,
    Note,
    Area,
    Goal,
    Person,
    Permission,
    sequelize,
} = require('../../../models');
const bcrypt = require('bcrypt');

describe('permissionsService', () => {
    let owner, otherUser, adminUser;

    beforeEach(async () => {
        await sequelize.query('DELETE FROM permissions');
        await sequelize.query('DELETE FROM roles');
        const hash = await bcrypt.hash('pass', 10);
        // First user created gets admin role automatically via afterCreate hook
        adminUser = await User.create({
            email: 'admin@test.com',
            password_digest: hash,
        });
        owner = await User.create({
            email: 'owner@test.com',
            password_digest: hash,
        });
        otherUser = await User.create({
            email: 'other@test.com',
            password_digest: hash,
        });
    });

    describe('getAccess', () => {
        // --- Projects ---

        it('should return rw for project owner', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const access = await getAccess(owner.id, 'project', project.uid);
            expect(access).toBe('rw');
        });

        it('should return none for non-owner without permission', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const access = await getAccess(
                otherUser.id,
                'project',
                project.uid
            );
            expect(access).toBe('none');
        });

        it('should not grant admins access to other users projects', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const access = await getAccess(
                adminUser.id,
                'project',
                project.uid
            );
            expect(access).toBe('none');
        });

        it('should return none for non-existent project', async () => {
            const access = await getAccess(
                owner.id,
                'project',
                'nonexistent-uid'
            );
            expect(access).toBe('none');
        });

        it('should return shared permission level for project', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const access = await getAccess(
                otherUser.id,
                'project',
                project.uid
            );
            expect(access).toBe('ro');
        });

        // --- Tasks ---

        it('should return rw for task owner', async () => {
            const task = await Task.create({ name: 'T1', user_id: owner.id });
            const access = await getAccess(owner.id, 'task', task.uid);
            expect(access).toBe('rw');
        });

        it('should return none for non-owner task without permission', async () => {
            const task = await Task.create({ name: 'T1', user_id: owner.id });
            const access = await getAccess(otherUser.id, 'task', task.uid);
            expect(access).toBe('none');
        });

        it('should return none for non-existent task', async () => {
            const access = await getAccess(owner.id, 'task', 'no-such-task');
            expect(access).toBe('none');
        });

        it('should inherit task access from parent project permission', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const task = await Task.create({
                name: 'T1',
                user_id: owner.id,
                project_id: project.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const access = await getAccess(otherUser.id, 'task', task.uid);
            expect(access).toBe('rw');
        });

        it('should return shared permission for directly shared task', async () => {
            const task = await Task.create({ name: 'T1', user_id: owner.id });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'task',
                resource_uid: task.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const access = await getAccess(otherUser.id, 'task', task.uid);
            expect(access).toBe('ro');
        });

        it('should inherit subtask access from parent project permission even when the subtask has no project_id (#1425)', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const parentTask = await Task.create({
                name: 'Parent',
                user_id: owner.id,
                project_id: project.id,
            });
            // Subtasks created before the #1425 fix (or through any path that
            // doesn't propagate project_id) have a null project_id.
            const subtask = await Task.create({
                name: 'Sub',
                user_id: owner.id,
                parent_task_id: parentTask.id,
                project_id: null,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });

            const access = await getAccess(otherUser.id, 'task', subtask.uid);
            expect(access).toBe('rw');
        });

        it('should walk multiple levels of parent_task_id to find the project', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const parentTask = await Task.create({
                name: 'Parent',
                user_id: owner.id,
                project_id: project.id,
            });
            const subtask = await Task.create({
                name: 'Sub',
                user_id: owner.id,
                parent_task_id: parentTask.id,
                project_id: null,
            });
            const subSubtask = await Task.create({
                name: 'SubSub',
                user_id: owner.id,
                parent_task_id: subtask.id,
                project_id: null,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });

            const access = await getAccess(
                otherUser.id,
                'task',
                subSubtask.uid
            );
            expect(access).toBe('ro');
        });

        it('should return none for a subtask with no project anywhere in its chain', async () => {
            const parentTask = await Task.create({
                name: 'Parent',
                user_id: owner.id,
            });
            const subtask = await Task.create({
                name: 'Sub',
                user_id: owner.id,
                parent_task_id: parentTask.id,
            });

            const access = await getAccess(otherUser.id, 'task', subtask.uid);
            expect(access).toBe('none');
        });

        // --- Notes ---

        it('should return rw for note owner', async () => {
            const note = await Note.create({ title: 'N1', user_id: owner.id });
            const access = await getAccess(owner.id, 'note', note.uid);
            expect(access).toBe('rw');
        });

        it('should return none for non-owner note without permission', async () => {
            const note = await Note.create({ title: 'N1', user_id: owner.id });
            const access = await getAccess(otherUser.id, 'note', note.uid);
            expect(access).toBe('none');
        });

        it('should inherit note access from parent project permission', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            const note = await Note.create({
                title: 'N1',
                user_id: owner.id,
                project_id: project.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const access = await getAccess(otherUser.id, 'note', note.uid);
            expect(access).toBe('ro');
        });

        // --- Areas & Goals ---

        it('should return rw for area owner and none for a stranger', async () => {
            const area = await Area.create({ name: 'Home', user_id: owner.id });
            expect(await getAccess(owner.id, 'area', area.uid)).toBe('rw');
            expect(await getAccess(otherUser.id, 'area', area.uid)).toBe(
                'none'
            );
        });

        it('should honour an accepted area share', async () => {
            const area = await Area.create({ name: 'Home', user_id: owner.id });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'area',
                resource_uid: area.uid,
                access_level: 'ro',
                propagation: 'direct',
                status: 'accepted',
                granted_by_user_id: owner.id,
            });
            expect(await getAccess(otherUser.id, 'area', area.uid)).toBe('ro');
        });

        it('should return rw for goal owner and none for a stranger', async () => {
            const goal = await Goal.create({
                title: 'Ship it',
                user_id: owner.id,
            });
            expect(await getAccess(owner.id, 'goal', goal.uid)).toBe('rw');
            expect(await getAccess(otherUser.id, 'goal', goal.uid)).toBe(
                'none'
            );
        });

        it('should grant rw to the assignee of a task they do not own', async () => {
            const person = await Person.create({
                user_id: owner.id,
                linked_user_id: otherUser.id,
                name: 'Other Person',
            });
            const task = await Task.create({
                name: 'Assigned task',
                user_id: owner.id,
                assigned_to: person.uid,
            });
            expect(await getAccess(otherUser.id, 'task', task.uid)).toBe('rw');
        });
    });

    describe('getSharedUidsForUser', () => {
        it('should return empty array when no permissions exist', async () => {
            const uids = await getSharedUidsForUser('project', otherUser.id);
            expect(uids).toEqual([]);
        });

        it('should return shared resource uids', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const uids = await getSharedUidsForUser('project', otherUser.id);
            expect(uids).toContain(project.uid);
        });

        it('should deduplicate uids', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            // Create two permissions for the same resource (different propagation)
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'ro',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const uids = await getSharedUidsForUser('project', otherUser.id);
            const uniqueUids = [...new Set(uids)];
            expect(uids.length).toBe(uniqueUids.length);
        });
    });

    describe('ownershipOrPermissionWhere', () => {
        it('should include user_id condition for owned resources', async () => {
            const where = await ownershipOrPermissionWhere('project', owner.id);
            expect(where).toBeDefined();
            // Should contain an Op.or with user_id condition
            const orKey = Object.getOwnPropertySymbols(where)[0];
            expect(orKey).toBeDefined();
            const conditions = where[orKey];
            expect(conditions.some((c) => c.user_id === owner.id)).toBe(true);
        });

        it('should include shared resource uids when permissions exist', async () => {
            const project = await Project.create({
                name: 'Shared',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });

            const where = await ownershipOrPermissionWhere(
                'project',
                otherUser.id
            );
            const orKey = Object.getOwnPropertySymbols(where)[0];
            const conditions = where[orKey];
            // Should have a uid IN condition with the shared project uid
            const uidCondition = conditions.find((c) => c.uid);
            expect(uidCondition).toBeDefined();
        });

        it('should use cache when provided', async () => {
            const cache = new Map();
            const where1 = await ownershipOrPermissionWhere(
                'project',
                owner.id,
                cache
            );
            const where2 = await ownershipOrPermissionWhere(
                'project',
                owner.id,
                cache
            );
            expect(where1).toBe(where2); // same reference from cache
        });

        it('should include tasks from shared projects for task resource type', async () => {
            const project = await Project.create({
                name: 'P1',
                user_id: owner.id,
            });
            await Task.create({
                name: 'T1',
                user_id: owner.id,
                project_id: project.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });

            const where = await ownershipOrPermissionWhere(
                'task',
                otherUser.id
            );
            const orKey = Object.getOwnPropertySymbols(where)[0];
            const conditions = where[orKey];
            // Should have a project_id IN condition
            const projectCondition = conditions.find((c) => c.project_id);
            expect(projectCondition).toBeDefined();
        });

        it("should include tasks other users add to the caller's own projects", async () => {
            const project = await Project.create({
                name: 'Household',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const task = await Task.create({
                name: 'Added by a collaborator',
                user_id: otherUser.id,
                project_id: project.id,
            });

            const where = await ownershipOrPermissionWhere('task', owner.id);
            const visible = await Task.findAll({
                where,
                attributes: ['id'],
                raw: true,
            });
            expect(visible.map((t) => t.id)).toContain(task.id);
        });

        it("should keep a collaborator's task from someone without access to the project", async () => {
            const stranger = await User.create({
                email: 'stranger@test.com',
                password_digest: await bcrypt.hash('pass', 10),
            });
            // Owning a project of their own must not open anyone else's.
            const ownProject = await Project.create({
                name: 'Garden',
                user_id: stranger.id,
            });
            const ownTask = await Task.create({
                name: 'Water the plants',
                user_id: stranger.id,
                project_id: ownProject.id,
            });
            const project = await Project.create({
                name: 'Household',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            await Task.create({
                name: 'Added by a collaborator',
                user_id: otherUser.id,
                project_id: project.id,
            });

            const where = await ownershipOrPermissionWhere('task', stranger.id);
            const visible = await Task.findAll({
                where,
                attributes: ['id'],
                raw: true,
            });
            expect(visible.map((t) => t.id)).toEqual([ownTask.id]);
        });

        it("should include notes other users add to the caller's own projects", async () => {
            const project = await Project.create({
                name: 'Household',
                user_id: owner.id,
            });
            await Permission.create({
                user_id: otherUser.id,
                resource_type: 'project',
                resource_uid: project.uid,
                access_level: 'rw',
                propagation: 'direct',
                granted_by_user_id: owner.id,
            });
            const note = await Note.create({
                title: 'Added by a collaborator',
                content: 'Oat milk, not soy',
                user_id: otherUser.id,
                project_id: project.id,
            });

            const where = await ownershipOrPermissionWhere('note', owner.id);
            const visible = await Note.findAll({
                where,
                attributes: ['id'],
                raw: true,
            });
            expect(visible.map((n) => n.id)).toContain(note.id);
        });

        it('should include tasks assigned to the caller', async () => {
            const person = await Person.create({
                user_id: owner.id,
                linked_user_id: otherUser.id,
                name: 'Other Person',
            });
            const where = await ownershipOrPermissionWhere(
                'task',
                otherUser.id
            );
            const orKey = Object.getOwnPropertySymbols(where)[0];
            const conditions = where[orKey];
            const assignedCondition = conditions.find((c) => c.assigned_to);
            expect(assignedCondition).toBeDefined();
            const inKey = Object.getOwnPropertySymbols(
                assignedCondition.assigned_to
            )[0];
            expect(assignedCondition.assigned_to[inKey]).toContain(person.uid);
        });
    });

    describe('ACCESS constants', () => {
        it('should export expected access levels', () => {
            expect(ACCESS.NONE).toBe('none');
            expect(ACCESS.RO).toBe('ro');
            expect(ACCESS.RW).toBe('rw');
            expect(ACCESS.ADMIN).toBe('admin');
        });
    });
});
