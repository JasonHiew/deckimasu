// Overlay.tsx - Handles overlay components and UI

import { CSSProperties, ReactNode, VFC, useEffect, useLayoutEffect, useState, useRef, useCallback, useMemo } from "react";
import { TranslatedRegion } from "./TextTranslator";
import { logger } from "./Logger";
import { useIncognito } from "./incognito";
import { buildTranslatedFontFamily, ensureFontLoaded, resolveFontStyleCSS } from "./fonts";
import type { FontStyleOption } from "./fonts";
import { DictionaryPopup, DictionaryPopupHandle } from "./dictionary/DictionaryPopup";
import { FuriganaSegments, annotateTexts, getShowFurigana, hasKanji } from "./dictionary/furigana";
import type { NavButton } from "./Input";
import { CompositionRequest, UIComposition } from "./composition";
import { firstBox, linkBoxes } from "./overlayNavigation";
import { PromptPlace, placePrompts } from "./overlayPrompts";
import { Label, Box, LabelFit, screenUnit, separateLabels } from "./overlayLayout";
import { Screenshot } from "./Screenshot";

export { CompositionRequest, UIComposition };

export type HorizontalTextAlignment = 'left' | 'right' | 'center' | 'justify';

// Enhanced ImageState to handle translated text regions
export class ImageState {
    private visible = false;
    private imageData = "";
    private translatedRegions: TranslatedRegion[] = [];
    private loading = false;
    private processingStep = ""; // Added to track current processing step
    private processingDetail = "";
    private processingIsError = false;
    private loadingIndicatorTimer: ReturnType<typeof setTimeout> | null = null; // Timer for delayed indicator
    private translationsVisible = true; // New property to track translation visibility
    private fontScale = 1.0;
    private minTextSize = 0;
    private allowLabelGrowth = false;
    private translatedTextAlignment: HorizontalTextAlignment = 'center';
    private translatedTextFontFamily = "";
    private translatedTextFontStyle: FontStyleOption = 'normal';
    private onStateChangedListeners: Array<(visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingDetail: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, minTextSize: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption) => void> = [];

    onStateChanged(callback: (visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingDetail: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, minTextSize: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption) => void): void {
        this.onStateChangedListeners.push(callback);
    }

    offStateChanged(callback: (visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingDetail: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, minTextSize: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption) => void): void {
        const index = this.onStateChangedListeners.indexOf(callback);
        if (index !== -1) {
            this.onStateChangedListeners.splice(index, 1);
        }
    }

    // Controller navigation events, relayed from Input while the overlay is shown
    private navListeners: Array<(button: NavButton) => void> = [];
    private controllerNavigation = true;

    onNav(callback: (button: NavButton) => void): void {
        this.navListeners.push(callback);
    }

    offNav(callback: (button: NavButton) => void): void {
        const index = this.navListeners.indexOf(callback);
        if (index !== -1) this.navListeners.splice(index, 1);
    }

    emitNav(button: NavButton): void {
        for (const callback of this.navListeners) callback(button);
    }

    setControllerNavigation(enabled: boolean): void {
        this.controllerNavigation = enabled;
    }

    isControllerNavigationEnabled(): boolean {
        return this.controllerNavigation;
    }

    // Show the overlay with loading indicator immediately
    startLoading(step: string = "Capturing"): void {
        // Set internal state immediately
        this.visible = true;
        this.loading = true;
        this.processingStep = step;
        this.processingDetail = "";
        this.processingIsError = false;
        this.translationsVisible = true; // Reset to visible when starting new translation

        // Clear any existing timer
        if (this.loadingIndicatorTimer) {
            clearTimeout(this.loadingIndicatorTimer);
            this.loadingIndicatorTimer = null;
        }

        // Show loading indicator immediately - no stealth mode
        // This ensures the overlay has visible content which properly maintains UI composition
        this.notifyListeners();
    }

    // Toggle translation visibility
    toggleTranslationsVisibility(): void {
        this.translationsVisible = !this.translationsVisible;
        logger.debug('ImageState', `Translations visibility toggled to: ${this.translationsVisible}`);
        this.notifyListeners();
    }

    // Getter for translation visibility state
    areTranslationsVisible(): boolean {
        return this.translationsVisible;
    }

    setFontScale(scale: number): void {
        this.fontScale = scale;
        this.notifyListeners();
    }

    getFontScale(): number {
        return this.fontScale;
    }

    setMinTextSize(size: number): void {
        this.minTextSize = size;
        this.notifyListeners();
    }

    getMinTextSize(): number {
        return this.minTextSize;
    }

    setAllowLabelGrowth(allow: boolean): void {
        this.allowLabelGrowth = allow;
        this.notifyListeners();
    }

    getAllowLabelGrowth(): boolean {
        return this.allowLabelGrowth;
    }

    setTranslatedTextAlignment(alignment: HorizontalTextAlignment): void {
        this.translatedTextAlignment = alignment;
        this.notifyListeners();
    }

    getTranslatedTextAlignment(): HorizontalTextAlignment {
        return this.translatedTextAlignment;
    }

    setTranslatedTextFontFamily(fontFamily: string): void {
        this.translatedTextFontFamily = fontFamily;
        this.notifyListeners();
    }

    getTranslatedTextFontFamily(): string {
        return this.translatedTextFontFamily;
    }

    setTranslatedTextFontStyle(style: FontStyleOption): void {
        this.translatedTextFontStyle = style;
        this.notifyListeners();
    }

    getTranslatedTextFontStyle(): FontStyleOption {
        return this.translatedTextFontStyle;
    }

    // Update the current processing step
    updateProcessingStep(step: string, isError: boolean = false, detail: string = ""): void {
        this.processingStep = step;
        this.processingDetail = detail;
        this.processingIsError = isError;
        // Update the loading state and keep the current image displayed
        this.loading = true;
        // Force immediate update
        this.notifyListeners();
    }

    showImage(imageData: string): void {
        // Clear any pending timer
        if (this.loadingIndicatorTimer) {
            clearTimeout(this.loadingIndicatorTimer);
            this.loadingIndicatorTimer = null;
        }

        // Always set a fresh image data - don't reuse old data
        this.imageData = imageData;

        // Clear any previous translations
        this.translatedRegions = [];

        // Ensure the overlay is visible
        this.visible = true;

        // Reset translations visibility to true for new image
        this.translationsVisible = true;

        // Set loading state based on whether we're in the middle of processing
        this.loading = this.processingStep !== "";

        logger.debug('ImageState', `Showing new image, length: ${imageData.length}, loading: ${this.loading}, step: ${this.processingStep}`);

        // Notify all listeners about the state change
        this.notifyListeners();
    }

