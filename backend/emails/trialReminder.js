'use strict';

// Sent by the daily account lifecycle job when a never-paid Cloud trial has
// 3 days left, and again on its last day. `readOnlyDays` is set where access
// is sold (the account turns read-only, then is deleted) and null where an
// ended trial becomes a free account. `priceRise` is a decided price rise
// that has not started yet ({ monthly, annual, from, currency }), or null.
module.exports = (
    { t, formatDate, formatMoney },
    { daysLeft, endsOn, readOnlyDays, subscribeUrl, priceRise }
) => {
    const date = formatDate(endsOn);
    const tomorrow = daysLeft === 1;
    return {
        subject: tomorrow
            ? t('trialReminder.subjectTomorrow')
            : t('trialReminder.subjectDays', { count: daysLeft }),
        blocks: [
            { p: t('common.greeting') },
            {
                p: [
                    tomorrow
                        ? t('trialReminder.endsTomorrow', { date })
                        : t('trialReminder.endsInDays', {
                              count: daysLeft,
                              date,
                          }),
                    readOnlyDays
                        ? t('trialReminder.afterReadOnly', {
                              count: readOnlyDays,
                          })
                        : t('trialReminder.afterFree'),
                ].join(' '),
            },
            { p: t('trialReminder.team') },
            ...(priceRise
                ? [
                      {
                          p: t('trialReminder.priceRise', {
                              date: formatDate(priceRise.from),
                              monthly: formatMoney(
                                  priceRise.monthly,
                                  priceRise.currency
                              ),
                              annual: formatMoney(
                                  priceRise.annual,
                                  priceRise.currency
                              ),
                          }),
                      },
                  ]
                : []),
            { p: t('trialReminder.keep') },
            { button: t('trialReminder.button'), url: subscribeUrl },
        ],
    };
};
