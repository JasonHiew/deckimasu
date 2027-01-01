// src/tabs/TabControls.tsx - Input controls, behavior settings, and debug

import {
    PanelSection,
    PanelSectionRow,
    DropdownItem,
    ToggleField,
    SliderField,
    Field,
    ButtonItem,
    TextField,
    Focusable,
    DialogButton,
    ModalRoot,
    showModal
} from "@decky/ui";

import { VFC, useState } from "react";
import { useSettings } from "../SettingsContext";
import { InputMode } from "../Input";
import { useFontOptions, isRemoteFont, loadRemoteFont } from "../fonts";

// Links the dictionary's Word button can attach; {word} is filled in
const WORD_LINK_PRESETS = [
    { label: "Shirabe Jisho", link: "shirabelookup://search?w={word}" },
    // A web page, so it also works on Android (Shirabe Jisho is iOS only)
    { label: "Jisho.org", link: "https://jisho.org/search/{word}" },
    { label: "None", link: "" },
];

// ntfy settings modal - edits server URL, topic, access token and word link together
const NtfySettingsModal: VFC<{
    currentServerUrl: string;
    currentTopic: string;
    currentToken: string;
    currentWordLink: string;
    onSave: (serverUrl: string, topic: string, token: string, wordLink: string) => void;
    closeModal?: () => void;
}> = ({ currentServerUrl, currentTopic, currentToken, currentWordLink, onSave, closeModal }) => {
    const [serverUrl, setServerUrl] = useState(currentServerUrl || "");
    const [topic, setTopic] = useState(currentTopic || "");
    const [token, setToken] = useState(currentToken || "");
    const [wordLink, setWordLink] = useState(currentWordLink || "");

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "400px" }}>
                <h2 style={{ marginBottom: "15px" }}>Notifications (ntfy)</h2>
                <p style={{ marginBottom: "15px", color: "#aaa", fontSize: "13px" }}>
                    Recognized text is sent to this ntfy topic so it shows up on your phone.
                </p>
                <TextField
                    label="Server URL"
                    value={serverUrl}
                    bShowClearAction={true}
                    onChange={(e) => setServerUrl(e.target.value)}
                />
                <TextField
                    label="Topic"
                    value={topic}
                    bShowClearAction={true}
                    onChange={(e) => setTopic(e.target.value)}
                />
                <TextField
                    label="Access Token (optional)"
                    value={token}
                    // Steam's text field ignores bIsPassword but passes the type on
                    {...{ type: "password" }}
                    bShowClearAction={true}
                    onChange={(e) => setToken(e.target.value)}
                />
                <TextField
                    label="Word link (opened when a word notification is tapped)"
                    value={wordLink}
                    bShowClearAction={true}
                    onChange={(e) => setWordLink(e.target.value)}
                />
                <p style={{ margin: "6px 0 8px", color: "#aaa", fontSize: "12px" }}>
                    {"{word}"} is replaced with the word. Shirabe Jisho is an iPhone app; Jisho.org opens in
                    the phone's browser and also works on Android.
                </p>
                <Focusable style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    {WORD_LINK_PRESETS.map(p => (
                        <DialogButton key={p.label} style={{ width: "auto", minWidth: "0", padding: "6px 12px" }}
                                      onClick={() => setWordLink(p.link)}>
                            {p.label}
                        </DialogButton>
                    ))}
                </Focusable>
                <Focusable
                    style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}
                >
                    <DialogButton onClick={closeModal}>
                        Cancel
                    </DialogButton>
                    <DialogButton
                        onClick={() => {
                            onSave(serverUrl.trim(), topic.trim(), token.trim(), wordLink.trim());
                            closeModal?.();
                        }}
                    >
                        Save
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

// Input mode options for dropdown
const inputModeOptions = [
    { label: "L3 (Left Stick Click)", data: InputMode.L3_BUTTON },
    { label: "L4", data: InputMode.L4_BUTTON },
    { label: "L5", data: InputMode.L5_BUTTON },
    { label: "R3 (Right Stick Click)", data: InputMode.R3_BUTTON },
    { label: "R4", data: InputMode.R4_BUTTON },
    { label: "R5", data: InputMode.R5_BUTTON },
    { label: "L3 + R3 (Both Sticks Click)", data: InputMode.L3_R3_COMBO },
    { label: "L4 + R4", data: InputMode.L4_R4_COMBO },
    { label: "L5 + R5", data: InputMode.L5_R5_COMBO },
    { label: "Both Touchpads Touch", data: InputMode.TOUCHPAD_COMBO }
];

