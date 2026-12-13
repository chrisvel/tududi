const { DataTypes } = require('sequelize');
const { uid } = require('../utils/uid');

// One app a user connected through OAuth: shown under Connected apps and
// removed from there. It holds the current access token and refresh token,
// both stored as SHA-256 hashes (they are long random values, so a fast
// hash is enough). A refresh replaces both.
module.exports = (sequelize) => {
    const OAuthGrant = sequelize.define(
        'OAuthGrant',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            uid: {
                type: DataTypes.STRING,
                allowNull: false,
                unique: true,
                defaultValue: uid,
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            client_id: {
                type: DataTypes.STRING(64),
                allowNull: false,
            },
            scopes: {
                type: DataTypes.JSON,
                allowNull: false,
                defaultValue: [],
            },
            resource: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            access_token_hash: {
                type: DataTypes.STRING(64),
                allowNull: false,
                unique: true,
            },
            access_expires_at: {
                type: DataTypes.DATE,
                allowNull: false,
            },
            refresh_token_hash: {
                type: DataTypes.STRING(64),
                allowNull: false,
                unique: true,
            },
            refresh_expires_at: {
                type: DataTypes.DATE,
                allowNull: false,
            },
            last_used_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
        },
        {
            tableName: 'oauth_grants',
            indexes: [{ fields: ['user_id'], name: 'oauth_grants_user_id' }],
        }
    );

    return OAuthGrant;
};
