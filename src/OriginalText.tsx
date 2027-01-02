// OriginalText.tsx - The recognized text in the game's own language over the screenshot: with furigana,
// in columns where the game writes top to bottom, and ready to be tapped for the dictionary

import { VFC, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { TextRegion } from "./TextRecognizer";
import type { HorizontalTextAlignment } from "./Overlay";
import { FuriganaSegments, annotateTexts, getShowFurigana, hasKanji } from "./dictionary/furigana";
import { Label, Box, LabelFit, separateLabels } from "./overlayLayout";

// Full-width characters (kana, kanji, full-width punctuation and forms) take
// about 1em; everything else about 0.55em
const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;

function textWidthEm(line: string): number {
    let em = 0;
    for (const ch of line) em += FULL_WIDTH.test(ch) ? 1 : 0.55;
    return em;
}

// Font size for showing a box's recognized (original) text. Keeps the OCR's
// own line breaks and makes the lines fill the box the way they do in the game,
// so the text sits close to where it is on screen (and where taps land).
// Furigana are drawn at half size above each line; this much of an em is kept
// free above the base text for them
const RUBY_ROOM_EM = 0.6;

function calculateOriginalFontSize(region: TextRegion, scalingFactor: number, fontScale: number, withRuby = false): number {
    const lines = region.text.split('\n');
    // The OCR box hugs the characters' ink, which for Japanese is about one em
    // per line, so no room for line spacing is taken off (the label is drawn
    // with a few pixels of padding around the box anyway)
    let boxWidth = (region.rect.right - region.rect.left) * scalingFactor;
    let boxHeight = (region.rect.bottom - region.rect.top) * scalingFactor;
    if (isVerticalText(region)) [boxWidth, boxHeight] = [boxHeight, boxWidth];
    if (boxWidth <= 0 || boxHeight <= 0) return 7;
    const widestEm = Math.max(1, ...lines.map(textWidthEm));
    // With furigana the first line's readings sit above the box (the label is
    // moved up), so only the gaps between lines need room
    const heightEm = lines.length + (withRuby ? RUBY_ROOM_EM * (lines.length - 1) : 0);
    const fontSize = Math.min(boxHeight / heightEm, boxWidth / widestEm) * fontScale;
    return Math.max(7, Math.min(fontSize, 64));
}

// Like textWidthEm, but rather too wide than too narrow: for boxes made to fit a text
function roomyWidthEm(line: string): number {
    let em = 0;
    for (const ch of line) em += FULL_WIDTH.test(ch) || /[MW%@mw—…]/.test(ch) ? 1 : /[A-Z0-9]/.test(ch) ? 0.72 : 0.58;
    return em;
}

// Width of a caption's widest line in em, with readings that are wider than their kanji
function rubyWidthEm(segments: FuriganaSegments): number {
    let widest = 0;
    let line = 0;
    for (const [text, ruby] of segments) {
        const parts = text.split('\n');
        parts.forEach((part, i) => {
            if (i > 0) line = 0;
            line += Math.max(roomyWidthEm(part), parts.length === 1 ? roomyWidthEm(ruby) / 2 : 0);
            widest = Math.max(widest, line);
        });
    }
    return widest;
}

// Smallest text a label may shrink to next to others, in pixels of the Deck's screen
const SMALLEST_TEXT = 14;
/** A picked box that had to get smaller than this is shown at its full size */
export const COMFORTABLE_TEXT = 18;

// Vertical (tategaki) text, in one or more columns. Its characters are about
// square, so see which way round the text fills the box that way
function isVerticalText(region: TextRegion): boolean {
    const lines = region.text.split('\n');
    const longest = Math.max(...lines.map(l => l.length));
    const width = Math.max(1, region.rect.right - region.rect.left);
    const height = Math.max(1, region.rect.bottom - region.rect.top);
    if (longest < 2 || !/[\u3040-\u30ff\u3400-\u9fff]/.test(region.text)) return false;
    if (lines.length === 1) return height > width * 1.5;
    const squareness = (w: number, h: number) => Math.abs(Math.log(w / h));
    return squareness(width / lines.length, height / longest) < squareness(width / longest, height / lines.length);
}

// Best guess at which character of a box's recognized text sits under a tap.
// Merged boxes only keep their combined bounds, with stacked lines joined by
// newlines, so this assumes evenly spread characters; the popup's text strip
// lets the user correct it.
export function estimateCharOffset(region: TextRegion, x: number, y: number): number {
    const text = region.text;
    if (text.length <= 1) return 0;
    const { left, top, right, bottom } = region.rect;
    const width = Math.max(1, right - left);
    const height = Math.max(1, bottom - top);
    const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
    // Counted in whole characters, as the popup and the lookup do; .length counts some
    // rare kanji (𠮟) and emoji as two
    const lines = text.split('\n').map(l => Array.from(l));

    if (isVerticalText(region)) {
        // The first column is the one on the right
        const longest = Math.max(1, ...lines.map(l => l.length));
        const column = clamp(Math.floor(((right - x) / width) * lines.length), lines.length - 1);
        const row = clamp(Math.floor(((y - top) / height) * longest), Math.max(0, lines[column].length - 1));
        return lines.slice(0, column).reduce((n, l) => n + l.length + 1, 0) + row;
    }

    const lineIndex = clamp(Math.floor(((y - top) / height) * lines.length), lines.length - 1);
    const line = lines[lineIndex];
    const charIndex = clamp(Math.floor(((x - left) / width) * line.length), Math.max(0, line.length - 1));
    let offset = 0;
    for (let i = 0; i < lineIndex; i++) offset += lines[i].length + 1;
    return offset + charIndex;
}

// The character of a box's text that is drawn nearest to a tap.
// For boxes that show their original text: exact where it was moved, resized or wrapped
function drawnCharOffset(label: HTMLElement, x: number, y: number): number {
    const range = label.ownerDocument.createRange();
    const walker = label.ownerDocument.createTreeWalker(label, 4 /* NodeFilter.SHOW_TEXT */);
    let offset = 0;
    let best = 0;
    let bestDistance = Infinity;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('rt')) continue;
        let at = 0;
        for (const ch of Array.from(node.nodeValue ?? '')) {
            range.setStart(node, at);
            range.setEnd(node, at += ch.length);
            const r = range.getBoundingClientRect();
            const distance = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
            if (ch !== '\n' && distance < bestDistance) {
                bestDistance = distance;
                best = offset;
            }
            offset++;
        }
    }
    return best;
}

