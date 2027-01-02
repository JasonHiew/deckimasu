// src/tabs/bindings.tsx - Which button does what, and how that is changed

import { showModal } from "@decky/ui";
import { Settings, useSettings } from "../SettingsContext";
import { CustomBinding, InputMode, bindingTokens, buttonKey, inputModeButtons, mainTokens as tokensOfMain, quickToggleButton, slotTokens } from "../Input";
import type { Press } from "../ButtonPresses";
import { HoldButtonModal, Refusal } from "./HoldButtonModal";
import { keyName, pressName, useModeClass } from "./Rows";

// Settings each separately-bound action writes to.
const SLOTS = {
    pause: { name: 'Pick words', buttonKey: 'pauseButton', customKey: 'pauseCustomBinding', pressKey: 'pausePress', token: 'CUSTOM_PAUSE' },
    toggle: { name: 'Show original', buttonKey: 'toggleLabelsButton', customKey: 'toggleCustomBinding', pressKey: 'togglePress', token: 'CUSTOM_TOGGLE' },
    retry: { name: 'Retry without cache', buttonKey: 'retryButton', customKey: 'retryCustomBinding', pressKey: 'retryPress', token: 'CUSTOM_RETRY' },
    source: { name: 'Switch language', buttonKey: 'sourceButton', customKey: 'sourceCustomBinding', pressKey: 'sourcePress', token: 'CUSTOM_SOURCE' },
} as const;
type Slot = keyof typeof SLOTS;
const ALL_SLOTS = Object.keys(SLOTS) as Slot[];

// Each half of a combo arrives as its own press event, so any shared button would fire both actions.
const sharesButton = (a: string[], b: string[]) => a.some(t => b.includes(t));

// A single button or key can have an action for each way to press it. Of a combo, one half would set off the other action.
const sameButton = (a: string[], b: string[]) => a.length > 0 && buttonKey(a) === buttonKey(b);
const canShare = (a: string[], b: string[]) => sameButton(a, b) && a.length === 1;
// The order in which a way to press is offered
const WAYS: Press[] = ['press', 'double', 'hold', 'triple'];

// Key codes mean nothing to a reader, so a keyboard key is only called that.
const sharedName = (mine: string[], theirs: string[]): string => {
    const both = mine.filter(t => theirs.includes(t));
    return both.some(t => t.startsWith('kbd:')) ? 'This key' : both.map(keyName).join(' + ');
};

