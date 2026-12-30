const request = require('supertest');
const app = require('../../app');
const { Task, Project, Area, Note, Tag, User } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const moment = require('moment-timezone');

describe('Universal Search Routes', () => {
    let user, agent;

    beforeEach(async () => {
        user = await createTestUser({
            email: 'search-test@example.com',
        });

        // Create authenticated agent
        agent = request.agent(app);
        await agent.post('/api/login').send({
            email: 'search-test@example.com',
            password: 'password123',
        });
    });

    describe('GET /api/search', () => {
        describe('Authentication', () => {
            it('should require authentication', async () => {
                const response = await request(app).get('/api/search');
                expect(response.status).toBe(401);
                expect(response.body.error).toBe('Authentication required');
            });
        });

        describe('Basic Search', () => {
            beforeEach(async () => {
                // Create test data
                await Task.create({
                    user_id: user.id,
                    name: 'Buy groceries',
                    note: 'Milk, eggs, bread',
                    priority: 1,
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Call dentist',
                    note: 'Schedule appointment',
                    priority: 2,
                    status: 0,
                });

                await Project.create({
                    user_id: user.id,
                    name: 'Website redesign',
                    description: 'Redesign company website',
                    state: 'active',
                });

                await Note.create({
                    user_id: user.id,
                    title: 'Meeting notes',
                    content: 'Discussed project timeline',
                });
            });

            it('should search across all entity types by default', async () => {
                const response = await agent
                    .get('/api/search')
                    .query({ q: '' });

                expect(response.status).toBe(200);
                expect(response.body.results).toBeDefined();
                expect(response.body.results.length).toBeGreaterThan(0);

                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Task')).toBe(true);
                expect(types.has('Project')).toBe(true);
                expect(types.has('Note')).toBe(true);
            });

            it('should search tasks by name', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'groceries',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks[0].name).toContain('groceries');
            });

            it('should search tasks by note content', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'eggs',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
            });

            it('should search projects by name', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Website',
                });

                expect(response.status).toBe(200);
                const projects = response.body.results.filter(
                    (r) => r.type === 'Project'
                );
                expect(projects.length).toBeGreaterThanOrEqual(1);
                expect(projects[0].name).toContain('Website');
            });

            it('should search notes by title', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Meeting',
                });

                expect(response.status).toBe(200);
                const notes = response.body.results.filter(
                    (r) => r.type === 'Note'
                );
                expect(notes.length).toBeGreaterThanOrEqual(1);
                expect(notes[0].title).toContain('Meeting');
            });

            it('should be case-insensitive', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'GROCERIES',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
            });

            it('should handle empty search query', async () => {
                const response = await agent
                    .get('/api/search')
                    .query({ q: '' });

                expect(response.status).toBe(200);
                expect(response.body.results).toBeDefined();
                expect(Array.isArray(response.body.results)).toBe(true);
            });
        });

        describe('Filter by Entity Type', () => {
            beforeEach(async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Test task',
                    status: 0,
                });

                await Project.create({
                    user_id: user.id,
                    name: 'Test project',
                    state: 'active',
                });

                await Note.create({
                    user_id: user.id,
                    title: 'Test note',
                    content: 'Content',
                });

                await Area.create({
                    user_id: user.id,
                    name: 'Test area',
                });

                await Tag.create({
                    user_id: user.id,
                    name: 'test-tag',
                });
            });

            it('should filter by Task only', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Task')).toBe(true);
                expect(types.has('Project')).toBe(false);
                expect(types.has('Note')).toBe(false);
            });

            it('should filter by multiple types', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Task,Project',
                });

                expect(response.status).toBe(200);
                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Task')).toBe(true);
                expect(types.has('Project')).toBe(true);
                expect(types.has('Note')).toBe(false);
                expect(types.has('Area')).toBe(false);
            });

            it('should filter by Note only', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Note',
                });

                expect(response.status).toBe(200);
                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Note')).toBe(true);
                expect(types.has('Task')).toBe(false);
            });

            it('should filter by Area only', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Area',
                });

                expect(response.status).toBe(200);
                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Area')).toBe(true);
                expect(types.has('Task')).toBe(false);
            });

            it('should filter by Tag only', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'test',
                    filters: 'Tag',
                });

                expect(response.status).toBe(200);
                const types = new Set(response.body.results.map((r) => r.type));
                expect(types.has('Tag')).toBe(true);
                expect(types.has('Task')).toBe(false);
            });
        });

        describe('Filter by Status', () => {
            beforeEach(async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Not started task',
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'In progress task',
                    status: 1,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Done task',
                    status: 2,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Archived task',
                    status: 3,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Cancelled task',
                    status: 5,
                });
            });

            it('should exclude done, archived, and cancelled tasks when status is active', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'active',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toContain('Not started task');
                expect(names).toContain('In progress task');
                expect(names).not.toContain('Done task');
                expect(names).not.toContain('Archived task');
                expect(names).not.toContain('Cancelled task');
            });

            it('should only return done, archived, and cancelled tasks when status is completed', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'completed',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toContain('Done task');
                expect(names).toContain('Archived task');
                expect(names).toContain('Cancelled task');
                expect(names).not.toContain('Not started task');
                expect(names).not.toContain('In progress task');
            });

            it('should return tasks of every status when status is all', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'all',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toContain('Not started task');
                expect(names).toContain('Done task');
                expect(names).toContain('Cancelled task');
            });

            it('should return tasks of every status when status is omitted, for backward compatibility', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toContain('Cancelled task');
            });

            it('should ignore an invalid status value and return tasks of every status', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'bogus',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toContain('Cancelled task');
            });

            it('should not decrease the active total count until a task is deleted, only excludes it once cancelled', async () => {
                const activeResponse = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'active',
                    limit: 20,
                    offset: 0,
                });

                expect(activeResponse.status).toBe(200);
                // Not started + in progress only; done/archived/cancelled excluded
                expect(activeResponse.body.pagination.total).toBe(2);
            });

            it('should only return tasks with the given task_status', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    task_status: 'in_progress',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toEqual(['In progress task']);
            });

            it('should let task_status override a contradicting status filter', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    status: 'active',
                    task_status: 'done',
                    limit: 20,
                    offset: 0,
                });

                expect(response.status).toBe(200);
                const names = response.body.results.map((t) => t.name);
                expect(names).toEqual(['Done task']);
                expect(response.body.pagination.total).toBe(1);
            });

            it('should ignore an invalid task_status value', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    task_status: 'bogus',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((t) => t.name);
                expect(names).toHaveLength(5);
            });
        });

        describe('Filter by Priority', () => {
            beforeEach(async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Low priority task',
                    priority: 0,
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Medium priority task',
                    priority: 1,
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'High priority task',
                    priority: 2,
                    status: 0,
                });

                await Project.create({
                    user_id: user.id,
                    name: 'High priority project',
                    priority: 2,
                });
            });

            it('should filter tasks by low priority', async () => {
                const response = await agent.get('/api/search').query({
                    priority: 'low',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.every((t) => t.priority === 0)).toBe(true);
            });

            it('should filter tasks by medium priority', async () => {
                const response = await agent.get('/api/search').query({
                    priority: 'medium',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.every((t) => t.priority === 1)).toBe(true);
            });

            it('should filter tasks by high priority', async () => {
                const response = await agent.get('/api/search').query({
                    priority: 'high',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.every((t) => t.priority === 2)).toBe(true);
            });

            it('should filter projects by priority', async () => {
                const response = await agent.get('/api/search').query({
                    priority: 'high',
                    filters: 'Project',
                });

                expect(response.status).toBe(200);
                const projects = response.body.results.filter(
                    (r) => r.type === 'Project'
                );
                expect(projects.length).toBeGreaterThanOrEqual(1);
                expect(projects.every((p) => p.priority === 2)).toBe(true);
            });
        });

        describe('Filter by Due Date', () => {
            beforeEach(async () => {
                const now = moment();

                // Task due today
                await Task.create({
                    user_id: user.id,
                    name: 'Task due today',
                    due_date: now.format('YYYY-MM-DD HH:mm:ss'),
                    status: 0,
                });

                // Task due tomorrow
                await Task.create({
                    user_id: user.id,
                    name: 'Task due tomorrow',
                    due_date: now
                        .clone()
                        .add(1, 'day')
                        .format('YYYY-MM-DD HH:mm:ss'),
                    status: 0,
                });

                // Task due next week
                await Task.create({
                    user_id: user.id,
                    name: 'Task due next week',
                    due_date: now
                        .clone()
                        .add(5, 'days')
                        .format('YYYY-MM-DD HH:mm:ss'),
                    status: 0,
                });

                // Task due next month
                await Task.create({
                    user_id: user.id,
                    name: 'Task due next month',
                    due_date: now
                        .clone()
                        .add(20, 'days')
                        .format('YYYY-MM-DD HH:mm:ss'),
                    status: 0,
                });
            });

            it('should filter tasks due today', async () => {
                const response = await agent.get('/api/search').query({
                    due: 'today',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.some((t) => t.name === 'Task due today')).toBe(
                    true
                );
            });

            it('should filter tasks due tomorrow', async () => {
                const response = await agent.get('/api/search').query({
                    due: 'tomorrow',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.some((t) => t.name === 'Task due tomorrow')).toBe(
                    true
                );
            });

            it('should filter tasks due next week', async () => {
                const response = await agent.get('/api/search').query({
                    due: 'next_week',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(2); // Should include today, tomorrow, and next week
            });

            it('should filter tasks due this week the same as next week', async () => {
                const response = await agent.get('/api/search').query({
                    due: 'this_week',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((task) => task.name);
                expect(names).toEqual(
                    expect.arrayContaining([
                        'Task due today',
                        'Task due tomorrow',
                        'Task due next week',
                    ])
                );
                expect(names).not.toContain('Task due next month');
            });

            it('should filter tasks due next month', async () => {
                const response = await agent.get('/api/search').query({
                    due: 'next_month',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(3); // Should include all tasks due within 30 days
            });
        });

        describe('Filter by Tags', () => {
            let workTag, personalTag, urgentTag;

            beforeEach(async () => {
                // Create tags
                workTag = await Tag.create({
                    user_id: user.id,
                    name: 'work',
                });

                personalTag = await Tag.create({
                    user_id: user.id,
                    name: 'personal',
                });

                urgentTag = await Tag.create({
                    user_id: user.id,
                    name: 'urgent',
                });

                // Create tasks with tags
                const task1 = await Task.create({
                    user_id: user.id,
                    name: 'Work task',
                    status: 0,
                });
                await task1.addTag(workTag);

                const task2 = await Task.create({
                    user_id: user.id,
                    name: 'Personal task',
                    status: 0,
                });
                await task2.addTag(personalTag);

                const task3 = await Task.create({
                    user_id: user.id,
                    name: 'Urgent work task',
                    status: 0,
                });
                await task3.addTag(workTag);
                await task3.addTag(urgentTag);

                // Create project with tag
                const project1 = await Project.create({
                    user_id: user.id,
                    name: 'Work project',
                    state: 'active',
                });
                await project1.addTag(workTag);

                // Create note with tag
                const note1 = await Note.create({
                    user_id: user.id,
                    title: 'Personal note',
                    content: 'Some content',
                });
                await note1.addTag(personalTag);
            });

            it('should filter by single tag', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBe(2); // Work task and Urgent work task
            });

            it('should filter by multiple tags using AND semantics', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work,urgent',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                // Only tasks that have BOTH work AND urgent should be returned
                expect(tasks.length).toBe(1);
                expect(tasks[0].name).toBe('Urgent work task');
            });

            it('should exclude tasks that only have some of the requested tags', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work,personal',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                // No task in the fixture has both work AND personal
                expect(tasks.length).toBe(0);
            });

            it('should filter projects by tag', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work',
                    filters: 'Project',
                });

                expect(response.status).toBe(200);
                const projects = response.body.results.filter(
                    (r) => r.type === 'Project'
                );
                expect(projects.length).toBe(1);
                expect(projects[0].name).toBe('Work project');
            });

            it('should filter notes by tag', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'personal',
                    filters: 'Note',
                });

                expect(response.status).toBe(200);
                const notes = response.body.results.filter(
                    (r) => r.type === 'Note'
                );
                expect(notes.length).toBe(1);
                expect(notes[0].title).toBe('Personal note');
            });

            it('should filter projects by multiple tags using AND semantics', async () => {
                const soloProject = await Project.create({
                    user_id: user.id,
                    name: 'Personal only project',
                    state: 'active',
                });
                await soloProject.addTag(personalTag);

                const bothProject = await Project.create({
                    user_id: user.id,
                    name: 'Work and personal project',
                    state: 'active',
                });
                await bothProject.addTag(workTag);
                await bothProject.addTag(personalTag);

                const response = await agent.get('/api/search').query({
                    tags: 'work,personal',
                    filters: 'Project',
                });

                expect(response.status).toBe(200);
                const projects = response.body.results.filter(
                    (r) => r.type === 'Project'
                );
                expect(projects.length).toBe(1);
                expect(projects[0].name).toBe('Work and personal project');
            });

            it('should filter notes by multiple tags using AND semantics', async () => {
                const soloNote = await Note.create({
                    user_id: user.id,
                    title: 'Urgent only note',
                    content: 'Content',
                });
                await soloNote.addTag(urgentTag);

                const bothNote = await Note.create({
                    user_id: user.id,
                    title: 'Personal and urgent note',
                    content: 'Content',
                });
                await bothNote.addTag(personalTag);
                await bothNote.addTag(urgentTag);

                const response = await agent.get('/api/search').query({
                    tags: 'personal,urgent',
                    filters: 'Note',
                });

                expect(response.status).toBe(200);
                const notes = response.body.results.filter(
                    (r) => r.type === 'Note'
                );
                expect(notes.length).toBe(1);
                expect(notes[0].title).toBe('Personal and urgent note');
            });

            it('should return empty results for non-existent tag', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'nonexistent',
                });

                expect(response.status).toBe(200);
                expect(response.body.results).toEqual([]);
            });

            it('should restrict Tag results to the requested tags, not every tag in the account', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work',
                    filters: 'Tag',
                });

                expect(response.status).toBe(200);
                const tags = response.body.results.filter(
                    (r) => r.type === 'Tag'
                );
                expect(tags.length).toBe(1);
                expect(tags[0].name).toBe('work');
            });

            it('should restrict Tag results to all requested tags when multiple are given', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work,personal',
                    filters: 'Tag',
                });

                expect(response.status).toBe(200);
                const tagNames = response.body.results
                    .filter((r) => r.type === 'Tag')
                    .map((r) => r.name)
                    .sort();
                expect(tagNames).toEqual(['personal', 'work']);
            });

            it('should count only the requested tags in pagination.total when filtering Tag by tags', async () => {
                const response = await agent.get('/api/search').query({
                    tags: 'work',
                    filters: 'Tag',
                    limit: 20,
                    offset: 0,
                });

                expect(response.status).toBe(200);
                expect(response.body.pagination.total).toBe(1);
            });
        });

        describe('Combined Filters', () => {
            beforeEach(async () => {
                const now = moment();
                const workTag = await Tag.create({
                    user_id: user.id,
                    name: 'work',
                });

                // High priority work task due today with tag
                const task1 = await Task.create({
                    user_id: user.id,
                    name: 'Important work meeting',
                    priority: 2,
                    due_date: now.format('YYYY-MM-DD HH:mm:ss'),
                    status: 0,
                });
                await task1.addTag(workTag);

                // Low priority personal task
                await Task.create({
                    user_id: user.id,
                    name: 'Personal errand',
                    priority: 0,
                    status: 0,
                });

                // Medium priority work task (no due date)
                const task3 = await Task.create({
                    user_id: user.id,
                    name: 'Work review',
                    priority: 1,
                    status: 0,
                });
                await task3.addTag(workTag);
            });

            it('should combine search query and priority filter', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'work',
                    priority: 'high',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks.every((t) => t.priority === 2)).toBe(true);
            });

            it('should combine priority, due date, and tag filters', async () => {
                const response = await agent.get('/api/search').query({
                    priority: 'high',
                    due: 'today',
                    tags: 'work',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBeGreaterThanOrEqual(1);
                expect(tasks[0].name).toBe('Important work meeting');
            });

            it('should combine all filters with search query', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'meeting',
                    priority: 'high',
                    due: 'today',
                    tags: 'work',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBe(1);
                expect(tasks[0].name).toBe('Important work meeting');
            });
        });

        describe('Extras Filters', () => {
            beforeEach(async () => {
                const project = await Project.create({
                    user_id: user.id,
                    name: 'Extras Project',
                    state: 'active',
                });

                const workTag = await Tag.create({
                    user_id: user.id,
                    name: 'extras-tag',
                });

                const recurringTemplate = await Task.create({
                    user_id: user.id,
                    name: 'Recurring Template',
                    recurrence_type: 'weekly',
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Recurring Instance',
                    recurring_parent_id: recurringTemplate.id,
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Regular Task',
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Overdue Task',
                    due_date: moment().subtract(2, 'days').toDate(),
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Completed Overdue Task',
                    due_date: moment().subtract(3, 'days').toDate(),
                    completed_at: new Date(),
                    status: 3,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Content Task',
                    note: 'Detailed context lives here',
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'Deferred Task',
                    defer_until: moment().add(2, 'days').toDate(),
                    status: 0,
                });

                const taggedTask = await Task.create({
                    user_id: user.id,
                    name: 'Tagged Task',
                    status: 0,
                });
                await taggedTask.addTag(workTag);

                await Task.create({
                    user_id: user.id,
                    name: 'Project Task',
                    project_id: project.id,
                    status: 0,
                });
            });

            const getTaskNames = (response) =>
                response.body.results
                    .filter((r) => r.type === 'Task')
                    .map((task) => task.original_name || task.name);

            it('should include recurring tasks in default search with their original names', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Recurring',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Recurring Template');
                expect(names).toContain('Recurring Instance');

                // Verify template shows original name, not recurrence type label
                const template = response.body.results.find(
                    (r) =>
                        r.type === 'Task' &&
                        r.recurrence_type === 'weekly' &&
                        !r.recurring_parent_id
                );
                expect(template).toBeDefined();
                expect(template.name).toBe('Recurring Template');
            });

            it('should return only recurring tasks when extras contains recurring', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'recurring',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toEqual(
                    expect.arrayContaining([
                        'Recurring Template',
                        'Recurring Instance',
                    ])
                );
                expect(names).not.toContain('Regular Task');
            });

            it('should return overdue tasks and exclude completed ones', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'overdue',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Overdue Task');
                expect(names).not.toContain('Completed Overdue Task');
            });

            it('should return tasks that have content', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'has_content',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Content Task');
                expect(names).not.toContain('Regular Task');
            });

            it('should return deferred tasks', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'deferred',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Deferred Task');
                expect(names).not.toContain('Regular Task');
            });

            it('should return tasks with tags', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'has_tags',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Tagged Task');
                expect(names).not.toContain('Regular Task');
            });

            it('should return tasks assigned to projects', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'assigned_to_project',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Project Task');
                expect(names).not.toContain('Regular Task');
            });

            it('should return only non-recurring tasks when extras include not_recurring', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'not_recurring',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Recurring Template');
                expect(names).not.toContain('Recurring Instance');
            });

            it('should return only tasks without a note when extras include no_content', async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Blank Note Task',
                    note: '   ',
                    status: 0,
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_content',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).toContain('Blank Note Task');
                expect(names).not.toContain('Content Task');
            });

            it('should return only tasks that are not deferred when extras include not_deferred', async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Past Defer Task',
                    defer_until: moment().subtract(1, 'day').toDate(),
                    status: 0,
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'not_deferred',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).toContain('Past Defer Task');
                expect(names).not.toContain('Deferred Task');
            });

            it('should return only tasks without a project when extras include no_project', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_project',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Project Task');
            });

            it('should return only tasks without tags when extras include no_tags', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_tags',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Tagged Task');
            });

            it('should return only tasks without an area when extras include no_area', async () => {
                const area = await Area.create({
                    user_id: user.id,
                    name: 'Home',
                });
                await Task.create({
                    user_id: user.id,
                    name: 'Area Task',
                    area_id: area.id,
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_area',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Area Task');
            });

            it('should combine no_project with no_area to find unfiled tasks', async () => {
                const area = await Area.create({
                    user_id: user.id,
                    name: 'Home',
                });
                await Task.create({
                    user_id: user.id,
                    name: 'Area Task',
                    area_id: area.id,
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_project,no_area',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Project Task');
                expect(names).not.toContain('Area Task');
            });

            it('should return only tasks without a due date when extras include no_due_date', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    extras: 'no_due_date',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Regular Task');
                expect(names).not.toContain('Overdue Task');
            });

            it('should combine a task status with no_due_date for a backlog of unscheduled tasks', async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Unscheduled Not Started',
                    status: Task.STATUS.NOT_STARTED,
                });
                await Task.create({
                    user_id: user.id,
                    name: 'Unscheduled In Progress',
                    status: Task.STATUS.IN_PROGRESS,
                });
                await Task.create({
                    user_id: user.id,
                    name: 'Scheduled Not Started',
                    status: Task.STATUS.NOT_STARTED,
                    due_date: new Date(Date.now() + 86400000),
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                    task_status: 'not_started',
                    extras: 'no_due_date',
                });

                expect(response.status).toBe(200);
                const names = getTaskNames(response);
                expect(names).toContain('Unscheduled Not Started');
                expect(names).not.toContain('Unscheduled In Progress');
                expect(names).not.toContain('Scheduled Not Started');
            });

            it('should return only projects without tags when extras include no_tags', async () => {
                const taggedProject = await Project.create({
                    user_id: user.id,
                    name: 'Untagged Check Tagged Project',
                    state: 'active',
                });
                const plainProject = await Project.create({
                    user_id: user.id,
                    name: 'Untagged Check Plain Project',
                    state: 'active',
                });
                const projectTag = await Tag.create({
                    user_id: user.id,
                    name: 'no-tags-project-tag',
                });
                await taggedProject.addTag(projectTag);

                const response = await agent.get('/api/search').query({
                    filters: 'Project',
                    extras: 'no_tags',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Project')
                    .map((p) => p.name);
                expect(names).toContain(plainProject.name);
                expect(names).not.toContain(taggedProject.name);
            });

            it('should return only projects without a due date when extras include no_due_date', async () => {
                const datedProject = await Project.create({
                    user_id: user.id,
                    name: 'Dated Check Project',
                    state: 'active',
                    due_date_at: moment().add(3, 'days').toDate(),
                });
                const undatedProject = await Project.create({
                    user_id: user.id,
                    name: 'Undated Check Project',
                    state: 'active',
                });

                const response = await agent.get('/api/search').query({
                    filters: 'Project',
                    extras: 'no_due_date',
                });

                expect(response.status).toBe(200);
                const names = response.body.results
                    .filter((r) => r.type === 'Project')
                    .map((p) => p.name);
                expect(names).toContain(undatedProject.name);
                expect(names).not.toContain(datedProject.name);
            });

            it('should return only projects that have tags when extras include has_tags', async () => {
                const taggedProject = await Project.create({
                    user_id: user.id,
                    name: 'Tagged Project',
                    state: 'active',
                });
                const plainProject = await Project.create({
                    user_id: user.id,
                    name: 'Plain Project',
                    state: 'active',
                });
                const projectTag = await Tag.create({
                    user_id: user.id,
                    name: 'project-tag',
                });
                await taggedProject.addTag(projectTag);

                const response = await agent.get('/api/search').query({
                    filters: 'Project',
                    extras: 'has_tags',
                });

                expect(response.status).toBe(200);
                const projectResults = response.body.results.filter(
                    (r) => r.type === 'Project'
                );
                const projectNames = projectResults.map((p) => p.name);
                expect(projectNames).toContain('Tagged Project');
                expect(projectNames).not.toContain('Plain Project');
            });
        });

        describe('User Isolation', () => {
            let otherUser, otherAgent;

            beforeEach(async () => {
                // Create another user
                otherUser = await createTestUser({
                    email: 'other-user@example.com',
                });

                otherAgent = request.agent(app);
                await otherAgent.post('/api/login').send({
                    email: 'other-user@example.com',
                    password: 'password123',
                });

                // Create data for first user
                await Task.create({
                    user_id: user.id,
                    name: 'User 1 task',
                    status: 0,
                });

                // Create data for second user
                await Task.create({
                    user_id: otherUser.id,
                    name: 'User 2 task',
                    status: 0,
                });
            });

            it('should only return results for authenticated user', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'task',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBe(1);
                expect(tasks[0].name).toBe('User 1 task');
            });

            it('should not return other users data', async () => {
                const response = await otherAgent.get('/api/search').query({
                    q: 'task',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const tasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks.length).toBe(1);
                expect(tasks[0].name).toBe('User 2 task');
            });
        });

        describe('Result Format', () => {
            beforeEach(async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Test task',
                    note: 'Task description',
                    priority: 1,
                    status: 0,
                });

                await Project.create({
                    user_id: user.id,
                    name: 'Test project',
                    description: 'Project description',
                    priority: 1,
                });

                await Note.create({
                    user_id: user.id,
                    title: 'Test note',
                    content: 'Note content goes here',
                });
            });

            it('should return task with correct structure', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const task = response.body.results.find(
                    (r) => r.type === 'Task'
                );
                expect(task).toBeDefined();
                expect(task.type).toBe('Task');
                expect(task.id).toBeDefined();
                expect(task.uid).toBeDefined();
                expect(task.name).toBe('Test task');
                expect(task.description).toBe('Task description');
                expect(task.priority).toBe(1);
                expect(task.status).toBe(0);
            });

            it('should return project with correct structure', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Project',
                });

                expect(response.status).toBe(200);
                const project = response.body.results.find(
                    (r) => r.type === 'Project'
                );
                expect(project).toBeDefined();
                expect(project.type).toBe('Project');
                expect(project.id).toBeDefined();
                expect(project.uid).toBeDefined();
                expect(project.name).toBe('Test project');
                expect(project.description).toBe('Project description');
                expect(project.priority).toBe(1);
                expect(project.status).toBe('not_started');
            });

            it('should return note with correct structure', async () => {
                const response = await agent.get('/api/search').query({
                    q: 'Test',
                    filters: 'Note',
                });

                expect(response.status).toBe(200);
                const note = response.body.results.find(
                    (r) => r.type === 'Note'
                );
                expect(note).toBeDefined();
                expect(note.type).toBe('Note');
                expect(note.id).toBeDefined();
                expect(note.uid).toBeDefined();
                expect(note.name).toBe('Test note');
                expect(note.title).toBe('Test note');
                expect(note.description).toBe('Note content goes here');
            });
        });

        describe('Edge Cases', () => {
            it('should handle special characters in search query', async () => {
                await Task.create({
                    user_id: user.id,
                    name: 'Task with special chars: @#$%',
                    status: 0,
                });

                const response = await agent.get('/api/search').query({
                    q: '@#$',
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                // Should not error, even if results might be empty
                expect(response.body.results).toBeDefined();
            });

            it('should handle very long search queries', async () => {
                const longQuery = 'a'.repeat(1000);
                const response = await agent.get('/api/search').query({
                    q: longQuery,
                });

                expect(response.status).toBe(200);
                expect(response.body.results).toBeDefined();
            });

            it('should handle invalid filter types gracefully', async () => {
                const response = await agent.get('/api/search').query({
                    filters: 'InvalidType',
                });

                expect(response.status).toBe(200);
                expect(response.body.results).toEqual([]);
            });

            it('should respect limit of 20 results per type', async () => {
                // Create 25 tasks
                const tasks = Array.from({ length: 25 }, (_, i) =>
                    Task.create({
                        user_id: user.id,
                        name: `Task ${i + 1}`,
                        status: 0,
                    })
                );
                await Promise.all(tasks);

                const response = await agent.get('/api/search').query({
                    filters: 'Task',
                });

                expect(response.status).toBe(200);
                const returnedTasks = response.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(returnedTasks.length).toBeLessThanOrEqual(20);
            });

            it('should perform case-insensitive search for ASCII characters', async () => {
                // Create test data with mixed case ASCII
                await Task.create({
                    user_id: user.id,
                    name: 'Important Meeting',
                    note: 'Discussion about Project',
                    status: 0,
                });

                await Project.create({
                    user_id: user.id,
                    name: 'Website Redesign',
                    description: 'Complete overhaul of company site',
                    state: 'active',
                });

                // Test lowercase search finds uppercase ASCII
                const response1 = await agent.get('/api/search').query({
                    q: 'important',
                    filters: 'Task',
                });
                expect(response1.status).toBe(200);
                const tasks1 = response1.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks1.length).toBeGreaterThanOrEqual(1);
                expect(tasks1.some((t) => t.name.includes('Important'))).toBe(
                    true
                );

                // Test uppercase search finds mixed case ASCII
                const response2 = await agent.get('/api/search').query({
                    q: 'MEETING',
                    filters: 'Task',
                });
                expect(response2.status).toBe(200);
                const tasks2 = response2.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks2.length).toBeGreaterThanOrEqual(1);
                expect(
                    tasks2.some((t) => t.name.toLowerCase().includes('meeting'))
                ).toBe(true);

                // Test search in note content (case-insensitive)
                const response3 = await agent.get('/api/search').query({
                    q: 'project',
                    filters: 'Task',
                });
                expect(response3.status).toBe(200);
                const tasks3 = response3.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks3.length).toBeGreaterThanOrEqual(1);

                // Test project search (case-insensitive)
                const response4 = await agent.get('/api/search').query({
                    q: 'website',
                    filters: 'Project',
                });
                expect(response4.status).toBe(200);
                const projects = response4.body.results.filter(
                    (r) => r.type === 'Project'
                );
                expect(projects.length).toBeGreaterThanOrEqual(1);
                expect(projects.some((p) => p.name.includes('Website'))).toBe(
                    true
                );
            });

            it('should search Cyrillic text case-insensitively', async () => {
                // The query is lowercased in JavaScript and PostgreSQL's
                // LOWER() is Unicode-aware, so Cyrillic matches in any case.

                // Create test data with Cyrillic text (all lowercase to match search query)
                await Task.create({
                    user_id: user.id,
                    name: 'тест русский',
                    note: 'заметка по-русски',
                    status: 0,
                });

                await Task.create({
                    user_id: user.id,
                    name: 'завдання українське',
                    note: 'нотатка українською',
                    status: 0,
                });

                // Lowercase search DOES work when database text is also lowercase
                const response1 = await agent.get('/api/search').query({
                    q: 'тест',
                    filters: 'Task',
                });
                expect(response1.status).toBe(200);
                const tasks1 = response1.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks1.length).toBeGreaterThanOrEqual(1);
                expect(tasks1.some((t) => t.name.includes('тест'))).toBe(true);

                // Ukrainian lowercase search works
                const response2 = await agent.get('/api/search').query({
                    q: 'завдання',
                    filters: 'Task',
                });
                expect(response2.status).toBe(200);
                const tasks2 = response2.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks2.length).toBeGreaterThanOrEqual(1);
                expect(tasks2.some((t) => t.name.includes('завдання'))).toBe(
                    true
                );

                // Search in note content works
                const response3 = await agent.get('/api/search').query({
                    q: 'заметка',
                    filters: 'Task',
                });
                expect(response3.status).toBe(200);
                const tasks3 = response3.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks3.length).toBeGreaterThanOrEqual(1);
                expect(
                    tasks3.some((t) => t.description?.includes('заметка'))
                ).toBe(true);

                // Now test the limitation: Create uppercase Cyrillic task
                await Task.create({
                    user_id: user.id,
                    name: 'ТЕСТ UPPERCASE',
                    note: 'UPPERCASE заметка',
                    status: 0,
                });

                // Lowercase search finds uppercase Cyrillic too.
                const response4 = await agent.get('/api/search').query({
                    q: 'тест uppercase',
                    filters: 'Task',
                });
                expect(response4.status).toBe(200);
                const tasks4 = response4.body.results.filter(
                    (r) => r.type === 'Task'
                );
                expect(tasks4.some((t) => t.name.includes('UPPERCASE'))).toBe(
                    true
                );
            });
        });
    });

    describe('Pagination', () => {
        it('should paginate search results with limit and offset', async () => {
            // Create 25 tasks to test pagination (more than default limit of 20)
            const tasks = [];
            for (let i = 1; i <= 25; i++) {
                tasks.push(
                    await Task.create({
                        user_id: user.id,
                        name: `Paginated Task ${i}`,
                        note: 'Test pagination',
                        status: 0,
                    })
                );
            }

            // First page: get first 10 results
            const response1 = await agent.get('/api/search').query({
                filters: 'Task',
                limit: 10,
                offset: 0,
            });

            expect(response1.status).toBe(200);
            expect(response1.body.results).toBeDefined();
            expect(response1.body.pagination).toBeDefined();
            expect(response1.body.pagination.total).toBeGreaterThanOrEqual(25);
            expect(response1.body.pagination.limit).toBe(10);
            expect(response1.body.pagination.offset).toBe(0);
            expect(response1.body.results.length).toBe(10);
            expect(response1.body.pagination.hasMore).toBe(true);

            // Second page: get next 10 results
            const response2 = await agent.get('/api/search').query({
                filters: 'Task',
                limit: 10,
                offset: 10,
            });

            expect(response2.status).toBe(200);
            expect(response2.body.pagination.offset).toBe(10);
            expect(response2.body.results.length).toBe(10);
            expect(response2.body.pagination.hasMore).toBe(true);

            // Third page: get remaining results
            const response3 = await agent.get('/api/search').query({
                filters: 'Task',
                limit: 10,
                offset: 20,
            });

            expect(response3.status).toBe(200);
            expect(response3.body.pagination.offset).toBe(20);
            expect(response3.body.results.length).toBeGreaterThanOrEqual(5);
        });

        it('should support pagination with tag filters', async () => {
            // Create a tag
            const tag = await Tag.create({
                user_id: user.id,
                name: 'pagination-test',
            });

            // Create 30 tasks with the tag
            for (let i = 1; i <= 30; i++) {
                const task = await Task.create({
                    user_id: user.id,
                    name: `Tagged Task ${i}`,
                    status: 0,
                });
                // Associate task with tag using Sequelize association
                await task.addTag(tag);
            }

            // Get first page
            const response1 = await agent.get('/api/search').query({
                filters: 'Task',
                tags: 'pagination-test',
                limit: 15,
                offset: 0,
            });

            expect(response1.status).toBe(200);
            expect(response1.body.pagination).toBeDefined();
            expect(response1.body.pagination.total).toBe(30);
            expect(response1.body.results.length).toBe(15);
            expect(response1.body.pagination.hasMore).toBe(true);

            // Get second page
            const response2 = await agent.get('/api/search').query({
                filters: 'Task',
                tags: 'pagination-test',
                limit: 15,
                offset: 15,
            });

            expect(response2.status).toBe(200);
            expect(response2.body.results.length).toBe(15);
            expect(response2.body.pagination.hasMore).toBe(false);
        });

        it('should maintain backward compatibility without pagination params', async () => {
            // Create 5 tasks
            for (let i = 1; i <= 5; i++) {
                await Task.create({
                    user_id: user.id,
                    name: `Task ${i}`,
                    status: 0,
                });
            }

            // Request without pagination params
            const response = await agent.get('/api/search').query({
                filters: 'Task',
            });

            expect(response.status).toBe(200);
            expect(response.body.results).toBeDefined();
            // Should NOT include pagination metadata when no params provided
            expect(response.body.pagination).toBeUndefined();
            expect(response.body.results.length).toBeGreaterThanOrEqual(5);
        });

        it('should handle offset beyond total results', async () => {
            // Create 10 tasks
            for (let i = 1; i <= 10; i++) {
                await Task.create({
                    user_id: user.id,
                    name: `Task ${i}`,
                    status: 0,
                });
            }

            // Request with offset beyond available results
            const response = await agent.get('/api/search').query({
                filters: 'Task',
                limit: 10,
                offset: 100,
            });

            expect(response.status).toBe(200);
            expect(response.body.pagination).toBeDefined();
            expect(response.body.pagination.total).toBeGreaterThanOrEqual(10);
            expect(response.body.results.length).toBe(0);
            expect(response.body.pagination.hasMore).toBe(false);
        });

        it('should use default limit of 20 when limit param is provided without value', async () => {
            // Create 25 tasks
            for (let i = 1; i <= 25; i++) {
                await Task.create({
                    user_id: user.id,
                    name: `Task ${i}`,
                    status: 0,
                });
            }

            // Request with limit param but no value (or invalid value)
            const response = await agent.get('/api/search').query({
                filters: 'Task',
                limit: '',
            });

            expect(response.status).toBe(200);
            expect(response.body.pagination).toBeDefined();
            expect(response.body.pagination.limit).toBe(20);
            expect(response.body.results.length).toBe(20);
        });
    });
});
