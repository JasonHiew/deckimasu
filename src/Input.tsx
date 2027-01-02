import { call } from '@decky/api';
import { logger } from './Logger';
import { ActionId, ButtonAction, ButtonPresses, HOLD_MS, Press } from './ButtonPresses';

export const enum Button {
    R2 = 0,
    L2 = 1,
    R1 = 2,
    L1 = 3,
    Y = 4,
    B = 5,
    X = 6,
    A = 7,
    DPAD_UP = 8,
    DPAD_RIGHT = 9,
    DPAD_LEFT = 10,
    DPAD_DOWN = 11,
    SELECT = 12,
    STEAM = 13,
    HOME = 13,
    START = 14,
    L5 = 15,
    R5 = 16,
    LEFT_TOUCHPAD_CLICK = 17,
    RIGHT_TOUCHPAD_CLICK = 18,
    LEFT_TOUCHPAD_TOUCH = 19,
    RIGHT_TOUCHPAD_TOUCH = 20,
    L3 = 22,
    R3 = 26,
    MUTE_DUALSENSE = 29,
    L4 = 9 + 32,
    R4 = 10 + 32,
    LEFT_JOYSTICK_TOUCH = 14 + 32,
    RIGHT_JOYSTICK_TOUCH = 15 + 32,
    QUICK_ACCESS_MENU = 18 + 32,
    CUSTOM_SHORTCUT = 64,
}

export enum InputMode {
    L4_BUTTON = 0,    // L4 back button
    R4_BUTTON = 1,    // R4 back button
    L5_BUTTON = 2,    // L5 back button
    R5_BUTTON = 3,    // R5 back button
    L4_R4_COMBO = 4,  // L4 + R4 combination
    L5_R5_COMBO = 5,  // L5 + R5 combination
    TOUCHPAD_COMBO = 6, // Left touchpad touch + Right touchpad touch combination
    L3_BUTTON = 7,    // L3 stick click
    R3_BUTTON = 8,    // R3 stick click
    L3_R3_COMBO = 9,  // L3 + R3 combination
    CUSTOM = 10       // user-set binding (keyboard or controller button)
}

// Backend resolves this to the CUSTOM_SHORTCUT token
export interface CustomBinding {
    kind: 'evdev' | 'tokens';
    label: string;
    codes?: number[];
    names?: string[];
}

// Controller button names behind a binding, while a keyboard key only has its label.
const customNames = (custom: CustomBinding | null): string[] =>
    custom?.kind === 'tokens' && custom.names?.length ? custom.names : [custom?.label ?? 'Custom'];

// A separately-bound action's value is a button name, 'none' or a CUSTOM_* token backed by its stored binding.
export const actionButtons = (value: string, custom: CustomBinding | null): string[] => {
    if (value === 'none') return [];
    if (value === 'BOTH_PADS') return ['LEFT_PAD_TOUCH', 'RIGHT_PAD_TOUCH'];
    return value.startsWith('CUSTOM_') ? customNames(custom) : [value];
};

export const shortcutButtons = (mode: InputMode, custom: CustomBinding | null): string[] =>
    mode === InputMode.CUSTOM ? customNames(custom) : inputModeButtons(mode);

// Ctrl, Alt, Shift and Meta work with either side, so the right one counts as the left one.
const LEFT_SIDE: Record<number, number> = { 97: 29, 100: 56, 54: 42, 126: 125 };

// Tokens a custom binding occupies: controller names as-is, keyboard codes namespaced so they never collide with buttons.
export const bindingTokens = (b: CustomBinding | null): string[] => {
    if (!b) return [];
    if (b.kind === 'tokens') return b.names ?? [];
    if (b.kind === 'evdev') return (b.codes ?? []).map(c => `kbd:${LEFT_SIDE[c] ?? c}`);
    return [];
};

// Physical tokens an action's value occupies (BOTH_PADS spans both pads, custom pulls from its binding).
export const slotTokens = (value: string, custom: CustomBinding | null): string[] => {
    if (value === 'none') return [];
    if (value.startsWith('CUSTOM_')) return bindingTokens(custom);
    if (value === 'BOTH_PADS') return ['LEFT_PAD_TOUCH', 'RIGHT_PAD_TOUCH'];
    return [value];
};

export const mainTokens = (mode: InputMode, custom: CustomBinding | null): string[] =>
    mode === InputMode.CUSTOM ? bindingTokens(custom) : inputModeButtons(mode);

// The same for every action on the same button
export const buttonKey = (tokens: string[]): string => [...tokens].sort().join('+');

// With quick toggle on, the right half of a combo shortcut shows/hides labels by itself.
export const quickToggleLabel = (mode: InputMode): string | null => {
    switch (mode) {
        case InputMode.L4_R4_COMBO: return 'R4';
        case InputMode.L5_R5_COMBO: return 'R5';
        case InputMode.L3_R3_COMBO: return 'R3';
        case InputMode.TOUCHPAD_COMBO: return 'Right Pad Touch';
        default: return null;
    }
};

