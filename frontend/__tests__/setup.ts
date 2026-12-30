// Jest setup for frontend tests
import '@testing-library/jest-dom';

// jsdom doesn't expose TextEncoder/TextDecoder, but react-router-dom requires
// them at import time. Polyfill from Node's util module.
import { TextEncoder, TextDecoder } from 'util';

if (typeof (globalThis as any).TextEncoder === 'undefined') {
    (globalThis as any).TextEncoder = TextEncoder;
}
if (typeof (globalThis as any).TextDecoder === 'undefined') {
    (globalThis as any).TextDecoder = TextDecoder;
}

// The real i18n module requests the locale files as soon as it is imported.
// There is no server or fetch here, so the request fails partway through
// whichever test is running and can fail it. A test file can still mock it
// with its own values.
jest.mock('../i18n', () => ({
    __esModule: true,
    default: { t: (key: string) => key, language: 'en' },
}));
