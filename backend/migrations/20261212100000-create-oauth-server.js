'use strict';

const { safeCreateTable } = require('../utils/migration-utils');

async function addIndexOnce(queryInterface, table, fields, options) {
    const indexes = await queryInterface.showIndex(table);
    if (indexes.some((i) => i.name === options.name)) {
        return;
    }
    await queryInterface.addIndex(table, fields, options);
}

const timestamps = (Sequelize) => ({
    created_at: { type: Sequelize.DATE, allowNull: false },
    updated_at: { type: Sequelize.DATE, allowNull: false },
});

// tududi as its own OAuth server for MCP: registered clients, runs through
// the authorization page, and the connections users allowed. Purely additive.
module.exports = {
    async up(queryInterface, Sequelize) {
        await safeCreateTable(queryInterface, 'oauth_clients', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            client_id: {
                type: Sequelize.STRING(64),
                allowNull: false,
                unique: true,
            },
            client_secret: { type: Sequelize.TEXT, allowNull: true },
            client_secret_expires_at: {
                type: Sequelize.INTEGER,
                allowNull: true,
            },
            client_id_issued_at: {
                type: Sequelize.INTEGER,
                allowNull: false,
            },
            metadata: {
                type: Sequelize.JSON,
                allowNull: false,
                defaultValue: {},
            },
            ...timestamps(Sequelize),
        });

        await safeCreateTable(queryInterface, 'oauth_authorization_codes', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            request_id: {
                type: Sequelize.STRING(64),
                allowNull: false,
                unique: true,
            },
            client_id: { type: Sequelize.STRING(64), allowNull: false },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: true,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            redirect_uri: { type: Sequelize.TEXT, allowNull: false },
            code_challenge: { type: Sequelize.STRING(128), allowNull: false },
            state: { type: Sequelize.TEXT, allowNull: true },
            scopes: {
                type: Sequelize.JSON,
                allowNull: false,
                defaultValue: [],
            },
            resource: { type: Sequelize.TEXT, allowNull: true },
            code_hash: {
                type: Sequelize.STRING(64),
                allowNull: true,
                unique: true,
            },
            expires_at: { type: Sequelize.DATE, allowNull: false },
            used_at: { type: Sequelize.DATE, allowNull: true },
            grant_id: { type: Sequelize.INTEGER, allowNull: true },
            ...timestamps(Sequelize),
        });

        await safeCreateTable(queryInterface, 'oauth_grants', {
            id: {
                type: Sequelize.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            uid: { type: Sequelize.STRING, allowNull: false, unique: true },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: 'users', key: 'id' },
                onUpdate: 'CASCADE',
                onDelete: 'CASCADE',
            },
            client_id: { type: Sequelize.STRING(64), allowNull: false },
            scopes: {
                type: Sequelize.JSON,
                allowNull: false,
                defaultValue: [],
            },
            resource: { type: Sequelize.TEXT, allowNull: true },
            access_token_hash: {
                type: Sequelize.STRING(64),
                allowNull: false,
                unique: true,
            },
            access_expires_at: { type: Sequelize.DATE, allowNull: false },
            refresh_token_hash: {
                type: Sequelize.STRING(64),
                allowNull: false,
                unique: true,
            },
            refresh_expires_at: { type: Sequelize.DATE, allowNull: false },
            last_used_at: { type: Sequelize.DATE, allowNull: true },
            ...timestamps(Sequelize),
        });

        await addIndexOnce(queryInterface, 'oauth_grants', ['user_id'], {
            name: 'oauth_grants_user_id',
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('oauth_grants');
        await queryInterface.dropTable('oauth_authorization_codes');
        await queryInterface.dropTable('oauth_clients');
    },
};
