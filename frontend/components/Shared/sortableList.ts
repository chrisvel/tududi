import {
    KeyboardSensor,
    MouseSensor,
    TouchSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import type { MouseSensorOptions, TouchSensorOptions } from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';

// Presses on these must select/focus, not start a card drag.
const INTERACTIVE_SELECTOR =
    'button, input, select, textarea, option, a, [role="menu"], [role="menuitem"], [data-no-dnd], [contenteditable]:not([contenteditable="false"])';

const SELECTABLE_TEXT_SELECTOR =
    'span, p, h1, h2, h3, h4, h5, h6, label, li, code, pre, blockquote, em, strong, small, time, figcaption, td, th';

// True when a pointer on this node is selecting text or using a control,
// so the sortable sensors must not steal the gesture.
export const isSortableIgnoreTarget = (target: EventTarget | null): boolean => {
    if (target instanceof Text) {
        return true;
    }
    if (!(target instanceof Element)) {
        return false;
    }
    if (target.closest(INTERACTIVE_SELECTOR)) {
        return true;
    }
    const textHost = target.closest(SELECTABLE_TEXT_SELECTOR);
    return !!textHost && (textHost.textContent || '').trim().length > 0;
};

export class SortableMouseSensor extends MouseSensor {
    static activators = [
        {
            eventName: 'onMouseDown' as const,
            handler: (
                { nativeEvent: event }: { nativeEvent: MouseEvent },
                { onActivation }: MouseSensorOptions
            ) => {
                if (event.button !== 0) {
                    return false;
                }
                if (isSortableIgnoreTarget(event.target)) {
                    return false;
                }
                onActivation?.({ event });
                return true;
            },
        },
    ];
}

export class SortableTouchSensor extends TouchSensor {
    static activators = [
        {
            eventName: 'onTouchStart' as const,
            handler: (
                { nativeEvent: event }: { nativeEvent: TouchEvent },
                { onActivation }: TouchSensorOptions
            ) => {
                if (event.touches.length > 1) {
                    return false;
                }
                if (isSortableIgnoreTarget(event.target)) {
                    return false;
                }
                onActivation?.({ event });
                return true;
            },
        },
    ];
}

// Mouse drags start after a few pixels and touch drags after a short hold,
// so clicks and scrolling keep working on draggable lists.
export const useSortableSensors = () =>
    useSensors(
        useSensor(SortableMouseSensor, {
            activationConstraint: { distance: 6 },
        }),
        useSensor(SortableTouchSensor, {
            activationConstraint: { delay: 250, tolerance: 5 },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );

// Links under the pointer would still get the click that ends a mouse drag,
// so swallow that one click.
export const swallowNextClick = () => {
    const swallow = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
};

// Keeps the grabbing cursor while the pointer is outside the dragged item.
export const sortableCursorHandlers = {
    onDragStart: () => {
        document.body.style.cursor = 'grabbing';
    },
    onDragCancel: () => {
        document.body.style.cursor = '';
    },
};

export const resetSortableCursor = () => {
    document.body.style.cursor = '';
};

// Lists are filtered or paged, so a drag reorders the visible items within
// the slots they already hold in the full order; hidden items stay put.
export const mergeVisibleOrder = (
    fullOrder: string[],
    visibleOrder: string[]
): string[] => {
    const visible = new Set(visibleOrder);
    let next = 0;
    return fullOrder.map((uid) =>
        visible.has(uid) ? visibleOrder[next++] : uid
    );
};
