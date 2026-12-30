'use strict';

const {
    safeAddColumns,
    safeRemoveColumn,
} = require('../utils/migration-utils');

// When the user last used tududi (any signed-in request), kept to within a
// quarter of an hour. The next-morning email uses it to leave out anyone
// who came back. Null until the first request after this runs.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeAddColumns(queryInterface, 'users', [
            {
                name: 'last_seen_at',
                definition: { type: Sequelize.DATE, allowNull: true },
            },
        ]);
    },

    async down(queryInterface) {
        await safeRemoveColumn(queryInterface, 'users', 'last_seen_at');
    },
};