    showTranslatedImage(imageData: string, regions: TranslatedRegion[]): void {
        // Clear any pending timer
        if (this.loadingIndicatorTimer) {
            clearTimeout(this.loadingIndicatorTimer);
            this.loadingIndicatorTimer = null;
        }

        // Always set fresh image data
        this.imageData = imageData;

        // Set the translated regions
        this.translatedRegions = regions;

        // Ensure the overlay is visible
        this.visible = true;

        // Make sure translations are visible when first showing them
        this.translationsVisible = true;

        // Turn off loading state and clear processing step
        this.loading = false;
        this.processingStep = "";
        this.processingDetail = "";
        this.processingIsError = false;

        logger.info('ImageState', `Showing translated image with ${regions.length} text regions`);

        this.notifyListeners();
    }

    hideImage(): void {
        // Clear any pending timer
        if (this.loadingIndicatorTimer) {
            clearTimeout(this.loadingIndicatorTimer);
            this.loadingIndicatorTimer = null;
        }

        // Reset all state properties
        this.visible = false;
        this.loading = false;
        this.processingStep = "";
        this.processingDetail = "";
        this.processingIsError = false;
        this.translationsVisible = true; // Reset to default when hiding

        // Important: Clear the image data and regions to prevent reuse
        this.imageData = "";
        this.translatedRegions = [];

        logger.debug('ImageState', 'Hiding image and clearing all state');

        this.notifyListeners();
    }

    private notifyListeners(): void {
        for (const callback of this.onStateChangedListeners) {
            callback(this.visible, this.imageData, this.translatedRegions, this.loading, this.processingStep, this.processingDetail, this.processingIsError, this.translationsVisible, this.fontScale, this.minTextSize, this.allowLabelGrowth, this.translatedTextAlignment, this.translatedTextFontFamily, this.translatedTextFontStyle);
        }
    }

    isVisible(): boolean {
        return this.visible;
    }

    isLoading(): boolean {
        return this.loading;
    }

    getCurrentStep(): string {
        return this.processingStep;
    }
}

// Redistribute text evenly across maxLines via binary search for minimum line width.
// CJK (no spaces): splits by character count.
function redistributeText(flat: string, maxLines: number): string {
    if (maxLines <= 1 || flat.length === 0) return flat;

    const hasSpaces = flat.includes(' ');

    if (hasSpaces) {
        const words = flat.split(/\s+/);
        if (words.length <= maxLines) return words.join('\n');

        // Binary search: find minimum max-line-width that fits in maxLines
        const longestWord = Math.max(...words.map(w => w.length));
        let lo = longestWord;
        let hi = flat.length;

        const canFit = (maxWidth: number): boolean => {
            let lines = 1;
            let lineLen = 0;
            for (const word of words) {
                if (lineLen === 0) {
                    lineLen = word.length;
                } else if (lineLen + 1 + word.length <= maxWidth) {
                    lineLen += 1 + word.length;
                } else {
                    lines++;
                    lineLen = word.length;
                    if (lines > maxLines) return false;
                }
            }
            return lines <= maxLines;
        };

        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (canFit(mid)) {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }

        const optimalWidth = lo;
        const lines: string[] = [];
        let currentLine = '';
        for (const word of words) {
            if (currentLine.length === 0) {
                currentLine = word;
            } else if (currentLine.length + 1 + word.length <= optimalWidth) {
                currentLine += ' ' + word;
            } else {
                lines.push(currentLine);
                currentLine = word;
            }
        }
        if (currentLine) lines.push(currentLine);

        return lines.join('\n');
    } else {
        // Array.from keeps rare kanji and emoji whole, which .length counts as two
        const chars = Array.from(flat);
        const charsPerLine = Math.ceil(chars.length / maxLines);
        const lines: string[] = [];
        for (let i = 0; i < chars.length; i += charsPerLine) {
            lines.push(chars.slice(i, i + charsPerLine).join(''));
        }
        return lines.join('\n');
    }
}

