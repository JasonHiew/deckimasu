// KeyIcon.tsx - How a button of the controller is shown: its letter, or an arrow for the D-pad

import { ReactNode, VFC } from "react";
import type { IconType } from "react-icons";
import { BsArrowDown, BsArrowLeft, BsArrowRight, BsArrowUp } from "react-icons/bs";

const ARROWS: Record<string, IconType> = { DPAD_UP: BsArrowUp, DPAD_DOWN: BsArrowDown, DPAD_LEFT: BsArrowLeft, DPAD_RIGHT: BsArrowRight };

// Drawn, as not every font has arrows. The line around them makes them as heavy as the letters.
export const keyIcon = (name: string): ReactNode => {
    const Arrow = ARROWS[name];
    return Arrow && <Arrow style={{ display: 'inline-block', width: '1em', height: '1em', verticalAlign: '-0.125em', position: 'static', stroke: 'currentColor', strokeWidth: 0.8 }} />;
};

/** The button hints of the bottom tab, for places without its styles */
export const KeyHint: VFC<{ keys: string[]; children: ReactNode }> = ({ keys, children }) => (
    <span style={{ display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
        {keys.map(key => (
            <span key={key} style={{
                boxSizing: 'border-box', minWidth: '16px', height: '16px', padding: '0 4px', borderRadius: '4px',
                background: 'rgba(255, 255, 255, 0.24)', fontWeight: 700, lineHeight: '16px', textAlign: 'center',
            }}>{keyIcon(key) ?? key}</span>
        ))}
        {children}
    </span>
);
