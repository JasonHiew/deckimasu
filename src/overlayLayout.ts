// overlayLayout.ts - Keeps the overlay's text boxes from covering each other's text
//
// A box is drawn a little larger than the text in the game, and its text can need more
// room than the game's: a longer translation, larger Font Scaling, furigana. Where
// boxes are close, that covers the text next to it. Only then are boxes changed: their
// empty edges are cut, the texts move apart a little, and what still does not fit gets
// smaller. Texts move further only when that is not enough either.

export interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

/** A label as drawn, in pixels on the screenshot */
export interface DrawnLabel {
    frame: Box;
    /** Where the characters are, without the padding and line spacing around them */
    text: Box;
    /** The element that holds the text */
    block: Box;
}

export interface Label {
    /** The box of the game's text, on screen */
    game: Box;
    /** The size it is drawn with at scale 1 */
    fontSize: number;
    /** The sizes it may shrink to where there is no room: the last only if it still does not fit */
    preferredSize: number;
    smallestSize: number;
}

/** Where a label goes instead */
export interface LabelFit {
    frame: Box;
    block: Box;
    scale: number;
    dx: number;
    dy: number;
    /** Larger boxes are drawn below smaller ones */
    layer: number;
}

const SCALE_STEP = 0.92;
const TOLERANCE = 1;
const SIDE_GAP = 2; // kept free left and right of a text
const ROUNDS = 40;

/** One pixel of the Deck's own 1280x800 screen, in the pixels of this one */
export const screenUnit = (width: number, height: number): number => Math.min(width / 1280, height / 800);

const overlap = (a: Box, b: Box) => ({
    x: Math.min(a.right, b.right) - Math.max(a.left, b.left),
    y: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
});
const covers = (a: Box, b: Box) => {
    const o = overlap(a, b);
    return o.x > TOLERANCE && o.y > TOLERANCE;
};
const moved = (b: Box, dx: number, dy: number): Box =>
    ({ left: b.left + dx, top: b.top + dy, right: b.right + dx, bottom: b.bottom + dy });
const grown = (b: Box, x: number, y = 0): Box =>
    ({ left: b.left - x, top: b.top - y, right: b.right + x, bottom: b.bottom + y });
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

// Which way two boxes are next to each other in the game, and which one comes first
function arrangement(a: Box, b: Box, aFirst: boolean): { axis: 'x' | 'y'; sign: 1 | -1 } {
    const dx = (b.left + b.right - a.left - a.right) / Math.max(1, a.right - a.left + b.right - b.left);
    const dy = (b.top + b.bottom - a.top - a.bottom) / Math.max(1, a.bottom - a.top + b.bottom - b.top);
    const axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    const d = axis === 'x' ? dx : dy;
    return { axis, sign: d > 0 || (d === 0 && aFirst) ? 1 : -1 };
}

// Moves texts apart, each at most as far as its limit and not off the screen
function moveApart(game: Box[], texts: Box[], limits: number[], width: number, height: number): { x: number; y: number }[] {
    const bounds = texts.map((t, i) => ({
        x: [Math.max(-limits[i], Math.min(0, -t.left)), Math.min(limits[i], Math.max(0, width - t.right))],
        y: [Math.max(-limits[i], Math.min(0, -t.top)), Math.min(limits[i], Math.max(0, height - t.bottom))],
    }));
    // Starting inside the screen
    const offsets = texts.map((t, i) => ({
        x: clamp(Math.min(0, width - t.right) || Math.max(0, -t.left), -limits[i], limits[i]),
        y: clamp(Math.min(0, height - t.bottom) || Math.max(0, -t.top), -limits[i], limits[i]),
    }));
    const pairs: { i: number; j: number; axis: 'x' | 'y'; sign: number }[] = [];
    texts.forEach((a, i) => texts.forEach((b, j) => {
        const reach = limits[i] + limits[j] + SIDE_GAP * 2;
        if (i < j && covers(grown(a, reach, reach), b)) pairs.push({ i, j, ...arrangement(game[i], game[j], i < j) });
    }));
    const push = (k: number, axis: 'x' | 'y', by: number) => {
        const from = offsets[k][axis];
        offsets[k][axis] = clamp(from + by, bounds[k][axis][0], bounds[k][axis][1]);
        return Math.abs(offsets[k][axis] - from);
    };
    for (let round = 0; round < ROUNDS; round++) {
        let most = 0;
        for (const { i, j, axis, sign } of pairs) {
            const a = texts[i], b = texts[j], p = offsets[i], q = offsets[j];
            const x = Math.min(a.right + p.x, b.right + q.x) - Math.max(a.left + p.x, b.left + q.x) + SIDE_GAP * 2;
            if (x <= 0.5) continue;
            const y = Math.min(a.bottom + p.y, b.bottom + q.y) - Math.max(a.top + p.y, b.top + q.y);
            if (y <= 0.5) continue;
            const depth = axis === 'x' ? x : y;
            // What one cannot give way, the other does
            const byI = push(i, axis, -sign * depth / 2);
            const byJ = push(j, axis, sign * (depth - byI));
            const rest = depth - byI - byJ;
            if (rest > 0.01) push(i, axis, -sign * rest);
            most = Math.max(most, byI + byJ);
        }
        if (most < 0.1) break;
    }
    return offsets;
}