// Area-based font sizing: picks a font size so the text fills the region
export function calculateFontSize(region: TranslatedRegion, scalingFactor: number, fontScale: number): number {
    const regionWidth = (region.rect.right - region.rect.left) * scalingFactor;
    const regionHeight = (region.rect.bottom - region.rect.top) * scalingFactor;
    const text = region.translatedText || region.text;
    const charCount = text.length;

    if (charCount === 0) return 12;

    const fillFactor = 0.7;
    const charArea = (regionWidth * regionHeight) / charCount * fillFactor;
    let fontSize = Math.sqrt(charArea);

    const availableWidth = regionWidth - 4;
    const availableHeight = regionHeight - 2;

    if (availableWidth <= 0 || availableHeight <= 0) return 7;

    const charsPerLine = Math.max(1, Math.floor(availableWidth / (fontSize * 0.6)));
    const explicitLines = text.split('\n');
    const lines = explicitLines.reduce((total, line) =>
        total + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
    const neededHeight = lines * fontSize * 1.15;

    if (neededHeight > availableHeight) {
        fontSize *= availableHeight / neededHeight;
    }

    fontSize *= fontScale;
    return Math.max(7, Math.min(fontSize, 48));
}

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

function calculateOriginalFontSize(region: TranslatedRegion, scalingFactor: number, fontScale: number, withRuby = false): number {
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

// Widest part of a text that cannot be split over two lines, in em
function longestWordEm(text: string): number {
    return Math.max(1, ...text.split(/\s+/).flatMap(word => word.split(FULL_WIDTH)).map(roomyWidthEm));
}

// Smallest text a label may shrink to next to others, in pixels of the Deck's screen
const SMALLEST_TEXT = 14;
// A picked box that had to get smaller than this is shown at its full size
const COMFORTABLE_TEXT = 18;

// Vertical (tategaki) text, in one or more columns. Its characters are about
// square, so see which way round the text fills the box that way
function isVerticalText(region: TranslatedRegion): boolean {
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
function estimateCharOffset(region: TranslatedRegion, x: number, y: number): number {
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
function firstJapaneseOffset(text: string): number {
    const i = Array.from(text).findIndex(ch => /[぀-ヿ㐀-鿿豈-﫿ｦ-ﾟ]/.test(ch));
    return i === -1 ? 0 : i;
}

// How long a prompt waits before it goes back to its own place, so that it stays
// put while boxes are stepped through quickly
const PROMPT_RETURN_MS = 700;

// Overlay component to display translated text
export const TranslatedTextOverlay: VFC<{
    visible: boolean,
    imageData: string,
    regions: TranslatedRegion[],
    loading: boolean,
    processingStep: string,
    processingDetail: string,
    processingIsError: boolean,
    translationsVisible: boolean,
    fontScale: number,
    minTextSize: number,
    allowLabelGrowth: boolean,
    translatedTextAlignment: HorizontalTextAlignment,
    translatedTextFontFamily: string,
    translatedTextFontStyle: FontStyleOption,
    onSendRegion: (text: string) => void,
    onSendWord: (word: string) => void,
    navSource?: ImageState
}> = ({ visible, imageData, regions, loading, processingStep, processingDetail, processingIsError, translationsVisible, fontScale, minTextSize, allowLabelGrowth, translatedTextAlignment, translatedTextFontFamily, translatedTextFontStyle, onSendRegion, onSendWord, navSource }) => {
    const incognito = useIncognito();
    // Composition layer is handled by CompositionRequest below -- only mounted when visible

    // The canvas the screenshot is drawn on
    const imgRef = useRef<HTMLCanvasElement>(null);

    // State to track actual rendered image dimensions
    const [imageDimensions, setImageDimensions] = useState({ width: 0, height: 0 });

    // State to track the natural (original) image dimensions from the screenshot
    const [naturalDimensions, setNaturalDimensions] = useState({ width: 1280, height: 800 });

    // Whether boxes show the original recognized text instead of the translation
    const [showOriginalText, setShowOriginalText] = useState(false);

    // Furigana for original text, by caption; fetched when original text is shown
    const [furigana, setFurigana] = useState<Record<string, FuriganaSegments>>({});
    useEffect(() => {
        if (!getShowFurigana()) return;
        const wanted = Array.from(new Set(regions
            .filter(r => (showOriginalText || !r.translatedText) && hasKanji(r.text))
            .map(r => r.text)
            .filter(t => !(t in furigana))));
        if (wanted.length === 0) return;
        let cancelled = false;
        annotateTexts(wanted).then(results => {
            if (cancelled || !results) return;
            setFurigana(prev => {
                // Only for the captions on screen: kept for all of them, it grew with every capture
                const next: Record<string, FuriganaSegments> = {};
                for (const { text } of regions) if (text in prev) next[text] = prev[text];
                wanted.forEach((t, i) => { if (results[i]) next[t] = results[i]; });
                return next;
            });
        });
        return () => { cancelled = true; };
    }, [regions, showOriginalText]);

    // Dictionary popup for the tapped box; key forces a fresh popup per tap
    const [lookup, setLookup] = useState<{ index: number; offset: number; side: 'left' | 'right'; key: number; viaController: boolean } | null>(null);
    const lookupCounter = useRef(0);
    const popupRef = useRef<DictionaryPopupHandle>(null);

    // Box picked with the D-pad (opened with A)
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
    const boxLinks = useMemo(() => linkBoxes(regions.map(r => r.rect)), [regions]);
    const firstIndex = () => firstBox(regions.map(r => r.rect));

    // Whatever is drawn over the text gives way to the picked box. Measured after every
    // render, since the box also changes size with R1 or when its furigana arrive
    const pickedIndex = lookup?.index ?? selectedIndex;
    const pickedBoxRef = useRef<HTMLDivElement | null>(null);
    const promptRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const [promptPlaces, setPromptPlaces] = useState<Record<string, PromptPlace>>({});
    const arrangePrompts = (canReturn: boolean) => {
        const homes: Record<string, Box> = {};
        for (const [name, element] of Object.entries(promptRefs.current)) {
            if (element) homes[name] = element.getBoundingClientRect();
        }
        const picked = pickedIndex !== null && translationsVisible ? pickedBoxRef.current?.getBoundingClientRect() ?? null : null;
        const { innerWidth, innerHeight } = overlayWindow();
        const places = placePrompts(homes, picked, innerWidth, innerHeight, canReturn ? {} : promptPlaces);
        if (JSON.stringify(places) !== JSON.stringify(promptPlaces)) setPromptPlaces(places);
    };
    useLayoutEffect(() => arrangePrompts(false));
    const arrangePromptsRef = useRef(arrangePrompts);
    arrangePromptsRef.current = arrangePrompts;
    useEffect(() => {
        const timer = setTimeout(() => arrangePromptsRef.current(true), PROMPT_RETURN_MS);
        return () => clearTimeout(timer);
    }, [pickedIndex, regions, showOriginalText, translationsVisible]);

    // A prompt's own place is an empty element there, and what is seen moves within it
    const prompt = (name: string, place: CSSProperties, look: CSSProperties, children: ReactNode) => {
        const at = promptPlaces[name] ?? { x: 0, y: 0 };
        return (
            <div key={name} ref={(element) => { promptRefs.current[name] = element; }} style={{ zIndex: 7003, pointerEvents: 'none', ...place }}>
                <div style={{
                    pointerEvents: at === 'hidden' ? 'none' : 'auto',
                    ...look,
                    opacity: at === 'hidden' ? 0 : 1,
                    transform: at === 'hidden' ? undefined : `translate(${at.x}px, ${at.y}px)`,
                    transition: 'transform 0.18s ease-out, opacity 0.18s ease-out',
                }}>
                    {children}
                </div>
            </div>
        );
    };

    // Labels that would cover each other's text are moved apart. That takes their drawn
    // size, so they are first drawn in their own place, then measured and placed again
    // before the browser paints. The fits are for one layout only: once anything that
    // changes the labels changes, they are drawn in their own place again
    const [fontsLoaded, setFontsLoaded] = useState(0);
    const layoutKey = useMemo(() => ({}), [
        regions, showOriginalText, furigana, fontScale, minTextSize, allowLabelGrowth, translatedTextAlignment,
        translatedTextFontFamily, translatedTextFontStyle, imageDimensions, naturalDimensions, fontsLoaded,
    ]);
    const [labelFits, setLabelFits] = useState<{ key: object; fits: LabelFit[] } | null>(null);
    const drawnLabels = useRef<(Label & { element: HTMLDivElement | null; vertical: boolean; withRuby: boolean })[]>([]);
    const [screenshotsDrawn, setScreenshotsDrawn] = useState(0);
    useLayoutEffect(() => {
        const image = imgRef.current?.getBoundingClientRect();
        const labels = drawnLabels.current.slice(0, regions.length);
        if (!visible || !translationsVisible || !image?.width || labels.length === 0 || labelFits?.key === layoutKey) return;
        if (labels.some(label => !label?.element)) return;

        const place = (r: DOMRect): Box =>
            ({ left: r.left - image.left, top: r.top - image.top, right: r.right - image.left, bottom: r.bottom - image.top });
        const measureLabel = ({ element, fontSize, vertical, withRuby }: typeof labels[number], scale: number) => {
            const inner = element!.firstElementChild!;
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
        const fits = separateLabels(
            labels,
            image.width,
            image.height,
            (indexes, scales) => {
                for (const i of indexes) {
                    if (scales[i] !== 1) labels[i].element!.style.fontSize = `${labels[i].fontSize * scales[i]}px`;
                }
                return indexes.map(i => measureLabel(labels[i], scales[i]));
            },
        );
        labels.forEach((label, i) => { label.element!.style.fontSize = drawnSizes[i]; });
        setLabelFits({ key: layoutKey, fits: fits ?? [] });
    }, [layoutKey, visible, translationsVisible, screenshotsDrawn]);

    // A font that arrives late changes the size of every text
    useEffect(() => {
        const fonts = rootRef.current?.ownerDocument?.fonts;
        if (!visible || !fonts?.addEventListener) return;
        const onLoaded = () => setFontsLoaded(n => n + 1);
        fonts.addEventListener('loadingdone', onLoaded);
        return () => fonts.removeEventListener('loadingdone', onLoaded);
    }, [visible]);

    // A new capture (or dismissing the overlay) closes the popup
    useEffect(() => {
        setLookup(null);
        setSelectedIndex(null);
    }, [regions, visible]);

    // Load font as a side-effect (network request / DOM injection). Again when the
    // overlay opens: the plugin starts before Wi-Fi is up, and that first try fails
    useEffect(() => {
        ensureFontLoaded(translatedTextFontFamily);
    }, [translatedTextFontFamily, visible]);

    // Pure computation — no side-effects
    const translatedOverlayFontFamily = useMemo(
        () => {
            const resolved = buildTranslatedFontFamily(translatedTextFontFamily);
            logger.debug('Overlay', `Font resolved: "${translatedTextFontFamily}" → "${resolved}"`);
            return resolved;
        },
        [translatedTextFontFamily]
    );

    // Update image dimensions when the screenshot is drawn or the window resizes
    const updateImageDimensions = useCallback(() => {
        if (imgRef.current) {
            const rect = imgRef.current.getBoundingClientRect();
            setImageDimensions(prev => {
                if (prev.width === rect.width && prev.height === rect.height) return prev;
                logger.debug('Overlay', `Rendered image dimensions: ${rect.width}x${rect.height}`);
                return { width: rect.width, height: rect.height };
            });

            const natWidth = imgRef.current.width;
            const natHeight = imgRef.current.height;
            if (natWidth > 0 && natHeight > 0) {
                setNaturalDimensions(prev => {
                    if (prev.width === natWidth && prev.height === natHeight) return prev;
                    logger.debug('Overlay', `Natural image dimensions: ${natWidth}x${natHeight}`);
                    return { width: natWidth, height: natHeight };
                });
            }
        }
    }, []);

    // Plugin code runs in the shared JS context: the global window is not the one the
    // overlay is drawn in (Steam's main UI), and has its own size
    const rootRef = useRef<HTMLDivElement>(null);
    const overlayWindow = (): Window => rootRef.current?.ownerDocument?.defaultView ?? window;

    // Listen for window resize (docking, undocking) to update image dimensions
    useEffect(() => {
        const win = overlayWindow();
        if (visible) updateImageDimensions();
        win.addEventListener('resize', updateImageDimensions);
        return () => {
            win.removeEventListener('resize', updateImageDimensions);
        };
    }, [updateImageDimensions, visible]);

    // Function to calculate the scaling factor based on actual rendered image size
    function getScalingFactor() {
        // Use natural image dimensions as base (the actual screenshot resolution)
        // OCR coordinates are based on these dimensions
        const baseWidth = naturalDimensions.width;
        const baseHeight = naturalDimensions.height;

        // Use actual rendered image dimensions if available
        let renderedWidth = imageDimensions.width;
        let renderedHeight = imageDimensions.height;

        // Fallback: try to get dimensions from the img element directly
        if ((renderedWidth === 0 || renderedHeight === 0) && imgRef.current) {
            const rect = imgRef.current.getBoundingClientRect();
            renderedWidth = rect.width;
            renderedHeight = rect.height;
        }

        // Final fallback: use viewport dimensions if image not yet loaded
        if (renderedWidth === 0 || renderedHeight === 0) {
            // Calculate based on viewport while maintaining aspect ratio
            const viewportWidth = overlayWindow().innerWidth;
            const viewportHeight = overlayWindow().innerHeight;
            const aspectRatio = baseWidth / baseHeight;

            if (viewportWidth / viewportHeight > aspectRatio) {
                // Viewport is wider - height is the constraint
                renderedHeight = viewportHeight;
                renderedWidth = viewportHeight * aspectRatio;
            } else {
                // Viewport is taller - width is the constraint
                renderedWidth = viewportWidth;
                renderedHeight = viewportWidth / aspectRatio;
            }
        }

        return {
            widthFactor: renderedWidth / baseWidth,
            heightFactor: renderedHeight / baseHeight,
            generalFactor: ((renderedWidth / baseWidth) + (renderedHeight / baseHeight)) / 2
        };
    }

    const openLookup = (index: number, clientX: number, clientY: number, original?: HTMLElement) => {
        const region = regions[index];
        let offset = 0;
        if (original) {
            offset = drawnCharOffset(original, clientX, clientY);
        } else if (imgRef.current) {
            const imgRect = imgRef.current.getBoundingClientRect();
            const { widthFactor, heightFactor } = getScalingFactor();
            offset = estimateCharOffset(
                region,
                (clientX - imgRect.left) / widthFactor,
                (clientY - imgRect.top) / heightFactor,
            );
        }
        // Put the popup on the half of the screen away from the tapped box
        const side = clientX < overlayWindow().innerWidth / 2 ? 'right' : 'left';
        lookupCounter.current += 1;
        setLookup({ index, offset, side, key: lookupCounter.current, viaController: false });
    };

    const openLookupFromController = (index: number) => {
        const region = regions[index];
        let centerX = overlayWindow().innerWidth / 2;
        if (imgRef.current) {
            const imgRect = imgRef.current.getBoundingClientRect();
            const { widthFactor } = getScalingFactor();
            centerX = imgRect.left + ((region.rect.left + region.rect.right) / 2) * widthFactor;
        }
        lookupCounter.current += 1;
        setLookup({
            index,
            offset: firstJapaneseOffset(region.text),
            side: centerX < overlayWindow().innerWidth / 2 ? 'right' : 'left',
            key: lookupCounter.current,
            viaController: true,
        });
    };

    // Controller: D-pad picks a box and A opens it; while the popup is open
    // every button goes to the popup. The ref keeps the subscription stable
    // while the handler always sees the latest state.
    const handleNavRef = useRef<(button: NavButton) => void>(() => {});
    handleNavRef.current = (button: NavButton) => {
        if (!visible || loading) return;
        if (lookup) {
            popupRef.current?.handleNav(button);
            return;
        }
        // L1 hides every label to show the game underneath, and brings them back
        if (button === 'l1' && regions.length > 0) {
            setSelectedIndex(null);
            navSource?.toggleTranslationsVisibility();
            return;
        }
        if (!translationsVisible || regions.length === 0) return;
        switch (button) {
            case 'r1':
                setShowOriginalText(v => !v);
                break;
            case 'up':
            case 'down':
            case 'left':
            case 'right':
                setSelectedIndex(current => current === null || !boxLinks[current]
                    ? firstIndex()
                    : boxLinks[current][button] ?? current);
                break;
            case 'a':
                if (selectedIndex !== null && regions[selectedIndex]) {
                    openLookupFromController(selectedIndex);
                } else {
                    setSelectedIndex(firstIndex());
                }
                break;
            case 'b':
                setSelectedIndex(null);
                break;
        }
    };

    useEffect(() => {
        if (!navSource) return;
        const listener = (button: NavButton) => handleNavRef.current(button);
        navSource.onNav(listener);
        return () => navSource.offNav(listener);
    }, [navSource]);

    // The overlay reads the controller itself, but Steam's UI gets the same
    // presses. Over a running game, B there means "back" and drops the user on
    // the game's library page (Resume). Swallow Steam's cancel while visible.
    useEffect(() => {
        const win = rootRef.current?.ownerDocument?.defaultView;
        if (!visible || !win) return;
        const swallow = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
        };
        win.addEventListener('vgp_oncancel', swallow, true);
        return () => win.removeEventListener('vgp_oncancel', swallow, true);
    }, [visible]);

    return (
        <>
        {visible && <CompositionRequest level={UIComposition.Overlay} />}
        <div id='translation-overlay' ref={rootRef}
             onClick={() => { if (lookup) setLookup(null); }}
             style={{
                 height: "100vh",
                 width: "100vw",
                 display: "flex",
                 justifyContent: "center",
                 alignItems: "center",
                 zIndex: 7002,
                 position: "fixed",
                 top: 0,
                 left: 0,
                 backgroundColor: "transparent",
                 opacity: visible ? 1 : 0,
                 pointerEvents: visible ? "auto" : "none",
             }}>

            {/* Screenshot with Translations */}
            {imageData && (
                <div style={{
                    position: "relative",
                    maxHeight: "100vh",
                    maxWidth: "100vw",
                }}>
                    {/* Base screenshot image */}
                    <Screenshot
                        imageData={imageData}
                        canvasRef={imgRef}
                        onDrawn={() => { updateImageDimensions(); setScreenshotsDrawn(n => n + 1); }}
                        style={{
                            maxHeight: "calc(100vh - 2px)",
                            maxWidth: "calc(100vw - 2px)",
                            objectFit: "contain",
                            backgroundColor: "rgba(0, 0, 0, 0.15)",
                            border: translationsVisible ? "1px solid #f44336" : "1px solid #ffc107",
                            imageRendering: "pixelated"
                        }}
                    />

                    {/* Overlay translated text boxes with adaptive font sizing */}
                    {translationsVisible && (() => {
                        const { widthFactor, heightFactor, generalFactor } = getScalingFactor();
                        const pad = 4;
                        const gap = 2;
                        const imgWidth = imageDimensions.width || overlayWindow().innerWidth;
                        const imgHeight = imageDimensions.height || overlayWindow().innerHeight;

                        // Pre-compute scaled rects for collision detection
                        const scaled = regions.map(region => ({
                            left: Math.round(region.rect.left * widthFactor - pad),
                            top: Math.round(region.rect.top * heightFactor - pad),
                            width: Math.round((region.rect.right - region.rect.left) * widthFactor + pad * 2),
                            height: Math.round((region.rect.bottom - region.rect.top) * heightFactor + pad * 2),
                        }));

                        // For each label, find how far it can grow in both directions
                        const expansionLimits = scaled.map((rect, i) => {
                            let maxRight = imgWidth;
                            let minLeft = 0;
                            const rectBottom = rect.top + rect.height;

                            for (let j = 0; j < scaled.length; j++) {
                                if (i === j) continue;
                                const other = scaled[j];

                                // Check vertical overlap
                                if (rect.top < other.top + other.height && rectBottom > other.top) {
                                    // Neighbor to the right
                                    if (other.left > rect.left) {
                                        maxRight = Math.min(maxRight, other.left - gap);
                                    }
                                    // Neighbor to the left
                                    if (other.left < rect.left) {
                                        minLeft = Math.max(minLeft, other.left + other.width + gap);
                                    }
                                }
                            }

                            const maxExpandRight = Math.max(0, maxRight - (rect.left + rect.width));
                            const maxExpandLeft = Math.max(0, rect.left - minLeft);

                            return { maxExpandRight, maxExpandLeft };
                        });

                        const unit = screenUnit(overlayWindow().innerWidth, overlayWindow().innerHeight);
                        const minFontSize = minTextSize * unit;

                        return regions.map((region, index) => {
                            // The original text is sized from itself and keeps its line breaks;
                            // sizing it from the (longer) translation shrank and re-wrapped it
                            const showingOriginal = showOriginalText || !region.translatedText;
                            const rubySegments = showingOriginal && getShowFurigana() ? furigana[region.text] : undefined;
                            const withRuby = !!rubySegments?.some(([, r]) => r);
                            const vertical = showingOriginal && isVerticalText(region);
                            const sizeAt = (scale: number) => showingOriginal
                                ? calculateOriginalFontSize(region, generalFactor, scale, withRuby)
                                : calculateFontSize(region, generalFactor, scale);
                            const matchedSize = sizeAt(fontScale);
                            const fontSize = Math.max(matchedSize, minFontSize);
                            // Enlarged text no longer fits the game's box
                            const enlarged = fontSize > matchedSize;
                            const rubyRoom = withRuby ? Math.round(fontSize * RUBY_ROOM_EM) : 0;
                            let displayText = showingOriginal ? region.text : region.translatedText;

                            // Redistribute text to fill original block height, minimising width
                            if (allowLabelGrowth && !showingOriginal && !enlarged) {
                                const lineHeight = fontSize * 1.15;
                                const availableHeight = scaled[index].height - 4;
                                const maxLines = Math.max(1, Math.floor(availableHeight / lineHeight));

                                const flatText = displayText.replace(/\n/g, ' ').trim();
                                if (maxLines > 1 && flatText.length > 0) {
                                    displayText = redistributeText(flatText, maxLines);
                                    logger.debug('Overlay',
                                        `[Redistribute] blockH=${scaled[index].height}px fontSize=${Math.round(fontSize)}px ` +
                                        `maxLines=${maxLines} → ${displayText.split('\n').length} lines: "${displayText}"`
                                    );
                                }
                            }

                            const alignmentStyles =
                                translatedTextAlignment === 'right'
                                    ? { textAlign: 'right' as const, justifyContent: 'flex-end' as const }
                                    : translatedTextAlignment === 'center'
                                        ? { textAlign: 'center' as const, justifyContent: 'center' as const }
                                        : translatedTextAlignment === 'justify'
                                            ? { textAlign: 'justify' as const, justifyContent: 'flex-start' as const }
                                            : { textAlign: 'left' as const, justifyContent: 'flex-start' as const };

                            // Compute label position and size based on alignment and expansion
                            let labelMaxWidth = scaled[index].width;
                            // Use max-content width for right/center/justify so single-line
                            // blocks don't over-stretch while multi-line blocks still expand
                            let useMaxContentWidth = false;
                            // Position styles differ per alignment direction
                            let positionStyles: Record<string, string> = {
                                left: `${scaled[index].left}px`,
                            };

                            if (allowLabelGrowth) {
                                const { maxExpandRight, maxExpandLeft } = expansionLimits[index];

                                if (translatedTextAlignment === 'left') {
                                    // Expand to the right — anchor left edge, auto-size width
                                    labelMaxWidth = scaled[index].width + maxExpandRight;
                                    positionStyles = { left: `${scaled[index].left}px` };
                                } else if (translatedTextAlignment === 'right') {
                                    // Expand to the left — anchor right edge
                                    labelMaxWidth = scaled[index].width + maxExpandLeft;
                                    useMaxContentWidth = true;
                                    positionStyles = { right: `${imgWidth - (scaled[index].left + scaled[index].width)}px` };
                                } else {
                                    // Center or Justify — expand equally from center
                                    const expandEach = Math.min(maxExpandLeft, maxExpandRight);
                                    labelMaxWidth = scaled[index].width + expandEach * 2;
                                    useMaxContentWidth = true;
                                    const centerX = scaled[index].left + scaled[index].width / 2;
                                    positionStyles = { left: `${centerX}px`, transform: 'translateX(-50%)' };
                                }
                            }

                            // Enlarged text gets a wider box: as many lines as the game's box has room
                            // for, if nothing is next to it, and words are not split
                            let enlargedStyles = {};
                            if (enlarged) {
                                const box = scaled[index];
                                // Free space up to the boxes beside this one, not those on top of it
                                let minLeft = 0;
                                let maxRight = imgWidth;
                                for (const other of scaled) {
                                    if (other === box || other.top + pad >= box.top + box.height - pad || other.top + other.height - pad <= box.top + pad) continue;
                                    if (other.left >= box.left + box.width - pad * 2) maxRight = Math.min(maxRight, other.left - gap);
                                    else if (other.left + other.width <= box.left + pad * 2) minLeft = Math.max(minLeft, other.left + other.width + gap);
                                }
                                const across = vertical ? box.width : box.height; // of the lines
                                const lineRoom = fontSize * 1.15;
                                const sidePadding = 6 + fontSize / 4; // and readings that stick out a little
                                let lines = displayText.split('\n').length;
                                let wanted: number;
                                let least: number;
                                if (showingOriginal) {
                                    wanted = (rubySegments ? rubyWidthEm(rubySegments) : Math.max(...displayText.split('\n').map(roomyWidthEm))) * fontSize;
                                    least = Math.min(wanted, fontSize * 6);
                                } else {
                                    // A paragraph may get a line more than in the game, or it would be very wide
                                    const gameLines = region.text.split('\n').length;
                                    lines = Math.max(gameLines > 1 ? gameLines + 1 : 1, Math.floor(across / lineRoom));
                                    least = longestWordEm(displayText) * fontSize;
                                    wanted = Math.max(least, roomyWidthEm(displayText) * fontSize / lines * (lines > 1 ? 1.1 : 1));
                                }
                                // Around the middle of the game's text, not hanging down from its top
                                const lift = Math.max(0, lineRoom - across / lines) / 2;
                                if (vertical) {
                                    const length = Math.min(imgHeight, Math.max(box.height, wanted + sidePadding));
                                    enlargedStyles = {
                                        height: `${length}px`,
                                        top: `${Math.max(0, Math.min(box.top, imgHeight - length))}px`,
                                        whiteSpace: 'pre-wrap',
                                    };
                                } else {
                                    const room = Math.max(box.width, maxRight - minLeft, least + sidePadding);
                                    const length = Math.min(imgWidth, room, Math.max(box.width, wanted + sidePadding));
                                    // Subtitles stay centered, and a list keeps its left edge
                                    const isCentered = Math.abs(box.left + box.width / 2 - imgWidth / 2) < imgWidth * 0.05
                                        && !scaled.some(other => other !== box && Math.abs(other.left - box.left) < 8);
                                    const at = translatedTextAlignment === 'right' ? box.left + box.width - length
                                        : isCentered && translatedTextAlignment !== 'left' ? box.left + (box.width - length) / 2
                                        : box.left;
                                    const inRoom = Math.max(minLeft, Math.min(at, maxRight - length));
                                    enlargedStyles = {
                                        left: `${Math.max(0, Math.min(inRoom, imgWidth - length))}px`,
                                        right: undefined,
                                        transform: undefined,
                                        width: `${length}px`,
                                        maxWidth: undefined,
                                        whiteSpace: 'pre-wrap',
                                        ...(box.top + box.height > imgHeight * 0.75
                                            ? { top: undefined, bottom: `${Math.max(0, imgHeight - box.top - box.height - lift)}px` }
                                            : { top: `${Math.max(0, box.top - rubyRoom - lift)}px` }),
                                    };
                                }
                            }

                            const picked = lookup?.index === index || selectedIndex === index;
                            const { left, top, width, height } = scaled[index];
                            // Never smaller than without a minimum size and Font Scaling if that is small already
                            const smallestSize = Math.max(Math.min(SMALLEST_TEXT * unit, sizeAt(1)), sizeAt(1) * 0.6);
                            drawnLabels.current[index] = {
                                element: drawnLabels.current[index]?.element ?? null,
                                fontSize,
                                preferredSize: Math.max(minFontSize, smallestSize),
                                smallestSize,
                                game: { left: left + pad, top: top + pad, right: left + width - pad, bottom: top + height - pad },
                                vertical,
                                withRuby,
                            };
                            // A picked box is above the others, so small text can have its full size back
                            const placed = labelFits?.key === layoutKey ? labelFits.fits[index] : undefined;
                            const fit = placed && !(picked && placed.scale < 1 && fontSize * placed.scale < Math.max(COMFORTABLE_TEXT * unit, minFontSize)) ? placed : undefined;

                            return (
                                <div
                                    key={index}
                                    ref={(element) => {
                                        if (drawnLabels.current[index]) drawnLabels.current[index].element = element;
                                        if (element && pickedIndex === index) pickedBoxRef.current = element;
                                    }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (showingOriginal) openLookup(index, e.clientX, e.clientY, e.currentTarget);
                                        else openLookup(index, e.clientX - (fit?.dx ?? 0), e.clientY - (fit?.dy ?? 0));
                                    }}
                                    title="Look up in dictionary"
                                    dir="auto"
                                    style={{
                                        position: "absolute",
                                        display: 'flex',
                                        justifyContent: vertical ? 'flex-start' : alignmentStyles.justifyContent,
                                        alignItems: vertical ? 'flex-start' : 'center',
                                        ...positionStyles,
                                        // Readings of the first line go above the box (right of it for vertical
                                        // text), so the base text stays on the game's
                                        // A translation too tall for its box grows down, or up near the bottom of
                                        // the screen, where the rest would be cut off
                                        ...(!showingOriginal && scaled[index].top + scaled[index].height > imgHeight * 0.75
                                            ? { bottom: `${Math.max(0, imgHeight - scaled[index].top - scaled[index].height)}px` }
                                            : { top: `${scaled[index].top - (vertical ? 0 : rubyRoom)}px` }),
                                        minWidth: `${scaled[index].width + (vertical ? rubyRoom : 0)}px`,
                                        ...(vertical
                                            ? { left: `${scaled[index].left}px`, right: undefined, transform: undefined, writingMode: 'vertical-rl' as const }
                                            : useMaxContentWidth
                                            ? { width: 'max-content', maxWidth: `${labelMaxWidth}px` }
                                            : { maxWidth: `${labelMaxWidth}px` }),
                                        minHeight: `${scaled[index].height + (vertical ? 0 : rubyRoom)}px`,
                                        boxSizing: 'border-box',

                                        backgroundColor: "rgba(0, 0, 0, 0.8)",
                                        color: "#FFFFFF",
                                        outline: lookup?.index === index
                                            ? "2px solid #ffc107"
                                            : selectedIndex === index ? "2px solid #4fc3f7" : undefined,
                                        // The picked or opened box goes above overlapping neighbours so it can be read
                                        zIndex: picked ? regions.length + 1 : placed?.layer,

                                        padding: '1px 2px',
                                        borderRadius: `${Math.round(6 * generalFactor)}px`,

                                        fontSize: fit && fit.scale < 1 ? `${fontSize * fit.scale}px` : `${Math.round(fontSize)}px`,
                                        lineHeight: withRuby ? '1' : '1.15',
                                        ...resolveFontStyleCSS(translatedTextFontStyle),
                                        fontFamily: translatedOverlayFontFamily,

                                        wordWrap: "break-word",
                                        whiteSpace: showingOriginal ? "pre" : "pre-wrap",
                                        cursor: 'pointer',

                                        animation: "fadeInTranslation 0.2s ease-out forwards",

                                        ...enlargedStyles,

                                        // Moved off a neighbour's text: see overlayLayout.ts
                                        ...(fit ? {
                                            left: `${fit.frame.left}px`,
                                            top: `${fit.frame.top}px`,
                                            right: undefined,
                                            bottom: undefined,
                                            transform: undefined,
                                            width: `${fit.frame.right - fit.frame.left}px`,
                                            height: `${fit.frame.bottom - fit.frame.top}px`,
                                            minWidth: undefined,
                                            minHeight: undefined,
                                            maxWidth: undefined,
                                        } : {}),
                                    }}
                                >
                                    <div style={{
                                        ...(fit ? {
                                            position: 'absolute' as const,
                                            left: `${fit.block.left - fit.frame.left}px`,
                                            top: `${fit.block.top - fit.frame.top}px`,
                                            // It can be larger than the cut box: taps there are for the neighbour
                                            pointerEvents: 'none' as const,
                                        } : {}),
                                        width: fit ? `${fit.block.right - fit.block.left + 0.1}px` : vertical ? undefined : '100%',
                                        textAlign: vertical ? 'left' : alignmentStyles.textAlign,
                                        textAlignLast: vertical ? 'left' : translatedTextAlignment === 'justify' ? 'justify' : alignmentStyles.textAlign,
                                    }}>
                                        {withRuby
                                            ? rubySegments!.map(([text, ruby], i) => ruby
                                                ? <ruby key={i}>{text}<rt style={{ fontSize: '0.5em', lineHeight: 1, opacity: 0.9 }}>{ruby}</rt></ruby>
                                                : <span key={i}>{text}</span>)
                                            : displayText}
                                    </div>
                                </div>
                            );
                        });
                    })()}

                    {/* Indicator when translations are hidden - eye closed icon */}
                    {!translationsVisible && !loading && (
                        <div style={{
                            position: "absolute",
                            bottom: "20px",
                            left: "20px",
                            background: "rgba(0, 0, 0, 0.7)",
                            padding: '10px',
                            borderRadius: '50%',
                            zIndex: 7003,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                            <svg
                                width="24"
                                height="24"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="#ffc107"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                {/* Eye closed icon */}
                                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                                <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                                <path d="M1 1l22 22" />
                                <path d="M8.71 8.71a4 4 0 1 0 5.66 5.66" />
                            </svg>
                        </div>
                    )}

                    {/* Incognito badge: what is read now is not kept */}
                    {incognito && prompt('incognito', { position: 'absolute', top: '20px', left: '20px' }, {
                        background: "rgba(0, 0, 0, 0.7)",
                        padding: '6px 12px',
                        borderRadius: '14px',
                        color: '#b39ddb',
                        fontSize: '13px',
                        fontWeight: 'bold',
                    }, 'Incognito')}

                    {/* Hide all labels (L1) and original/translated toggle (R1); tap works too */}
                    {!loading && regions.length > 0 && prompt('buttons', { position: 'absolute', top: '20px', right: '20px' }, { display: 'flex', gap: '8px' },
                        <>
                            {[
                                {
                                    label: translationsVisible ? "Hide" : "Show",
                                    hint: 'L1',
                                    onClick: () => { setSelectedIndex(null); navSource?.toggleTranslationsVisibility(); },
                                },
                                ...(translationsVisible ? [{
                                    label: showOriginalText ? "Show Translation" : "Show Original",
                                    hint: 'R1',
                                    onClick: () => setShowOriginalText(v => !v),
                                }] : []),
                            ].map(pill => (
                                <div key={pill.hint}
                                     onClick={(e) => { e.stopPropagation(); pill.onClick(); }}
                                     style={{
                                         background: "rgba(0, 0, 0, 0.7)",
                                         padding: '6px 12px',
                                         borderRadius: '14px',
                                         display: 'flex',
                                         alignItems: 'center',
                                         cursor: 'pointer',
                                         color: '#ffffff',
                                         fontSize: '13px',
                                         fontWeight: 'bold',
                                     }}>
                                    {pill.label}
                                    {navSource?.isControllerNavigationEnabled() && (
                                        <span style={{ marginLeft: '8px', opacity: 0.6, fontWeight: 'normal' }}>{pill.hint}</span>
                                    )}
                                </div>
                            ))}
                        </>
                    )}
                </div>
            )}

            {/* Controller hint while a box is picked with the D-pad */}
            {!lookup && selectedIndex !== null && !loading && translationsVisible && prompt('hint', {
                position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
            }, {
                background: 'rgba(0, 0, 0, 0.75)',
                color: '#fff',
                padding: '5px 14px',
                borderRadius: '14px',
                fontSize: '13px',
                pointerEvents: 'none',
            }, 'A look up · D-pad/stick choose box · L1 hide · R1 original/translation · B clear')}

            {/* Dictionary popup for the tapped box */}
            {lookup && regions[lookup.index] && (
                <DictionaryPopup
                    key={lookup.key}
                    ref={popupRef}
                    text={regions[lookup.index].text}
                    initialOffset={lookup.offset}
                    side={lookup.side}
                    showControllerHints={lookup.viaController && (navSource?.isControllerNavigationEnabled() ?? false)}
                    onClose={() => setLookup(null)}
                    onSendText={onSendRegion}
                    onSendWord={onSendWord}
                />
            )}

            {/* Loading Indicator - now shown on top of the image when processing */}
            {loading && processingStep && (
                <div style={{
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "center",
                    position: "absolute",
                    bottom: "20px",
                    left: "20px",
                    color: "#ffffff",
                    background: "rgba(0, 0, 0, 0.7)",
                    padding: '8px 12px',
                    borderRadius: '20px',
                    maxWidth: "420px",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
                    zIndex: 7003, // Higher than the image
                }}>
                    {processingIsError ? (
                        <svg
                            width="18"
                            height="18"
                            viewBox="0 0 24 24"
                            fill="#ff6b6b"
                            style={{ flexShrink: 0, marginRight: "10px" }}
                        >
                            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
                        </svg>
                    ) : (
                        <div className="loader" style={{
                            border: "3px solid #f3f3f3",
                            borderTop: "3px solid #3498db",
                            borderRadius: "50%",
                            width: "16px",
                            height: "16px",
                            flexShrink: 0,
                            animation: "spin 1.5s linear infinite",
                            marginRight: "10px",
                        }}></div>
                    )}
                    <style>{`
                        @keyframes spin {
                            0% { transform: rotate(0deg); }
                            100% { transform: rotate(360deg); }
                        }
                        @keyframes fadeInTranslation {
                            0% { opacity: 0; transform: translateY(10px); }
                            100% { opacity: 1; transform: translateY(0); }
                        }
                    `}</style>
                    <div style={{ fontSize: "14px", whiteSpace: "pre-line", lineHeight: "1.3" }}>
                        {processingIsError ? processingStep : `${processingStep}...`}
                        {!processingIsError && processingDetail && (
                            <div style={{ fontSize: "10px", opacity: 0.7 }}>{processingDetail}</div>
                        )}
                    </div>
                </div>
            )}
        </div>
        </>
    );
};



// Main image overlay component
export const ImageOverlay: VFC<{ state: ImageState, onDismiss: () => void, onSendRegion: (text: string) => void, onSendWord: (word: string) => void }> = ({ state, onDismiss, onSendRegion, onSendWord }) => {
    const [visible, setVisible] = useState<boolean>(false);
    const [imageData, setImageData] = useState<string>("");
    const [regions, setRegions] = useState<TranslatedRegion[]>([]);
    const [loading, setLoading] = useState<boolean>(false);
    const [processingStep, setProcessingStep] = useState<string>("");
    const [processingDetail, setProcessingDetail] = useState<string>("");
    const [processingIsError, setProcessingIsError] = useState<boolean>(false);
    const [translationsVisible, setTranslationsVisible] = useState<boolean>(true);
    const [fontScale, setFontScale] = useState<number>(1.0);
    const [minTextSize, setMinTextSize] = useState<number>(0);
    const [allowLabelGrowth, setAllowLabelGrowth] = useState<boolean>(false);
    const [translatedTextAlignment, setTranslatedTextAlignment] = useState<HorizontalTextAlignment>('center');
    const [translatedTextFontFamily, setTranslatedTextFontFamily] = useState<string>("");
    const [translatedTextFontStyle, setTranslatedTextFontStyle] = useState<FontStyleOption>('normal');

    useEffect(() => {
        logger.debug('ImageOverlay', 'useEffect mounting, registering state listener');

        const handleStateChanged = (
            isVisible: boolean,
            imgData: string,
            textRegions: TranslatedRegion[],
            isLoading: boolean,
            currProcessingStep: string,
            currProcessingDetail: string,
            currProcessingIsError: boolean,
            areTranslationsVisible: boolean,
            currentFontScale: number,
            currentMinTextSize: number,
            currentAllowLabelGrowth: boolean,
            currentTranslatedTextAlignment: HorizontalTextAlignment,
            currentTranslatedTextFontFamily: string,
            currentTranslatedTextFontStyle: FontStyleOption
        ) => {
            logger.debug('ImageOverlay', `State changed - visible=${isVisible}, imgData.length=${imgData?.length || 0}, regions=${textRegions?.length || 0}`);
            setVisible(isVisible);
            setImageData(imgData);
            setRegions(textRegions);
            setLoading(isLoading);
            setProcessingStep(currProcessingStep);
            setProcessingDetail(currProcessingDetail);
            setProcessingIsError(currProcessingIsError);
            setTranslationsVisible(areTranslationsVisible);
            setFontScale(currentFontScale);
            setMinTextSize(currentMinTextSize);
            setAllowLabelGrowth(currentAllowLabelGrowth);
            setTranslatedTextAlignment(currentTranslatedTextAlignment);
            setTranslatedTextFontFamily(currentTranslatedTextFontFamily);
            setTranslatedTextFontStyle(currentTranslatedTextFontStyle);
        };

        state.onStateChanged(handleStateChanged);

        const suspend_register = SteamClient.User.RegisterForPrepareForSystemSuspendProgress(() => {
            onDismiss();
        });

        return () => {
            state.offStateChanged(handleStateChanged);
            suspend_register.unregister();
        };
    }, [state, onDismiss]);

    return (
        <TranslatedTextOverlay
            visible={visible}
            imageData={imageData}
            regions={regions}
            loading={loading}
            processingStep={processingStep}
            processingDetail={processingDetail}
            processingIsError={processingIsError}
            translationsVisible={translationsVisible}
            fontScale={fontScale}
            minTextSize={minTextSize}
            allowLabelGrowth={allowLabelGrowth}
            translatedTextAlignment={translatedTextAlignment}
            translatedTextFontFamily={translatedTextFontFamily}
            translatedTextFontStyle={translatedTextFontStyle}
            onSendRegion={onSendRegion}
            onSendWord={onSendWord}
            navSource={state}
        />
    );
};