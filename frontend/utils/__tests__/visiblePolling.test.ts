import { startVisiblePolling } from '../visiblePolling';

const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => hidden,
    });
    document.dispatchEvent(new Event('visibilitychange'));
};

describe('startVisiblePolling', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        setHidden(false);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('polls on the interval while the tab is visible', () => {
        const poll = jest.fn();
        const stop = startVisiblePolling(poll, 1000);

        jest.advanceTimersByTime(3000);
        expect(poll).toHaveBeenCalledTimes(3);
        stop();
    });

    it('stops while hidden and polls once when shown again', () => {
        const poll = jest.fn();
        const stop = startVisiblePolling(poll, 1000);

        setHidden(true);
        jest.advanceTimersByTime(5000);
        expect(poll).not.toHaveBeenCalled();

        setHidden(false);
        expect(poll).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1000);
        expect(poll).toHaveBeenCalledTimes(2);
        stop();
    });

    it('does not start polling in a tab opened in the background', () => {
        setHidden(true);
        const poll = jest.fn();
        const stop = startVisiblePolling(poll, 1000);

        jest.advanceTimersByTime(5000);
        expect(poll).not.toHaveBeenCalled();
        stop();
    });

    it('stops for good once stopped', () => {
        const poll = jest.fn();
        const stop = startVisiblePolling(poll, 1000);
        stop();

        setHidden(true);
        setHidden(false);
        jest.advanceTimersByTime(5000);
        expect(poll).not.toHaveBeenCalled();
    });
});
