// src/tabs/BookmarksPage.tsx - Words saved from the dictionary to look up later

import {
    TextField,
    DialogButton,
    Focusable,
    ModalRoot,
    showModal,
} from "@decky/ui";
import { call } from "@decky/api";
import { ReactNode, VFC, useCallback, useEffect, useRef, useState } from "react";
import { HiCheck, HiArrowUturnLeft, HiPencilSquare, HiTrash } from "react-icons/hi2";
import { logger } from "../Logger";
import { Bookmark } from "../dictionary/types";
import { DictionaryBrowserModal } from "../dictionary/DictionaryBrowserModal";
import { ActionRow, Group, ToggleRow } from "./Rows";

type ActionResult<T> = { success: boolean; result?: T; message?: string };

const NoteModal: VFC<{ bookmark: Bookmark; onSave: (note: string) => void; closeModal?: () => void }> = ({ bookmark, onSave, closeModal }) => {
    const [note, setNote] = useState(bookmark.note);
    return (
        <ModalRoot onCancel={closeModal} onEscKeypress={closeModal}>
            <div style={{ fontSize: "16px", fontWeight: "bold", marginBottom: "8px" }}>
                Note for <span lang="ja">{bookmark.term}</span>
            </div>
            <TextField value={note} onChange={(e) => setNote(e.target.value)} />
            <Focusable style={{ display: "flex", gap: "8px", marginTop: "12px" }}>
                <DialogButton onClick={() => { onSave(note); closeModal?.(); }}>Save</DialogButton>
                <DialogButton onClick={closeModal}>Cancel</DialogButton>
            </Focusable>
        </ModalRoot>
    );
};

const CSS = `
    .dt-words { display: grid; gap: 6px; }
    .dt-word { display: flex; align-items: stretch; border-radius: 8px; overflow: hidden; background: var(--dt-card); }
    .dt-word.dt-done { opacity: 0.6; }
    .dt-word > .dt-row { flex: 1 1 auto; min-height: 48px; }
    .dt-word-act { flex: none; display: grid; place-items: center; width: 42px; color: #8b929a; cursor: pointer; }
    .dt-word-act.dt-focus { background: #ffffff; color: var(--dt-ink); }
    .dt-term { font-size: 19px; line-height: 24px; color: #ffffff; }
    .dt-term > span { margin-left: 8px; font-size: 13px; color: #b8bcbf; }
    .dt-word-note { font-size: 12px; line-height: 16px; color: #6fcf97; overflow-wrap: anywhere; }
    .dt-add { display: flex; align-items: flex-end; gap: 8px; max-width: 520px; margin-bottom: 12px; }
    .dt-add > div:first-child { flex: 1; }
    .dt-add > .DialogButton { flex: none; width: 90px; min-width: 0; }
`;

const WordAction: VFC<{ name: string; icon: ReactNode; onActivate: () => void }> = ({ name, icon, onActivate }) => (
    <Focusable className="dt-word-act" focusClassName="dt-focus" noFocusRing onActivate={onActivate} onOKActionDescription={name}>{icon}</Focusable>
);