const translatedTextAlignmentOptions = [
    { label: "Left", data: 'left' },
    { label: "Right", data: 'right' },
    { label: "Center", data: 'center' },
    { label: "Stretch", data: 'justify' }
];

// Pixels on the Steam Deck's 1280x800 screen
const minTextSizeOptions = [
    { label: "Match the game's text", data: 0 },
    { label: "Small (16 px)", data: 16 },
    { label: "Medium (20 px)", data: 20 },
    { label: "Large (24 px)", data: 24 },
    { label: "Very large (28 px)", data: 28 },
    { label: "Huge (32 px)", data: 32 }
];

const fontStyleLabels: Record<string, string> = {
    normal: 'Normal',
    bold: 'Bold',
    italic: 'Italic',
    bolditalic: 'Bold Italic'
};

// Helper to get button labels for current input mode
const getInputModeButtons = (mode: string): string => {
    switch (mode) {
        case 'L3_BUTTON': return 'L3';
        case 'L4_BUTTON': return 'L4';
        case 'L5_BUTTON': return 'L5';
        case 'R3_BUTTON': return 'R3';
        case 'R4_BUTTON': return 'R4';
        case 'R5_BUTTON': return 'R5';
        case 'L3_R3_COMBO': return 'L3 + R3';
        case 'L4_R4_COMBO': return 'L4 + R4';
        case 'L5_R5_COMBO': return 'L5 + R5';
        case 'TOUCHPAD_COMBO': return 'Left Pad + Right Pad';
        default: return mode;
    }
};

interface TabControlsProps {
    inputDiagnostics: any;
}

