'use strict';

module.exports = {
    // A 1.x backup taken before 1.10 carries habits marked done (status 2),
    // which a 2.x import kept, hiding them from every task list (#2088).
    // Habits are never done, so those rows go back to not started.
    async up(queryInterface) {
        await queryInterface.bulkUpdate(
            'tasks',
            { status: 0 },
            { habit_mode: true, status: 2 }
        );
    },

    async down() {
        // The old status carried no information, nothing to restore.
    },
};
