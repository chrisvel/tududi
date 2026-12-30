// Calls `poll` every `intervalMs` while the tab is visible. Hidden tabs stop
// polling, so a user with many tabs open does not use up their own request
// budget; showing the tab again polls once at once and restarts the timer.
// Returns a function that stops polling.
export const startVisiblePolling = (
    poll: () => void,
    intervalMs: number
): (() => void) => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const stopTimer = () => {
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
    };

    const startTimer = () => {
        stopTimer();
        timer = setInterval(poll, intervalMs);
    };

    const handleVisibilityChange = () => {
        if (document.hidden) {
            stopTimer();
        } else {
            poll();
            startTimer();
        }
    };

    if (!document.hidden) startTimer();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
        stopTimer();
        document.removeEventListener(
            'visibilitychange',
            handleVisibilityChange
        );
    };
};
