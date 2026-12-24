// composition.tsx - Asks Steam to draw its UI (and so our overlays) over the running game

import { VFC } from "react";
import { findModuleChild } from "@decky/ui";
import { logger } from "./Logger";

export enum UIComposition {
    Hidden = 0,
    Notification = 1,
    Overlay = 2,
    Opaque = 3,
    OverlayKeyboard = 4,
}

type CompositionHook = (composition: UIComposition) => void;

function isCompositionHook(fn: any): boolean {
    if (typeof fn !== "function") return false;
    const source = fn.toString();
    return source.includes("AddMinimumCompositionStateRequest") &&
        source.includes("ChangeMinimumCompositionStateRequest") &&
        source.includes("RemoveMinimumCompositionStateRequest") &&
        !source.includes("m_mapCompositionStateRequests");
}

function findCompositionHook(): CompositionHook {
    const exported = findModuleChild((m) => {
        if (typeof m !== "object") return undefined;
        for (let prop in m) {
            if (isCompositionHook(m[prop])) return m[prop];
        }
    });
    // Since December 2026 Steam's UI is made of ES modules that keep this hook to
    // themselves. Decky 4 can look inside them; older versions have no findVar.
    const hook = exported ?? (window as any).DFL?.findVar?.(isCompositionHook);
    if (hook) return hook;
    logger.error('Composition', 'Steam\'s composition hook was not found: overlays will not show over games');
    return () => {};
}

const useUIComposition = findCompositionHook();

// Mountable component that holds a composition state request.
// When unmounted, the hook cleanup calls RemoveMinimumCompositionStateRequest,
// fully releasing the request so Steam's own UI sections can get input focus.
export const CompositionRequest: VFC<{ level: UIComposition }> = ({ level }) => {
    useUIComposition(level);
    return null;
};
