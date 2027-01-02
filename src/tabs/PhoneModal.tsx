// src/tabs/PhoneModal.tsx - Where the text and words sent to a phone go

import { DialogButton, Focusable, ModalRoot, TextField } from "@decky/ui";
import { VFC, useState } from "react";
import { Settings, useSettings } from "../SettingsContext";

// Links the dictionary's Word button can attach; {word} is filled in
const WORD_LINK_PRESETS = [
    { label: "Shirabe Jisho", link: "shirabelookup://search?w={word}" },
    // A web page, so it also works on Android (Shirabe Jisho is iOS only)
    { label: "Jisho.org", link: "https://jisho.org/search/{word}" },
    { label: "None", link: "" },
];

type UpdateSetting = ReturnType<typeof useSettings>['updateSetting'];

export const PhoneModal: VFC<{ settings: Settings; updateSetting: UpdateSetting; closeModal?: () => void }> = ({ settings, updateSetting, closeModal }) => {
    const [serverUrl, setServerUrl] = useState(settings.ntfyServerUrl || "");
    const [topic, setTopic] = useState(settings.ntfyTopic || "");
    const [token, setToken] = useState(settings.ntfyToken || "");
    const [wordLink, setWordLink] = useState(settings.ntfyWordLink || "");

    const save = () => {
        updateSetting('ntfyServerUrl', serverUrl.trim(), 'ntfy Server URL');
        updateSetting('ntfyTopic', topic.trim(), 'ntfy Topic');
        updateSetting('ntfyToken', token.trim(), 'ntfy Access Token');
        updateSetting('ntfyWordLink', wordLink.trim(), 'Word link');
        closeModal?.();
    };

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
                        onClick={save}
                    >
                        Save
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};
