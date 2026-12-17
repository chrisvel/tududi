const request = require('supertest');
const app = require('../../app');
const { Permission, Task, Note, sequelize } = require('../../models');
const migration = require('../../migrations/20261217100000-drop-stale-item-share-rows');
const {
    createTestUser,
    acceptAllInvitations,
} = require('../helpers/testUtils');

describe('Tasks and notes moved out of a shared project', () => {
    let owner, collaborator, ownerAgent, collabAgent;
    let shared, privateProject, task, subtask, note;

    const login = async (user) => {
        const agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });
        return agent;
    };

    beforeEach(async () => {
        owner = await createTestUser({
            email: `moved_owner_${Date.now()}@test.com`,
        });
        collaborator = await createTestUser({
            email: `moved_collab_${Date.now()}@test.com`,
        });
        ownerAgent = await login(owner);
        collabAgent = await login(collaborator);

        shared = (await ownerAgent.post('/api/project').send({ name: 'P' }))
            .body;
        privateProject = (
            await ownerAgent.post('/api/project').send({ name: 'Q' })
        ).body;
        task = (
            await ownerAgent
                .post('/api/task')
                .send({ name: 'T', project_id: shared.id })
        ).body;
        subtask = (
            await ownerAgent
                .post('/api/task')
                .send({ name: 'Sub', parent_task_id: task.id })
        ).body;
        note = (
            await ownerAgent.post('/api/note').send({
                title: 'N',
                content: 'private body',
                project_uid: shared.uid,
            })
        ).body;

        await ownerAgent.post('/api/shares').send({
            resource_type: 'project',
            resource_uid: shared.uid,
            target_user_email: collaborator.email,
            access_level: 'rw',
        });
        await acceptAllInvitations(collabAgent);
    });

    it('drops the collaborator once a task and note leave the project', async () => {
        expect((await collabAgent.get(`/api/task/${task.uid}`)).status).toBe(
            200
        );

        await ownerAgent
            .patch(`/api/task/${task.uid}`)
            .send({ project_id: privateProject.id });
        await ownerAgent
            .patch(`/api/note/${note.uid}`)
            .send({ project_uid: privateProject.uid });

        expect((await collabAgent.get(`/api/task/${task.uid}`)).status).toBe(
            403
        );
        expect(
            (await collabAgent.get(`/api/task/${subtask.uid}`)).status
        ).toBe(403);
        expect((await collabAgent.get(`/api/note/${note.uid}`)).status).toBe(
            403
        );
        expect(
            (
                await collabAgent
                    .patch(`/api/task/${task.uid}`)
                    .send({ name: 'edited' })
            ).status
        ).toBe(403);

        expect(
            await Permission.count({
                where: {
                    user_id: collaborator.id,
                    resource_uid: [task.uid, subtask.uid, note.uid],
                },
            })
        ).toBe(0);
    });

    it('keeps access when the item moves to another project the collaborator holds', async () => {
        const alsoShared = (
            await ownerAgent.post('/api/project').send({ name: 'R' })
        ).body;
        await ownerAgent.post('/api/shares').send({
            resource_type: 'project',
            resource_uid: alsoShared.uid,
            target_user_email: collaborator.email,
            access_level: 'rw',
        });
        await acceptAllInvitations(collabAgent);

        await ownerAgent
            .patch(`/api/task/${task.uid}`)
            .send({ project_id: alsoShared.id });

        expect((await collabAgent.get(`/api/task/${task.uid}`)).status).toBe(
            200
        );
        expect(
            (await collabAgent.get(`/api/task/${subtask.uid}`)).status
        ).toBe(200);
    });

    it('drops access to notes a deleted project leaves behind', async () => {
        await ownerAgent.delete(`/api/project/${shared.uid}`);

        expect((await collabAgent.get(`/api/note/${note.uid}`)).status).toBe(
            403
        );
    });

    it('clears rows earlier moves left behind, and keeps rows still backed', async () => {
        // A move made before the fix: no hooks, so the rows stay.
        await Task.update(
            { project_id: privateProject.id },
            { where: { id: [task.id, subtask.id] }, hooks: false }
        );
        await Note.update(
            { project_id: null },
            { where: { id: note.id }, hooks: false }
        );
        const other = (
            await ownerAgent
                .post('/api/task')
                .send({ name: 'Stays', project_id: shared.id })
        ).body;
        await Permission.create({
            user_id: collaborator.id,
            resource_type: 'task',
            resource_uid: other.uid,
            access_level: 'rw',
            propagation: 'inherited',
            granted_by_user_id: owner.id,
            status: 'accepted',
        });

        await migration.up(sequelize.getQueryInterface());

        const left = await Permission.findAll({
            where: { user_id: collaborator.id },
            attributes: ['resource_uid'],
            raw: true,
        });
        const uids = left.map((p) => p.resource_uid).sort();
        expect(uids).toEqual([other.uid, shared.uid].sort());
    });
});
