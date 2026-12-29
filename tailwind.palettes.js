const colors = require('tailwindcss/colors');

// The colour ramps behind the themes on the Appearance page. tailwind.config.js
// turns them into CSS variables, so `bg-gray-100` or `text-blue-600` follow the
// chosen theme with no change in the components.
//
//   gray    surfaces and text
//   accent  what the app writes as `blue` and `indigo`: links, icons, rings
//   fill    the same names when used as a background: buttons, tints
//
//   hues    [sidebar rows, sidebar icons] in dark mode, as oklch hue angles
//
// To add a theme: add its ramps here and its id to
// frontend/constants/colorThemes.ts.

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

const ramp = (...hexes) =>
    Object.fromEntries(SHADES.map((shade, i) => [shade, hexes[i]]));

const shared = ({ gray, accent, fill, hues }) => ({
    hues,
    gray,
    blue: accent,
    indigo: accent,
    'blue-fill': fill,
    'indigo-fill': fill,
});

const classic = {
    hues: [250, 250],
    gray: colors.gray,
    blue: colors.blue,
    indigo: colors.indigo,
    'blue-fill': colors.blue,
    'indigo-fill': colors.indigo,
};

// The tududi.com homepage: fog, paper and deep green ink, with brass accents.
const sage = {
    light: shared({
        hues: [175, 75],
        gray: ramp(
            '#f6f9f7',
            '#edf3f0',
            '#dfe8e4',
            '#c8d5cf',
            '#8fa39a',
            '#5a6f66',
            '#42574f',
            '#2f4640',
            '#1f3b36',
            '#17302c',
            '#0e1f1c'
        ),
        accent: ramp(
            '#fbf3e0',
            '#f6e4bd',
            '#f6d592',
            '#efc069',
            '#e9ae45',
            '#9a6a1f',
            '#7a5312',
            '#5f400d',
            '#4a320b',
            '#38260a',
            '#241805'
        ),
        fill: ramp(
            '#e9f1ed',
            '#d9e5df',
            '#c9d8d0',
            '#a3bdb0',
            '#4f8068',
            '#17302c',
            '#2a4c45',
            '#17302c',
            '#17302c',
            '#10231f',
            '#0a1714'
        ),
    }),
    dark: shared({
        hues: [175, 75],
        gray: ramp(
            '#fbfcfa',
            '#edf3f0',
            '#dfe8e4',
            '#cfddd7',
            '#9db1a8',
            '#6f877e',
            '#365a52',
            '#24443d',
            '#17302c',
            '#10231f',
            '#0a1714'
        ),
        accent: ramp(
            '#fbf3e0',
            '#f9e6bd',
            '#f6d592',
            '#f0c374',
            '#e9ae45',
            '#d0952f',
            '#b9822b',
            '#8f6420',
            '#6b4a14',
            '#4a3410',
            '#241805'
        ),
        fill: ramp(
            '#e9f1ed',
            '#d9e5df',
            '#c9d8d0',
            '#a3bdb0',
            '#5f9479',
            '#47755f',
            '#3b6552',
            '#2f5546',
            '#2f5546',
            '#35604f',
            '#0f211d'
        ),
    }),
};

// Earth tones: taupe surfaces, terracotta accents, dark brown at night.
const clay = {
    light: shared({
        hues: [55, 45],
        gray: ramp(
            '#faf7f5',
            '#f3eeea',
            '#e8e0da',
            '#d6cac1',
            '#a8978b',
            '#75655a',
            '#5c4d43',
            '#45382f',
            '#32271f',
            '#261c16',
            '#17100c'
        ),
        accent: ramp(
            '#fbf1ec',
            '#f6dfd5',
            '#edc3b2',
            '#e0a089',
            '#d27f62',
            '#b85c3c',
            '#9a4729',
            '#7d3820',
            '#622c1a',
            '#4a2215',
            '#2c130b'
        ),
        fill: ramp(
            '#f7ebe5',
            '#f0dcd2',
            '#e5c7b9',
            '#d3a691',
            '#c67a5c',
            '#a64f30',
            '#8f4126',
            '#7a361f',
            '#622c1a',
            '#4a2215',
            '#2c130b'
        ),
    }),
    dark: shared({
        hues: [55, 45],
        gray: ramp(
            '#faf7f5',
            '#f3eeea',
            '#e8e0da',
            '#d6cac1',
            '#b3a296',
            '#8a7869',
            '#5e4d41',
            '#45372e',
            '#2e241d',
            '#211914',
            '#15100c'
        ),
        accent: ramp(
            '#fbf1ec',
            '#f8e2d8',
            '#f0c9b8',
            '#e8ad95',
            '#e0916f',
            '#cf7651',
            '#b85c3c',
            '#91452b',
            '#6b3422',
            '#4a2519',
            '#2c130b'
        ),
        fill: ramp(
            '#f7ebe5',
            '#f0dcd2',
            '#e5c7b9',
            '#d3a691',
            '#c67a5c',
            '#b0583a',
            '#984a2f',
            '#7d3d27',
            '#6b3624',
            '#7a4330',
            '#24130c'
        ),
    }),
};

