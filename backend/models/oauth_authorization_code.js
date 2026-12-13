const { DataTypes } = require('sequelize');

// One run through the authorization page. The row is written when a client
// sends the user to /oauth/authorize (`request_id` is the SHA-256 of the id
// in the consent page URL), then filled in when the user allows it: `user_id` and `code_hash`
// are set and the code goes back to the client. The code can be exchanged
// once; `used_at` records that, and `grant_id` the connection it made, so a
// replayed code can take that connection down again.
module.exports = (sequelize) => {
    const OAuthAuthorizationCode = sequelize.define(
        'OAuthAuthorizationCode',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            request_id: {
                type: DataTypes.STRING(64),
                allowNull: false,
                unique: true,
            },
            client_id: {
                type: DataTypes.STRING(64),
                allowNull: false,
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            redirect_uri: {
                type: DataTypes.TEXT,
                allowNull: false,
            },
            code_challenge: {
                type: DataTypes.STRING(128),
                allowNull: false,
            },
            state: {
                type: DataTypes.TEXT,
                allowNull: true,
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
            code_hash: {
                type: DataTypes.STRING(64),
                allowNull: true,
                unique: true,
            },
            expires_at: {
                type: DataTypes.DATE,
                allowNull: false,
            },
            used_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            grant_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
        },
        {
            tableName: 'oauth_authorization_codes',
        }
    );

    return OAuthAuthorizationCode;
};
