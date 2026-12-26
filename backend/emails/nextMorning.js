'use strict';

// Sent once, by the hourly job, the morning after a Cloud account owner's
// account started (in their timezone) if they have not been back since.
// `trialEndsOn` is set while their own trial runs.
module.exports = ({ t, formatDate }, { url, trialEndsOn = null }) => ({
    subject: t('nextMorning.subject'),
    blocks: [
        { p: t('common.greeting') },
        { p: t('nextMorning.intro') },
        { p: t('nextMorning.tip') },
        { button: t('nextMorning.button'), url },
        ...(trialEndsOn
            ? [{ p: t('common.trialUntil', { date: formatDate(trialEndsOn) }) }]
            : []),
        { p: t('nextMorning.outro') },
    ],
});