// First character worth looking up when a box is opened from the controller
export function firstJapaneseOffset(text: string): number {
    const i = Array.from(text).findIndex(ch => /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ]/.test(ch));
    return i === -1 ? 0 : i;
}

/** Furigana by caption, for the texts given; empty until they arrive and where there are none */
function useFurigana(texts: string[]): Record<string, FuriganaSegments> {
    const [furigana, setFurigana] = useState<Record<string, FuriganaSegments>>({});
    useEffect(() => {
        if (!getShowFurigana()) return;
        const wanted = Array.from(new Set(texts.filter(t => hasKanji(t) && !(t in furigana))));
        if (wanted.length === 0) return;
        let cancelled = false;
        annotateTexts(wanted).then(results => {
            if (cancelled || !results) return;
            setFurigana(prev => {
                // Only for the captions on screen: kept for all of them, it grew with every capture
                const next: Record<string, FuriganaSegments> = {};
                for (const text of texts) if (text in prev) next[text] = prev[text];
                wanted.forEach((t, i) => { if (results[i]) next[t] = results[i]; });
                return next;
            });
        });
        return () => { cancelled = true; };
    }, [texts.join('\u0000')]);
    return furigana;
}

const PAD = 4;
const GAP = 2;

/** What a box stands on and the colour of its text, as for the translations */
export interface BoxLook {
    background?: string;
    color: string;
    textShadow?: string;
    /** Drawn under the text */
    plate?: ReactNode;
}

