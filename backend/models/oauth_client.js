const { DataTypes } = require('sequelize');

// An application that registered itself through OAuth dynamic client
// registration (RFC 7591), such as claude.ai or ChatGPT connecting to MCP.
// A client belongs to no user: registration is anonymous, and a user only
// grants it access later on the consent page. `client_secret` is encrypted
// with secretCipher (the SDK compares it as plain text, so it can't be
// hashed). `metadata` holds what the client registered: redirect_uris,
// client_name, grant types.
module.exports = (sequelize) => {
    const OAuthClient = sequelize.define(
        'OAuthClient',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            client_id: {
                type: DataTypes.STRING(64),
                allowNull: false,
                unique: true,
            },
            client_secret: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            client_secret_expires_at: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
            client_id_issued_at: {
                type: DataTypes.INTEGER,
                allowNull: false,
            },
            metadata: {
                type: DataTypes.JSON,
                allowNull: false,
                defaultValue: {},
            },
        },
        {
            tableName: 'oauth_clients',
        }
    );

    return OAuthClient;
};
