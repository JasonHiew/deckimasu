// src/tabs/DictionaryPage.tsx - Install, update, order and remove lookup dictionaries

import {
    ToggleField,
    TextField,
    Focusable,
    DialogButton,
    ModalRoot,
    ConfirmModal,
    showModal
} from "@decky/ui";
import { call, openFilePicker } from "@decky/api";
import { VFC, useCallback, useEffect, useRef, useState } from "react";
import { useSettings } from "../SettingsContext";
import { logger } from "../Logger";
import { DictionaryState, InstalledDictionary, progressFill } from "../dictionary/types";
import { getShowRomaji, setShowRomaji } from "../dictionary/romaji";
import { KanaChartModal } from "../dictionary/KanaChartModal";
import { getShowFurigana, setShowFurigana } from "../dictionary/furigana";
import { ActionRow, Chevron, FOCUSABLE, Group, SelectRow, ToggleRow } from "./Rows";

const autoUpdateOptions = [
    { label: "Never", data: 0 },
    { label: "Daily", data: 1 },
    { label: "Weekly", data: 7 },
    { label: "Monthly", data: 30 },
];

const KIND_LABELS: Record<string, string> = {
    terms: "Terms",
    frequency: "Frequency",
    pitch: "Pitch accent",
    ipa: "IPA",
    kanji: "Kanji",
};

function formatSize(bytes: number): string {
    if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
    if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
    return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

function formatAgo(seconds: number): string {
    if (!seconds) return "never";
    const diff = Date.now() / 1000 - seconds;
    if (diff < 90) return "just now";
    if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
    if (diff < 86400 * 2) return `${Math.round(diff / 3600)} h ago`;
    return `${Math.round(diff / 86400)} days ago`;
}

function describe(d: InstalledDictionary): string {
    const kinds = d.kinds.map(k => KIND_LABELS[k] || k).join(", ");
    const parts = [kinds, formatSize(d.sizeBytes)];
    if (!d.enabled) parts.unshift("Disabled");
    if (d.updateAvailable) parts.push("Update available");
    return parts.join(" · ");
}

async function dictionaryAction(method: string, ...args: any[]): Promise<boolean> {
    try {
        const res = await call<any[], { success: boolean; message?: string }>(method, ...args);
        if (!res?.success) logger.error('DictionaryPage', `${method} failed: ${res?.message}`);
        return !!res?.success;
    } catch (e) {
        logger.error('DictionaryPage', `${method} failed`, e);
        return false;
    }
}

const DictionaryDetailsModal: VFC<{
    dictionary: InstalledDictionary;
    isFirst: boolean;
    isLast: boolean;
    onChanged: () => void;
    closeModal?: () => void;
}> = ({ dictionary, isFirst, isLast, onChanged, closeModal }) => {
    const [enabled, setEnabled] = useState(dictionary.enabled);
    const d = dictionary;

    const run = async (method: string, ...args: any[]) => {
        await dictionaryAction(method, ...args);
        onChanged();
    };

    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "420px", maxWidth: "560px" }}>
                <h2 style={{ marginBottom: "6px" }}>{d.title}</h2>
                <div style={{ color: "#aaa", fontSize: "13px", marginBottom: "12px", lineHeight: 1.5 }}>
                    <div>Revision: {d.revision}{d.updateAvailable && d.latestRevision ? ` (latest: ${d.latestRevision})` : ""}</div>
                    <div>{d.kinds.map(k => KIND_LABELS[k] || k).join(", ")} · {formatSize(d.sizeBytes)}
                        {d.counts.terms ? ` · ${d.counts.terms.toLocaleString()} terms` : ""}
                        {d.counts.termMeta ? ` · ${d.counts.termMeta.toLocaleString()} entries` : ""}</div>
                    {d.author && <div>Author: {d.author}</div>}
                    {d.description && <div>{d.description}</div>}
                    {d.attribution && <div style={{ marginTop: "6px", fontSize: "12px" }}>{d.attribution}</div>}
                </div>
                <ToggleField
                    label="Enabled"
                    checked={enabled}
                    onChange={async (value) => {
                        setEnabled(value);
                        await run('dictionary_set_enabled', d.id, value);
                    }}
                />
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
                    <DialogButton style={{ flex: 1, minWidth: "120px" }} disabled={isFirst}
                                  onClick={async () => { await run('dictionary_move', d.id, -1); closeModal?.(); }}>
                        Move up
                    </DialogButton>
                    <DialogButton style={{ flex: 1, minWidth: "120px" }} disabled={isLast}
                                  onClick={async () => { await run('dictionary_move', d.id, 1); closeModal?.(); }}>
                        Move down
                    </DialogButton>
                </Focusable>
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "10px", flexWrap: "wrap" }}>
                    {d.isUpdatable && (
                        <DialogButton style={{ flex: 1, minWidth: "120px" }}
                                      onClick={async () => { await run('dictionary_update', d.id); closeModal?.(); }}>
                            {d.updateAvailable ? "Update" : "Reinstall latest"}
                        </DialogButton>
                    )}
                    <DialogButton
                        style={{ flex: 1, minWidth: "120px" }}
                        onClick={() => {
                            showModal(
                                <ConfirmModal
                                    strTitle="Delete dictionary?"
                                    strDescription={`${d.title} will be removed from this device.`}
                                    strOKButtonText="Delete"
                                    onOK={async () => {
                                        await run('dictionary_delete', d.id);
                                        closeModal?.();
                                    }}
                                />
                            );
                        }}
                    >
                        Delete
                    </DialogButton>
                </Focusable>
                <Focusable style={{ display: "flex", justifyContent: "flex-end", marginTop: "16px" }}>
                    <DialogButton style={{ width: "120px" }} onClick={closeModal}>Close</DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

