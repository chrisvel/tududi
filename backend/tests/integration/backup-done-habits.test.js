const { Task } = require('../../models');
const { importUserData } = require('../../services/userDataTransfer');
const { createTestUser } = require('../helpers/testUtils');
const migration = require('../../migrations/20261210100000-reopen-done-habits');

// Before 1.10 a check-in marked a habit done, so a backup from then brought
// habits back closed and All tasks only listed some of them (#2088).
describe('habits marked done', () => {
    it('come back open when a backup is restored', async () => {
        const user = await createTestUser({ email: 'done-habits@example.com' });
        const backup = {
            version: 'v1.9.0',
            format: 2,
            data: {
                areas: [],
                projects: [],
                tasks: [
                    {
                        uid: 'donehabit000001',
                        name: 'Water',
                        habit_mode: true,
                        status: Task.STATUS.DONE,
                    },
                    {
                        uid: 'donetask0000001',
                        name: 'Plain task',
                        status: Task.STATUS.DONE,
                    },
                ],
                tags: [],
                notes: [],
            },
        };

        await importUserData(user.id, backup, { merge: true });

        const habit = await Task.findOne({ where: { uid: 'donehabit000001' } });
        expect(habit.status).toBe(Task.STATUS.NOT_STARTED);
        const task = await Task.findOne({ where: { uid: 'donetask0000001' } });
        expect(task.status).toBe(Task.STATUS.DONE);
    });

    it('are reopened by the migration', async () => {
        const user = await createTestUser({
            email: 'done-habits2@example.com',
        });
        const habit = await Task.create({
            name: 'Run',
            user_id: user.id,
            habit_mode: true,
            status: Task.STATUS.DONE,
        });
        const task = await Task.create({
            name: 'Plain task',
            user_id: user.id,
            status: Task.STATUS.DONE,
        });

        await migration.up(Task.sequelize.getQueryInterface());

        await habit.reload();
        await task.reload();
        expect(habit.status).toBe(Task.STATUS.NOT_STARTED);
        expect(task.status).toBe(Task.STATUS.DONE);
    });
});
