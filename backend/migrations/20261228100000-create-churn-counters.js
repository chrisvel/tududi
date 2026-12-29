'use strict';

const { safeCreateTable, safeAddIndex } = require('../utils/migration-utils');

// Anonymous daily totals of deleted accounts, for the churn report.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeCreateTable(queryInterface, 'churn_counters', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            day: { type: Sequelize.STRING(10), allowNull: false },
            metric: { type: Sequelize.STRING(32), allowNull: false },
            count: {
                type: Sequelize.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            created_at: { type: Sequelize.DATE, allowNull: false },
            updated_at: { type: Sequelize.DATE, allowNull: false },
        });

        await safeAddIndex(
            queryInterface,
            'churn_counters',
            ['day', 'metric'],
            { name: 'churn_counters_day_metric', unique: true }
        );
    },

    async down(queryInterface) {
        await queryInterface.dropTable('churn_counters');
    },
};
