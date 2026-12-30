const { DataTypes } = require('sequelize');

// Daily totals that account deletion would otherwise take away. Erasing an
// account removes its user, billing and visit rows, so what those rows would
// have added to the churn report is counted here first: a UTC day, a metric
// name and a number, nothing that says whose it was.
module.exports = (sequelize) => {
    const ChurnCounter = sequelize.define(
        'ChurnCounter',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            // UTC day, YYYY-MM-DD.
            day: {
                type: DataTypes.STRING(10),
                allowNull: false,
            },
            metric: {
                type: DataTypes.STRING(32),
                allowNull: false,
            },
            count: {
                type: DataTypes.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
        },
        {
            tableName: 'churn_counters',
            indexes: [
                {
                    unique: true,
                    fields: ['day', 'metric'],
                    name: 'churn_counters_day_metric',
                },
            ],
        }
    );

    return ChurnCounter;
};