export const useBindings = () => {
    const { settings, updateSetting } = useSettings();
    const mode = useModeClass();

    const mainTokens = tokensOfMain(settings.inputMode, settings.customBinding);
    const mainPress: Press = mainTokens.length === 1 ? settings.translatePress : 'hold';
    const pressOf = (slot: Slot): Press => settings[SLOTS[slot].pressKey];
    // Two actions get in each other's way, unless they share one button that is pressed another way for each.
    const clash = (a: string[], aPress: Press, b: string[], bPress: Press) => sharesButton(a, b) && !(canShare(a, b) && aPress !== bPress);
    // The right half of a combo can't both show the original and fire a separately-bound action.
    const quick = quickToggleButton(settings.inputMode);
    const quickClash = quick === null ? undefined : (['pause', 'retry', 'source'] as Slot[]).find(slot => slotTokens(settings[SLOTS[slot].buttonKey], null).includes(quick));
    // While the right half shows the original, the Original button is out of use and leaves its button free.
    const gated = settings.quickToggleEnabled && quick !== null && quickClash === undefined;
    const originalTokens = slotTokens(settings.toggleLabelsButton, settings.toggleCustomBinding);
    // Leftover bindings of hidden rows must not block buttons the user can see.
    const tokensOf = (slot: Slot): string[] => slot === 'toggle' && gated ? []
        : slotTokens(settings[SLOTS[slot].buttonKey], settings[SLOTS[slot].customKey]);

    // A hidden Original button must not come back on a button that went to another action meanwhile.
    const originalTaken = (translate: string[]) => clash(originalTokens, settings.togglePress, translate, translate.length === 1 ? settings.translatePress : 'hold')
        || (['pause', 'retry', 'source'] as Slot[]).some(slot => clash(originalTokens, settings.togglePress, tokensOf(slot), pressOf(slot)));

    // The actions on a button, each with how it is pressed
    const waysUsed = (tokens: string[], except?: Slot | 'translate') => [
        ...(except !== 'translate' && canShare(tokens, mainTokens) ? [{ slot: null as Slot | null, press: mainPress }] : []),
        ...ALL_SLOTS.filter(slot => slot !== except && canShare(tokens, tokensOf(slot))).map(slot => ({ slot: slot as Slot | null, press: pressOf(slot) })),
    ];
    const freeWay = (tokens: string[], except: Slot | 'translate') => {
        const used = waysUsed(tokens, except).map(w => w.press);
        return WAYS.find(way => !used.includes(way));
    };

    const clearSlot = async (slot: Slot) => {
        await updateSetting(SLOTS[slot].buttonKey, 'none', SLOTS[slot].name);
        if (settings[SLOTS[slot].customKey]) await updateSetting(SLOTS[slot].customKey, null, 'Custom binding');
        if (pressOf(slot) !== 'press') await updateSetting(SLOTS[slot].pressKey, 'press', 'Button');
    };

    // The button goes last, so a failed write can't leave it pointing at a custom binding that is not there.
    const store = async (customKey: keyof Settings, custom: CustomBinding | null, buttonKey: keyof Settings, button: string | InputMode) => {
        if (await updateSetting(customKey, custom, 'Custom binding')) await updateSetting(buttonKey, button, 'Button');
    };

    // Takes the button from the actions that have it now, then saves it here.
    const takeOver = (mine: string[], slots: Slot[], save: () => void, share?: Refusal['share']): Refusal => ({
        text: `${sharedName(mine, slots.flatMap(tokensOf))} is used for`,
        usedFor: slots.map(slot => SLOTS[slot].name).join(' and '),
        share,
        hint: `${share ? 'Another way to press it works for both. With "Use it here", ' : ''}${slots.length > 1 ? (share ? 'they' : 'They') : SLOTS[slots[0]].name} will have no button`,
        take: async () => {
            for (const slot of slots) await clearSlot(slot);
            save();
        },
    });

    // Both return why the button cannot be used, or null when it is saved.
    const saveMain = (matchedMode: number | null, descriptor: any): Refusal | null => {
        const tokens = matchedMode !== null ? inputModeButtons(matchedMode) : bindingTokens(descriptor);
        // moved: this action has just got another way to be pressed, which the settings here don't know yet.
        const save = (moved?: Slot) => {
            store('customBinding', matchedMode === null ? descriptor : null, 'inputMode', matchedMode ?? InputMode.CUSTOM);
            if (moved !== 'toggle' && originalTaken(tokens)) clearSlot('toggle');
        };
        const press: Press = tokens.length === 1 ? settings.translatePress : 'hold';
        const clashes = ALL_SLOTS.filter(slot => clash(tokens, press, tokensOf(slot), pressOf(slot)));
        // Translate stays as it is, and the other action is pressed another way.
        const moves = clashes.length === 1 && canShare(tokens, tokensOf(clashes[0])) ? WAYS.find(way => way !== press && !waysUsed(tokens, clashes[0]).some(w => w.press === way && w.slot !== null)) : undefined;
        if (clashes.length > 0) return takeOver(tokens, clashes, save, moves && {
            label: `${pressName(moves)} for ${SLOTS[clashes[0]].name}`,
            use: async () => { await updateSetting(SLOTS[clashes[0]].pressKey, moves, 'Button'); save(clashes[0]); },
        });
        save();
        return null;
    };

    // These actions take a single controller button (stored by name), both pads, or a keyboard key (stored as a custom binding).
    const saveSlot = (slot: Slot, matchedMode: number | null, descriptor: any): Refusal | null => {
        const { buttonKey: setting, customKey, token, pressKey } = SLOTS[slot];
        const names = matchedMode !== null ? inputModeButtons(matchedMode) : descriptor?.kind === 'tokens' ? descriptor.names ?? [] : [];
        const button = matchedMode === InputMode.TOUCHPAD_COMBO ? 'BOTH_PADS' : names.length === 1 ? names[0] : null;
        const custom = descriptor?.kind === 'evdev' ? descriptor : null;
        if (!button && !custom) return { text: 'Only Translate can use several buttons', hint: 'Hold a single one here' };
        // Face buttons and the d-pad drive the highlight inside Pick words, so they can't also open it or switch the text there.
        if ((slot === 'pause' || slot === 'source') && button && /^(A|B|X|Y|DPAD_UP|DPAD_DOWN|DPAD_LEFT|DPAD_RIGHT)$/.test(button)) {
            return { text: 'A, B, X, Y and the d-pad move over the words', hint: 'Use a back paddle or a stick click' };
        }

        const mine = button ? slotTokens(button, null) : bindingTokens(custom);
        const save = () => { store(customKey, button ? null : custom, setting, button ?? token); };
        const press = pressOf(slot), way = freeWay(mine, slot);
        const withMain = clash(mine, press, mainTokens, mainPress);
        const clashes = ALL_SLOTS.filter(s => s !== slot && clash(mine, press, tokensOf(s), pressOf(s)));
        // Another way to press it keeps the button for both, where each of them is on this one button alone.
        const shares = way && [...(withMain ? [mainTokens] : []), ...clashes.map(tokensOf)].every(other => canShare(mine, other));
        const share = shares ? { label: pressName(way), use: async () => { await updateSetting(pressKey, way, 'Button'); save(); } } : undefined;
        // Translate always needs a button, so nothing can take its one away.
        if (withMain) return { text: `${sharedName(mine, mainTokens)} is used for`, usedFor: 'Translate', hint: share ? `${pressName(way!)} works for this action` : 'Change it there or pick another button', share };
        if (clashes.length > 0) return takeOver(mine, clashes, save, share);
        save();
        return null;
    };

    const ask = (action: string, onResult: (matchedMode: number | null, descriptor: any) => Refusal | null) =>
        showModal(<HoldButtonModal action={action} mode={mode} pluginOff={!settings.enabled} onResult={onResult} />, window);

    return {
        askMain: () => ask('Translate', saveMain),
        askSlot: (slot: Slot) => ask(SLOTS[slot].name, (matchedMode, descriptor) => saveSlot(slot, matchedMode, descriptor)),
        clearSlot,
        // How the button of an action is pressed, for its row. An action that had this way on the same button gets the old one.
        pressOf: (slot: Slot | 'translate') => {
            const mine = slot === 'translate' ? mainTokens : tokensOf(slot);
            const press = slot === 'translate' ? mainPress : pressOf(slot);
            const other = (way: Press) => waysUsed(mine, slot).find(w => w.press === way);
            const keyOf = (s: Slot | 'translate' | null) => (s === null || s === 'translate' ? 'translatePress' as const : SLOTS[s].pressKey);
            return {
                press,
                usedBy: (way: Press) => { const o = other(way); return o && (o.slot ? SLOTS[o.slot].name : 'Translate'); },
                // Of several buttons together only a hold is sure to be meant.
                onPress: mine.length > 1 ? undefined : async (way: Press) => {
                    const o = other(way);
                    if (o && way !== press) await updateSetting(keyOf(o.slot), press, 'Button');
                    await updateSetting(keyOf(slot), way, 'Button');
                },
            };
        },
        usesPads: (slot: Slot) => tokensOf(slot).some(t => t.endsWith('_PAD_TOUCH')),
        quick,
        quickClash: quickClash && SLOTS[quickClash].name,
        gated,
        setQuick: async (on: boolean) => {
            await updateSetting('quickToggleEnabled', on, 'Quick toggle');
            if (!on && originalTaken(mainTokens)) await clearSlot('toggle');
        },
    };
};