// Mauve-grey surfaces with berry accents, plum at night.
const mulberry = {
    light: shared({
        hues: [345, 350],
        gray: ramp(
            '#faf7f8',
            '#f3eef0',
            '#e8dfe3',
            '#d6c9cf',
            '#a8959e',
            '#74626b',
            '#5b4a53',
            '#443640',
            '#32262d',
            '#261b22',
            '#170f14'
        ),
        accent: ramp(
            '#fbf0f5',
            '#f5dde8',
            '#ebc0d3',
            '#da97b5',
            '#c06c93',
            '#9c4a72',
            '#823a5d',
            '#692e4b',
            '#52243b',
            '#3e1b2d',
            '#260f1b'
        ),
        fill: ramp(
            '#f6eaf0',
            '#eedbe4',
            '#e0c5d2',
            '#c9a0b4',
            '#a8668a',
            '#823a5d',
            '#6c2f4d',
            '#5a2740',
            '#4a2035',
            '#3a192a',
            '#260f1b'
        ),
    }),
    dark: shared({
        hues: [345, 350],
        gray: ramp(
            '#faf7f8',
            '#f3eef0',
            '#e8dfe3',
            '#d6c9cf',
            '#b3a1a9',
            '#88757f',
            '#5c4a54',
            '#43353d',
            '#2d2229',
            '#20171d',
            '#140e12'
        ),
        accent: ramp(
            '#fbf0f5',
            '#f8e1eb',
            '#f0c8d9',
            '#e6aec6',
            '#d98fae',
            '#c4729a',
            '#a3527b',
            '#7f3e60',
            '#5e2d47',
            '#432033',
            '#260f1b'
        ),
        fill: ramp(
            '#f6eaf0',
            '#eedbe4',
            '#e0c5d2',
            '#c9a0b4',
            '#b06f92',
            '#965077',
            '#804264',
            '#6a3652',
            '#5a2e46',
            '#6b3a54',
            '#200e17'
        ),
    }),
};

const PALETTES = {
    classic: { light: classic, dark: classic },
    sage,
    clay,
    mulberry,
};

const RAMP_NAMES = ['gray', 'blue', 'indigo', 'blue-fill', 'indigo-fill'];

const channels = (hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

// Text reads its grays and blues through variables of its own, so a dark photo
// behind the page can turn the text on it light and leave surfaces alone.
const TEXT_RAMPS = ['gray', 'blue'];

const textVariables = (shadeFor = (_name, shade) => shade) =>
    Object.fromEntries(
        TEXT_RAMPS.flatMap((name) =>
            SHADES.map((shade) => [
                `--tt-${name}-text-${shade}`,
                `var(--tt-${name}-${shadeFor(name, shade)})`,
            ])
        )
    );

const toVariables = (palette) => ({
    ...textVariables(),
    '--tt-nav-hue': `${palette.hues[0]}`,
    '--tt-accent-hue': `${palette.hues[1]}`,
    ...Object.fromEntries(
        RAMP_NAMES.flatMap((name) =>
            SHADES.map((shade) => [
                `--tt-${name}-${shade}`,
                channels(palette[name][shade]),
            ])
        )
    ),
});

// A theme applies to the element carrying data-theme and everything in it:
// <html> for the whole app, or a preview card for just that card.
const themeStyles = () => {
    const styles = {};
    Object.entries(PALETTES).forEach(([id, { light, dark }]) => {
        const scope = `[data-theme='${id}']`;
        styles[id === 'classic' ? `:root, ${scope}` : scope] =
            toVariables(light);
        if (dark !== light) {
            styles[`.dark${scope}, .dark ${scope}`] = toVariables(dark);
        }
    });
    return styles;
};

// One of these goes on the page panel in light mode when it has a background
// photo: light text on a dark photo, deeper grays on any other.
const ON_PHOTO_SHADES = {
    'on-dark-photo': {
        gray: {
            300: 400,
            400: 300,
            500: 200,
            600: 200,
            700: 100,
            800: 50,
            900: 50,
        },
        blue: { 400: 300, 500: 300, 600: 300, 700: 200, 800: 200, 900: 100 },
    },
    'on-light-photo': {
        gray: { 300: 600, 400: 700, 500: 800, 600: 800, 700: 900, 800: 900 },
        blue: { 400: 700, 500: 700, 600: 800, 700: 800 },
    },
};

const SURFACE_COLORS = [
    'white',
    ...[50, 100, 200, 300].map((shade) => `gray-${shade}`),
    ...[
        'blue',
        'indigo',
        'purple',
        'red',
        'orange',
        'amber',
        'yellow',
        'green',
        'emerald',
    ].flatMap((name) => [`${name}-50`, `${name}-100`]),
];

// Matches `bg-gray-50` and `bg-gray-50/70`, but not `bg-gray-500`.
const surfaceSelector = [
    ...SURFACE_COLORS.flatMap((color) => [
        `[class~='bg-${color}']`,
        `[class*=' bg-${color}/']`,
        `[class^='bg-${color}/']`,
        `[class~='hover:bg-${color}']:hover`,
    ]),
    // Tinted cards, see ACCENT.surface in constants/colorPalette.ts.
    "[class*=',white)]']",
    '.task-sheet > *',
    'select',
].join(', ');

const photoStyles = () => {
    const styles = {};
    Object.entries(ON_PHOTO_SHADES).forEach(([className, shades]) => {
        styles[`.${className}`] = textVariables(
            (name, shade) => shades[name][shade] ?? shade
        );
    });
    const surfaces = `:is(.on-dark-photo, .on-light-photo) :is(${surfaceSelector})`;
    styles[surfaces] = textVariables();
    // Text with no color of its own would inherit the photo's. :where() keeps
    // this weaker than any text color class.
    styles[`:where(${surfaces})`] = {
        color: 'rgb(var(--tt-gray-text-900))',
    };
    return styles;
};

const themeRamp = (name) =>
    Object.fromEntries(
        SHADES.map((shade) => [
            shade,
            `rgb(var(--tt-${name}-${shade}) / <alpha-value>)`,
        ])
    );

module.exports = { PALETTES, photoStyles, themeRamp, themeStyles };