const ImportUrlModal: VFC<{ onSubmit: (url: string) => void; closeModal?: () => void }> = ({ onSubmit, closeModal }) => {
    const [url, setUrl] = useState("");
    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ padding: "20px", minWidth: "440px" }}>
                <h2 style={{ marginBottom: "10px" }}>Install from URL</h2>
                <p style={{ marginBottom: "12px", color: "#aaa", fontSize: "13px" }}>
                    Link to a Yomitan dictionary .zip, or to its index .json for dictionaries that support updates.
                </p>
                <TextField label="URL" value={url} bShowClearAction={true} onChange={(e) => setUrl(e.target.value)} />
                <Focusable style={{ display: "flex", gap: "10px", marginTop: "20px", justifyContent: "flex-end" }}>
                    <DialogButton onClick={closeModal}>Cancel</DialogButton>
                    <DialogButton
                        disabled={!/^https?:\/\//i.test(url.trim())}
                        onClick={() => { onSubmit(url.trim()); closeModal?.(); }}
                    >
                        Install
                    </DialogButton>
                </Focusable>
            </div>
        </ModalRoot>
    );
};

export const DictionaryPage: VFC = () => {
    const { settings, updateSetting } = useSettings();
    const [state, setState] = useState<DictionaryState | null>(null);
    const [romaji, setRomaji] = useState(getShowRomaji);
    const [furigana, setFurigana] = useState(getShowFurigana);
    const mounted = useRef(true);

    const refresh = useCallback(async () => {
        try {
            const s = await call<[], DictionaryState>('dictionary_get_state');
            if (mounted.current) setState(s);
        } catch (e) {
            logger.error('DictionaryPage', 'Failed to load dictionary state', e);
        }
    }, []);

    useEffect(() => {
        mounted.current = true;
        refresh();
        return () => { mounted.current = false; };
    }, [refresh]);

    // Poll while a download/import/update job is running
    const busy = !!(state?.status?.busy || (state?.status?.queued ?? 0) > 0);
    useEffect(() => {
        if (!busy) return;
        const timer = setInterval(refresh, 1000);
        return () => clearInterval(timer);
    }, [busy, refresh]);

    const act = async (method: string, ...args: any[]) => {
        await dictionaryAction(method, ...args);
        refresh();
    };

    if (state && !state.available) {
        return <Group title="Dictionary"><ActionRow label="Dictionaries unavailable" hint={state.error || "The dictionary backend failed to start. Check the plugin log."} tone="bad" /></Group>;
    }

    const dictionaries = state?.dictionaries || [];
    const missingRecommended = (state?.recommended || []).filter(r => !r.installed);
    const sum = (of: 'approxDownloadMb' | 'approxInstalledMb') => missingRecommended.reduce((n, r) => n + r[of], 0);
    const status = state?.status;
    const updatesAvailable = dictionaries.filter(d => d.updateAvailable).length;
    // A row stays focusable while a job runs, or Steam would take the focus off it.
    const idle = (run: () => void) => () => { if (!busy) run(); };

    const importFile = async () => {
        try {
            const folder = await call<[], string>('dictionary_import_folder');
            const res = await openFilePicker(0 /* FileSelectionType.FILE */, folder, true, true, undefined, ["zip"]);
            if (res?.realpath || res?.path) await act('dictionary_install_file', res.realpath || res.path);
        } catch (e) {
            logger.debug('DictionaryPage', 'File picker closed', e);
        }
    };

    return (
        <>
            {status && busy && (
                <Group title="Working">
                    <ActionRow
                        label={<>
                            {status.title}
                            <div style={{ height: "4px", margin: "6px 0 4px", background: "rgba(255,255,255,0.15)", borderRadius: "2px" }}>
                                <div style={{ height: "4px", borderRadius: "2px", background: "var(--dt-on)", ...progressFill(status.progress) }} />
                            </div>
                        </>}
                        hint={`${status.message || status.phase}${status.queued > 0 ? `, ${status.queued} more waiting` : ""}`}
                        value="Cancel"
                        onActivate={() => act('dictionary_cancel')}
                        actionName="Cancel"
                    />
                </Group>
            )}
            {status && !busy && (status.lastError || status.lastMessage) && (
                <Group>
                    <ActionRow label={status.lastError ? 'Did not work' : 'Done'} hint={status.lastError || status.lastMessage} tone={status.lastError ? 'bad' : undefined} value="OK" onActivate={() => act('dictionary_clear_message')} actionName="OK" />
                </Group>
            )}

            <Group title="Dictionaries">
                {state === null && <div className="dt-note">Loading...</div>}
                {state !== null && dictionaries.length === 0 && (
                    <div className="dt-note">Pick a text box over the game to look up its words. That needs at least one dictionary, and the recommended ones are a good start.</div>
                )}
                {dictionaries.map((d, i) => (
                    <ActionRow
                        key={d.id}
                        label={<span style={{ opacity: d.enabled ? 1 : 0.5 }}>{i + 1}. {d.title}</span>}
                        hint={describe(d)}
                        value={<Chevron />}
                        actionName="Options"
                        onActivate={() => showModal(
                            <DictionaryDetailsModal dictionary={d} isFirst={i === 0} isLast={i === dictionaries.length - 1} onChanged={refresh} />
                        )}
                    />
                ))}
                {missingRecommended.length > 0 && (
                    <ActionRow
                        label="Install recommended"
                        hint={`${missingRecommended.map(r => r.name).join(", ")}. About ${sum('approxDownloadMb')} MB to download, ${sum('approxInstalledMb')} MB on the disk`}
                        onActivate={idle(() => act('dictionary_install_recommended'))}
                    />
                )}
                <ActionRow label="Import from file" hint="Any Yomitan dictionary .zip on this device" value={<Chevron />} onActivate={importFile} />
                <ActionRow label="Install from a link" value={<Chevron />} onActivate={() => showModal(<ImportUrlModal onSubmit={(url) => act('dictionary_install_url', url)} />)} />
            </Group>

            <Group title="Help with reading">
                <ToggleRow label="Furigana" hint="Readings above kanji in the original text. They come from the dictionary, so a name or a word with several readings can be wrong" checked={furigana} onChange={(value) => { setFurigana(value); setShowFurigana(value); }} />
                <ToggleRow label="Romaji" hint="Under each reading and pitch accent, as long as you don't read kana yet" checked={romaji} onChange={(value) => { setRomaji(value); setShowRomaji(value); }} />
                <ActionRow label="Hiragana and katakana chart" value={<Chevron />} onActivate={() => showModal(<KanaChartModal />)} />
            </Group>

            <Group title="Updates">
                <SelectRow
                    label="Update dictionaries"
                    hint="Checked when the plugin starts"
                    value={autoUpdateOptions.find(o => o.data === settings.dictionaryAutoUpdateDays)?.label ?? `Every ${settings.dictionaryAutoUpdateDays} days`}
                    choices={autoUpdateOptions}
                    selected={settings.dictionaryAutoUpdateDays}
                    onChange={(days) => updateSetting('dictionaryAutoUpdateDays', days, 'Dictionary updates')}
                />
                <ActionRow label="Check for updates" hint={`Last checked: ${formatAgo(status?.lastUpdateCheck || 0)}`} onActivate={dictionaries.length ? idle(() => act('dictionary_check_updates')) : undefined} />
                {updatesAvailable > 0 && <ActionRow label={`Update all (${updatesAvailable})`} onActivate={idle(() => act('dictionary_update'))} />}
            </Group>

            {state?.attribution && (
                <Group title="Credits">
                    <Focusable className="dt-note" focusClassName="dt-focus" noFocusRing {...FOCUSABLE}>{state.attribution}</Focusable>
                </Group>
            )}
        </>
    );
};
