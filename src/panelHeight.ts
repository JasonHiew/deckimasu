import { useLayoutEffect, useState } from "react";

// Steam ends the Quick Access Menu's scroll area where its button bar begins. Our tabs are
// position: fixed, so they can have a scroll area of their own, and that takes them out of this
// area: their height has to come from where it ends. It differs in a game and outside of one,
// and while the keyboard is open.
const scrollAreaOf = (element: HTMLElement): HTMLElement | null => {
    const view = element.ownerDocument.defaultView;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (/auto|scroll/.test(view?.getComputedStyle(parent).overflowY ?? "")) return parent;
    }
    return null;
};

// Less than this is a menu laid out in another way (VR), not a small one
const MIN_HEIGHT = 120;

/** The height from the top of an element to the end of the menu's scroll area; null if unknown */
export const usePanelHeight = (element: HTMLElement | null): number | null => {
    const [height, setHeight] = useState<number | null>(null);

    useLayoutEffect(() => {
        const area = element && scrollAreaOf(element);
        if (!element || !area) return;

        const measure = () => {
            // Nothing has a size while the menu is closed: keep the last height
            if (!area.clientHeight) return;
            const end = area.getBoundingClientRect().top + area.clientTop + area.clientHeight;
            const room = Math.floor(end - element.getBoundingClientRect().top);
            setHeight(room >= MIN_HEIGHT ? room : null);
        };

        measure();
        // The menu lives in a window of its own
        const Observer = (element.ownerDocument.defaultView as any)?.ResizeObserver ?? ResizeObserver;
        const observer = new Observer(measure);
        observer.observe(area);
        return () => observer.disconnect();
    }, [element]);

    return height;
};
