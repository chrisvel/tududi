import { getAssetPath } from '../config/paths';

// Sound and system notification for the end of a Pomodoro. Browsers only let
// a page play sound or ask for notifications after a click, so prime() runs
// on Play and the alarm itself can then sound from a background tab.

let audioContext: AudioContext | null = null;

const AudioContextClass = (): typeof AudioContext | undefined =>
    typeof window === 'undefined'
        ? undefined
        : window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;

export const primePomodoroAlert = () => {
    const Ctx = AudioContextClass();
    if (Ctx) {
        try {
            audioContext = audioContext ?? new Ctx();
            void audioContext.resume();
        } catch {
            audioContext = null;
        }
    }
    if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
    ) {
        void Notification.requestPermission().catch(() => undefined);
    }
};

// Three pairs of short beeps, about two seconds in all
export const playPomodoroAlarm = () => {
    const ctx = audioContext;
    if (!ctx) return;
    try {
        void ctx.resume();
        const start = ctx.currentTime + 0.05;
        for (let round = 0; round < 3; round++) {
            for (let beep = 0; beep < 2; beep++) {
                const at = start + round * 0.7 + beep * 0.2;
                const oscillator = ctx.createOscillator();
                const gain = ctx.createGain();
                oscillator.type = 'sine';
                oscillator.frequency.value = 880;
                gain.gain.setValueAtTime(0.0001, at);
                gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
                oscillator.connect(gain).connect(ctx.destination);
                oscillator.start(at);
                oscillator.stop(at + 0.16);
            }
        }
    } catch {
        // No sound: the notification and the message still show
    }
};

// Stays on screen until dismissed where the browser allows it, and brings
// the app back to this page when clicked.
export const showPomodoroNotification = async (title: string, body: string) => {
    if (
        typeof Notification === 'undefined' ||
        Notification.permission !== 'granted'
    ) {
        return;
    }
    const options: NotificationOptions = {
        body,
        tag: 'tududi-pomodoro',
        requireInteraction: true,
        icon: getAssetPath('icon-logo.png'),
        data: { url: window.location.pathname + window.location.search },
    };
    try {
        const registration =
            'serviceWorker' in navigator
                ? await navigator.serviceWorker.getRegistration()
                : undefined;
        if (registration) {
            await registration.showNotification(title, options);
            return;
        }
        const notification = new Notification(title, options);
        notification.onclick = () => {
            window.focus();
            notification.close();
        };
    } catch {
        // Some browsers (Android without a service worker) refuse it
    }
};