// Backend tokens a built-in shortcut is made of; CUSTOM resolves from its binding instead.
export const inputModeButtons = (mode: InputMode): string[] => {
    switch (mode) {
        case InputMode.L4_BUTTON: return ['L4'];
        case InputMode.R4_BUTTON: return ['R4'];
        case InputMode.L5_BUTTON: return ['L5'];
        case InputMode.R5_BUTTON: return ['R5'];
        case InputMode.L3_BUTTON: return ['L3'];
        case InputMode.R3_BUTTON: return ['R3'];
        case InputMode.L4_R4_COMBO: return ['L4', 'R4'];
        case InputMode.L5_R5_COMBO: return ['L5', 'R5'];
        case InputMode.L3_R3_COMBO: return ['L3', 'R3'];
        case InputMode.TOUCHPAD_COMBO: return ['LEFT_PAD_TOUCH', 'RIGHT_PAD_TOUCH'];
        default: return [];
    }
};

// Backend token for the right half of a combo shortcut, the same name secondary actions are stored under.
export const quickToggleButton = (mode: InputMode): string | null => {
    switch (mode) {
        case InputMode.L4_R4_COMBO: return 'R4';
        case InputMode.L5_R5_COMBO: return 'R5';
        case InputMode.L3_R3_COMBO: return 'R3';
        case InputMode.TOUCHPAD_COMBO: return 'RIGHT_PAD_TOUCH';
        default: return null;
    }
};

export enum ActionType {
    TRANSLATE = 0,
    DISMISS = 1,
    TOGGLE_TRANSLATIONS = 2,
    PREWARM_LIVE = 3,   // live-mode hold began: start loading now
    CANCEL_LIVE = 4,    // live-mode hold released before it completed
    TOGGLE_RELEASED = 5,  // the quick toggle button went up again
    TOGGLE_CANCELLED = 6  // the quick toggle press turned out to be the start of the combo
}

export interface ProgressInfo {
    active: boolean;
    progress: number;
    forDismiss: boolean;
    forLive?: boolean; // this hold starts Live
}

// Buttons used to navigate the overlay and dictionary popup
// 'source' is no button: the one the user chose for switching the text was pressed
export type NavButton = 'source' | 'up' | 'down' | 'left' | 'right' | 'a' | 'b' | 'x' | 'y' | 'l1' | 'r1' | 'select' | 'start';

const NAV_BUTTON_MAP: Record<string, NavButton> = {
    'DPAD_UP': 'up',
    'DPAD_DOWN': 'down',
    'DPAD_LEFT': 'left',
    'DPAD_RIGHT': 'right',
    // Analog sticks act like the D-pad (the backend turns pushes into presses, with repeat)
    'LSTICK_UP': 'up',
    'LSTICK_DOWN': 'down',
    'LSTICK_LEFT': 'left',
    'LSTICK_RIGHT': 'right',
    'RSTICK_UP': 'up',
    'RSTICK_DOWN': 'down',
    'RSTICK_LEFT': 'left',
    'RSTICK_RIGHT': 'right',
    'A': 'a',
    'B': 'b',
    'X': 'x',
    'Y': 'y',
    'L1': 'l1',
    'R1': 'r1',
    'SELECT': 'select',
    'START': 'start',
};

// Mapping from hidraw button names to Button enum
const HIDRAW_BUTTON_MAP: Record<string, Button> = {
    'A': Button.A,
    'B': Button.B,
    'X': Button.X,
    'Y': Button.Y,
    'L1': Button.L1,
    'R1': Button.R1,
    'L2': Button.L2,
    'R2': Button.R2,
    'L3': Button.L3,
    'R3': Button.R3,
    'L4': Button.L4,
    'R4': Button.R4,
    'L5': Button.L5,
    'R5': Button.R5,
    'DPAD_UP': Button.DPAD_UP,
    'DPAD_DOWN': Button.DPAD_DOWN,
    'DPAD_LEFT': Button.DPAD_LEFT,
    'DPAD_RIGHT': Button.DPAD_RIGHT,
    'SELECT': Button.SELECT,
    'START': Button.START,
    'STEAM': Button.STEAM,
    'QAM': Button.QUICK_ACCESS_MENU,
    'LEFT_PAD_TOUCH': Button.LEFT_TOUCHPAD_TOUCH,
    'RIGHT_PAD_TOUCH': Button.RIGHT_TOUCHPAD_TOUCH,
    'LEFT_PAD_CLICK': Button.LEFT_TOUCHPAD_CLICK,
    'RIGHT_PAD_CLICK': Button.RIGHT_TOUCHPAD_CLICK,
    'CUSTOM_SHORTCUT': Button.CUSTOM_SHORTCUT,
};

