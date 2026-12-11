// scripts/user-create.js runs at container startup when TUDUDI_USER_EMAIL is
// set (cmd/start.sh), so what it prints ends up in the application log. It
// must not print the full email address (#2158).

jest.mock('../../../modules/users/userService', () => ({
    createOrUpdateUser: jest.fn(),
    validateEmail: jest.fn(),
    validatePassword: jest.fn(),
    MIN_LENGTH_POLICY_MESSAGE: 'Password too short',
}));
jest.mock('../../../models', () => ({
    User: { findOne: jest.fn() },
    Role: { findOrCreate: jest.fn() },
}));

const userService = require('../../../modules/users/userService');
const models = require('../../../models');

const EMAIL = 'john.doe@example.com';

function runScript(args) {
    return new Promise((resolve) => {
        const originalArgv = process.argv;
        process.argv = ['node', 'user-create.js', ...args];
        jest.spyOn(process, 'exit').mockImplementation((code) => {
            process.argv = originalArgv;
            resolve(code);
        });
        require('../../../scripts/user-create');
    });
}

describe('scripts/user-create.js', () => {
    let output;

    beforeEach(() => {
        output = [];
        const capture = (...parts) => output.push(parts.join(' '));
        jest.spyOn(console, 'log').mockImplementation(capture);
        jest.spyOn(console, 'error').mockImplementation(capture);

        userService.validateEmail.mockReturnValue(true);
        userService.validatePassword.mockReturnValue(true);
        userService.createOrUpdateUser.mockResolvedValue({
            user: { id: 42, email: EMAIL, created_at: 'now' },
            created: true,
            passwordUpdated: false,
        });
        models.User.findOne.mockResolvedValue(null);
        models.Role.findOrCreate.mockResolvedValue([{ is_admin: true }, true]);
    });

    it('does not log the full email address', async () => {
        const code = await runScript([EMAIL, 'password123', 'true']);

        expect(code).toBe(0);
        expect(userService.createOrUpdateUser).toHaveBeenCalledWith(
            EMAIL,
            'password123',
            { updatePassword: false }
        );
        const log = output.join('\n');
        expect(log).not.toContain(EMAIL);
        expect(log).not.toContain('john.doe');
        expect(log).toContain('j***@example.com');
        expect(log).toContain('User ID: 42');
    });
});
