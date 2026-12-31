import {
    mergeVisibleOrder,
    isSortableIgnoreTarget,
    SortableMouseSensor,
    SortableTouchSensor,
} from '../sortableList';

describe('mergeVisibleOrder', () => {
    it('reorders the visible items within their own slots', () => {
        expect(
            mergeVisibleOrder(['a', 'b', 'c', 'd', 'e'], ['d', 'b'])
        ).toEqual(['a', 'd', 'c', 'b', 'e']);
    });

    it('returns the visible order when everything is visible', () => {
        expect(mergeVisibleOrder(['a', 'b', 'c'], ['c', 'a', 'b'])).toEqual([
            'c',
            'a',
            'b',
        ]);
    });
});

describe('isSortableIgnoreTarget', () => {
    const root = document.createElement('div');

    beforeEach(() => {
        root.innerHTML = '';
        document.body.appendChild(root);
    });

    afterEach(() => {
        root.remove();
    });

    const mount = (html: string) => {
        root.innerHTML = html;
        return root.firstElementChild as HTMLElement;
    };

    it('ignores inputs, textareas, contenteditable, and menus', () => {
        expect(isSortableIgnoreTarget(mount('<input value="Buy milk">'))).toBe(
            true
        );
        expect(isSortableIgnoreTarget(mount('<textarea>Note</textarea>'))).toBe(
            true
        );
        expect(
            isSortableIgnoreTarget(
                mount('<div contenteditable="true">Note</div>')
            )
        ).toBe(true);
        expect(
            isSortableIgnoreTarget(mount('<button type="button">Menu</button>'))
        ).toBe(true);
        expect(
            isSortableIgnoreTarget(mount('<div role="menu">Actions</div>'))
        ).toBe(true);
    });

    it('ignores selectable task text and [data-no-dnd] regions', () => {
        expect(isSortableIgnoreTarget(mount('<span>Buy milk</span>'))).toBe(
            true
        );
        expect(
            isSortableIgnoreTarget(mount('<p>A longer description</p>'))
        ).toBe(true);
        expect(
            isSortableIgnoreTarget(
                mount('<div data-no-dnd>A longer description</div>')
            )
        ).toBe(true);
        const wrapper = mount('<div data-no-dnd><em>partial title</em></div>');
        expect(isSortableIgnoreTarget(wrapper.querySelector('em'))).toBe(true);
    });

    it('ignores a text node the user is selecting', () => {
        const span = mount('<span>Buy milk</span>');
        expect(isSortableIgnoreTarget(span.firstChild)).toBe(true);
    });

    it('allows a drag from layout chrome that is not text or a control', () => {
        expect(
            isSortableIgnoreTarget(mount('<div class="task-row"></div>'))
        ).toBe(false);
    });
});

describe('sortable pointer sensors', () => {
    const mount = (html: string) => {
        const el = document.createElement('div');
        el.innerHTML = html;
        document.body.appendChild(el);
        const target = el.firstElementChild as HTMLElement;
        return { el, target };
    };

    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('does not activate the mouse sensor on an input or selectable text', () => {
        const handler = SortableMouseSensor.activators[0].handler;
        const { target: input } = mount('<input value="Buy milk">');
        const { target: title } = mount('<span>Buy milk</span>');
        const { target: chrome } = mount('<div class="task-row"></div>');

        expect(
            handler({ nativeEvent: { button: 0, target: input } } as any, {})
        ).toBe(false);
        expect(
            handler({ nativeEvent: { button: 0, target: title } } as any, {})
        ).toBe(false);
        expect(
            handler({ nativeEvent: { button: 0, target: chrome } } as any, {
                onActivation: jest.fn(),
            })
        ).toBe(true);
    });

    it('does not activate the touch sensor on a textarea', () => {
        const handler = SortableTouchSensor.activators[0].handler;
        const { target } = mount('<textarea>Note</textarea>');

        expect(
            handler(
                {
                    nativeEvent: { touches: [{ identifier: 0 }], target },
                } as any,
                {}
            )
        ).toBe(false);
    });
});
