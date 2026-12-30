const request = require('supertest');
const app = require('../../app');
const { Permission, Project, Task, sequelize } = require('../../models');
const migration = require('../../migrations/20261227100000-drop-foreign-goal-share-rows');
const {
    createTestUser,
    acceptAllInvitations,
} = require('../helpers/testUtils');

const login = async (user) => {
    const agent = request.agent(app);
    await agent
        .post('/api/login')
        .send({ email: user.email, password: 'password123' });
    return agent;
};

const share = (agent, type, uid, email, level = 'rw') =>
    agent.post('/api/shares').send({
        resource_type: type,
        resource_uid: uid,
        target_user_email: email,
        access_level: level,
    });

const revoke = (agent, type, uid, userId) =>
    agent.delete('/api/shares').send({
        resource_type: type,
        resource_uid: uid,
        target_user_id: userId,
    });

describe('Where a collaborator may file the owner’s items', () => {
    let owner, collab, outsider, ownerAgent, collabAgent, outsiderAgent;

    beforeEach(async () => {
        const stamp = Date.now();
        owner = await createTestUser({ email: `pl_owner_${stamp}@test.com` });
        collab = await createTestUser({ email: `pl_collab_${stamp}@test.com` });
        outsider = await createTestUser({
            email: `pl_outsider_${stamp}@test.com`,
        });
        ownerAgent = await login(owner);
        collabAgent = await login(collab);
        outsiderAgent = await login(outsider);
    });

    describe('parent tasks', () => {
        let task, own;

        beforeEach(async () => {
            task = (await ownerAgent.post('/api/task').send({ name: 'T' }))
                .body;
            own = (await collabAgent.post('/api/task').send({ name: 'Mine' }))
                .body;
            await share(ownerAgent, 'task', task.uid, collab.email);
            await acceptAllInvitations(collabAgent);
        });

        it('refuses moving the owner’s task under a task of the collaborator', async () => {
            const res = await collabAgent
                .patch(`/api/task/${task.uid}`)
                .send({ parent_task_id: own.id });
            expect(res.status).toBe(403);
            const stored = await Task.findByPk(task.id);
            expect(stored.parent_task_id).toBeNull();
        });

        it('gives nothing through a parent the task’s owner cannot open', async () => {
            // State an earlier version allowed.
            await Task.update(
                { parent_task_id: own.id },
                { where: { id: task.id }, hooks: false }
            );
            await revoke(ownerAgent, 'task', task.uid, collab.id);

            expect(
                (await collabAgent.get(`/api/task/${task.uid}`)).status
            ).toBe(403);
            expect(
                (
                    await collabAgent
                        .patch(`/api/task/${task.uid}`)
                        .send({ name: 'changed' })
                ).status
            ).toBe(403);
        });

        it('still opens a subtask the collaborator added to the shared task', async () => {
            await collabAgent
                .patch(`/api/task/${task.uid}`)
                .send({ subtasks: [{ name: 'Step', isNew: true }] });
            const step = await Task.findOne({
                where: { parent_task_id: task.id },
            });
            expect(step.user_id).toBe(collab.id);

            expect((await ownerAgent.get(`/api/task/${step.uid}`)).status).toBe(
                200
            );
        });
    });

    describe('projects', () => {
        let shared, theirs, task;

        beforeEach(async () => {
            shared = (await ownerAgent.post('/api/project').send({ name: 'S' }))
                .body;
            theirs = (
                await collabAgent.post('/api/project').send({ name: 'Mine' })
            ).body;
            task = (
                await ownerAgent
                    .post('/api/task')
                    .send({ name: 'T', project_id: shared.id })
            ).body;
            await share(ownerAgent, 'project', shared.uid, collab.email);
            await acceptAllInvitations(collabAgent);
        });

        it('refuses moving the owner’s task into a project of the collaborator', async () => {
            const res = await collabAgent
                .patch(`/api/task/${task.uid}`)
                .send({ project_id: theirs.id });
            expect(res.status).toBe(403);
            expect((await Task.findByPk(task.id)).project_id).toBe(shared.id);
        });

        it('lets the collaborator edit the task in place', async () => {
            const res = await collabAgent
                .patch(`/api/task/${task.uid}`)
                .send({ name: 'renamed', project_id: shared.id });
            expect(res.status).toBe(200);
        });
    });

    describe('goals', () => {
        let shared, task, note, goal;

        beforeEach(async () => {
            shared = (await ownerAgent.post('/api/project').send({ name: 'S' }))
                .body;
            task = (
                await ownerAgent
                    .post('/api/task')
                    .send({ name: 'T', project_id: shared.id })
            ).body;
            note = (
                await ownerAgent.post('/api/note').send({
                    title: 'N',
                    content: 'body',
                    project_uid: shared.uid,
                })
            ).body;
            goal = (
                await collabAgent
                    .post('/api/goals')
                    .send({ title: 'Mine', horizon: 'season' })
            ).body.goal;
            await share(ownerAgent, 'project', shared.uid, collab.email);
            await acceptAllInvitations(collabAgent);
        });

        it('refuses filing the owner’s task under the collaborator’s goal', async () => {
            const res = await collabAgent
                .patch(`/api/task/${task.uid}`)
                .send({ goal_id: goal.id });
            expect(res.status).toBe(403);
        });

        it('refuses changing the goal of the owner’s project', async () => {
            const res = await collabAgent
                .patch(`/api/project/${shared.uid}`)
                .send({ goal_id: goal.id });
            expect(res.status).toBe(403);
            expect((await Project.findByPk(shared.id)).goal_id).toBeNull();
        });

        it('keeps links from earlier versions from sharing the owner’s work', async () => {
            await Task.update(
                { goal_id: goal.id },
                { where: { id: task.id }, hooks: false }
            );
            await Project.update(
                { goal_id: goal.id },
                { where: { id: shared.id }, hooks: false }
            );

            await share(collabAgent, 'goal', goal.uid, outsider.email);
            await acceptAllInvitations(outsiderAgent);
            // The owner saves the project form, which sends both containers.
            await ownerAgent
                .patch(`/api/project/${shared.uid}`)
                .send({ description: 'new', area_id: null, goal_id: goal.id });

            expect(
                (await outsiderAgent.get(`/api/task/${task.uid}`)).status
            ).toBe(403);
            expect(
                (await outsiderAgent.get(`/api/project/${shared.uid}`)).status
            ).toBe(403);
            expect(
                (await outsiderAgent.get(`/api/note/${note.uid}`)).status
            ).toBe(403);
        });

        it('clears rows a goal gave out over someone else’s items', async () => {
            const goalShare = await collabAgent.post('/api/shares').send({
                resource_type: 'goal',
                resource_uid: goal.uid,
                target_user_email: outsider.email,
                access_level: 'rw',
            });
            expect(goalShare.status).toBe(204);
            const [action] = await sequelize.query(
                `SELECT id FROM actions WHERE resource_type = 'goal'
                  AND resource_uid = :uid ORDER BY id DESC LIMIT 1`,
                {
                    replacements: { uid: goal.uid },
                    type: sequelize.QueryTypes.SELECT,
                }
            );
            // Rows an earlier version wrote for the owner's items.
            for (const [type, uid] of [
                ['project', shared.uid],
                ['task', task.uid],
                ['note', note.uid],
            ]) {
                await Permission.create({
                    user_id: outsider.id,
                    resource_type: type,
                    resource_uid: uid,
                    access_level: 'rw',
                    propagation: 'inherited',
                    granted_by_user_id: collab.id,
                    source_action_id: action.id,
                    status: 'accepted',
                });
            }
            const ownTask = (
                await collabAgent
                    .post('/api/task')
                    .send({ name: 'Theirs', goal_id: goal.id })
            ).body;
            await Permission.create({
                user_id: outsider.id,
                resource_type: 'task',
                resource_uid: ownTask.uid,
                access_level: 'rw',
                propagation: 'inherited',
                granted_by_user_id: collab.id,
                source_action_id: action.id,
                status: 'accepted',
            });

            await migration.up(sequelize.getQueryInterface());

            const left = await Permission.findAll({
                where: { user_id: outsider.id },
                attributes: ['resource_uid'],
                raw: true,
            });
            expect(left.map((p) => p.resource_uid).sort()).toEqual(
                [goal.uid, ownTask.uid].sort()
            );
        });
    });

    describe('subtasks moved to another project', () => {
        let shared, privateProject, parent, child;

        beforeEach(async () => {
            shared = (await ownerAgent.post('/api/project').send({ name: 'S' }))
                .body;
            privateProject = (
                await ownerAgent.post('/api/project').send({ name: 'P' })
            ).body;
            parent = (
                await ownerAgent
                    .post('/api/task')
                    .send({ name: 'Parent', project_uid: shared.uid })
            ).body;
            child = (
                await ownerAgent.post('/api/task').send({
                    name: 'Child',
                    project_uid: shared.uid,
                    parent_task_id: parent.id,
                })
            ).body;
            await share(ownerAgent, 'project', shared.uid, collab.email, 'ro');
            await acceptAllInvitations(collabAgent);
        });

        const childUidsSeenBy = async (agent) => {
            const detail = await agent.get(`/api/task/${parent.uid}`);
            const list = await agent.get(`/api/task/${parent.uid}/subtasks`);
            return {
                detail: (detail.body.subtasks || []).map((s) => s.uid),
                list: (list.body || []).map((s) => s.uid),
            };
        };

        it('takes the subtask out from under its parent', async () => {
            const res = await ownerAgent
                .patch(`/api/task/${child.uid}`)
                .send({ project_uid: privateProject.uid });
            expect(res.status).toBe(200);
            const stored = await Task.findByPk(child.id);
            expect(stored.parent_task_id).toBeNull();
            expect(stored.project_id).toBe(privateProject.id);

            expect(await childUidsSeenBy(collabAgent)).toEqual({
                detail: [],
                list: [],
            });
        });

        it('hides a subtask an earlier version left under the parent, then detaches it', async () => {
            // Move it, then put back the parent an earlier version kept.
            await ownerAgent
                .patch(`/api/task/${child.uid}`)
                .send({ project_uid: privateProject.uid });
            await Task.update(
                { parent_task_id: parent.id },
                { where: { id: child.id }, hooks: false }
            );
            expect(
                (await collabAgent.get(`/api/task/${child.uid}`)).status
            ).toBe(403);
            expect(await childUidsSeenBy(collabAgent)).toEqual({
                detail: [],
                list: [],
            });
            expect(await childUidsSeenBy(ownerAgent)).toEqual({
                detail: [child.uid],
                list: [child.uid],
            });

            await migration.up(sequelize.getQueryInterface());

            const stored = await Task.findByPk(child.id);
            expect(stored.parent_task_id).toBeNull();
            expect(stored.project_id).toBe(privateProject.id);
        });
    });
});
