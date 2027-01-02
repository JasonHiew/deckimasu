// src/ButtonPresses.ts - Tells a single, double and triple press and a hold apart, so that one button can have several actions

export type Press = 'press' | 'double' | 'triple' | 'hold';
export type ActionId = 'translate' | 'toggle' | 'pause' | 'source' | 'retry';

// token: what the backend calls the button. key: the same for every action on the same physical button or key.
export type ButtonAction = { id: ActionId; token: string; key: string; press: Press };

// How long after a press the next one still belongs to it. Only buttons with a double or triple press wait for it.
const NEXT_PRESS_MS = 300;
export const HOLD_MS = 500;
// Translate has hold times of its own. Let go later than this, its hold was given up and is no press.
const TAP_MS = 400;

const TIMES: Record<Press, number> = { press: 1, double: 2, triple: 3, hold: 0 };

type Group = {
    token: string;
    // Actions by the number of presses. A hold of Translate is timed elsewhere.
    byTimes: Map<number, ActionId>;
    most: number;
    hold: ActionId | null;
    translateHolds: boolean;
    down: boolean;
    // The count of a press came a look before the press itself
    early: boolean;
    downAt: number;
    times: number;
    // This press has done its work, so letting go does nothing more.
    done: boolean;
    // The action that fired the moment the button went down
    instant: ActionId | null;
    timer: ReturnType<typeof setTimeout> | null;
};

export class ButtonPresses {
    private groups: Group[] = [];
    private counts: Record<string, number> | null = null;
    private fresh = true;

    // fire: instant says that the button is still down and up() will follow.
    // usedUp: the button is still down after a double or triple press, which must not go on as the hold for Translate.
    constructor(private fire: (id: ActionId, instant: boolean, usedUp: boolean) => void, private up: (id: ActionId) => void) { }

    setActions(actions: ButtonAction[]): void {
        this.reset();
        const byKey = new Map<string, Group>();
        for (const a of actions) {
            let g = byKey.get(a.key);
            if (!g) byKey.set(a.key, g = { token: a.token, byTimes: new Map(), most: 0, hold: null, translateHolds: false, down: false, early: false, downAt: 0, times: 0, done: false, instant: null, timer: null });
            if (a.press === 'hold') {
                if (a.id === 'translate') g.translateHolds = true;
                else g.hold = g.hold ?? a.id;
            } else if (!g.byTimes.has(TIMES[a.press])) {
                g.byTimes.set(TIMES[a.press], a.id);
                g.most = Math.max(g.most, TIMES[a.press]);
            }
        }
        this.groups = [...byKey.values()].filter(g => g.most > 0 || g.hold);
    }

    // Forgets every press that is under way, and what was counted so far.
    reset(): void {
        for (const g of this.groups) {
            this.stop(g);
            g.down = g.done = g.early = false;
            g.instant = null;
            g.times = 0;
        }
        this.counts = null;
        this.fresh = true;
    }

    // Translate has started from its hold, so this press is used up.
    translateFired(): void {
        for (const g of this.groups) {
            if (!g.translateHolds) continue;
            this.stop(g);
            g.done = true;
            g.times = 0;
        }
    }

    // One look at the buttons. The counts tell of presses that were over before anyone looked.
    update(names: Set<string>, counts: Record<string, number> | undefined): void {
        const before = this.counts;
        this.counts = counts ? { ...counts } : null;
        const fresh = this.fresh;
        this.fresh = false;
        for (const g of this.groups) {
            const held = names.has(g.token);
            const counted = before && counts ? (counts[g.token] ?? 0) - (before[g.token] ?? 0) : 0;
            const early = g.early;
            g.early = counted > 0 && !held;
            // What was down before anyone listened, or was counted already, is no new press.
            if (held && !g.down && counted === 0 && (fresh || early)) {
                g.down = g.done = true;
                continue;
            }
            // Without counts the button itself tells.
            const presses = Math.min(3, Math.max(counted, held && !g.down ? 1 : 0));
            for (let i = 0; i < presses; i++) {
                if (g.down) this.release(g);
                this.pressDown(g, held);
            }
            if (g.down && !held) this.release(g);
        }
    }

    private stop(g: Group): void {
        if (g.timer) clearTimeout(g.timer);
        g.timer = null;
    }

    private pressDown(g: Group, held: boolean): void {
        this.stop(g);
        g.down = true;
        g.downAt = Date.now();
        g.done = false;
        g.times++;
        const holds = g.hold !== null || g.translateHolds;
        if (g.most > 0 && g.times >= g.most && (g.times > 1 || !holds)) {
            const id = g.byTimes.get(g.most)!;
            const several = g.most > 1;
            g.times = 0;
            g.done = true;
            g.instant = several ? null : id;
            this.fire(id, !several, several && held && g.translateHolds);
        } else if (g.hold && g.times === 1) {
            g.timer = setTimeout(() => {
                g.timer = null;
                g.done = true;
                g.times = 0;
                this.fire(g.hold!, false, false);
            }, HOLD_MS);
        }
    }

    private release(g: Group): void {
        g.down = false;
        if (g.instant) {
            const id = g.instant;
            g.instant = null;
            this.up(id);
        }
        if (g.done) return;
        this.stop(g);
        if (g.translateHolds && Date.now() - g.downAt > TAP_MS) {
            g.times = 0;
            return;
        }
        const finish = () => {
            g.timer = null;
            const id = g.byTimes.get(g.times);
            g.times = 0;
            if (id) this.fire(id, false, false);
        };
        if (g.times >= g.most) finish();
        else g.timer = setTimeout(finish, NEXT_PRESS_MS);
    }
}