export const BookmarksPage: VFC = () => {
    const [bookmarks, setBookmarks] = useState<Bookmark[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [hideDone, setHideDone] = useState(false);
    const [newWord, setNewWord] = useState("");
    const [confirmDeleteDone, setConfirmDeleteDone] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await call<[], ActionResult<Bookmark[]>>("bookmark_list");
            if (res?.success) {
                setBookmarks(res.result || []);
                setError(null);
            } else {
                setError(res?.message || "Could not load bookmarks");
            }
        } catch (e) {
            logger.error("Bookmarks", "Failed to load bookmarks", e);
            setError(String(e));
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const run = async <T,>(method: string, ...args: any[]): Promise<boolean> => {
        let failure: string | null = null;
        try {
            const res = await call<any[], ActionResult<T>>(method, ...args);
            if (!res?.success) failure = res?.message || `${method} failed`;
        } catch (e) {
            logger.error("Bookmarks", `${method} failed`, e);
            failure = String(e);
        }
        // After loading, which clears the last error
        await load();
        if (failure) setError(failure);
        return !failure;
    };

    // A tap can fire both onClick and onActivate; open the browser once
    const lastOpen = useRef(0);
    const open = (b: Bookmark) => {
        const now = performance.now();
        if (now - lastOpen.current < 500) return;
        lastOpen.current = now;
        // The sentence often has the word inflected (行きました for 行く), so the
        // saved position finds it, not a search for the dictionary form
        const inContext = !!b.context;
        showModal(
            <DictionaryBrowserModal
                text={inContext ? b.context : b.term}
                initialOffset={inContext ? b.contextOffset : 0}
                onBookmarksChanged={load}
            />
        );
    };

    const addWord = async () => {
        const word = newWord.trim();
        if (!word) return;
        if (await run("bookmark_add", word, "", "", 0)) setNewWord("");
    };

    const all = bookmarks || [];
    const doneCount = all.filter(b => b.done).length;
    const shown = hideDone ? all.filter(b => !b.done) : all;

    const dayOf = (b: Bookmark) => new Date(b.createdAt * 1000).toLocaleDateString([], { day: "numeric", month: "short" });

    return (
        <>
            <style>{CSS}</style>
            <Focusable className="dt-add" flow-children="horizontal">
                <div>
                    <TextField
                        label="Add a word"
                        value={newWord}
                        onChange={(e) => setNewWord(e.target.value)}
                        onKeyDown={(e: any) => { if (e.key === "Enter") addWord(); }}
                    />
                </div>
                <DialogButton disabled={!newWord.trim()} onClick={addWord}>Save</DialogButton>
            </Focusable>
            {error && <div className="dt-note" style={{ color: "#ff8a80" }}>{error}</div>}
            {doneCount > 0 && (
                <Group>
                    <ToggleRow label="Hide looked-up words" checked={hideDone} onChange={setHideDone} />
                    <ActionRow
                        label={confirmDeleteDone ? `Delete ${doneCount} looked-up words? Press again` : 'Delete looked-up words'}
                        value={doneCount}
                        actionName="Delete"
                        onActivate={async () => {
                            if (!confirmDeleteDone) { setConfirmDeleteDone(true); return; }
                            setConfirmDeleteDone(false);
                            await run("bookmark_delete_done");
                        }}
                    />
                </Group>
            )}
            <div className="dt-title">Saved words{bookmarks ? ` (${all.length})` : ''}</div>
            {shown.length === 0 && (
                <div className="dt-note">
                    {bookmarks === null ? 'Loading...' : all.length > 0 ? 'All saved words are looked up.' : 'No saved words yet. A saves the chosen word in the dictionary over the game.'}
                </div>
            )}
            <Focusable className="dt-words" flow-children="vertical">
                {shown.map(b => (
                    <Focusable key={b.id} className={`dt-word ${b.done ? 'dt-done' : ''}`} flow-children="horizontal">
                        <Focusable className="dt-row" focusClassName="dt-focus" noFocusRing onActivate={() => open(b)} onOKActionDescription="Open">
                            <div className="dt-label">
                                <div className="dt-term" lang="ja" style={{ textDecoration: b.done ? "line-through" : undefined }}>
                                    {b.term}{b.reading && b.reading !== b.term && <span>{b.reading}</span>}
                                </div>
                                {b.note && <div className="dt-word-note">{b.note}</div>}
                            </div>
                            <div className="dt-value" style={{ fontSize: '12px' }}>{dayOf(b)}</div>
                        </Focusable>
                        <WordAction name={b.done ? 'Not looked up yet' : 'Looked up'} icon={b.done ? <HiArrowUturnLeft /> : <HiCheck />} onActivate={() => run("bookmark_update", b.id, null, !b.done)} />
                        <WordAction name="Note" icon={<HiPencilSquare />} onActivate={() => showModal(<NoteModal bookmark={b} onSave={(note) => run("bookmark_update", b.id, note, null)} />)} />
                        <WordAction name="Delete" icon={<HiTrash />} onActivate={() => run("bookmark_delete", b.id)} />
                    </Focusable>
                ))}
            </Focusable>
        </>
    );
};
