const request = require('supertest');
const app = require('../../app');
const { Project, Area } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { getConfig } = require('../../config/config');
const rolesService = require('../../services/rolesService');

describe('Creating projects and areas needs the create projects capability', () => {
    let guest, agent;
    const config = getConfig();
    const templatesWere = config.templatesEnabled;

    beforeEach(async () => {
        // The first account is the admin, who cannot be made a guest.
        await createTestUser({ email: `admin_${Date.now()}@example.com` });
        guest = await createTestUser({
            email: `guest_create_${Date.now()}@example.com`,
        });
        await rolesService.setRole(guest.id, 'guest');
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: guest.email, password: 'password123' });
    });

    afterEach(() => {
        config.templatesEnabled = templatesWere;
    });

    it('refuses a guest a project cloned from a template', async () => {
        config.templatesEnabled = true;
        const template = await agent
            .post('/api/template')
            .send({ name: 'Weekly plan' });
        expect(template.status).toBe(201);

        const res = await agent.post(
            `/api/template/${template.body.uid}/clone`
        );
        expect(res.status).toBe(403);
        expect(
            await Project.count({
                where: { user_id: guest.id, is_template: false },
            })
        ).toBe(0);
    });

    it('refuses a guest a starter with areas', async () => {
        const res = await agent.post('/api/onboarding/starter').send({
            key: 'household',
            areas: [{ name: 'Home', goal: null, projects: [], tasks: [] }],
            habits: [],
            note: null,
        });
        expect(res.status).toBe(403);
        expect(await Area.count({ where: { user_id: guest.id } })).toBe(0);
    });
});