// How long a press of a shared button may last before the hold for Translate shows.
const SHARED_QUIET_MS = 200;

export class Input {
    private onButtonsPressedListeners: Array<(actionType: ActionType) => void> = [];
    private onProgressListeners: Array<(progressInfo: ProgressInfo) => void> = [];
    private anyButtonPressedListeners: Array<() => void> = [];
    private touchStartTime: number | null = null;

    private pollingInterval: ReturnType<typeof setInterval> | null = null;
    private pollingRate = 100; // 10Hz polling

    // Health tracking
    private lastInputTime: number = 0;
    private healthCheckInterval: ReturnType<typeof setInterval> | null = null;
    private inputHealthy: boolean = true;
    private healthCheckEnabled: boolean = true;

    // Button state tracking (reusing for compatibility)
    private leftTouchpadTouched = false;
    private rightTouchpadTouched = false;
    private timeoutId: ReturnType<typeof setTimeout> | null = null;
    private animationFrameId: number | null = null;

    private inCooldown = false;
    private lastActionTime = 0;
    private clearCooldownTimeoutId: ReturnType<typeof setTimeout> | null = null;
    private cooldownDuration = 150; // 0.15s cooldown

    private inputMode: InputMode = InputMode.L5_BUTTON;

    private translateHoldTime = 1000;
    private dismissHoldTime = 500;

    private overlayVisible = false;
    private waitingForRelease = false;

    // Track previous buttons state
    private previousButtons: Button[] = [];

    // Enabled state
    private enabled: boolean = true;

    // Quick toggle setting - allows right button to toggle overlay in combo modes
    private quickToggleEnabled: boolean = false;
    private quickToggleDown: boolean = false;
    private assignedButtons = new Set<string>();

    // Live mode loads during the hold: prewarm on press, commit on hold-complete, cancel on early release.
    private liveActivation: boolean = false;
    private liveHoldPrewarmed: boolean = false;

    // Track currently pressed buttons (using Button enum values now)
    private currentlyPressedButtons: Set<Button> = new Set();

    // Actions with a button of their own, and Translate where it is not held
    private presses = new ButtonPresses(
        (id, instant, usedUp) => this.firePress(id, instant, usedUp),
        id => this.actionUpListeners.forEach(cb => cb(id)));
    private actionListeners: Array<(id: ActionId, instant: boolean) => void> = [];
    private actionUpListeners: Array<(id: ActionId) => void> = [];
    // Whether a hold starts Translate, and whether the same button has other actions
    private translateHeld = true;
    private translateShared = false;
    private prewarmTimer: ReturnType<typeof setTimeout> | null = null;

    // Overlay navigation: press counts from the last poll, diffed to find taps
    private navListeners: Array<(button: NavButton) => void> = [];
    private lastPressCounts: Record<string, number> | null = null;
    private lastPressedNames: Set<string> = new Set();

    constructor() {
        logger.info('Input', 'Initializing with hidraw-based detection');
        this.startHidrawPolling();
        this.startHealthCheck();
    }

    // Start polling the backend for hidraw button state
    private startHidrawPolling(): void {
        logger.info('Input', 'Starting hidraw button state polling');

        this.pollingInterval = setInterval(async () => {
            await this.pollButtonState();
        }, this.pollingRate);

        this.inputHealthy = true;
        logger.info('Input', 'Hidraw polling started');
    }

    // Poll the backend for complete button state (not individual events)
    // This is more reliable when multiple frontend instances are polling
    private async pollButtonState(): Promise<void> {
        if (!this.enabled) return;

        try {
            const result = await call<[], { success: boolean; buttons: string[]; presses?: Record<string, number> }>('get_hidraw_button_state');

            if (result && result.success && result.buttons) {
                this.presses.update(new Set([...result.buttons, ...(result.buttons.includes('LEFT_PAD_TOUCH') && result.buttons.includes('RIGHT_PAD_TOUCH') ? ['BOTH_PADS'] : [])]), result.presses);
                this.handleButtonState(result.buttons);
                this.handleNavPresses(result.buttons, result.presses);
            }
        } catch (error) {
            // Silently handle polling errors to avoid log spam
            // Health check will handle reconnection if needed
        }
    }