export const TabControls: VFC<TabControlsProps> = ({ inputDiagnostics }) => {
    const { settings, updateSetting } = useSettings();
    const { fontOptions, fontDescription, preloadWebFonts, unavailableDyslexiaFonts } = useFontOptions(
        settings.translatedTextFontFamily,
        settings.targetLanguage,
        () => updateSetting('translatedTextFontFamily', '', 'Text font'),
    );
    const [fontDropdownKey, setFontDropdownKey] = useState(0);

    return (
        <div>
            <PanelSection title="Control">
                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="Quick Translation Shortcut"
                        description="Select which buttons to hold to start translaton"
                        rgOptions={inputModeOptions}
                        selectedOption={settings.inputMode}
                        onChange={(option) => updateSetting('inputMode', option.data, 'Input method')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.holdTimeTranslate / 1000}
                        max={3}
                        min={0}
                        step={0.1}
                        label="Hold Time to Start"
                        description="Seconds to hold button(s) to translate"
                        showValue={true}
                        valueSuffix="s"
                        onChange={(value) => {
                            const milliseconds = Math.round(value * 1000);
                            updateSetting('holdTimeTranslate', milliseconds, 'Hold time');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.holdTimeDismiss / 1000}
                        max={3}
                        min={0}
                        step={0.1}
                        label="Hold Time to Dismiss"
                        description="Seconds to hold button(s) to dismiss overlay"
                        showValue={true}
                        valueSuffix="s"
                        onChange={(value) => {
                            const milliseconds = Math.round(value * 1000);
                            updateSetting('holdTimeDismiss', milliseconds, 'Hold time for dismissal');
                        }}
                    />
                </PanelSectionRow>

                {/* Quick toggle option - only show for combo modes */}
                {(settings.inputMode === InputMode.L4_R4_COMBO ||
                    settings.inputMode === InputMode.L5_R5_COMBO ||
                    settings.inputMode === InputMode.L3_R3_COMBO ||
                    settings.inputMode === InputMode.TOUCHPAD_COMBO) && (
                    <PanelSectionRow>
                        <ToggleField
                            checked={settings.quickToggleEnabled}
                            label="Quick toggle with Right Button"
                            description="If double buttons combination is selected, press right button to toggle overlay visibility"
                            onChange={(value) => {
                                updateSetting('quickToggleEnabled', value, 'Quick toggle');
                            }}
                        />
                    </PanelSectionRow>
                )}
            </PanelSection>

            <PanelSection title="Display">
                <PanelSectionRow>
                    <SliderField
                        value={settings.fontScale}
                        max={3}
                        min={1}
                        step={0.1}
                        label="Font Scaling"
                        description="Increase if translated text is too small. Can be useful for large external monitors"
                        showValue={true}
                        valueSuffix="x"
                        onChange={(value) => {
                            const rounded = Math.round(value * 10) / 10;
                            updateSetting('fontScale', rounded, 'Font scale');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="Minimum Text Size"
                        description="Text smaller than this is enlarged, and larger text stays as it is. Applies to translations, original text and live subtitles. Where boxes have no room, text can still be smaller until you pick the box"
                        rgOptions={minTextSizeOptions}
                        selectedOption={settings.minTextSize}
                        onChange={(option) => updateSetting('minTextSize', option.data, 'Minimum text size')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <SliderField
                        value={settings.groupingPower}
                        min={0.25}
                        max={1.0}
                        step={0.25}
                        notchCount={4}
                        notchTicksVisible={true}
                        label="Text Blocks Grouping"
                        description={
                            settings.groupingPower <= 0.25 ? "Normal - Keeps text blocks separated" :
                            settings.groupingPower <= 0.5 ? "Increased - Merges text blocks" :
                            settings.groupingPower <= 0.75 ? "Large - Merges distant text blocks" :
                            "Huge - Merges very distant text blocks"
                        }
                        onChange={(value) => {
                            updateSetting('groupingPower', value, 'Text grouping');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="Translated Text Alignment"
                        description="Choose alignment for translated text labels"
                        rgOptions={translatedTextAlignmentOptions}
                        selectedOption={settings.translatedTextAlignment}
                        onChange={(option) => updateSetting('translatedTextAlignment', option.data, 'Text alignment')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        key={fontDropdownKey}
                        layout="below"
                        label="Translated Text Font"
                        description={fontDescription}
                        rgOptions={fontOptions}
                        selectedOption={settings.translatedTextFontFamily}
                        onMenuWillOpen={(showMenu) => {
                            preloadWebFonts();
                            showMenu();
                        }}
                        onChange={(option) => {
                            const fontName = option.data;
                            if (fontName && unavailableDyslexiaFonts.has(fontName)) {
                                setFontDropdownKey(k => k + 1);
                                return;
                            }
                            if (fontName && isRemoteFont(fontName)) {
                                const previousFont = settings.translatedTextFontFamily;
                                updateSetting('translatedTextFontFamily', fontName, 'Text font');
                                loadRemoteFont(fontName).then((ok) => {
                                    if (!ok) {
                                        updateSetting('translatedTextFontFamily', previousFont, 'Text font');
                                    }
                                });
                            } else {
                                updateSetting('translatedTextFontFamily', fontName, 'Text font');
                            }
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <DropdownItem
                        layout="below"
                        label="Translated Text Style"
                        description="Font weight and style for translated text"
                        rgOptions={[
                            { label: <span>Normal</span>, data: "normal" },
                            { label: <span style={{ fontWeight: 'bold' }}>Bold</span>, data: "bold" },
                            { label: <span style={{ fontStyle: 'italic' }}>Italic</span>, data: "italic" },
                            { label: <span style={{ fontWeight: 'bold', fontStyle: 'italic' }}>Bold Italic</span>, data: "bolditalic" }
                        ]}
                        selectedOption={settings.translatedTextFontStyle}
                        renderButtonValue={() => fontStyleLabels[settings.translatedTextFontStyle] || 'Normal'}
                        onChange={(option) => updateSetting('translatedTextFontStyle', option.data, 'Text style')}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <ToggleField
                        checked={settings.hideIdenticalTranslations}
                        label="Hide Identical Translations"
                        description="Don't display if translation is the same as original word/sentence"
                        onChange={(value) => {
                            updateSetting('hideIdenticalTranslations', value, 'Hide identical translations');
                        }}
                    />
                </PanelSectionRow>

                <PanelSectionRow>
                    <ToggleField
                        checked={settings.allowLabelGrowth}
                        label="Allow Labels to Expand"
                        description="Let translated labels grow wider if the text doesn't fit the original box"
                        onChange={(value) => {
                            updateSetting('allowLabelGrowth', value, 'Allow label growth');
                        }}
                    />
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="Notifications (ntfy)">
                <PanelSectionRow>
                    <Field
                        label="ntfy Topic"
                        description="Send recognized text to your phone via ntfy"
                        icon={
                            <div style={{
                                width: "10px",
                                height: "10px",
                                borderRadius: "50%",
                                backgroundColor: (settings.ntfyServerUrl && settings.ntfyTopic) ? "#4caf50" : "#ff6b6b"
                            }} />
                        }
                    >
                        <ButtonItem
                            layout="below"
                            onClick={() => {
                                showModal(
                                    <NtfySettingsModal
                                        currentServerUrl={settings.ntfyServerUrl}
                                        currentTopic={settings.ntfyTopic}
                                        currentToken={settings.ntfyToken}
                                        currentWordLink={settings.ntfyWordLink}
                                        onSave={(serverUrl, topic, token, wordLink) => {
                                            updateSetting('ntfyServerUrl', serverUrl, 'ntfy Server URL');
                                            updateSetting('ntfyTopic', topic, 'ntfy Topic');
                                            updateSetting('ntfyToken', token, 'ntfy Access Token');
                                            updateSetting('ntfyWordLink', wordLink, 'Word link');
                                        }}
                                    />
                                );
                            }}
                        >
                            Configure ntfy
                        </ButtonItem>
                    </Field>
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="Behavior">
                <PanelSectionRow>
                    <ToggleField
                        checked={settings.overlayControllerNavigation}
                        label="Controller Navigation"
                        description={<>On the overlay, the D-pad or either stick picks a text box, A opens the dictionary, L1 hides or shows all translations and R1 switches between original and translated text. In the dictionary, ◀▶ move by word, L1/R1 by character, ▲▼ pick an entry, A saves the word, X sends the text, Y sends the word, Select moves the popup to the other side (top or bottom in the Wide size), Start changes its size, B goes back.<br /><br />Turn off if the game reacts to these buttons while the overlay is open.</>}
                        onChange={(value) => updateSetting('overlayControllerNavigation', value, 'Controller navigation')}
                    />
                </PanelSectionRow>
                <PanelSectionRow>
                    <ToggleField
                        checked={settings.pauseGameOnOverlay}
                        label="Pause Game While Translating"
                        description={<>Pauses the active game and allows you to read the text more thoughtfully. The game is resumed when overlay is dismissed.<br /><br />Doesn't work well with game streaming (moonlight, geforce now, remote play, etc)</>}
                        onChange={(value) => {
                            updateSetting('pauseGameOnOverlay', value, 'Pause game while translating');
                        }}
                    />
                </PanelSectionRow>
            </PanelSection>

            <PanelSection title="Miscellaneous">
                <PanelSectionRow>
                    <ToggleField
                        label="Debug Mode"
                        description="Enable verbose console logging and diagnostics panel"
                        checked={settings.debugMode}
                        onChange={(value) => updateSetting('debugMode', value, 'Debug mode')}
                    />
                </PanelSectionRow>

                {/* Show diagnostics when debug mode is on */}
                {settings.debugMode && inputDiagnostics && (
                    <PanelSectionRow>
                        <Field
                            focusable={true}
                            childrenContainerWidth="max"
                        >
                            <div className="dt-debug-panel" style={{
                                backgroundColor: 'rgba(0,0,0,0.4)',
                                padding: '12px',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontFamily: 'monospace',
                                border: '1px solid rgba(255,255,255,0.1)'
                            }}>
                                <div style={{ display: 'grid', gap: '3px' }}>
                                    <div>
                                        <span style={{ color: '#888' }}>Status:</span>{' '}
                                        {inputDiagnostics.enabled ?
                                            (inputDiagnostics.healthy ? 'Healthy' : 'Unhealthy') :
                                            'Disabled'
                                        }
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>Input mode:</span>{' '}
                                        {getInputModeButtons(inputDiagnostics.inputMode)}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>Input active:</span>{' '}
                                        {inputDiagnostics.leftTouchpadTouched ? 'Yes' : 'No'}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>Buttons pressed:</span>{' '}
                                        {inputDiagnostics.currentButtons && inputDiagnostics.currentButtons.length > 0
                                            ? inputDiagnostics.currentButtons.join(', ')
                                            : 'None'}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>Plugin State:</span>{' '}
                                        {!inputDiagnostics.inCooldown && !inputDiagnostics.waitingForRelease && !inputDiagnostics.overlayVisible ? 'Ready' : ''}
                                        {inputDiagnostics.inCooldown ? 'Cooldown ' : ''}
                                        {inputDiagnostics.waitingForRelease ? 'WaitRelease ' : ''}
                                        {inputDiagnostics.overlayVisible ? 'Overlay ' : ''}
                                    </div>

                                    <div>
                                        <span style={{ color: '#888' }}>Timings:</span>{' '}
                                        Hold:{inputDiagnostics.translateHoldTime}ms{' '}
                                        Dismiss:{inputDiagnostics.dismissHoldTime}ms
                                    </div>
                                </div>

                                {!inputDiagnostics.healthy && inputDiagnostics.enabled && (
                                    <div style={{
                                        color: '#ff6b6b',
                                        fontWeight: 'bold',
                                        marginTop: '8px',
                                        padding: '6px',
                                        backgroundColor: 'rgba(255, 107, 107, 0.1)',
                                        borderRadius: '4px',
                                        fontSize: '11px'
                                    }}>
                                        Input system is unhealthy - try toggling the plugin off/on
                                    </div>
                                )}
                            </div>
                        </Field>
                    </PanelSectionRow>
                )}
            </PanelSection>
        </div>
    );
};
