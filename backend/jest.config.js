module.exports = {
    testEnvironment: 'node',
    globalSetup: '<rootDir>/tests/helpers/globalSetup.js',
    setupFilesAfterEnv: ['<rootDir>/tests/helpers/setup.js'],
    testMatch: ['<rootDir>/tests/**/*.test.js', '<rootDir>/tests/**/*.spec.js'],
    testPathIgnorePatterns: ['/node_modules/'],
    // linkpeek's HTML parser (htmlparser2 and its helpers) ships only ES
    // modules, which Node 22 can require but Jest cannot: compile those to
    // CommonJS. Everything else keeps Jest's default transform.
    transform: {
        '/node_modules/.+\\.js$': [
            'babel-jest',
            {
                presets: [
                    ['@babel/preset-env', { targets: { node: 'current' } }],
                ],
            },
        ],
        '\\.[jt]sx?$': 'babel-jest',
    },
    transformIgnorePatterns: [
        '/node_modules/(?!(linkpeek|htmlparser2|entities|domhandler|domutils|dom-serializer|domelementtype)/)',
    ],
    collectCoverageFrom: [
        'routes/**/*.js',
        'models/**/*.js',
        'middleware/**/*.js',
        'services/**/*.js',
        '!models/index.js',
        '!**/*.test.js',
        '!**/*.spec.js',
    ],
    coverageDirectory: 'coverage',
    coverageReporters: ['text', 'lcov', 'html'],
    verbose: false,
    forceExit: true,
    clearMocks: true,
    resetMocks: true,
    restoreMocks: true,
    testTimeout: 30000,
    maxWorkers: '100%',
    moduleNameMapper: {
        '^jose$': '<rootDir>/tests/mocks/jose.js',
        '^nanoid$': '<rootDir>/tests/mocks/nanoid.js',
        // marked ships only an ES module, which Node 22 can require but Jest
        // cannot; its UMD build is the same code.
        '^marked$': require
            .resolve('marked')
            .replace(/marked\.esm\.js$/, 'marked.umd.js'),
    },
};