    // Handle the complete button state from backend
    private handleButtonState(buttonNames: string[]): void {
        this.lastInputTime = Date.now();
        this.inputHealthy = true;

        // Convert button names to Button enum values
        const newPressedButtons = new Set<Button>();
        for (const name of buttonNames) {
            const button = HIDRAW_BUTTON_MAP[name];
            if (button !== undefined) {
                newPressedButtons.add(button);
            }
        }

        // Check if the button state actually changed
        const stateChanged = this.hasButtonSetChanged(newPressedButtons);

        if (stateChanged) {
            // Log the change
            const buttonList = Array.from(newPressedButtons).map(b => {
                const entry = Object.entries(HIDRAW_BUTTON_MAP).find(([_, v]) => v === b);
                return entry ? entry[0] : b.toString();
            }).join(',');
            logger.debug('Input', `Button state changed: [${buttonList}]`);

            // Touchpad-touch is excluded: it fires from resting fingers, not deliberate input.
            const newlyPressed: Button[] = [];
            for (const b of newPressedButtons) {
                if (this.currentlyPressedButtons.has(b)) continue;
                if (b === Button.LEFT_TOUCHPAD_TOUCH || b === Button.RIGHT_TOUCHPAD_TOUCH) continue;
                newlyPressed.push(b);
            }
            if (newlyPressed.length > 0) {
                for (const cb of this.anyButtonPressedListeners) {
                    try { cb(); } catch (err) { logger.warn('Input', 'anyButton listener failed', err); }
                }
            }

            // Update the current state
            this.currentlyPressedButtons = newPressedButtons;

            // Process the new state
            this.processButtonState();
        }
    }

    // Emits a nav event for every D-pad/face/shoulder press since the last poll.
    // Press counts catch taps shorter than the poll interval; older backends
    // without counts fall back to comparing held-button snapshots.
    private handleNavPresses(buttonNames: string[], presses?: Record<string, number>): void {
        const pressed: NavButton[] = [];

        if (presses) {
            const previous = this.lastPressCounts;
            this.lastPressCounts = { ...presses };
            if (previous) {
                for (const [name, count] of Object.entries(presses)) {
                    const nav = NAV_BUTTON_MAP[name];
                    if (!nav) continue;
                    // A drop means the monitor restarted; just take the new baseline
                    const delta = count - (previous[name] ?? 0);
                    for (let i = 0; i < Math.min(delta, 3); i++) pressed.push(nav);
                }
            }
        } else {
            for (const name of buttonNames) {
                const nav = NAV_BUTTON_MAP[name];
                if (nav && !this.lastPressedNames.has(name)) pressed.push(nav);
            }
        }
        this.lastPressedNames = new Set(buttonNames);

        if (!this.enabled || !this.overlayVisible || pressed.length === 0) return;
        for (const nav of pressed) {
            logger.debug('Input', `Nav button: ${nav}`);
            this.navListeners.forEach(cb => cb(nav));
        }
    }

    onNavButton(callback: (button: NavButton) => void): void {
        this.navListeners.push(callback);
    }

    offNavButton(callback: (button: NavButton) => void): void {
        const idx = this.navListeners.indexOf(callback);
        if (idx !== -1) this.navListeners.splice(idx, 1);
    }

    // Check if the button set has changed
    private hasButtonSetChanged(newButtons: Set<Button>): boolean {
        if (newButtons.size !== this.currentlyPressedButtons.size) {
            return true;
        }
        for (const button of newButtons) {
            if (!this.currentlyPressedButtons.has(button)) {
                return true;
            }
        }
        return false;
    }

    // Process the current button state
    private processButtonState(): void {
        const buttons: Button[] = [];

        // Check for L4 button
        if (this.currentlyPressedButtons.has(Button.L4)) {
            buttons.push(Button.L4);
        }

        // Check for R4 button
        if (this.currentlyPressedButtons.has(Button.R4)) {
            buttons.push(Button.R4);
        }

        // Check for L5 button
        if (this.currentlyPressedButtons.has(Button.L5)) {
            buttons.push(Button.L5);
        }

        // Check for R5 button
        if (this.currentlyPressedButtons.has(Button.R5)) {
            buttons.push(Button.R5);
        }

        // Check for L3/R3 buttons (stick clicks, works on external gamepads)
        if (this.currentlyPressedButtons.has(Button.L3)) {
            buttons.push(Button.L3);
        }
        if (this.currentlyPressedButtons.has(Button.R3)) {
            buttons.push(Button.R3);
        }

        // Check for touchpad buttons (for TOUCHPAD_COMBO mode)
        if (this.currentlyPressedButtons.has(Button.LEFT_TOUCHPAD_TOUCH)) {
            buttons.push(Button.LEFT_TOUCHPAD_TOUCH);
        }
        if (this.currentlyPressedButtons.has(Button.RIGHT_TOUCHPAD_TOUCH)) {
            buttons.push(Button.RIGHT_TOUCHPAD_TOUCH);
        }

        if (this.currentlyPressedButtons.has(Button.CUSTOM_SHORTCUT)) {
            buttons.push(Button.CUSTOM_SHORTCUT);
        }

        // Only process if the button state actually changed
        if (this.hasButtonStateChanged(buttons)) {
            const buttonNames = buttons.map(b => {
                if (b === Button.L4) return 'L4';
                if (b === Button.R4) return 'R4';
                if (b === Button.L5) return 'L5';
                if (b === Button.R5) return 'R5';
                if (b === Button.L3) return 'L3';
                if (b === Button.R3) return 'R3';
                if (b === Button.LEFT_TOUCHPAD_TOUCH) return 'LPAD';
                if (b === Button.RIGHT_TOUCHPAD_TOUCH) return 'RPAD';
                if (b === Button.CUSTOM_SHORTCUT) return 'CUSTOM';
                return b.toString();
            }).join(',');
            logger.debug('Input', `Button state: buttons=[${buttonNames}]`);
            this.OnButtonsPressed(buttons);
            this.previousButtons = [...buttons];
        }
    }

