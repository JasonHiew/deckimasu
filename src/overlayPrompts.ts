// overlayPrompts.ts - Keeps what is drawn over the overlay (button prompts, badges) off the picked text box

import type { Box } from "./overlayLayout";

/** How far a prompt is from its own place, or 'hidden' when there is no room for it nearby */
export type PromptPlace = { x: number; y: number } | 'hidden';

const HOME = { x: 0, y: 0 };
const BOX_MARGIN = 6; // the box's outline, and a little air
const PROMPT_MARGIN = 8;
const SCREEN_MARGIN = 8;

const touches = (a: Box, b: Box, margin: number) =>
    a.left < b.right + margin && a.right > b.left - margin && a.top < b.bottom + margin && a.bottom > b.top - margin;
const at = (b: Box, { x, y }: { x: number; y: number }): Box =>
    ({ left: b.left + x, top: b.top + y, right: b.right + x, bottom: b.bottom + y });

/**
 * Places for the prompts where they cover neither the picked box nor each other.
 * @param homes their own places, by name
 * @param current where they are now: they stay there while that is clear, so that they do
 *   not jump about while boxes are stepped through. Without it they go back if they can
 */
export function placePrompts(
    homes: Record<string, Box>,
    picked: Box | null,
    width: number,
    height: number,
    current: Record<string, PromptPlace> = {},
): Record<string, PromptPlace> {
    const names = Object.keys(homes);
    const places: Record<string, PromptPlace> = {};
    const taken: Box[] = [];
    const isClear = (box: Box) => !(picked && touches(box, picked, BOX_MARGIN))
        && !taken.some(other => touches(box, other, PROMPT_MARGIN - 1));
    const settle = (name: string, place: PromptPlace) => {
        places[name] = place;
        if (place !== 'hidden') taken.push(at(homes[name], place));
    };

    // Those that need not move come first, so the others make way for them
    for (const name of names) {
        const now = current[name] ?? HOME;
        if (now !== 'hidden' && isClear(at(homes[name], now))) settle(name, now);
    }
    for (const name of names) {
        if (places[name]) continue;
        const home = homes[name];
        const obstacles = [...(picked ? [{ box: picked, margin: BOX_MARGIN }] : []), ...taken.map(box => ({ box, margin: PROMPT_MARGIN }))];
        const xs = [0, ...obstacles.flatMap(({ box, margin }) => [box.left - margin - home.right, box.right + margin - home.left])];
        const ys = [0, ...obstacles.flatMap(({ box, margin }) => [box.top - margin - home.bottom, box.bottom + margin - home.top])];
        let best: PromptPlace = 'hidden';
        // Further away it would be somewhere one does not look for it
        let bestDistance = height * 0.35;
        for (const x of xs) {
            for (const y of ys) {
                const box = at(home, { x, y });
                const distance = Math.hypot(x, y);
                const isOnScreen = (x === 0 || (box.left >= SCREEN_MARGIN && box.right <= width - SCREEN_MARGIN))
                    && (y === 0 || (box.top >= SCREEN_MARGIN && box.bottom <= height - SCREEN_MARGIN));
                if (distance < bestDistance && isOnScreen && isClear(box)) {
                    best = { x, y };
                    bestDistance = distance;
                }
            }
        }
        settle(name, best);
    }
    return places;
}
