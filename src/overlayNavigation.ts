// overlayNavigation.ts - Which text box each direction of the D-pad or stick picks on the overlay

import type { TextRegion } from "./TextRecognizer";

type Rect = TextRegion["rect"];
export type Direction = 'up' | 'down' | 'left' | 'right';
type Links = Record<Direction, number | null>;

const DIRECTIONS: Direction[] = ['down', 'right', 'up', 'left'];
const OPPOSITE: Record<Direction, Direction> = { up: 'down', down: 'up', left: 'right', right: 'left' };

// The two boxes as seen along the pressed direction, which then always points
// to higher numbers: [start, end] along it, and [start, end] across it
function along(r: Rect, direction: Direction): [number, number, number, number] {
    switch (direction) {
        case 'down': return [r.top, r.bottom, r.left, r.right];
        case 'up': return [-r.bottom, -r.top, r.left, r.right];
        case 'right': return [r.left, r.right, r.top, r.bottom];
        case 'left': return [-r.right, -r.left, r.top, r.bottom];
    }
}

// How far b is from a in a direction, or Infinity when it does not lie that way.
// Distances are taken between the edges: with centers, a short line right below a
// long one counted as far off to the side, and was skipped
function distance(a: Rect, b: Rect, direction: Direction): number {
    const [a0, a1, a2, a3] = along(a, direction);
    const [b0, b1, b2, b3] = along(b, direction);
    const ahead = (b0 + b1 - a0 - a1) / 2;
    if (ahead <= 0) return Infinity;
    // From 0 (centered on each other) to 1 (side by side) and more (apart). Boxes of
    // one row are not below each other just because one sits a few pixels lower
    const apart = ahead / Math.max(1, (a1 - a0 + b1 - b0) / 2);
    const apartAcross = Math.abs(b2 + b3 - a2 - a3) / Math.max(1, a3 - a2 + b3 - b2);
    if (apart < 0.7 && apart < apartAcross) return Infinity;

    const gap = Math.max(0, b0 - a1);
    const gapAcross = Math.max(0, b2 - a3, a2 - b3);
    // Between boxes about as near, the one in line with this one
    const size = Math.min(a1 - a0, b1 - b0);
    const offLine = Math.min(Math.abs(b2 - a2), Math.abs(b3 - a3), Math.abs(b2 + b3 - a2 - a3) / 2);
    return gap + Math.min(ahead, size) * 0.5 + gapAcross * 2 + Math.min(offLine * 0.1, size * 0.4);
}

/** The top-left box, where the selection starts */
export function firstBox(rects: Rect[]): number {
    let best = 0;
    rects.forEach((r, i) => {
        const b = rects[best];
        if (r.top < b.top - 4 || (Math.abs(r.top - b.top) <= 4 && r.left < b.left)) best = i;
    });
    return best;
}

/**
 * The box each direction leads to from every box. It is the nearest one that way,
 * and where that alone would leave a box out, the nearest way in and out is added,
 * so that every box can be reached from every other one.
 */
export function linkBoxes(rects: Rect[]): Links[] {
    const links: Links[] = rects.map((a, i) => {
        const nearest = (direction: Direction) => {
            let best: number | null = null;
            let bestDistance = Infinity;
            rects.forEach((b, j) => {
                const d = i === j ? Infinity : distance(a, b, direction);
                if (d < bestDistance) {
                    bestDistance = d;
                    best = j;
                }
            });
            return best;
        };
        return { up: nearest('up'), down: nearest('down'), left: nearest('left'), right: nearest('right') };
    });
    if (rects.length < 2) return links;

    // Order of the boxes along a direction, where no two are level
    const before = (i: number, j: number, direction: Direction) => {
        const [i0, i1] = along(rects[i], direction);
        const [j0, j1] = along(rects[j], direction);
        if (i0 + i1 !== j0 + j1) return i0 + i1 < j0 + j1;
        return direction === 'down' || direction === 'right' ? i < j : i > j;
    };
    // Straight-line-like distance for boxes distance() does not see that way
    const detour = (i: number, j: number, direction: Direction) => {
        const d = distance(rects[i], rects[j], direction);
        if (d !== Infinity) return d;
        const [a0, a1, a2, a3] = along(rects[i], direction);
        const [b0, b1, b2, b3] = along(rects[j], direction);
        return 1000 + Math.abs(b0 + b1 - a0 - a1) + Math.abs(b2 + b3 - a2 - a3);
    };
    const reach = (from: number, next: (i: number) => (number | null)[]) => {
        const seen = new Set([from]);
        for (const i of seen) next(i).forEach(j => { if (j !== null) seen.add(j); });
        return seen;
    };
    const start = firstBox(rects);
    // Boxes one can go to from the start and come back from
    const connected = () => {
        const there = reach(start, i => DIRECTIONS.map(d => links[i][d]));
        const back = reach(start, i => links.map((l, j) => DIRECTIONS.some(d => l[d] === i) ? j : null));
        return new Set([...there].filter(i => back.has(i)));
    };

    // Every round puts one more box in between two connected ones (or after the last
    // one in its direction), which keeps the way between those two
    for (let inside = connected(); inside.size < rects.length; inside = connected()) {
        let best: { from: number; to: number; direction: Direction; next: number | null } | null = null;
        let bestDistance = Infinity;
        for (const from of inside) {
            for (const direction of DIRECTIONS) {
                const old = links[from][direction];
                const next = old !== null && inside.has(old) ? old : null;
                rects.forEach((_, to) => {
                    if (inside.has(to) || !before(from, to, direction)) return;
                    if (next !== null && !before(to, next, direction)) return;
                    const d = detour(from, to, direction);
                    if (d < bestDistance) {
                        bestDistance = d;
                        best = { from, to, direction, next };
                    }
                });
            }
        }
        if (!best) break; // cannot happen: following a direction always ends at such a place
        const { from, to, direction, next } = best as { from: number; to: number; direction: Direction; next: number | null };
        links[from][direction] = to;
        if (next !== null) links[to][direction] = next;
        else links[to][OPPOSITE[direction]] = from;
    }
    return links;
}