    // Health check for input system
    private startHealthCheck(): void {
        if (!this.healthCheckEnabled) return;

        this.healthCheckInterval = setInterval(() => {
            const now = Date.now();

            // If no input for a long time and we think buttons are pressed, mark as unhealthy
            if (now - this.lastInputTime > 30000 && this.enabled) {
                if ((this.leftTouchpadTouched || this.rightTouchpadTouched) &&
                    now - this.lastInputTime > 5000) {
                    logger.warn('Input', 'Health check: Input seems stuck, try toggling the plugin off/on');
                    this.inputHealthy = false;
                }
            }
        }, 5000);
    }

    // Set enabled state
    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        logger.info('Input', `Setting enabled state to: ${enabled}`);

        if (enabled) {
            this.lastInputTime = Date.now();
        }

        if (!enabled) {
            this.presses.reset();
            this.stopProgressAnimation();
            this.inCooldown = false;
            this.waitingForRelease = false;
            this.liveHoldPrewarmed = false;
            this.quickToggleDown = false;
            this.touchStartTime = null;
            this.leftTouchpadTouched = false;
            this.rightTouchpadTouched = false;
            this.currentlyPressedButtons.clear();
            this.previousButtons = [];
        }
    }

    // Check if button state has changed
    private hasButtonStateChanged(currentButtons: Button[]): boolean {
        if (currentButtons.length !== this.previousButtons.length) {
            return true;
        }

        if (currentButtons.length === 0 && this.previousButtons.length === 0) {
            return false;
        }

        const currentSet = new Set(currentButtons);
        const previousSet = new Set(this.previousButtons);

        if (currentSet.size !== previousSet.size) {
            return true;
        }

        for (const button of currentSet) {
            if (!previousSet.has(button)) {
                return true;
            }
        }

        return false;
    }

    // Unregister the input handler
    unregister(): void {
        logger.info('Input', 'Unregistering input, clearing timers and health check');

        // Stop health check
        if (this.healthCheckInterval) {
            clearInterval(this.healthCheckInterval);
            this.healthCheckInterval = null;
        }

        // Stop polling
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }

        if (this.timeoutId) clearTimeout(this.timeoutId);
        if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
        if (this.clearCooldownTimeoutId) clearTimeout(this.clearCooldownTimeoutId);
    }

    setInputMode(mode: InputMode): void {
        logger.info('Input', `Setting input mode to ${InputMode[mode]}`);
        this.inputMode = mode;
        this.quickToggleDown = false;
        this.inCooldown = false;
        this.waitingForRelease = false;
        this.liveHoldPrewarmed = false;
        this.touchStartTime = null;
        this.leftTouchpadTouched = false;
        this.rightTouchpadTouched = false;
        if (this.timeoutId) clearTimeout(this.timeoutId);
        if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
        if (this.clearCooldownTimeoutId) clearTimeout(this.clearCooldownTimeoutId);
        this.notifyProgressListeners({ active: false, progress: 0, forDismiss: this.overlayVisible });
    }

    getInputMode(): InputMode {
        return this.inputMode;
    }

    setOverlayVisible(visible: boolean): void {
        logger.info('Input', `Overlay visibility set to ${visible}`);
        this.overlayVisible = visible;
    }

    setTranslateHoldTime(ms: number): void {
        logger.info('Input', `Setting translate hold time to: ${ms} ms`);
        this.translateHoldTime = ms;
    }

    getTranslateHoldTime(): number {
        return this.translateHoldTime;
    }

    setDismissHoldTime(ms: number): void {
        logger.info('Input', `Setting dismiss hold time to: ${ms} ms`);
        this.dismissHoldTime = ms;
    }

    getDismissHoldTime(): number {
        return this.dismissHoldTime;
    }

    setQuickToggleEnabled(enabled: boolean): void {
        logger.info('Input', `Setting quick toggle enabled to: ${enabled}`);
        this.quickToggleEnabled = enabled;
    }

    // Buttons bound to pick words / hide labels / retry; the quick toggle must not fire on the same press.
    setAssignedButtons(names: string[]): void {
        this.assignedButtons = new Set(names.flatMap(n => n === 'BOTH_PADS' ? ['LEFT_PAD_TOUCH', 'RIGHT_PAD_TOUCH'] : [n]));
    }

    // translate: how Translate is pressed. shared: its button has other actions too.
    setActions(actions: ButtonAction[], translate: Press, shared: boolean): void {
        this.presses.setActions(actions);
        this.translateHeld = translate === 'hold';
        this.translateShared = shared;
    }

    private firePress(id: ActionId, instant: boolean, usedUp: boolean): void {
        if (!this.enabled) return;
        if (usedUp) {
            this.stopProgressAnimation();
            this.waitingForRelease = true;
        }
        if (id !== 'translate') {
            this.actionListeners.forEach(cb => cb(id, instant));
            return;
        }
        const send = (action: ActionType) => this.onButtonsPressedListeners.forEach(cb => cb(action));
        if (this.overlayVisible) {
            send(ActionType.DISMISS);
            return;
        }
        if (this.liveActivation) send(ActionType.PREWARM_LIVE);
        send(ActionType.TRANSLATE);
    }

    // A hold on a button with other actions needs some length, or every press would be one.
    private holdTime(): number {
        const time = this.overlayVisible ? this.dismissHoldTime : this.translateHoldTime;
        return this.translateShared ? Math.max(time, HOLD_MS) : time;
    }

    setLiveActivation(enabled: boolean): void {
        logger.info('Input', `Setting live activation to: ${enabled}`);
        this.liveActivation = enabled;
    }

    getQuickToggleEnabled(): boolean {
        return this.quickToggleEnabled;
    }

    checkHealth(): boolean {
        const now = Date.now();
        return this.inputHealthy && (now - this.lastInputTime < 60000 || !this.enabled);
    }

    getDiagnostics(): object {
        return {
            enabled: this.enabled,
            healthy: this.inputHealthy,
            leftTouchpadTouched: this.leftTouchpadTouched,
            rightTouchpadTouched: this.rightTouchpadTouched,
            inCooldown: this.inCooldown,
            waitingForRelease: this.waitingForRelease,
            overlayVisible: this.overlayVisible,
            inputMode: InputMode[this.inputMode],
            translateHoldTime: this.translateHoldTime,
            dismissHoldTime: this.dismissHoldTime,
            currentButtons: Array.from(this.currentlyPressedButtons),
            pollingActive: this.pollingInterval !== null
        };
    }

    private updateProgressAnimation(): void {
        const forLive = this.liveHoldPrewarmed;
        if (this.touchStartTime === null) {
            if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
            this.notifyProgressListeners({ active: false, progress: 0, forDismiss: this.overlayVisible, forLive });
            return;
        }
        const now = Date.now();
        const elapsed = now - this.touchStartTime;
        const required = this.holdTime();
        const progress = Math.min(elapsed / required, 1);
        // A short press for another action shows no progress.
        if (!this.translateShared || elapsed >= SHARED_QUIET_MS) this.notifyProgressListeners({ active: true, progress, forDismiss: this.overlayVisible, forLive });
        if (progress < 1) {
            this.animationFrameId = requestAnimationFrame(() => this.updateProgressAnimation());
        } else {
            this.notifyProgressListeners({ active: false, progress: 0, forDismiss: this.overlayVisible, forLive });
            if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
            this.animationFrameId = null;
        }
    }

    private stopProgressAnimation(): void {
        const forLive = this.liveHoldPrewarmed;
        this.touchStartTime = null;
        if (this.prewarmTimer) clearTimeout(this.prewarmTimer);
        this.prewarmTimer = null;
        if (this.timeoutId) clearTimeout(this.timeoutId);
        if (this.animationFrameId) cancelAnimationFrame(this.animationFrameId);
        this.timeoutId = null;
        this.animationFrameId = null;
        this.notifyProgressListeners({ active: false, progress: 0, forDismiss: this.overlayVisible, forLive });
    }

    // Both halves of the combo shortcut, where the right one toggles the labels when pressed alone.
    private comboHalves(): { left: Button; right: Button } | null {
        switch (this.inputMode) {
            case InputMode.L4_R4_COMBO: return { left: Button.L4, right: Button.R4 };
            case InputMode.L5_R5_COMBO: return { left: Button.L5, right: Button.R5 };
            case InputMode.L3_R3_COMBO: return { left: Button.L3, right: Button.R3 };
            case InputMode.TOUCHPAD_COMBO: return { left: Button.LEFT_TOUCHPAD_TOUCH, right: Button.RIGHT_TOUCHPAD_TOUCH };
            default: return null;
        }
    }

    // The buttons of the current input mode
    private heldButtons(): Button[] {
        const required: Record<InputMode, Button[]> = {
            [InputMode.L4_BUTTON]: [Button.L4],
            [InputMode.R4_BUTTON]: [Button.R4],
            [InputMode.L5_BUTTON]: [Button.L5],
            [InputMode.R5_BUTTON]: [Button.R5],
            [InputMode.L4_R4_COMBO]: [Button.L4, Button.R4],
            [InputMode.L5_R5_COMBO]: [Button.L5, Button.R5],
            [InputMode.TOUCHPAD_COMBO]: [Button.LEFT_TOUCHPAD_TOUCH, Button.RIGHT_TOUCHPAD_TOUCH],
            [InputMode.L3_BUTTON]: [Button.L3],
            [InputMode.R3_BUTTON]: [Button.R3],
            [InputMode.L3_R3_COMBO]: [Button.L3, Button.R3],
            [InputMode.CUSTOM]: [Button.CUSTOM_SHORTCUT],
        };
        return required[this.inputMode] ?? [];
    }

    // Whether the buttons of the current input mode are all down
    private isShortcutHeld(buttons: Button[]): boolean {
        if (!this.translateHeld) return false;
        const needed = this.heldButtons();
        return needed.length > 0 && needed.every(b => buttons.includes(b));
    }

    private OnButtonsPressed(buttons: Button[]): void {
        logger.debug('Input', `OnButtonsPressed: buttons=[${buttons.join(',')}], mode=${InputMode[this.inputMode]}, waiting=${this.waitingForRelease}, cooldown=${this.inCooldown}`);

        if (!this.enabled) {
            logger.debug('Input', 'Plugin is disabled, ignoring input');
            return;
        }

        const halves = this.comboHalves();
        const rightDown = halves !== null && buttons.includes(halves.right);
        const leftDown = halves !== null && buttons.includes(halves.left);
        if (this.quickToggleDown && (!rightDown || leftDown)) {
            this.quickToggleDown = false;
            if (rightDown) {
                // The cooldown of the toggle would swallow the combo that just began.
                this.inCooldown = false;
            }
            this.onButtonsPressedListeners.forEach(cb => cb(rightDown ? ActionType.TOGGLE_CANCELLED : ActionType.TOGGLE_RELEASED));
        }

        // Enforce cooldown by timestamp
        if (this.inCooldown) {
            const since = Date.now() - this.lastActionTime;
            if (since < this.cooldownDuration) {
                logger.debug('Input', `In cooldown, skipping. since: ${since}`);
                // The release still counts: only changes are reported, so missing it
                // here would leave the shortcut "held" and ignore its next press
                if (!this.isShortcutHeld(buttons)) {
                    this.waitingForRelease = false;
                    this.leftTouchpadTouched = false;
                    this.rightTouchpadTouched = false;
                }
                return;
            }
            logger.debug('Input', 'Cooldown expired');
            this.inCooldown = false;
            if (this.clearCooldownTimeoutId) {
                clearTimeout(this.clearCooldownTimeoutId);
                this.clearCooldownTimeoutId = null;
            }
        }

        // The right half still held after a combo is not a new press, hence the check against the previous buttons.
        if (this.quickToggleEnabled && this.overlayVisible && !this.waitingForRelease
            && halves !== null && rightDown && !leftDown && !this.previousButtons.includes(halves.right)
            && !this.assignedButtons.has(quickToggleButton(this.inputMode) ?? '')) {
            logger.info('Input', 'Quick toggle triggered');
            this.quickToggleDown = true;
            this.onButtonsPressedListeners.forEach(cb => cb(ActionType.TOGGLE_TRANSLATIONS));
            // Set a brief cooldown to prevent rapid toggling
            this.inCooldown = true;
            this.lastActionTime = Date.now();
            this.clearCooldownTimeoutId = setTimeout(() => {
                this.inCooldown = false;
                this.clearCooldownTimeoutId = null;
                this.pressAfterCooldown();
            }, this.cooldownDuration);
            return;
        }

        const buttonPressed = this.isShortcutHeld(buttons);

        if (this.waitingForRelease) {
            logger.debug('Input', 'waitingForRelease, checking release');

            if (!buttonPressed) {
                logger.debug('Input', `${InputMode[this.inputMode]} released, clearing waitingForRelease`);
                this.waitingForRelease = false;
                // Without this, the next press is ignored
                this.leftTouchpadTouched = false;
                this.rightTouchpadTouched = false;
                this.stopProgressAnimation();
                return;
            } else {
                this.stopProgressAnimation();
                return;
            }
        }

        // Handle button press
        this.handleButtonCombination(buttonPressed);
    }

    // A press during the cooldown was skipped and, while it is held, not reported
    // again: start its hold now (e.g. the right button of a combo came first)
    private pressAfterCooldown(): void {
        if (this.enabled && this.isShortcutHeld(Array.from(this.currentlyPressedButtons))) {
            this.handleButtonCombination(true);
        }
    }

    // Handle button press (works for all input modes)
    private handleButtonCombination(buttonPressed: boolean): void {
        const wasButtonPressed = this.leftTouchpadTouched && this.rightTouchpadTouched;
        const modeName = InputMode[this.inputMode];

        logger.debug('Input', `handleButtonCombination: buttonPressed=${buttonPressed}, wasButtonPressed=${wasButtonPressed}, touchStartTime=${this.touchStartTime !== null}`);

        if (buttonPressed && !wasButtonPressed && !this.inCooldown && !this.waitingForRelease) {
            logger.info('Input', `${modeName} pressed, starting hold timer. overlayVisible=${this.overlayVisible}`);
            if (this.touchStartTime === null) {
                this.touchStartTime = Date.now();
                // Live begins loading while the button is still held.
                const liveStart = this.liveActivation && !this.overlayVisible;
                const prewarm = () => {
                    this.liveHoldPrewarmed = true;
                    this.onButtonsPressedListeners.forEach(cb => cb(ActionType.PREWARM_LIVE));
                };
                if (liveStart && this.translateShared) this.prewarmTimer = setTimeout(prewarm, SHARED_QUIET_MS);
                else if (liveStart) prewarm();
                this.updateProgressAnimation();
                const holdTime = this.holdTime();
                logger.debug('Input', `Starting timeout for ${holdTime}ms`);
                this.timeoutId = setTimeout(() => {
                    logger.debug('Input', `${modeName} timeout fired, leftTouched=${this.leftTouchpadTouched}, rightTouched=${this.rightTouchpadTouched}`);
                    if (this.leftTouchpadTouched && this.rightTouchpadTouched) {
                        this.inCooldown = true;
                        this.lastActionTime = Date.now();
                        const actionType = this.overlayVisible ? ActionType.DISMISS : ActionType.TRANSLATE;
                        logger.info('Input', `Action triggered: ${ActionType[actionType]}`);
                        this.presses.translateFired();
                        this.onButtonsPressedListeners.forEach(cb => cb(actionType));
                        this.stopProgressAnimation();
                        this.liveHoldPrewarmed = false;
                        this.waitingForRelease = true;
                        if (this.clearCooldownTimeoutId) clearTimeout(this.clearCooldownTimeoutId);
                        this.clearCooldownTimeoutId = setTimeout(() => {
                            logger.debug('Input', 'Cooldown and waiting ended');
                            this.inCooldown = false;
                            this.waitingForRelease = false;
                            this.clearCooldownTimeoutId = null;
                            this.pressAfterCooldown();
                        }, this.cooldownDuration);
                    }
                    this.timeoutId = null;
                }, holdTime);
            }
        } else if (!buttonPressed && wasButtonPressed) {
            logger.debug('Input', `${modeName} released, stopping progress`);
            this.stopProgressAnimation();
            // Released before the hold completed: undo the prewarmed live session.
            if (this.liveHoldPrewarmed) {
                this.liveHoldPrewarmed = false;
                this.onButtonsPressedListeners.forEach(cb => cb(ActionType.CANCEL_LIVE));
            }
        } else {
            logger.debug('Input', `${modeName} no action: buttonPressed=${buttonPressed}, wasButtonPressed=${wasButtonPressed}, inCooldown=${this.inCooldown}, waitingForRelease=${this.waitingForRelease}`);
        }

        // Update state (reusing touchpad vars for button state)
        this.leftTouchpadTouched = buttonPressed;
        this.rightTouchpadTouched = buttonPressed;
    }

    onShortcutPressed(callback: (actionType: ActionType) => void): void {
        logger.debug('Input', 'Adding shortcut listener');
        this.onButtonsPressedListeners.push(callback);
    }

    offShortcutPressed(callback: (actionType: ActionType) => void): void {
        logger.debug('Input', 'Removing shortcut listener');
        const idx = this.onButtonsPressedListeners.indexOf(callback);
        if (idx !== -1) this.onButtonsPressedListeners.splice(idx, 1);
    }

    onAnyButtonPressed(callback: () => void): void {
        this.anyButtonPressedListeners.push(callback);
    }

    // instant: the button is still down, and onActionUp follows
    onAction(callback: (id: ActionId, instant: boolean) => void): void {
        this.actionListeners.push(callback);
    }

    onActionUp(callback: (id: ActionId) => void): void {
        this.actionUpListeners.push(callback);
    }

    onProgress(callback: (progressInfo: ProgressInfo) => void): void {
        logger.debug('Input', 'Adding progress listener');
        this.onProgressListeners.push(callback);
    }

    offProgress(callback: (progressInfo: ProgressInfo) => void): void {
        logger.debug('Input', 'Removing progress listener');
        const idx = this.onProgressListeners.indexOf(callback);
        if (idx !== -1) this.onProgressListeners.splice(idx, 1);
    }

    private notifyProgressListeners(progressInfo: ProgressInfo): void {
        for (const cb of this.onProgressListeners) cb(progressInfo);
    }
}
