'use strict';

jest.mock('../../../../modules/people/repository', () => ({
    findAllByUser: jest.fn(),
}));

jest.mock('../../../../services/rolesService', () => ({}));

const peopleRepository = require('../../../../modules/people/repository');
const {
    registerPeopleTools,
} = require('../../../../modules/mcp/tools/peopleTools');

function getListPeopleTool(userId = 42) {
    const tools = [];
    registerPeopleTools(null, { userId }, tools);
    return tools.find((entry) => entry.name === 'list_people');
}

describe('MCP list_people archived filter', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        peopleRepository.findAllByUser.mockResolvedValue([]);
    });

    it('defaults to active contacts only when archived is omitted or false', async () => {
        const tool = getListPeopleTool(7);

        await tool.handler({});
        expect(peopleRepository.findAllByUser).toHaveBeenLastCalledWith(7, {
            archived: false,
            sort: 'name',
            relationship_type: undefined,
        });

        await tool.handler({ archived: false });
        expect(peopleRepository.findAllByUser).toHaveBeenLastCalledWith(7, {
            archived: false,
            sort: 'name',
            relationship_type: undefined,
        });
    });

    it('includes both active and archived contacts (archived: null) when archived is true', async () => {
        const tool = getListPeopleTool(7);
        peopleRepository.findAllByUser.mockResolvedValue([
            { id: 1, uid: 'u1', name: 'Alice Active', archived: false },
            { id: 2, uid: 'u2', name: 'Carol Archived', archived: true },
        ]);

        const response = await tool.handler({ archived: true });
        expect(peopleRepository.findAllByUser).toHaveBeenCalledWith(7, {
            archived: null,
            sort: 'name',
            relationship_type: undefined,
        });

        const payload = JSON.parse(response.content[0].text);
        expect(payload.count).toBe(2);
        expect(payload.people.map((p) => p.name)).toEqual([
            'Alice Active',
            'Carol Archived',
        ]);
    });
});
