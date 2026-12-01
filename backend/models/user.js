const { DataTypes } = require('sequelize');
const bcrypt = require('bcrypt');
const { uid } = require('../utils/uid');
const secretCipher = require('../shared/crypto/secretCipher');

module.exports = (sequelize) => {
    const User = sequelize.define(
        'User',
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
            name: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            surname: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            email: {
                type: DataTypes.STRING,
                allowNull: true,
                unique: true,
                validate: {
                    isEmail: true,
                },
            },
            // The email with aliases folded away (see canonicalEmail), so a
            // hosted instance can tell that two sign-ups are one mailbox.
            email_canonical: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // A sign-up that has not verified gets one reminder, with a new
            // link, a day or so later.
            verification_reminder_sent_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            password: {
                type: DataTypes.VIRTUAL,
                allowNull: true,
            },
            password_digest: {
                type: DataTypes.STRING,
                allowNull: true,
                field: 'password_digest',
            },
            has_password: {
                type: DataTypes.VIRTUAL,
                get() {
                    return this.password_digest != null;
                },
            },
            appearance: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: 'light',
                validate: {
                    isIn: [['light', 'dark']],
                },
            },
            language: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: 'en',
            },
            timezone: {
                type: DataTypes.STRING,
                allowNull: false,
                defaultValue: 'UTC',
            },
            first_day_of_week: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 1, // Monday by default
                validate: {
                    min: 0, // Sunday
                    max: 6, // Saturday
                },
            },
            avatar_image: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // Stored encrypted when the server has key material (see
            // shared/crypto/secretCipher). Reads always give the plain token,
            // so callers never see the stored form; rows written before
            // encryption are plain and read as they are.
            telegram_bot_token: {
                type: DataTypes.STRING,
                allowNull: true,
                get() {
                    const stored = this.getDataValue('telegram_bot_token');
                    try {
                        return secretCipher.decrypt(stored);
                    } catch {
                        return null;
                    }
                },
                set(value) {
                    this.setDataValue(
                        'telegram_bot_token',
                        value &&
                            !secretCipher.isEncrypted(value) &&
                            secretCipher.hasKeyMaterial()
                            ? secretCipher.encrypt(value)
                            : value
                    );
                },
            },
            telegram_chat_id: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            apprise_url: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            apprise_key: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
            apprise_tags: {
                type: DataTypes.STRING(200),
                allowNull: true,
            },
            task_summary_enabled: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            },
            task_summary_frequency: {
                type: DataTypes.STRING,
                allowNull: true,
                defaultValue: 'daily',
                validate: {
                    isIn: [
                        [
                            'daily',
                            'weekdays',
                            'weekly',
                            '1h',
                            '2h',
                            '4h',
                            '8h',
                            '12h',
                        ],
                    ],
                },
            },
            task_summary_last_run: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            task_summary_next_run: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            telegram_allowed_users: {
                type: DataTypes.TEXT,
                allowNull: true,
                comment:
                    'Comma-separated list of allowed Telegram usernames or user IDs',
            },
            features: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: {
                    ai_assistant_enabled: false,
                    pomodoro_enabled: false,
                    eisenhower_enabled: false,
                    kanban_enabled: false,
                    habits_enabled: true,
                    calendar_enabled: false,
                },
            },
            today_settings: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: {
                    showMetrics: false,
                    showSuggestions: false,
                    showDueToday: true,
                    showCompleted: true,
                    showProgressBar: true,
                    showDailyQuote: true,
                },
            },
            sidebar_settings: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: {
                    pinnedViewsOrder: [],
                    visibleSections: {
                        upcomingTasks: true,
                        assignedToMe: true,
                        everyone: true,
                    },
                },
            },
            ui_settings: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: {
                    project: {
                        details: {
                            showMetrics: true,
                        },
                    },
                },
            },
            notification_preferences: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: {
                    dueTasks: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    overdueTasks: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    dueProjects: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    overdueProjects: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    deferUntil: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    taskAssigned: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    habitReminders: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                    comments: {
                        inApp: true,
                        email: false,
                        push: false,
                        telegram: false,
                    },
                },
            },
            keyboard_shortcuts: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: null,
                comment:
                    'User-configurable keyboard shortcuts for quick actions',
            },
            ai_daily_brief: {
                type: DataTypes.JSON,
                allowNull: true,
                defaultValue: null,
            },
            ai_daily_brief_date: {
                type: DataTypes.DATEONLY,
                allowNull: true,
                defaultValue: null,
            },
            ai_profile: {
                type: DataTypes.TEXT,
                allowNull: true,
                defaultValue: null,
            },
            ai_api_key: {
                type: DataTypes.TEXT,
                allowNull: true,
                defaultValue: null,
                comment:
                    'Encrypted per-user LLM API key, overrides LLM_API_KEY/.env',
            },
            ai_base_url: {
                type: DataTypes.STRING,
                allowNull: true,
                defaultValue: null,
            },
            ai_model: {
                type: DataTypes.STRING,
                allowNull: true,
                defaultValue: null,
            },
            created_by_user_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
                defaultValue: null,
            },
            // The hosted account this user belongs to (see models/account.js).
            account_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
                defaultValue: null,
            },
            email_verified: {
                type: DataTypes.BOOLEAN,
                allowNull: false,
                defaultValue: true,
            },
            onboarded_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            onboarding_starter: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            email_verification_token: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            email_verification_token_expires_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
            password_reset_token_hash: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            password_reset_token_expires_at: {
                type: DataTypes.DATE,
                allowNull: true,
            },
        },
        {
            tableName: 'users',
            indexes: [
                {
                    fields: ['created_by_user_id'],
                    name: 'users_created_by_user_id',
                },
                {
                    fields: ['account_id'],
                    name: 'users_account_id',
                },
                {
                    fields: ['email_canonical'],
                    name: 'users_email_canonical',
                },
            ],
            hooks: {
                beforeValidate: async (user) => {
                    if (user.email) {
                        user.email = user.email.trim().toLowerCase();
                    }
                    if (user.password) {
                        user.password_digest = await bcrypt.hash(
                            user.password,
                            10
                        );
                    }
                },
                // beforeSave rather than beforeValidate: fields a save hook
                // sets are persisted even by instance.update({ email }).
                beforeSave: (user) => {
                    if (user.isNewRecord || user.changed('email')) {
                        const {
                            canonicalEmail,
                        } = require('../services/emailDomainService');
                        user.email_canonical = user.email
                            ? canonicalEmail(user.email)
                            : null;
                    }
                },
                afterCreate: async (user, options) => {
                    // Automatically create a role for every new user
                    const { Role } = require('./index');
                    const { getConfig } = require('../config/config');

                    // Check if any admin users exist
                    const adminCount = await Role.count({
                        where: { is_admin: true },
                        transaction: options.transaction,
                    });

                    // On a self-hosted instance the first user is the owner
                    // and becomes admin. On a hosted instance the first user
                    // is just the first customer; the admin is created
                    // explicitly by the bootstrap script.
                    const hosted = getConfig().hosted?.enabled === true;
                    const isFirstUser = adminCount === 0 && !hosted;

                    await Role.create(
                        {
                            user_id: user.id,
                            is_admin: isFirstUser,
                            role: isFirstUser ? 'admin' : 'user',
                        },
                        { transaction: options.transaction }
                    );

                    // On a hosted instance every account belongs to a customer
                    // account: its creator's, or a new one it owns.
                    if (hosted) {
                        await require('../services/accountsService').ensureAccountId(
                            user.id,
                            { transaction: options.transaction }
                        );
                    }
                },
            },
        }
    );

    // password operations
    const hashPassword = async (password) => {
        return await bcrypt.hash(password, 10);
    };

    const checkPassword = async (password, hashedPassword) => {
        return await bcrypt.compare(password, hashedPassword);
    };

    // Attach utility functions to model
    User.hashPassword = hashPassword;
    User.checkPassword = checkPassword;

    return User;
};
