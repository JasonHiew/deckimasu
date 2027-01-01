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

const SMALLEST_FONT = 11; // px; text that is smaller already is not made any smaller
const SMALLEST_SCALE = 0.6; // of the size that fills the game's box, without Font Scaling
const SCALE_STEP = 0.92;
const TOLERANCE = 1;
const SIDE_GAP = 2; // kept free left and right of a text
const ROUNDS = 60;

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
    const offsets = texts.map(() => ({ x: 0, y: 0 }));
    const bounds = texts.map((t, i) => ({
        x: [Math.max(-limits[i], Math.min(0, -t.left)), Math.min(limits[i], Math.max(0, width - t.right))],
        y: [Math.max(-limits[i], Math.min(0, -t.top)), Math.min(limits[i], Math.max(0, height - t.bottom))],
    }));
    const pairs: { i: number; j: number; axis: 'x' | 'y'; sign: number }[] = [];
    texts.forEach((a, i) => texts.forEach((b, j) => {
        const reach = limits[i] + limits[j] + SIDE_GAP * 2;
        if (i < j && covers(grown(a, reach, reach), b)) pairs.push({ i, j, ...arrangement(game[i], game[j], i < j) });
    }));
    for (let round = 0; round < ROUNDS; round++) {
        let changed = false;
        for (const { i, j, axis, sign } of pairs) {
            const o = overlap(
                grown(moved(texts[i], offsets[i].x, offsets[i].y), SIDE_GAP),
                grown(moved(texts[j], offsets[j].x, offsets[j].y), SIDE_GAP),
            );
            if (o.x <= 0.5 || o.y <= 0.5) continue;
            const push = (k: number, by: number) => {
                const [min, max] = bounds[k][axis];
                const from = offsets[k][axis];
                offsets[k][axis] = clamp(from + by, min, max);
                return Math.abs(offsets[k][axis] - from);
            };
            // What one cannot give way, the other does
            const byI = push(i, -sign * o[axis] / 2);
            const byJ = push(j, sign * (o[axis] - byI));
            const rest = o[axis] - byI - byJ;
            if (rest > 0.01) push(i, -sign * rest);
            if (byI + byJ > 0.01) changed = true;
        }
        if (!changed) break;
    }
    return offsets;
}

/**
 * Places for the labels where none covers another one's text, as far as there is room,
 * or null when nothing is covered and they can stay as they are.
 * @param game the boxes of the game's text, on screen
 * @param fontSizes font sizes the labels are drawn with at scale 1
 * @param fontScale the Font Scaling those sizes include
 * @param measure how a label is drawn with its font size multiplied by scale
 */
export function separateLabels(
    game: Box[],
    fontSizes: number[],
    fontScale: number,
    width: number,
    height: number,
    measure: (index: number, scale: number) => DrawnLabel,
): LabelFit[] | null {
    const natural = game.map((_, i) => measure(i, 1));
    const isCovered = natural.some((a, i) => natural.some((b, j) => i !== j && covers(a.frame, b.text)));
    if (!isCovered) return null;

    // Half a line, so a text stays where it is in the game. A line and a half only for
    // texts that are still covered at their smallest
    let limits = fontSizes.map(size => clamp(size * 0.5, 6, 16));
    const farLimits = fontSizes.map(size => clamp(size * 1.5, 12, 40));
    const scales = game.map(() => 1);
    const drawn = [...natural];
    const canShrink = (i: number) => {
        const next = scales[i] * SCALE_STEP;
        return next >= SMALLEST_SCALE / fontScale && fontSizes[i] * next >= SMALLEST_FONT;
    };
    const overflows = (i: number) => {
        const t = drawn[i].text;
        const g = grown(game[i], TOLERANCE * 2, TOLERANCE * 2);
        return t.left < g.left || t.right > g.right || t.top < g.top || t.bottom > g.bottom;
    };

    let offsets: { x: number; y: number }[];
    let texts: Box[];
    let left: [number, number][];
    for (;;) {
        offsets = moveApart(game, drawn.map(d => d.text), limits, width, height);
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
            if (left.length === 0 || limits === farLimits) break;
            limits = farLimits;
            continue;
        }
        shrink.forEach(i => {
            scales[i] *= SCALE_STEP;
            drawn[i] = measure(i, scales[i]);
        });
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