export const OriginalText: VFC<{
    regions: TextRegion[];
    /** Which of them are drawn here; the others only keep their place */
    shown: boolean[];
    scale: { widthFactor: number; heightFactor: number; generalFactor: number };
    width: number;
    height: number;
    /** One pixel of the Deck's own screen, in the pixels of this page */
    unit: number;
    fontScale: number;
    minTextSize: number;
    alignment: HorizontalTextAlignment;
    fontFamily: string;
    fontStyle: CSSProperties;
    picked: number | null;
    opened: number | null;
    /** onPlate: it covers others, so it can't go without a background */
    lookOf: (index: number, place: Box | null, onPlate: boolean) => BoxLook;
    labelRef: (index: number, element: HTMLDivElement | null) => void;
    onOpen: (index: number, offset: number, clientX: number) => void;
}> = ({ regions, shown, scale, width, height, unit, fontScale, minTextSize, alignment, fontFamily, fontStyle, picked, opened, lookOf, labelRef, onOpen }) => {
    const { widthFactor, heightFactor, generalFactor } = scale;
    const rootRef = useRef<HTMLDivElement>(null);
    const indexes = regions.map((_, i) => i).filter(i => shown[i]);
    const furigana = useFurigana(indexes.map(i => regions[i].text));

    // Labels that would cover each other's text are moved apart. That takes their drawn
    // size, so they are first drawn in their own place, then measured and placed again
    // before the browser paints. The fits are for one layout only: once anything that
    // changes the labels changes, they are drawn in their own place again
    const [fontsLoaded, setFontsLoaded] = useState(0);
    // Live mode sends its labels again with every look at the screen, mostly the same ones
    const drawn = indexes.map(i => [i, regions[i].text, ...Object.values(regions[i].rect), regions[i].alignment]).join('\u0000');
    const places = regions.map(r => Object.values(r.rect)).join();
    const layoutKey = useMemo(() => ({}), [
        drawn, places, shown.join(), furigana, fontScale, minTextSize, alignment, fontFamily,
        fontStyle.fontStyle, fontStyle.fontWeight, widthFactor, heightFactor, width, height, unit, fontsLoaded,
    ]);
    const [labelFits, setLabelFits] = useState<{ key: object; fits: LabelFit[]; frames: Box[] } | null>(null);
    const drawnLabels = useRef<(Label & { element: HTMLDivElement | null; vertical: boolean; withRuby: boolean })[]>([]);
    useLayoutEffect(() => {
        const root = rootRef.current?.getBoundingClientRect();
        const labels = drawnLabels.current.slice(0, indexes.length);
        if (!root?.width || labels.length === 0 || labelFits?.key === layoutKey) return;
        if (labels.some(label => !label?.element)) return;

        const place = (r: DOMRect): Box =>
            ({ left: r.left - root.left, top: r.top - root.top, right: r.right - root.left, bottom: r.bottom - root.top });
        const measureLabel = ({ element, fontSize, vertical, withRuby }: typeof labels[number], scale: number) => {
            const inner = element!.querySelector('[data-text]')!;
            const range = inner.ownerDocument.createRange();
            range.selectNodeContents(inner);
            const frame = place(element!.getBoundingClientRect());
            const block = place(inner.getBoundingClientRect());
            const characters = place(range.getBoundingClientRect());
            // Half of the line spacing is empty above the first line, half below the last
            const spacing = withRuby ? 0 : fontSize * scale * 0.07;
            const text = vertical
                ? { ...characters, left: block.left + spacing, right: block.right - spacing }
                : { ...characters, top: block.top + spacing, bottom: block.bottom - spacing };
            return { frame, block, text };
        };
        const drawnSizes = labels.map(label => label.element!.style.fontSize);
        const frames = labels.map(label => place(label.element!.getBoundingClientRect()));
        const fits = separateLabels(
            labels,
            root.width,
            root.height,
            (wanted, scales) => {
                for (const i of wanted) {
                    if (scales[i] !== 1) labels[i].element!.style.fontSize = `${labels[i].fontSize * scales[i]}px`;
                }
                return wanted.map(i => measureLabel(labels[i], scales[i]));
            },
        );
        labels.forEach((label, i) => { label.element!.style.fontSize = drawnSizes[i]; });
        setLabelFits({ key: layoutKey, fits: fits ?? [], frames });
    }, [layoutKey]);

    // A font that arrives late changes the size of every text
    useEffect(() => {
        const fonts = rootRef.current?.ownerDocument?.fonts;
        if (!fonts?.addEventListener) return;
        const onLoaded = () => setFontsLoaded(n => n + 1);
        fonts.addEventListener('loadingdone', onLoaded);
        return () => fonts.removeEventListener('loadingdone', onLoaded);
    }, []);

    const scaled = regions.map(region => ({
        left: Math.round(region.rect.left * widthFactor - PAD),
        top: Math.round(region.rect.top * heightFactor - PAD),
        width: Math.round((region.rect.right - region.rect.left) * widthFactor + PAD * 2),
        height: Math.round((region.rect.bottom - region.rect.top) * heightFactor + PAD * 2),
    }));
    const minFontSize = minTextSize * unit;

    return (
        <div ref={rootRef} style={{ position: 'absolute', left: 0, top: 0, width: `${width}px`, height: `${height}px`, pointerEvents: 'none' }}>
            {indexes.map((index, k) => {
                // Sized from the text itself, which keeps its line breaks
                const region = regions[index];
                const rubySegments = getShowFurigana() ? furigana[region.text] : undefined;
                const withRuby = !!rubySegments?.some(([, r]) => r);
                const vertical = isVerticalText(region);
                const sizeAt = (scale: number) => calculateOriginalFontSize(region, generalFactor, scale, withRuby);
                const fontSize = Math.max(sizeAt(fontScale), minFontSize);
                // Enlarged text no longer fits the game's box
                const enlarged = fontSize > sizeAt(1) + 0.5;
                const rubyRoom = withRuby ? Math.round(fontSize * RUBY_ROOM_EM) : 0;
                const box = scaled[index];
                const align = alignment !== 'auto' ? alignment : region.alignment ?? (region.text.includes('\n') ? 'left' : 'center');
                const textAlign = align === 'justify' ? 'left' as const : align;

                let place: CSSProperties = {
                    left: `${box.left}px`,
                    // Readings of the first line go above the box (right of it for vertical
                    // text), so the base text stays on the game's
                    top: `${box.top - (vertical ? 0 : rubyRoom)}px`,
                    minWidth: `${box.width + (vertical ? rubyRoom : 0)}px`,
                    maxWidth: vertical ? undefined : `${box.width}px`,
                    minHeight: `${box.height + (vertical ? 0 : rubyRoom)}px`,
                };
                // It gets a wider box, as far as nothing is next to it
                if (enlarged) {
                    // Free space up to the boxes beside this one, not those on top of it
                    let minLeft = 0;
                    let maxRight = width;
                    for (const other of scaled) {
                        if (other === box || other.top + PAD >= box.top + box.height - PAD || other.top + other.height - PAD <= box.top + PAD) continue;
                        if (other.left >= box.left + box.width - PAD * 2) maxRight = Math.min(maxRight, other.left - GAP);
                        else if (other.left + other.width <= box.left + PAD * 2) minLeft = Math.max(minLeft, other.left + other.width + GAP);
                    }
                    const across = vertical ? box.width : box.height; // of the lines
                    const sidePadding = 6 + fontSize / 4; // and readings that stick out a little
                    const lines = region.text.split('\n');
                    const wanted = (rubySegments ? rubyWidthEm(rubySegments) : Math.max(...lines.map(roomyWidthEm))) * fontSize;
                    const least = Math.min(wanted, fontSize * 6);
                    // Around the middle of the game's text, not hanging down from its top
                    const lift = Math.max(0, fontSize * 1.15 - across / lines.length) / 2;
                    if (vertical) {
                        const length = Math.min(height, Math.max(box.height, wanted + sidePadding));
                        place = {
                            ...place,
                            minHeight: undefined,
                            height: `${length}px`,
                            top: `${Math.max(0, Math.min(box.top, height - length))}px`,
                            whiteSpace: 'pre-wrap',
                        };
                    } else {
                        const room = Math.max(box.width, maxRight - minLeft, least + sidePadding);
                        const length = Math.min(width, room, Math.max(box.width, wanted + sidePadding));
                        // Subtitles stay centered, and a list keeps its left edge
                        const isCentered = Math.abs(box.left + box.width / 2 - width / 2) < width * 0.05
                            && !scaled.some(other => other !== box && Math.abs(other.left - box.left) < 8);
                        const at = align === 'right' ? box.left + box.width - length
                            : isCentered && alignment !== 'left' ? box.left + (box.width - length) / 2
                            : box.left;
                        const inRoom = Math.max(minLeft, Math.min(at, maxRight - length));
                        place = {
                            left: `${Math.max(0, Math.min(inRoom, width - length))}px`,
                            width: `${length}px`,
                            minHeight: place.minHeight,
                            whiteSpace: 'pre-wrap',
                            ...(box.top + box.height > height * 0.75
                                ? { bottom: `${Math.max(0, height - box.top - box.height - lift)}px` }
                                : { top: `${Math.max(0, box.top - rubyRoom - lift)}px` }),
                        };
                    }
                }

                const isPicked = picked === index || opened === index;
                // Never smaller than without a minimum size and Font Scaling if that is small already
                const smallestSize = Math.max(Math.min(SMALLEST_TEXT * unit, sizeAt(1)), sizeAt(1) * 0.6);
                drawnLabels.current[k] = {
                    element: drawnLabels.current[k]?.element ?? null,
                    fontSize,
                    preferredSize: Math.max(minFontSize, smallestSize),
                    smallestSize,
                    game: { left: box.left + PAD, top: box.top + PAD, right: box.left + box.width - PAD, bottom: box.top + box.height - PAD },
                    vertical,
                    withRuby,
                };
                // A picked box is above the others, so small text can have its full size back
                const placed = labelFits?.key === layoutKey ? labelFits.fits[k] : undefined;
                const fit = placed && !(isPicked && placed.scale < 1 && fontSize * placed.scale < Math.max(COMFORTABLE_TEXT * unit, minFontSize)) ? placed : undefined;

                const isMeasured = labelFits?.key === layoutKey;
                const look = lookOf(index, isMeasured ? fit?.frame ?? labelFits!.frames[k] ?? null : null, isPicked && !!placed && !fit);

                return (
                    <div
                        key={index}
                        data-original={index}
                        ref={(element) => {
                            if (drawnLabels.current[k]) drawnLabels.current[k].element = element;
                            labelRef(index, element);
                        }}
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpen(index, drawnCharOffset(e.currentTarget, e.clientX, e.clientY), e.clientX);
                        }}
                        dir="auto"
                        style={{
                            position: 'absolute',
                            display: 'flex',
                            justifyContent: vertical || textAlign === 'left' ? 'flex-start' : textAlign === 'right' ? 'flex-end' : 'center',
                            alignItems: vertical ? 'flex-start' : 'center',
                            whiteSpace: 'pre',
                            ...place,
                            writingMode: vertical ? 'vertical-rl' : undefined,
                            boxSizing: 'border-box',
                            backgroundColor: look.background,
                            color: look.color,
                            textShadow: look.textShadow,
                            outline: outlineOf(opened === index, picked === index),
                            // The picked or opened box goes above overlapping neighbours so it can be read
                            zIndex: isPicked ? regions.length + 1 : placed?.layer,
                            padding: '1px 2px',
                            borderRadius: `${Math.max(4, Math.round(5 * generalFactor))}px`,
                            fontSize: fit && fit.scale < 1 ? `${fontSize * fit.scale}px` : `${Math.round(fontSize)}px`,
                            lineHeight: withRuby ? '1' : '1.15',
                            ...fontStyle,
                            fontFamily,
                            wordWrap: 'break-word',
                            cursor: 'pointer',
                            pointerEvents: 'auto',

                            // Moved off a neighbour's text: see overlayLayout.ts
                            ...(fit ? {
                                left: `${fit.frame.left}px`,
                                top: `${fit.frame.top}px`,
                                bottom: undefined,
                                width: `${fit.frame.right - fit.frame.left}px`,
                                height: `${fit.frame.bottom - fit.frame.top}px`,
                                minWidth: undefined,
                                minHeight: undefined,
                                maxWidth: undefined,
                            } : {}),
                        }}
                    >
                        {look.plate}
                        <div data-text style={{
                            position: 'relative',
                            ...(fit ? {
                                position: 'absolute' as const,
                                left: `${fit.block.left - fit.frame.left}px`,
                                top: `${fit.block.top - fit.frame.top}px`,
                                // It can be larger than the cut box: taps there are for the neighbour
                                pointerEvents: 'none' as const,
                            } : {}),
                            width: fit ? `${fit.block.right - fit.block.left + 0.1}px` : vertical ? undefined : '100%',
                            textAlign: vertical ? 'left' : textAlign,
                        }}>
                            {withRuby
                                ? rubySegments!.map(([text, ruby], i) => ruby
                                    ? <ruby key={i}>{text}<rt style={{ fontSize: '0.5em', lineHeight: 1, opacity: 0.9 }}>{ruby}</rt></ruby>
                                    : <span key={i}>{text}</span>)
                                : region.text}
                        </div>
                    </div>
                );
            })}
        </div>
    );
};

/** The line around the box that is picked with the D-pad, or open in the dictionary */
export const outlineOf = (opened: boolean, picked: boolean): string | undefined =>
    opened ? '2px solid #ffc107' : picked ? '2px solid #4fc3f7' : undefined;