/**
 * Places for the labels where none covers another one's text, as far as there is room,
 * or null when nothing is covered or off the screen and they can stay as they are.
 * @param measure how labels are drawn with their font sizes multiplied by scales (by index), all at
 *   once: the browser lays out the page again for every change that is measured
 */
export function separateLabels(
    labels: Label[],
    width: number,
    height: number,
    measure: (indexes: number[], scales: number[]) => DrawnLabel[],
): LabelFit[] | null {
    const game = labels.map(label => label.game);
    const scales = game.map(() => 1);
    const natural = measure(game.map((_, i) => i), scales);
    const isCovered = natural.some((a, i) => natural.some((b, j) => i !== j && covers(a.frame, b.text)));
    const isOutside = natural.some(({ text: t }) =>
        t.left < -TOLERANCE || t.top < -TOLERANCE || t.right > width + TOLERANCE || t.bottom > height + TOLERANCE);
    if (!isCovered && !isOutside) return null;

    // Half a line, so a text stays where it is in the game. A line and a half only for
    // texts that are still covered at their smallest
    const near = labels.map(({ fontSize }) => clamp(fontSize * 0.5, 6, 16));
    const far = labels.map(({ fontSize }) => clamp(fontSize * 1.5, 12, 40));
    const preferred = labels.map(label => label.preferredSize);
    const smallest = labels.map(label => label.smallestSize);
    const stages = [{ limits: near, floor: preferred }, { limits: far, floor: preferred }, { limits: far, floor: smallest }];
    let stage = 0;
    const drawn = [...natural];
    const canShrink = (i: number) => labels[i].fontSize * scales[i] * SCALE_STEP >= stages[stage].floor[i];
    const overflows = (i: number) => {
        const t = drawn[i].text;
        const g = grown(game[i], TOLERANCE * 2, TOLERANCE * 2);
        return t.left < g.left || t.right > g.right || t.top < g.top || t.bottom > g.bottom;
    };

    let offsets: { x: number; y: number }[];
    let texts: Box[];
    let left: [number, number][];
    for (;;) {
        offsets = moveApart(game, drawn.map(d => d.text), stages[stage].limits, width, height);
        texts = drawn.map((d, i) => moved(d.text, offsets[i].x, offsets[i].y));
        left = [];
        texts.forEach((a, i) => texts.forEach((b, j) => { if (i < j && covers(a, b)) left.push([i, j]); }));

        const shrink = new Set<number>();
        for (const pair of left) {
            const able = pair.filter(canShrink);
            // The one that outgrew its place gives way first
            const outgrown = able.filter(overflows);
            (outgrown.length > 0 ? outgrown : able).forEach(i => shrink.add(i));
        }
        if (shrink.size === 0) {
            if (left.length === 0 || stage === stages.length - 1) break;
            stage++;
            continue;
        }
        shrink.forEach(i => { scales[i] *= SCALE_STEP; });
        const shrunk = [...shrink];
        measure(shrunk, scales).forEach((label, k) => { drawn[shrunk[k]] = label; });
    }

    // Boxes still cover the game's own text. One above another ends before the text of
    // the one below; the other way around there is nothing to hide
    const frames = texts.map((t, i) => {
        const stays = scales[i] === 1 && Math.abs(offsets[i].x) < 0.5 && Math.abs(offsets[i].y) < 0.5;
        const base = stays ? natural[i].frame : grown(game[i], 4, 4);
        const own = grown(t, 2, 1);
        return {
            left: Math.min(base.left, own.left), top: Math.min(base.top, own.top),
            right: Math.max(base.right, own.right), bottom: Math.max(base.bottom, own.bottom),
        };
    });
    const area = (b: Box) => (b.right - b.left) * (b.bottom - b.top);
    const order = frames.map((_, i) => i).sort((a, b) => area(frames[b]) - area(frames[a]) || a - b);
    const cut = frames.map(f => ({ ...f }));
    order.forEach((above, position) => order.slice(0, position).forEach(below => {
        const own = texts[above];
        const other = texts[below];
        if (!covers(cut[above], other) || covers(own, other)) return;
        const o = overlap(own, other);
        const [start, end] = o.x < o.y ? ['left', 'right'] as const : ['top', 'bottom'] as const;
        if (own[start] + own[end] <= other[start] + other[end]) {
            cut[above][end] = Math.min(cut[above][end], (own[end] + other[start]) / 2);
        } else {
            cut[above][start] = Math.max(cut[above][start], (own[start] + other[end]) / 2);
        }
    }));

    return game.map((_, i) => ({
        frame: cut[i],
        block: moved(drawn[i].block, offsets[i].x, offsets[i].y),
        scale: scales[i],
        dx: offsets[i].x,
        dy: offsets[i].y,
        layer: order.indexOf(i) + 1,
    }));
}
