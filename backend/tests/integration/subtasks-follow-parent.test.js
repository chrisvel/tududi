const request = require('supertest');
const app = require('../../app');
const { Area, Goal, Project, Task } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');

// A subtask is a step of its parent, so it lives in the parent's project,
// area and goal, however it was added, and moves when the parent moves
// (#2152).
describe('Subtasks follow their parent', () => {
    let user, agent, area, goal, project, otherProject;

    const placement = async (uid) => {
        const task = await Task.findOne({ where: { uid } });
        return {
            project_id: task.project_id,
            area_id: task.area_id,
            goal_id: task.goal_id,
        };
    };

    beforeEach(async () => {
        user = await createTestUser({
            email: `subtask_place_${Date.now()}@example.com`,
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });

        area = await Area.create({ name: 'Home', user_id: user.id });
        goal = await Goal.create({
            title: 'Fit',
            user_id: user.id,
            area_id: area.id,
        });
        project = await Project.create({ name: 'Move', user_id: user.id });
        otherProject = await Project.create({
            name: 'Paint',
            user_id: user.id,
        });
    });

    it('gives a subtask added from a task row the parent project', async () => {
        const parent = await Task.create({
            name: 'Parent',
            user_id: user.id,
            project_id: project.id,
        });

        const res = await agent
            .post('/api/task')
            .send({ name: 'Step', parent_task_id: parent.id });
        expect(res.status).toBe(201);

        expect(await placement(res.body.uid)).toEqual({
            project_id: project.id,
            area_id: null,
            goal_id: null,
        });
    });

    it('gives subtasks the area and goal of a parent outside any project', async () => {
        const parent = await Task.create({
            name: 'Parent',
            user_id: user.id,
            area_id: area.id,
            goal_id: goal.id,
        });
        const expected = {
            project_id: null,
            area_id: area.id,
            goal_id: goal.id,
        };

        const row = await agent
            .post('/api/task')
            .send({ name: 'Row step', parent_task_id: parent.id });
        expect(await placement(row.body.uid)).toEqual(expected);

        await agent
            .patch(`/api/task/${parent.uid}`)
            .send({ subtasks: [{ name: 'Detail step', isNew: true }] });
        const detail = await Task.findOne({ where: { name: 'Detail step' } });
        expect(await placement(detail.uid)).toEqual(expected);
    });

    it('moves the subtasks when the parent moves', async () => {
        const parent = await Task.create({
            name: 'Parent',
            user_id: user.id,
            project_id: project.id,
        });
        const child = await Task.create({
            name: 'Step',
            user_id: user.id,
            parent_task_id: parent.id,
            project_id: project.id,
        });

        const res = await agent
            .patch(`/api/task/${parent.uid}`)
            .send({ project_id: otherProject.id });
        expect(res.status).toBe(200);

        expect(await placement(child.uid)).toEqual({
            project_id: otherProject.id,
            area_id: null,
            goal_id: null,
        });
    });

    it('leaves the subtasks alone when the parent stays put', async () => {
        const parent = await Task.create({
            name: 'Parent',
            user_id: user.id,
            project_id: project.id,
        });
        const child = await Task.create({
            name: 'Step',
            user_id: user.id,
            parent_task_id: parent.id,
            project_id: project.id,
        });
        const before = (await Task.findByPk(child.id)).updated_at;

        await agent.patch(`/api/task/${parent.uid}`).send({ name: 'Renamed' });

        expect((await Task.findByPk(child.id)).updated_at).toEqual(before);
    });
});
