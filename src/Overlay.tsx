// Overlay.tsx - Handles overlay components and UI

import { CSSProperties, Fragment, ReactNode, VFC, useEffect, useLayoutEffect, useState, useReducer, useRef, useCallback, useMemo } from "react";
import { TranslatedRegion } from "./TextTranslator";
import { regionLineCount, regionLineHeight } from "./TextRecognizer";
import type { TextRegion } from "./TextRecognizer";
import {
    BOX_PAD_X, GROUND_COLS, LABEL_LINE_HEIGHT, LABEL_PAD_X, backdropMoved, eraseText, evenPlates, inkRows, inkedLook, isErased, labelPaint, labelSpot, layoutLabelsAtLeast, lightStrokes, paintWiped, readBackdrop, sampleLook,
    textIsLight, turnedPlace, turnedRect,
} from "./LabelLook";
import type { Backdrop, FontCut, GlyphReach, Glyphs, LabelBox, LabelInput, LabelLook, LabelSpot, LabelStyle, LayoutMemory, Measure, Wiped } from "./LabelLook";
import { applyLabelInk, rectTouchesBlocks } from "./LiveLabels";
import type { LabelPercents } from "./LiveLabels";
import { hasTakenOff, wholeRegion } from "./Beside";
import type { Side } from "./Beside";
import { StatusFrame, StatusTab } from "./StatusTab";
import type { BorderStyle, ControlKeys, Obstacle, OverlayAction, ScreenRect, TabPlace, TabStatus } from "./StatusTab";
import { CompositionRequest, UIComposition } from "./UIComposition";
import type { NavButton, ProgressInfo } from "./Input";
import { DictionaryPopup, DictionaryPopupHandle } from "./dictionary/DictionaryPopup";
import { BoxLook, COMFORTABLE_TEXT, OriginalText, estimateCharOffset, firstJapaneseOffset, outlineOf } from "./OriginalText";
import type { Box } from "./overlayLayout";
import { firstBox, linkBoxes } from "./overlayNavigation";
import { PromptPlace, placePrompts } from "./overlayPrompts";
import { screenUnit } from "./overlayLayout";
import { Screenshot } from "./Screenshot";
import { useIncognito } from "./incognito";
import { logger } from "./Logger";
import { autoFont, buildTranslatedFontFamily, ensureFontLoaded, resolveFontStyleCSS } from "./fonts";
import type { FontStyleOption } from "./fonts";

export type HorizontalTextAlignment = 'auto' | 'left' | 'right' | 'center' | 'justify';

// How long a prompt waits before it goes back to its own place, so that it stays
// put while boxes are stepped through quickly
const PROMPT_RETURN_MS = 700;

const GLASS_PAD = 3;
// The page draws no font smaller than this.
const MIN_FONT_PX = 8;
const MAX_FONT_PX = 34;
// Letters need this many pixels of the screen to be readable, however few of the page's own that is.
const MIN_SCREEN_PX = 12;
const DECK_PAGE = { width: 854, height: 480 };
// The line is the same everywhere, but a shadow on a calm panel would only look like dirt around the plate.
const glassEdge = ({ light, scene }: LabelSpot) => (light
    ? `inset 0 0 0 0.67px rgba(255,255,255,0.22), inset 0 1.3px 0 rgba(255,255,255,${0.1 * scene}), 0 1px 4px rgba(0,0,0,${0.35 * scene})`
    : `inset 0 0 0 0.67px rgba(0,0,0,0.18), 0 1px 4px rgba(0,0,0,${0.25 * scene})`);

// The game behind a label, blurred.
const PlateGlass: VFC<{ spot: LabelSpot, wider: [number, number], opacity: number }> = ({ spot, wider, opacity }) => (
    <div style={{
        position: 'absolute',
        inset: `0 ${-wider[1]}px 0 ${-wider[0]}px`,
        borderRadius: 'inherit',
        backgroundImage: `url(${spot.glass})`,
        backgroundSize: '100% 100%',
        opacity,
        pointerEvents: 'none',
        boxShadow: glassEdge(spot),
    }} />
);

// Text without a plate has a shadow, never a glow: dark text stays as it is.
const TEXT_SHADOW = '0 0 1.5px rgba(0,0,0,0.95), 0 0 2px rgba(0,0,0,0.9), 0 1px 3px rgba(0,0,0,0.8), 0 0 7px rgba(0,0,0,0.65)';
const TEXT_SHADOW_ON_PANEL = '0 1px 2px rgba(0,0,0,0.6)';

// What the screenshot looks like under its labels.
interface ShotLook {
    looks: Array<LabelLook | null>;
    backdrop: Backdrop | null;
    // Whose letters are gone from the picture
    wiped: boolean[];
}
const NO_SHOT: ShotLook = { looks: [], backdrop: null, wiped: [] };

interface ShotText {
    rect: TextRegion['rect'];
    look: LabelLook | null;
    wiped: Wiped | null;
}

// The pixels of one screenshot and what was found under its texts, so that each text is looked at only once.
class ShotReader {
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8ClampedArray;
    private readonly texts = new Map<string, ShotText>();

    constructor(img: HTMLCanvasElement, readonly image: string, readonly wipes: boolean) {
        const canvas = img.ownerDocument.createElement('canvas');
        this.width = canvas.width = img.width;
        this.height = canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas for the screenshot');
        ctx.drawImage(img, 0, 0);
        this.pixels = ctx.getImageData(0, 0, this.width, this.height).data;
        // Gives the copy back at once instead of at some later garbage collection
        canvas.width = canvas.height = 0;
    }

    read(region: TextRegion): ShotText {
        const { rect, inks, text, letters, angle } = region, lines = regionLineCount(region);
        const key = JSON.stringify([rect, inks, text, letters, angle, lines]);
        const known = this.texts.get(key);
        if (known) return known;
        // OCR boxes clip strokes, so the capture helper looks two pixels around them as well.
        const wide = { left: rect.left - 2, top: rect.top - 2, right: rect.right + 2, bottom: rect.bottom + 2 };
        const sampled = sampleLook(this.pixels, this.width, this.height, wide);
        let look = sampled && inkedLook(sampled, inks, text, undefined, letters);
        let wiped: Wiped | null = null;
        const erase = (by: LabelLook) => eraseText(this.pixels, this.width, this.height, rect, lines, by, angle,
            angle ? undefined : letters?.map(r => ({ top: rect.top + r.top, foot: rect.top + r.foot })));
        if (look && !look.flat && look.fg && !textIsLight(look)) {
            const light = lightStrokes(this.pixels, erase(look), this.width, wide, look.bg);
            if (light) look = { ...look, fg: light, accents: undefined };
        }
        if (look && this.wipes && (!look.flat || look.fg)) {
            wiped = erase(look);
            look = { ...look, filled: wiped.mean };
        }
        const found = { rect: wide, look, wiped };
        this.texts.set(key, found);
        return found;
    }
}

const NO_KEYS: ControlKeys = { toggle: [], retry: [], pause: [], source: [], close: [], how: {}, hints: false };

// When Live mode shows the text in the game's language: while the game is paused to look words up, all the time, or only with R1.
export type LiveSourceText = 'paused' | 'always' | 'off';

// holding: Live already loads, but the button that starts it is still held.
export type LiveStatus = 'holding' | 'starting' | 'on';

// Frame-pixel box of text the capture helper saw before OCR has read it.
export type LiveHint = TranslatedRegion['rect'];

// Other translations of a label, found by what the game says and what the label shows.
export type ShorterTexts = ReadonlyMap<string, string[]>;
export const shorterKey = (region: TranslatedRegion): string => `${region.text}\u0000${region.translatedText}`;

// Enhanced ImageState to handle translated text regions
export class ImageState {
    private visible = false;
    private imageData = "";
    private translatedRegions: TranslatedRegion[] = [];
    private loading = false;
    private processingStep = ""; // Added to track current processing step
    private processingIsError = false;
    // Non-zero fills the tab's strip over this many ms.
    private processingCountdownMs = 0;
    private loadingIndicatorTimer: ReturnType<typeof setTimeout> | null = null; // Timer for delayed indicator
    private translationsVisible = true; // New property to track translation visibility
    private fontScale = 1.0;
    private allowLabelGrowth = false;
    private shorterTexts: ShorterTexts = new Map();
    private translatedTextAlignment: HorizontalTextAlignment = 'auto';
    private translatedTextFontFamily = "";
    private labelLanguage = "";
    private labelOpacity = 1;
    private shotLabelStyle: LabelStyle = 'none';
    private liveLabelStyle: LabelStyle = 'glass';
    private backdrop: Backdrop | null = null;
    private coming: TextRegion[] = [];
    private borderStyle: BorderStyle = 'round';
    private tabPlace: TabPlace = 'center';
    private translatedTextFontStyle: FontStyleOption = 'auto';
    private liveMode: boolean = false;
    private liveFrameDims: { width: number; height: number } | null = null;
    private labelsStale: boolean = false;
    private liveStatus: LiveStatus | null = null;
    private liveHint: LiveHint | null = null;
    private userHidden: boolean = false;
    private gameFrozen: boolean | null = false;
    private minTextSize = 0;
    private liveSourceText: LiveSourceText = 'paused';
    private controllerNavigation = true;
    private lookupOpen = false;
    // Controller navigation events, relayed from Input while the overlay is shown
    private navListeners: Array<(button: NavButton) => void> = [];
    private controlKeys: ControlKeys = NO_KEYS;
    private onStateChangedListeners: Array<(visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption, liveMode: boolean, liveFrameDims: { width: number; height: number } | null, labelsStale: boolean, liveStatus: LiveStatus | null, userHidden: boolean, controlKeys: ControlKeys, processingCountdownMs: number, liveHint: LiveHint | null) => void> = [];

    onStateChanged(callback: (visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption, liveMode: boolean, liveFrameDims: { width: number; height: number } | null, labelsStale: boolean, liveStatus: LiveStatus | null, userHidden: boolean, controlKeys: ControlKeys, processingCountdownMs: number, liveHint: LiveHint | null) => void): void {
        this.onStateChangedListeners.push(callback);
    }

    offStateChanged(callback: (visible: boolean, imageData: string, regions: TranslatedRegion[], loading: boolean, processingStep: string, processingIsError: boolean, translationsVisible: boolean, fontScale: number, allowLabelGrowth: boolean, translatedTextAlignment: HorizontalTextAlignment, translatedTextFontFamily: string, translatedTextFontStyle: FontStyleOption, liveMode: boolean, liveFrameDims: { width: number; height: number } | null, labelsStale: boolean, liveStatus: LiveStatus | null, userHidden: boolean, controlKeys: ControlKeys, processingCountdownMs: number, liveHint: LiveHint | null) => void): void {
        const index = this.onStateChangedListeners.indexOf(callback);
        if (index !== -1) {
            this.onStateChangedListeners.splice(index, 1);
        }
    }

    // Show the overlay with loading indicator immediately
    startLoading(step: string = "Capturing"): void {
        // Set internal state immediately
        this.visible = true;
        this.loading = true;
        this.processingStep = step;
        this.processingIsError = false;
        this.processingCountdownMs = 0;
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

    // Toggle translation visibility (user action; system hides go through setTranslationsVisible)
    toggleTranslationsVisibility(): void {
        this.translationsVisible = !this.translationsVisible;
        this.userHidden = !this.translationsVisible;
        logger.debug('ImageState', `Translations visibility toggled to: ${this.translationsVisible}`);
        this.notifyListeners();
    }

    setTranslationsVisible(visible: boolean): void {
        if (this.translationsVisible === visible) return;
        this.translationsVisible = visible;
        this.notifyListeners();
    }

    // Getter for translation visibility state
    areTranslationsVisible(): boolean {
        return this.translationsVisible;
    }

    isUserHidden(): boolean {
        return this.userHidden;
    }

    getRegions(): TranslatedRegion[] {
        return this.translatedRegions;
    }

    setLiveMode(active: boolean): void {
        if (this.liveMode === active) return;
        this.liveMode = active;
        this.liveHint = null;
        this.backdrop = null;
        this.notifyListeners();
    }

    // Dims labels while a press-triggered recheck runs, so the user sees the plugin reacting.
    setLabelsStale(stale: boolean): void {
        if (this.labelsStale === stale) return;
        this.labelsStale = stale;
        this.notifyListeners();
    }

    setLiveStatus(status: LiveStatus | null): void {
        if (this.liveStatus === status) return;
        this.liveStatus = status;
        this.notifyListeners();
    }

    getLiveStatus(): LiveStatus | null {
        return this.liveStatus;
    }

    // The capture helper reports per label whether its text is still on screen.
    applyLiveInk(ink: LabelPercents): void {
        if (!this.liveMode || this.translatedRegions.length === 0) return;
        const regions = applyLabelInk(this.translatedRegions, ink, Date.now());
        if (regions !== this.translatedRegions) {
            this.translatedRegions = regions;
            this.notifyListeners();
        }
    }

    // The frame size comes along because a hint may be the first thing live mode draws.
    getLiveHint(): LiveHint | null {
        return this.liveHint;
    }

    setLiveHint(hint: LiveHint | null, frameDims: { width: number; height: number } | null = null): boolean {
        const was = this.liveHint;
        if (!hint && !was) return false;
        if (hint && was && hint.left === was.left && hint.top === was.top && hint.right === was.right && hint.bottom === was.bottom) return false;
        this.liveHint = hint;
        if (hint && frameDims && !this.liveFrameDims) this.liveFrameDims = frameDims;
        this.notifyListeners();
        return true;
    }

    // OCR is about 300 ms behind, so labels over a changed block are stale until it catches up.
    markLiveRegionsPendingInBlocks(blocks: number[]): boolean {
        if (!this.liveMode || !this.liveFrameDims || this.translatedRegions.length === 0) return false;
        const dims = this.liveFrameDims;
        let changed = false;
        const next = this.translatedRegions.map(r => {
            // Tracked labels are hidden by their own strokes, which a moving background does not fool.
            if (r.pending || r.tracked) return r;
            if (!rectTouchesBlocks(r.rect, blocks, dims)) return r;
            changed = true;
            // translatedText stays so reconciliation can restore the label if the text didn't really change.
            return { ...r, pending: true };
        });
        if (!changed) return false;
        this.translatedRegions = next;
        this.notifyListeners();
        return true;
    }

    // Silent while the overlay is closed: listeners take a hidden overlay as the sign to let the game go.
    setGameFrozen(frozen: boolean | null): void {
        if (this.gameFrozen === frozen) return;
        this.gameFrozen = frozen;
        if (this.visible) this.notifyListeners();
    }

    isGameFrozen(): boolean | null {
        return this.gameFrozen;
    }

    setFontScale(scale: number): void {
        this.fontScale = scale;
        this.notifyListeners();
    }

    getFontScale(): number {
        return this.fontScale;
    }

    setAllowLabelGrowth(allow: boolean): void {
        this.allowLabelGrowth = allow;
        this.notifyListeners();
    }

    getAllowLabelGrowth(): boolean {
        return this.allowLabelGrowth;
    }

    getShorterTexts(): ShorterTexts {
        return this.shorterTexts;
    }

    setShorterTexts(texts: ShorterTexts): void {
        this.shorterTexts = texts;
        this.notifyListeners();
    }

    setLiveSourceText(when: LiveSourceText): void {
        this.liveSourceText = when;
        this.notifyListeners();
    }

    getLiveSourceText(): LiveSourceText {
        return this.liveSourceText;
    }

    setMinTextSize(size: number): void {
        this.minTextSize = size;
        this.notifyListeners();
    }

    getMinTextSize(): number {
        return this.minTextSize;
    }

    onNav(callback: (button: NavButton) => void): void {
        this.navListeners.push(callback);
    }

    offNav(callback: (button: NavButton) => void): void {
        const index = this.navListeners.indexOf(callback);
        if (index !== -1) this.navListeners.splice(index, 1);
    }

    emitNav(button: NavButton): void {
        for (const callback of [...this.navListeners]) callback(button);
    }

    setControllerNavigation(enabled: boolean): void {
        this.controllerNavigation = enabled;
        this.notifyListeners();
    }

    isControllerNavigationEnabled(): boolean {
        return this.controllerNavigation;
    }

    // While the dictionary is open every button belongs to it.
    setLookupOpen(open: boolean): void {
        this.lookupOpen = open;
    }

    isLookupOpen(): boolean {
        return this.lookupOpen;
    }

    setControlKeys(keys: ControlKeys): void {
        this.controlKeys = keys;
        this.notifyListeners();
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

    setLabelLanguage(language: string): void {
        this.labelLanguage = language;
        this.notifyListeners();
    }

    getLabelLanguage(): string {
        return this.labelLanguage;
    }

    setLabelOpacity(opacity: number): void {
        this.labelOpacity = opacity;
        this.notifyListeners();
    }

    getLabelOpacity(): number {
        return this.labelOpacity;
    }

    setLabelStyle(mode: 'screenshot' | 'live', style: LabelStyle): void {
        if (mode === 'live') this.liveLabelStyle = style;
        else this.shotLabelStyle = style;
        this.notifyListeners();
    }

    getLabelStyle(): LabelStyle {
        return this.liveMode ? this.liveLabelStyle : this.shotLabelStyle;
    }

    getBackdrop(): Backdrop | null {
        return this.backdrop;
    }

    // Drawn with the next labels. Tells whether the game under those on screen looks different now.
    setBackdrop(backdrop: Backdrop | null, newLabels: boolean): boolean {
        const was = this.backdrop, dims = this.liveFrameDims;
        const moved = newLabels || !was || !backdrop || !dims ? was !== backdrop : this.translatedRegions.some(r => !!r.look && !r.lost
            && backdropMoved(was, backdrop, {
                left: r.rect.left / dims.width, top: r.rect.top / dims.height,
                width: (r.rect.right - r.rect.left) / dims.width, height: (r.rect.bottom - r.rect.top) / dims.height,
            }));
        if (moved) this.backdrop = backdrop;
        return moved;
    }

    setBorderStyle(style: BorderStyle): void {
        this.borderStyle = style;
        this.notifyListeners();
    }

    getBorderStyle(): BorderStyle {
        return this.borderStyle;
    }

    setTabPlace(place: TabPlace): void {
        this.tabPlace = place;
        this.notifyListeners();
    }

    getTabPlace(): TabPlace {
        return this.tabPlace;
    }

    setTranslatedTextFontStyle(style: FontStyleOption): void {
        this.translatedTextFontStyle = style;
        this.notifyListeners();
    }

    getTranslatedTextFontStyle(): FontStyleOption {
        return this.translatedTextFontStyle;
    }

    // Update the current processing step
    updateProcessingStep(step: string, isError: boolean = false, countdownMs: number = 0): void {
        this.processingStep = step;
        this.processingIsError = isError;
        this.processingCountdownMs = countdownMs;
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
        this.coming = [];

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

    showTranslatedImage(imageData: string, regions: TranslatedRegion[], preserveVisibilityState: boolean = false, liveFrameDims: { width: number; height: number } | null = null, failed: boolean = false): void {
        if (liveFrameDims) {
            this.liveFrameDims = liveFrameDims;
        }
        // Clear any pending timer
        if (this.loadingIndicatorTimer) {
            clearTimeout(this.loadingIndicatorTimer);
            this.loadingIndicatorTimer = null;
        }

        // Always set fresh image data
        this.imageData = imageData;

        // Set the translated regions
        this.translatedRegions = regions;
        this.coming = [];

        // Ensure the overlay is visible
        this.visible = true;

        // Live mode replays this per tick; don't override a user's hidden-labels choice there
        if (!preserveVisibilityState) {
            this.translationsVisible = true;
        }

        // Turn off loading state and clear processing step
        this.loading = false;
        this.processingStep = "";
        this.processingIsError = failed;
        this.processingCountdownMs = 0;

        logger.info('ImageState', `Showing translated image with ${regions.length} text regions`);

        this.notifyListeners();
    }

    // Texts of the screenshot that are being translated.
    setComing(regions: TextRegion[]): void {
        this.coming = regions;
        this.notifyListeners();
    }

    getComing(): TextRegion[] {
        return this.coming;
    }

    // The same labels with something added to them.
    setRegions(regions: TranslatedRegion[]): void {
        this.translatedRegions = regions;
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
        this.processingIsError = false;
        this.processingCountdownMs = 0;
        this.translationsVisible = true; // Reset to default when hiding
        this.liveMode = false;
        this.liveFrameDims = null;
        this.labelsStale = false;
        this.liveStatus = null;
        this.liveHint = null;
        this.userHidden = false;

        // Important: Clear the image data and regions to prevent reuse
        this.imageData = "";
        this.translatedRegions = [];
        this.coming = [];

        logger.debug('ImageState', 'Hiding image and clearing all state');

        this.notifyListeners();
    }

    private notifyListeners(): void {
        for (const callback of this.onStateChangedListeners) {
            callback(this.visible, this.imageData, this.translatedRegions, this.loading, this.processingStep, this.processingIsError, this.translationsVisible, this.fontScale, this.allowLabelGrowth, this.translatedTextAlignment, this.translatedTextFontFamily, this.translatedTextFontStyle, this.liveMode, this.liveFrameDims, this.labelsStale, this.liveStatus, this.userHidden, this.controlKeys, this.processingCountdownMs, this.liveHint);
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

// Steam's page is the screen rounded up to whole CSS pixels, so its last row and column of pixels can lie off the screen.
const sizeOnScreen = (page: number, dpr: number): number => {
    let size = 0;
    for (let px = Math.floor((page - 1) * dpr) + 1; px <= page * dpr + 0.001; px++) {
        // Of the few sizes that round up to this page, a display has the one a high power of two divides.
        if ((px & -px) >= (size & -size)) size = px;
    }
    return size > 0 ? size / dpr : page;
};

const MEASURE_CACHE_MAX = 4000;

interface FontReach {
    glyphs: Glyphs;
    ascent: number;
    descent: number;
}
interface FontCaches {
    widths: Map<string, Map<string, number>>;
    reaches: Map<string, FontReach>;
    cuts: Map<string, FontCut[]>;
}
const fontCaches = new WeakMap<Document, FontCaches>();

function cachesOf(doc: Document): FontCaches {
    let caches = fontCaches.get(doc);
    if (!caches) fontCaches.set(doc, caches = { widths: new Map(), reaches: new Map(), cuts: new Map() });
    return caches;
}

// Widths come from a canvas in the overlay's own document, the only place where the label font is sure to be loaded.
function labelMeasure(doc: Document, font: string): Measure {
    const fonts = cachesOf(doc).widths;
    let cache = fonts.get(font);
    if (!cache) fonts.set(font, cache = new Map());
    const widths = cache;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
        ctx = doc.createElement('canvas').getContext('2d');
        if (ctx) ctx.font = font;
    } catch {
        ctx = null;
    }
    return (text: string) => {
        const hit = widths.get(text);
        if (hit !== undefined) return hit;
        const width = ctx
            ? ctx.measureText(text).width / 100
            : [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2E7F ? 1 : ch === ' ' ? 0.28 : 0.55), 0);
        if (widths.size >= MEASURE_CACHE_MAX) widths.clear();
        widths.set(text, width);
        return width;
    };
}

// How far the letters of a text reach, which its width does not tell.
function labelReach(doc: Document, font: string): FontReach | undefined {
    const { reaches } = cachesOf(doc), known = reaches.get(font);
    if (known) return known;
    const ctx = doc.createElement('canvas').getContext('2d');
    if (!ctx) return undefined;
    ctx.font = font;
    const cache = new Map<string, GlyphReach>();
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText('Hg');
    const made: FontReach = {
        ascent: fontBoundingBoxAscent / 100,
        descent: fontBoundingBoxDescent / 100,
        glyphs: text => {
            const hit = cache.get(text);
            if (hit) return hit;
            const m = ctx.measureText(text);
            const reach = {
                up: m.actualBoundingBoxAscent / 100, down: m.actualBoundingBoxDescent / 100,
                left: -m.actualBoundingBoxLeft / 100, right: m.actualBoundingBoxRight / 100,
            };
            if (cache.size >= MEASURE_CACHE_MAX) cache.clear();
            cache.set(text, reach);
            return reach;
        },
    };
    reaches.set(font, made);
    return made;
}

const CUT_WEIGHTS = [400, 500, 700];
const INK_PX = 48;

// The label font from light to heavy, with what each letter covers at that weight.
function labelCuts(doc: Document, family: string): FontCut[] | undefined {
    const { cuts } = cachesOf(doc), known = cuts.get(family);
    if (known) return known;
    const canvas = doc.createElement('canvas');
    const size = canvas.width = canvas.height = INK_PX * 2;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    const made: FontCut[] = [];
    for (const weight of CUT_WEIGHTS) {
        const font = `normal ${weight} 100px ${family}`, reach = labelReach(doc, font);
        if (!reach) return undefined;
        const covered = new Map<string, [ink: number, edges: number]>();
        const letter = (c: string): [ink: number, edges: number] => {
            const known = covered.get(c);
            if (known !== undefined) return known;
            ctx.clearRect(0, 0, size, size);
            ctx.font = `normal ${weight} ${INK_PX}px ${family}`;
            ctx.fillText(c, INK_PX / 2, INK_PX * 1.4);
            const { data } = ctx.getImageData(0, 0, size, size);
            let ink = 0, edges = 0;
            for (let i = 7; i < data.length; i += 4) {
                ink += data[i];
                edges += Math.abs(data[i] - data[i - 4]) / 2;
            }
            const made: [number, number] = [ink / 255 / INK_PX ** 2, edges / 255 / INK_PX];
            covered.set(c, made);
            return made;
        };
        const total = (text: string) => [...text].reduce(([ink, edges], c) => {
            const [i, e] = c.trim() ? letter(c) : [0, 0];
            return [ink + i, edges + e];
        }, [0, 0]);
        made.push({
            weight, measure: labelMeasure(doc, font), glyphs: reach.glyphs,
            ink: text => total(text)[0],
            stroke: text => total(text)[0] / Math.max(1e-6, total(text)[1]),
        });
    }
    cuts.set(family, made);
    return made;
}

// Overlay component to display translated text
export const TranslatedTextOverlay: VFC<{
    visible: boolean,
    imageData: string,
    regions: TranslatedRegion[],
    coming?: TextRegion[],
    loading: boolean,
    processingStep: string,
    processingIsError: boolean,
    processingCountdownMs: number,
    translationsVisible: boolean,
    fontScale: number,
    allowLabelGrowth: boolean,
    translatedTextAlignment: HorizontalTextAlignment,
    translatedTextFontFamily: string,
    labelLanguage: string,
    labelOpacity: number,
    labelStyle: LabelStyle,
    liveBackdrop: Backdrop | null,
    borderStyle: BorderStyle,
    tabPlace: TabPlace,
    translatedTextFontStyle: FontStyleOption,
    liveMode: boolean,
    liveFrameDims: { width: number; height: number } | null,
    labelsStale: boolean,
    liveStatus: LiveStatus | null,
    liveHint: LiveHint | null,
    userHidden: boolean,
    gameFrozen: boolean | null,
    controlKeys: ControlKeys,
    minTextSize?: number,
    liveSourceText?: LiveSourceText,
    onSendRegion?: (text: string) => void,
    onSendWord?: (word: string) => void,
    // Where the controller's buttons come from, and what the picked box can do with them.
    navSource?: ImageState,
    onEnterSelection?: () => boolean,
    shorterTexts?: ShorterTexts,
    onTooLong?: (regions: TranslatedRegion[]) => void,
    subscribeSelectionMode?: (cb: (active: boolean) => void) => void,
    unsubscribeSelectionMode?: (cb: (active: boolean) => void) => void,
    onExitSelection?: () => void,
    subscribeProgress?: (cb: (info: ProgressInfo) => void) => void,
    unsubscribeProgress?: (cb: (info: ProgressInfo) => void) => void,
    subscribeToggleHeld?: (cb: (held: boolean) => void) => void,
    unsubscribeToggleHeld?: (cb: (held: boolean) => void) => void,
    // Drawn as an example inside the settings: nothing goes over the game and nothing takes a tap.
    preview?: boolean,
    // The screen the example pretends to fill, because the page this code runs in is 1x1 until the overlay is mounted.
    previewScreen?: { width: number; height: number },
    // How much the example is shrunk on its page, so sizes measured there are divided by it.
    previewScale?: number
}> = ({ visible, imageData, regions, coming, loading, processingStep, processingIsError, processingCountdownMs, translationsVisible, fontScale, allowLabelGrowth, translatedTextAlignment, translatedTextFontFamily, labelLanguage, labelOpacity, labelStyle, liveBackdrop, borderStyle, tabPlace, translatedTextFontStyle, liveMode, liveFrameDims, labelsStale, liveStatus, liveHint, userHidden, gameFrozen, controlKeys, minTextSize = 0, liveSourceText = 'paused', onSendRegion, onSendWord, navSource, onEnterSelection, shorterTexts, onTooLong, subscribeSelectionMode, unsubscribeSelectionMode, onExitSelection, subscribeProgress, unsubscribeProgress, subscribeToggleHeld, unsubscribeToggleHeld, preview, previewScreen, previewScale = 1 }) => {
    const incognito = useIncognito();
    // Composition layer is handled by CompositionRequest below -- only mounted when visible

    // The canvas the screenshot is drawn on
    const imgRef = useRef<HTMLCanvasElement>(null);

    // This code runs in SharedJSContext, whose own window is 1x1, while the overlay is drawn in another one.
    const overlayRootRef = useRef<HTMLDivElement>(null);
    const getPage = (): Window => overlayRootRef.current?.ownerDocument.defaultView ?? window;
    const getViewport = () => {
        if (previewScreen) return { vw: previewScreen.width, vh: previewScreen.height };
        const { innerWidth, innerHeight, devicePixelRatio } = getPage();
        return { vw: sizeOnScreen(innerWidth, devicePixelRatio), vh: sizeOnScreen(innerHeight, devicePixelRatio) };
    };
    const { vw: screenWidth, vh: screenHeight } = getViewport();
    const dpr = getPage().devicePixelRatio;
    const [, redraw] = useReducer((n: number) => n + 1, 0);

    // State to track actual rendered image dimensions
    const [imageDimensions, setImageDimensions] = useState({ width: 0, height: 0 });

    // State to track the natural (original) image dimensions from the screenshot
    const [naturalDimensions, setNaturalDimensions] = useState({ width: 1280, height: 800 });

    // The picture that is on the canvas: a new one takes a moment to be drawn.
    const [drawnImage, setDrawnImage] = useState("");

    const [selectionActive, setSelectionActive] = useState<boolean>(false);

    // Whether boxes show the original recognized text instead of the translation
    const [showOriginalText, setShowOriginalText] = useState(false);
    // The same in Live mode, where the setting says what is shown before it. A pause has a switch of its own, which ends with it
    const [liveSwitched, setLiveSwitched] = useState(false);
    const [playSwitched, setPlaySwitched] = useState(false);
    useEffect(() => { setPlaySwitched(false); }, [liveMode, liveSourceText]);

    // Dictionary popup for the tapped box; key forces a fresh popup per tap.
    // entered: the game was stopped for it in Live mode, and goes on after it
    const [lookup, setLookup] = useState<{ index: number; text: string; offset: number; side: 'left' | 'right'; key: number; viaController: boolean; entered: boolean } | null>(null);
    const lookupCounter = useRef(0);
    const popupRef = useRef<DictionaryPopupHandle>(null);

    // Box picked with the D-pad (opened with A)
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

    const labelRefs = useRef<Array<HTMLDivElement | null>>([]);
    const layoutMemory = useRef<{ font: string; labels: LayoutMemory }>({ font: '', labels: new Map() });
    // Screenshot mode: what is under each label, read from the screenshot itself.
    const [shot, setShot] = useState<ShotLook>(NO_SHOT);
    const erasedRef = useRef<HTMLCanvasElement>(null);
    const shotReader = useRef<ShotReader | null>(null);
    const tooLong = useRef<TranslatedRegion[]>([]);
    tooLong.current = [];
    // What each Live label said at the last drawing
    const drawnTexts = useRef<Map<number | undefined, string>>(new Map());
    useEffect(() => { drawnTexts.current = new Map(liveMode ? regions.filter(r => r.liveId !== undefined && !r.pending && !r.lost).map(r => [r.labelKey ?? r.liveId, r.translatedText]) : []); });
    useEffect(() => { if (tooLong.current.length) onTooLong?.(tooLong.current); });
    const spotsMade = useRef<{ backdrop: Backdrop | null; spots: Map<string, LabelSpot | null> }>({ backdrop: null, spots: new Map() });
    // Kept as long as the picture behind them stays the same
    const spotAt = (look: LabelLook, backdrop: Backdrop, box: LabelBox, angle = 0, inPlace = false): LabelSpot | null => {
        const made = spotsMade.current;
        if (made.backdrop !== backdrop) made.spots.clear();
        made.backdrop = backdrop;
        const key = [labelStyle, box.left, box.top, box.width, box.height, angle, inPlace, look.bg, look.fg, look.flat, !!look.reach, look.accents?.map(a => a.colour.join()).join(';')].join();
        let spot = made.spots.get(key);
        if (spot === undefined) made.spots.set(key, spot = labelSpot(look, backdrop, box, labelStyle, angle, inPlace));
        return spot;
    };
    const [, setFontEpoch] = useState(0);

    // The text in the game's language, where it was asked for and where there is no translation
    const playView = (liveSourceText === 'always') !== playSwitched;
    const sourceView = !liveMode ? showOriginalText
        : selectionActive ? (playView || liveSourceText !== 'off') !== liveSwitched : playView;
    const switchLanguage = () => (!liveMode ? setShowOriginalText : selectionActive ? setLiveSwitched : setPlaySwitched)(v => !v);
    const isDrawn = (r: TranslatedRegion): boolean => !r.lost && !r.silent && !r.pending;
    // Also while the translations are still on their way
    const canSwitch = translationsVisible && regions.some(r => isDrawn(r) || (liveMode && !!r.pending && !r.lost));
    // In Live mode it needs no translation, so it does not wait for one
    const showsSource = (r: TranslatedRegion): boolean => (isDrawn(r) && (sourceView || (!!r.failed && !liveMode)))
        || (liveMode && sourceView && !!r.pending && !r.lost && !r.silent);
    const unit = screenUnit(screenWidth, screenHeight);

    // Boxes the D-pad can go to, and where each direction leads
    const stops = useMemo(() => regions.map((_, i) => i).filter(i => isDrawn(regions[i]) || showsSource(regions[i])), [regions, sourceView]);
    const links = useMemo(() => linkBoxes(stops.map(i => regions[i].rect)), [stops]);
    const firstIndex = (): number | null => (stops.length ? stops[firstBox(stops.map(i => regions[i].rect))] : null);
    const navigates = navSource?.isControllerNavigationEnabled() ?? false;
    const pickedIndex = lookup?.index ?? selectedIndex;

    const openLookup = (index: number, offset: number, clientX: number, viaController: boolean, resumes = false) => {
        const region = regions[index];
        if (!region || (region.pending && !showsSource(region))) return;
        // The game would go on under the popup, and take its label away
        const entered = liveMode && !selectionActive && (onEnterSelection?.() ?? false);
        if (liveMode && !selectionActive && !entered) return;
        // Put the popup on the half of the screen away from the box
        const side = clientX < getPage().innerWidth / 2 ? 'right' : 'left';
        lookupCounter.current += 1;
        setLookup({ index, text: region.text, offset, side, key: lookupCounter.current, viaController, entered: entered || resumes });
    };
    const openFromController = (index: number, resumes = false) => {
        const at = labelRefs.current[index]?.getBoundingClientRect();
        openLookup(index, firstJapaneseOffset(regions[index].text), at ? (at.left + at.right) / 2 : 0, true, resumes);
    };
    const closeLookup = () => {
        if (lookup?.entered) onExitSelection?.();
        setLookup(null);
    };
    useEffect(() => {
        navSource?.setLookupOpen(lookup !== null);
    }, [navSource, lookup !== null]);

    const lastTexts = useRef<string[]>([]);
    // A new capture (or dismissing the overlay) closes the popup, and labels that
    // only get a new translation do not
    useEffect(() => {
        const keeps = (index: number, text: string) => visible && regions[index]?.text === text;
        setLookup(now => (now && keeps(now.index, now.text) ? now : null));
        setSelectedIndex(now => (now !== null && lastTexts.current[now] !== undefined && keeps(now, lastTexts.current[now]) ? now : null));
        lastTexts.current = regions.map(r => r.text);
    }, [regions, visible]);

    // Controller: D-pad picks a box and A opens it; while the popup is open
    // every button goes to the popup. The ref keeps the subscription stable
    // while the handler always sees the latest state.
    const toggleLabels = () => {
        setSelectedIndex(null);
        navSource?.toggleTranslationsVisibility();
    };
    const handleNav = (button: NavButton) => {
        if (!visible || loading) return;
        if (lookup) {
            popupRef.current?.handleNav(button);
            return;
        }
        // The user's own button for it also works while the game goes on
        if (button === 'source') {
            if (canSwitch) switchLanguage();
            return;
        }
        // In Live mode the buttons are the game's until it is stopped
        if (liveMode && !selectionActive) return;
        // L1 hides every label to show the game underneath, and brings them back
        if (button === 'l1' && !selectionActive && regions.length > 0) {
            toggleLabels();
            return;
        }
        if (button === 'b') {
            setSelectedIndex(null);
            if (selectionActive) onExitSelection?.();
            return;
        }
        if (button === 'r1' && canSwitch) switchLanguage();
        if (!translationsVisible || stops.length === 0) return;
        switch (button) {
            case 'up':
            case 'down':
            case 'left':
            case 'right':
                setSelectedIndex(current => {
                    const at = current === null ? -1 : stops.indexOf(current);
                    if (at < 0) return firstIndex();
                    const next = links[at][button];
                    return next === null ? current : stops[next];
                });
                break;
            case 'a':
                if (selectedIndex !== null && stops.includes(selectedIndex)) openFromController(selectedIndex);
                else setSelectedIndex(firstIndex());
                break;
        }
    };
    const handleNavRef = useRef(handleNav);
    handleNavRef.current = handleNav;
    useEffect(() => {
        if (!navSource) return;
        const listener = (button: NavButton) => handleNavRef.current(button);
        navSource.onNav(listener);
        return () => navSource.offNav(listener);
    }, [navSource]);

    useEffect(() => {
        if (!subscribeSelectionMode || !unsubscribeSelectionMode) return;
        const cb = (active: boolean) => {
            setSelectionActive(active);
            setLiveSwitched(false);
            if (!active) {
                setLookup(null);
                setSelectedIndex(null);
            }
        };
        subscribeSelectionMode(cb);
        return () => unsubscribeSelectionMode(cb);
    }, [subscribeSelectionMode, unsubscribeSelectionMode]);

    // Picking words starts at the box in the middle of the screen. The only one in Live mode is opened
    // right away, and closing the dictionary lets the game go on
    useEffect(() => {
        if (!selectionActive || lookup) return;
        if (liveMode && stops.length === 1) {
            openFromController(stops[0], true);
            return;
        }
        const { vw, vh } = getViewport();
        let best: number | null = null, least = Infinity;
        for (const i of stops) {
            const at = labelRefs.current[i]?.getBoundingClientRect();
            if (!at || at.width < 1) continue;
            const far = ((at.left + at.right - vw) / 2) ** 2 + ((at.top + at.bottom - vh) / 2) ** 2;
            if (far < least) [best, least] = [i, far];
        }
        setSelectedIndex(best);
    }, [selectionActive]);

    // The overlay reads the controller itself, but Steam's UI gets the same
    // presses. Over a running game, B there means "back" and drops the user on
    // the game's library page (Resume). Swallow Steam's cancel while visible.
    const takesButtons = visible && !preview && (!liveMode || selectionActive);
    useEffect(() => {
        const win = overlayRootRef.current?.ownerDocument?.defaultView;
        if (!takesButtons || !win) return;
        const swallow = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
        };
        win.addEventListener('vgp_oncancel', swallow, true);
        return () => win.removeEventListener('vgp_oncancel', swallow, true);
    }, [takesButtons]);

    // Whatever is drawn over the text gives way to the picked box. Measured after every
    // render, since the box also changes size with R1 or when its furigana arrive
    const [pickedRect, setPickedRect] = useState<ScreenRect | null>(null);
    const promptRefs = useRef<Record<string, HTMLDivElement | null>>({});
    const [promptPlaces, setPromptPlaces] = useState<Record<string, PromptPlace>>({});
    const arrangePrompts = (canReturn: boolean) => {
        if (preview) return;
        const at = pickedIndex !== null && translationsVisible ? labelRefs.current[pickedIndex]?.getBoundingClientRect() : undefined;
        const picked = at && at.width > 0 ? { left: at.left, top: at.top, right: at.right, bottom: at.bottom } : null;
        if (JSON.stringify(picked) !== JSON.stringify(pickedRect)) setPickedRect(picked);
        const homes: Record<string, ScreenRect> = {};
        for (const [name, element] of Object.entries(promptRefs.current)) {
            if (element) homes[name] = element.getBoundingClientRect();
        }
        const { innerWidth, innerHeight } = getPage();
        const places = placePrompts(homes, picked, innerWidth, innerHeight, canReturn ? {} : promptPlaces);
        if (JSON.stringify(places) !== JSON.stringify(promptPlaces)) setPromptPlaces(places);
    };
    useLayoutEffect(() => arrangePrompts(false));
    const arrangePromptsRef = useRef(arrangePrompts);
    arrangePromptsRef.current = arrangePrompts;
    useEffect(() => {
        const timer = setTimeout(() => arrangePromptsRef.current(true), PROMPT_RETURN_MS);
        return () => clearTimeout(timer);
    }, [pickedIndex, regions, sourceView, translationsVisible]);

    // A prompt's own place is an empty element there, and what is seen moves within it
    const prompt = (name: string, place: CSSProperties, look: CSSProperties, children: ReactNode) => {
        const at = promptPlaces[name] ?? { x: 0, y: 0 };
        return (
            <div key={name} ref={(element) => { promptRefs.current[name] = element; }} style={{ zIndex: 7003, pointerEvents: 'none', ...place }}>
                <div style={{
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

    // Load font as a side-effect (network request / DOM injection). Again when the
    // overlay opens: the plugin starts before Wi-Fi is up, and that first try fails
    useEffect(() => {
        ensureFontLoaded(translatedTextFontFamily);
    }, [translatedTextFontFamily, visible]);

    // Live mode ships no image; the backend-provided frame size drives the scaling math instead.
    useEffect(() => {
        if (liveFrameDims && liveFrameDims.width > 0 && liveFrameDims.height > 0) {
            setNaturalDimensions(prev =>
                (prev.width === liveFrameDims.width && prev.height === liveFrameDims.height) ? prev : liveFrameDims
            );
        }
    }, [liveFrameDims]);

    const liveBox = (liveMode && !imageData && liveFrameDims && liveFrameDims.width > 0 && liveFrameDims.height > 0)
        ? (() => {
            const ar = liveFrameDims.width / liveFrameDims.height;
            const { vw, vh } = getViewport();
            return vw / vh > ar
                ? { width: Math.round(vh * ar), height: Math.round(vh) }
                : { width: Math.round(vw), height: Math.round(vw / ar) };
        })()
        : null;

    const readerOf = (img: HTMLCanvasElement): ShotReader => {
        const last = shotReader.current, wipes = labelStyle === 'none';
        return last && last.image === imageData && last.wipes === wipes ? last : new ShotReader(img, imageData, wipes);
    };

    // The wait for the translation is long enough to read the colours, so the labels are drawn right after it.
    useEffect(() => {
        const img = imgRef.current;
        if (!coming?.length) {
            shotReader.current = null;
            return;
        }
        if (liveMode || !imageData || !img || !img.width || drawnImage !== imageData) return;
        try {
            const reader = shotReader.current = readerOf(img);
            coming.forEach(region => reader.read(region));
        } catch (error) {
            logger.debug('Overlay', 'Label colours could not be read ahead', error);
        }
    }, [liveMode, imageData, coming, drawnImage, labelStyle]);

    // In the game's own language a text without a translation is drawn like the others.
    const wipesAll = sourceView && regions.some(r => r.silent || r.failed);
    // Before the labels are painted, or they would show on plain plates first.
    useLayoutEffect(() => {
        const img = imgRef.current;
        if (liveMode || !imageData || !img || !img.width || drawnImage !== imageData || regions.length === 0) {
            setShot(NO_SHOT);
            return;
        }
        try {
            const reader = readerOf(img), { width, height } = reader;
            const texts = regions.map(region => reader.read(region));
            const erased = erasedRef.current;
            if (erased) {
                erased.width = width;
                erased.height = height;
            }
            const out = erased?.getContext('2d');
            const clean = out?.createImageData(width, height);
            const pixels = clean ? reader.pixels.slice() : reader.pixels;
            const isWiped = regions.map((r, i) => !!out && !!texts[i].wiped && (showsSource(r) ? sourceView : !r.silent && !r.failed));
            if (out && clean) {
                texts.forEach(({ wiped }, i) => {
                    // The text of a failed translation stays, under a label of its own.
                    if (!wiped || !isWiped[i]) return;
                    paintWiped(clean.data, wiped);
                    paintWiped(pixels, wiped);
                });
                out.putImageData(clean, 0, 0);
            }
            const needed = texts.some(({ look }) => look && (labelStyle === 'glass' || !look.flat || (out && look.fg)));
            setShot({
                // An even ground is erased too, and only where pieces of letters are left the label keeps its plate.
                looks: texts.map(({ rect, look }) => (out && look?.flat && look.fg && isErased(pixels, width, height, rect, look.bg) ? { ...look, erased: true } : look)),
                backdrop: !needed || labelStyle === 'solid' ? null
                    : out ? readBackdrop(pixels, width, height, [], GROUND_COLS)
                    : readBackdrop(pixels, width, height, texts.map(({ rect, look }, i) => ({ rect: turnedRect(rect, regions[i].angle ?? 0), look }))),
                wiped: isWiped,
            });
        } catch (error) {
            logger.debug('Overlay', 'Label colours could not be read from the screenshot', error);
            setShot(NO_SHOT);
        }
    }, [liveMode, imageData, regions, drawnImage, labelStyle, wipesAll]);

    // A web font that arrives late changes every measured width.
    useEffect(() => {
        const doc = overlayRootRef.current?.ownerDocument;
        const fonts = doc?.fonts;
        if (!doc || !fonts || !fonts.addEventListener) return;
        const onLoaded = () => {
            fontCaches.delete(doc);
            layoutMemory.current.labels.clear();
            setFontEpoch(n => n + 1);
        };
        fonts.addEventListener('loadingdone', onLoaded);
        return () => fonts.removeEventListener('loadingdone', onLoaded);
    }, []);

    // Pure computation — no side-effects
    const translatedOverlayFontFamily = useMemo(
        () => {
            const resolved = buildTranslatedFontFamily(translatedTextFontFamily, labelLanguage);
            logger.debug('Overlay', `Font resolved: "${translatedTextFontFamily}" → "${resolved}"`);
            return resolved;
        },
        [translatedTextFontFamily, labelLanguage]
    );

    // Update image dimensions when the image loads or window resizes
    const updateImageDimensions = useCallback(() => {
        if (imgRef.current) {
            const seen = imgRef.current.getBoundingClientRect();
            const rect = { width: seen.width / previewScale, height: seen.height / previewScale };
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
    }, [previewScale]);

    // Plugging in a monitor changes the size of the page.
    useEffect(() => {
        const page = getPage();
        redraw();
        page.addEventListener('resize', redraw);
        return () => page.removeEventListener('resize', redraw);
    }, []);

    useLayoutEffect(updateImageDimensions, [screenWidth, screenHeight, previewScale]);

    // Function to calculate the scaling factor based on actual rendered image size
    function getScalingFactor() {
        if (liveBox && liveFrameDims) {
            const widthFactor = liveBox.width / liveFrameDims.width;
            const heightFactor = liveBox.height / liveFrameDims.height;
            return { widthFactor, heightFactor, generalFactor: (widthFactor + heightFactor) / 2 };
        }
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
            renderedWidth = rect.width / previewScale;
            renderedHeight = rect.height / previewScale;
        }

        // Final fallback: use viewport dimensions if image not yet loaded
        if (renderedWidth === 0 || renderedHeight === 0) {
            // Calculate based on viewport while maintaining aspect ratio
            const { vw: viewportWidth, vh: viewportHeight } = getViewport();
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

    // Where the translated text sits on the screen, so the tab can keep off it.
    const textRects: ScreenRect[] = (() => {
        if (!visible || regions.length === 0) return [];
        const { vw, vh } = getViewport();
        const box = liveBox ?? { width: imageDimensions.width || vw, height: imageDimensions.height || vh };
        const offX = (vw - box.width) / 2;
        const offY = (vh - box.height) / 2;
        const { widthFactor, heightFactor } = getScalingFactor();
        // The tab would jump with every label that comes in, so it keeps off all of them from the start.
        return regions.filter(r => coming?.length || (!r.silent && !r.lost)).map(r => ({
            left: offX + r.rect.left * widthFactor,
            top: offY + r.rect.top * heightFactor,
            right: offX + r.rect.right * widthFactor,
            bottom: offY + r.rect.bottom * heightFactor,
        }));
    })();

    // The answer comes a moment later and is nearly always yes, so the tab does not wait for it.
    const frozenForPicking = gameFrozen !== false;
    const tabStatus = ((): TabStatus | null => {
        if (visible && loading && processingStep) {
            return processingIsError ? { kind: 'error', text: processingStep } : { kind: 'busy', text: processingStep, fillMs: processingCountdownMs };
        }
        if (selectionActive) return { kind: 'picking', live: liveStatus !== null, frozen: frozenForPicking };
        if (liveStatus === 'holding' || liveStatus === 'starting') return { kind: 'live-starting' };
        if (liveStatus === 'on') {
            return userHidden ? { kind: 'live-original' } : { kind: 'live', source: sourceView, working: regions.some(r => r.carried || (r.pending && !r.translatedText)) };
        }
        if (!visible || !imageData) return null;
        return translationsVisible ? { kind: 'translated', frozen: gameFrozen === true, failed: processingIsError, source: sourceView } : { kind: 'original', frozen: gameFrozen === true };
    })();
    // What the buttons of the overlay do at the moment, listed at the bottom of the screen. A tap works as well.
    const actions: OverlayAction[] = (() => {
        if (!controlKeys.hints) return [];
        const toggleKeys = (key: string[]) => (controlKeys.toggle.length ? controlKeys.toggle : key);
        if (preview) return [{ verb: 'Look up', keys: ['A'] }, { verb: 'Hide', keys: toggleKeys(['L1']), isToggle: true }, { verb: 'Original', keys: ['R1'] }];
        if (!navSource || !visible || loading || lookup || regions.length === 0) return [];
        if (liveMode && !selectionActive) return [];
        const key = (name: string) => (navigates || selectionActive ? [name] : []);
        const list: OverlayAction[] = [];
        if (translationsVisible && stops.length > 0) {
            if (selectedIndex !== null) list.push({ verb: 'Look up', keys: key('A'), onTap: () => openFromController(selectedIndex) });
            else if (navigates) list.push({ verb: 'Choose', keys: ['D-pad'], onTap: () => setSelectedIndex(firstIndex()) });
        }
        if (!selectionActive) list.push({ verb: translationsVisible ? 'Hide' : 'Show', keys: toggleKeys(key('L1')), how: controlKeys.toggle.length ? controlKeys.how.toggle : undefined, isToggle: true, onTap: toggleLabels });
        if (canSwitch) list.push({ verb: sourceView ? 'Translation' : 'Original', keys: controlKeys.source.length ? controlKeys.source : key('R1'), how: controlKeys.source.length ? controlKeys.how.source : undefined, onTap: switchLanguage });
        if (selectionActive) list.push({ verb: 'Back', keys: key('B'), onTap: () => onExitSelection?.() });
        return list;
    })();
    const obstacles: Obstacle[] = pickedRect ? [...textRects, { ...pickedRect, picked: true }] : textRects;
    // A press that is let go too early would flash the frame around the whole screen.
    const framed = borderStyle !== 'off' && liveStatus !== 'holding';
    // The part of the screen the picture fills, in whole pixels of the display.
    const pictureArea = ((): ScreenRect => {
        const gap = (screen: number, picture: number): number => {
            const space = imageData && picture > 0 ? (screen - picture) / 2 : 0;
            // A picture that misses the edge by a fraction of a pixel still fills the screen.
            return space >= 1 ? Math.round(space * dpr) / dpr : 0;
        };
        const left = gap(screenWidth, imageDimensions.width);
        const top = gap(screenHeight, imageDimensions.height);
        return { left, top, right: screenWidth - left, bottom: screenHeight - top };
    })();

    return (
        <>
        {/* Overlay level keeps the controller off the game while it moves between boxes. The game goes on under Live mode's labels, so those only ask to be drawn. */}
        {(visible || liveStatus !== null) && !preview && <CompositionRequest level={visible && (!liveMode || selectionActive || lookup) ? UIComposition.Overlay : UIComposition.Notification} />}
        <div id={preview ? undefined : 'translation-overlay'}
             ref={overlayRootRef}
             onClick={() => { if (lookup) closeLookup(); }}
             style={{
                 height: `${screenHeight}px`,
                 width: `${screenWidth}px`,
                 display: "flex",
                 justifyContent: "center",
                 alignItems: "center",
                 zIndex: 7002,
                 position: "fixed",
                 top: 0,
                 left: 0,
                 backgroundColor: "transparent",
                 opacity: (visible || liveStatus !== null) ? 1 : 0,
                 pointerEvents: visible && !preview ? "auto" : "none",
             }}>

            <style>{`
                @keyframes dtSkeletonSweep {
                    0% { background-position: 200% 0; }
                    100% { background-position: -200% 0; }
                }
                @keyframes dtHintPulse {
                    0%, 100% { opacity: 0.6; }
                    50% { opacity: 1; }
                }
            `}</style>

            {/* Screenshot with Translations. Live mode has no image: the container is sized from the frame dimensions instead. */}
            {(imageData || liveBox || liveStatus !== null) && (
                <div style={{
                    position: "relative",
                    ...(liveBox
                        ? { width: `${liveBox.width}px`, height: `${liveBox.height}px` }
                        : { maxHeight: `${screenHeight}px`, maxWidth: `${screenWidth}px` }),
                }}>
                    {framed && <StatusFrame status={tabStatus} rounded={borderStyle === 'round'} area={pictureArea} dpr={dpr} subscribeProgress={subscribeProgress} unsubscribeProgress={unsubscribeProgress} />}
                    {imageData && (
                    <Screenshot
                        imageData={imageData}
                        canvasRef={imgRef}
                        onDrawn={(image) => {
                            updateImageDimensions();
                            setDrawnImage(image);
                        }}
                        style={{
                            display: "block",
                            // A zoomed example is bigger than the picture itself, so it is stretched to the screen.
                            width: previewScreen ? `${Math.min(screenWidth, screenHeight * naturalDimensions.width / naturalDimensions.height)}px` : undefined,
                            maxHeight: `${screenHeight}px`,
                            maxWidth: `${screenWidth}px`,
                            objectFit: "contain",
                            backgroundColor: liveMode ? "transparent" : "rgba(0, 0, 0, 0.15)",
                            imageRendering: "pixelated",
                            opacity: liveMode ? 0 : 1
                        }}
                    />
                    )}

                    {/* The same screenshot without the letters under the labels. */}
                    {imageData && !liveMode && labelStyle === 'none' && regions.length > 0 && (
                        <canvas ref={erasedRef} style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            width: `${imageDimensions.width}px`,
                            height: `${imageDimensions.height}px`,
                            imageRendering: 'pixelated',
                            visibility: translationsVisible ? 'visible' : 'hidden',
                            pointerEvents: 'none',
                        }} />
                    )}

                    {/* New text the helper has seen and OCR has not read yet: drawn first, so labels stay on top. */}
                    {liveMode && liveHint && translationsVisible && !userHidden && !selectionActive && (() => {
                        const { widthFactor, heightFactor } = getScalingFactor();
                        return (
                            <div style={{
                                position: 'absolute',
                                left: `${Math.round(liveHint.left * widthFactor)}px`,
                                top: `${Math.round(liveHint.top * heightFactor)}px`,
                                width: `${Math.round((liveHint.right - liveHint.left) * widthFactor)}px`,
                                height: `${Math.round((liveHint.bottom - liveHint.top) * heightFactor)}px`,
                                borderRadius: '4px',
                                // See-through: the game's own text stays readable until its translation is there.
                                backgroundColor: 'rgba(12, 14, 18, 0.45)',
                                overflow: 'hidden',
                                pointerEvents: 'none',
                                animation: 'dtHintPulse 1.2s ease-in-out infinite',
                            }}>
                                <div style={{
                                    position: 'absolute',
                                    inset: 0,
                                    background: 'linear-gradient(90deg, rgba(255,255,255,0.04) 25%, rgba(255,255,255,0.22) 50%, rgba(255,255,255,0.04) 75%)',
                                    backgroundSize: '200% 100%',
                                    animation: 'dtSkeletonSweep 1.1s linear infinite',
                                }} />
                            </div>
                        );
                    })()}

                    {/* Overlay translated text boxes with adaptive font sizing */}
                    {translationsVisible && (() => {
                        const { widthFactor, heightFactor, generalFactor } = getScalingFactor();
                        const padX = BOX_PAD_X;
                        const gap = 2;
                        const imgWidth = (liveBox ? liveBox.width : imageDimensions.width) || getViewport().vw;
                        const imgHeight = (liveBox ? liveBox.height : imageDimensions.height) || getViewport().vh;

                        // Pre-compute scaled rects for collision detection
                        // Free overlay px up to the thing beside the text, a hair less so that the label does not touch it.
                        const freeTo = (region: TranslatedRegion, side: Side, past = false) => {
                            const thing = region[side], gap = thing && past && thing.past !== undefined ? thing.past : thing?.gap;
                            return gap == null ? Infinity : Math.max(0, gap * widthFactor - 0.7);
                        };
                        const scaled = regions.map(region => {
                            // A taller pad makes the plates of neighbouring rows overlap.
                            const padY = Math.max(1, Math.min(4, Math.round(regionLineHeight(region) * heightFactor * 0.15)));
                            const padLeft = Math.min(padX, freeTo(region, 'before')), padRight = Math.min(padX, freeTo(region, 'after'));
                            const walled = padLeft < padX || padRight < padX;
                            const x0 = region.rect.left * widthFactor - padLeft, x1 = region.rect.right * widthFactor + padRight;
                            const left = padLeft < padX ? Math.ceil(x0) : Math.round(x0);
                            return {
                                left,
                                top: Math.round(region.rect.top * heightFactor - padY),
                                width: walled ? Math.max(4, Math.floor(x1 - left)) : Math.round((region.rect.right - region.rect.left) * widthFactor + padX * 2),
                                height: Math.round((region.rect.bottom - region.rect.top) * heightFactor + padY * 2),
                            };
                        });

                        // An icon this near belongs to the text, which grows away from it.
                        const standsBy = (region: TranslatedRegion, side: Side) => !!region[side]?.icon && region[side]!.gap <= regionLineHeight(region);
                        // Rows of a tight list touch with their padding and still do not stand beside each other.
                        const sameRow = (i: number, j: number) => {
                            const a = regions[i].rect, b = regions[j].rect;
                            return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.2 * Math.min(a.bottom - a.top, b.bottom - b.top);
                        };
                        // For each label, find how far it can grow in both directions
                        const roomOf = (i: number, past = false) => {
                            const rect = scaled[i];
                            let maxRight = Math.min(imgWidth, regions[i].rect.right * widthFactor + freeTo(regions[i], 'after', past));
                            let minLeft = Math.max(0, regions[i].rect.left * widthFactor - freeTo(regions[i], 'before', past));
                            let maxBottom = imgHeight;
                            const rectBottom = rect.top + rect.height;

                            for (let j = 0; j < scaled.length; j++) {
                                if (i === j || regions[j].lost) continue;
                                const other = scaled[j];

                                // Check vertical overlap
                                if (sameRow(i, j)) {
                                    // Neighbor to the right
                                    if (other.left > rect.left) {
                                        maxRight = Math.min(maxRight, other.left - gap);
                                    }
                                    // Neighbor to the left
                                    if (other.left < rect.left) {
                                        minLeft = Math.max(minLeft, other.left + other.width + gap);
                                    }
                                }
                                // Neighbor below, in the same columns
                                if (other.top >= rect.top + rect.height / 2
                                    && rect.left < other.left + other.width && rect.left + rect.width > other.left) {
                                    maxBottom = Math.min(maxBottom, other.top - gap);
                                }
                            }

                            return {
                                left: Math.max(0, rect.left - minLeft),
                                right: Math.max(0, maxRight - (rect.left + rect.width)),
                                down: Math.max(0, maxBottom - rectBottom),
                            };
                        };
                        const rooms = scaled.map((_, i) => roomOf(i));

                        const fontStyle = resolveFontStyleCSS(translatedTextFontStyle, !!autoFont(translatedTextFontFamily, labelLanguage));
                        const labelFont = `${fontStyle.fontStyle} ${fontStyle.fontWeight} 100px ${translatedOverlayFontFamily}`;
                        // The probe starts at the text, the room at the padded box around it.
                        const reachOf = (i: number, past = false) => {
                            const reach = (regions[i].look ?? shot.looks[i])?.reach;
                            const padY = (scaled[i].height - (regions[i].rect.bottom - regions[i].rect.top) * heightFactor) / 2;
                            return reach && {
                                left: Math.max(0, Math.min(reach.left * widthFactor, freeTo(regions[i], 'before', past)) - padX),
                                right: Math.max(0, Math.min(reach.right * widthFactor, freeTo(regions[i], 'after', past)) - padX),
                                down: Math.max(0, reach.down * heightFactor - padY),
                            };
                        };
                        // The label as it would stand with nothing beside it, so what was taken off the text goes back into it.
                        const plainOf = (region: TranslatedRegion, i: number): Partial<LabelInput> | undefined => {
                            if (!region.before && !region.after) return undefined;
                            const { rect, text, translatedText } = wholeRegion(region), own = scaled[i];
                            const look = region.look ?? shot.looks[i], reach = reachOf(i);
                            const left = Math.round(rect.left * widthFactor - padX), width = Math.round((rect.right - rect.left) * widthFactor + padX * 2);
                            let minLeft = 0, maxRight = imgWidth;
                            scaled.forEach((other, j) => {
                                if (j === i || regions[j].lost || !sameRow(i, j)) return;
                                if (other.left > own.left) maxRight = Math.min(maxRight, other.left - gap);
                                else minLeft = Math.max(minLeft, other.left + other.width + gap);
                            });
                            return {
                                box: { left, width, top: own.top, height: own.height },
                                room: { left: Math.max(0, left - minLeft), right: Math.max(0, maxRight - left - width), down: rooms[i].down },
                                reach: look?.reach && reach && {
                                    left: Math.max(0, (look.reach.left - region.rect.left + rect.left) * widthFactor - padX),
                                    right: Math.max(0, (look.reach.right - rect.right + region.rect.right) * widthFactor - padX),
                                    down: reach.down,
                                },
                                ...(hasTakenOff(region) ? { text: translatedText, source: text } : {}),
                            };
                        };
                        const kept = layoutMemory.current;
                        if (kept.font !== labelFont || !liveMode) kept.labels.clear();
                        kept.font = labelFont;
                        const spareOf = (region: TranslatedRegion) => {
                            const { rect } = wholeRegion(region);
                            return Math.max(0, (rect.right - rect.left - region.rect.right + region.rect.left) * widthFactor);
                        };
                        const labelDoc = overlayRootRef.current?.ownerDocument ?? document;
                        const pageScale = Math.max(1, Math.min(screenWidth / DECK_PAGE.width, screenHeight / DECK_PAGE.height));
                        const maxFont = MAX_FONT_PX * pageScale;
                        const fontReach = labelReach(labelDoc, labelFont);
                        const layouts = layoutLabelsAtLeast(regions.map((region, i): LabelInput => ({
                            box: scaled[i],
                            text: region.translatedText || region.text,
                            source: region.text,
                            lineCount: regionLineCount(region),
                            rowsAlign: region.alignment,
                            beside: region.before?.text || standsBy(region, 'before') ? 'left' : region.after?.text || standsBy(region, 'after') ? 'right' : undefined,
                            spare: spareOf(region),
                            plain: plainOf(region, i),
                            lineHeight: regionLineHeight(region) * heightFactor,
                            room: rooms[i],
                            reach: reachOf(i),
                            past: region.before?.past !== undefined || region.after?.past !== undefined ? { room: roomOf(i, true), reach: reachOf(i, true) } : undefined,
                            shorter: shorterTexts?.get(shorterKey(region)),
                            fixed: region.pending,
                            [region.angle ? 'slanted' : 'letters']: region.letters?.map(r => ({
                                text: r.text,
                                left: (region.rect.left + r.left) * widthFactor, right: (region.rect.left + r.right) * widthFactor,
                                top: (region.rect.top + r.top) * heightFactor, foot: (region.rect.top + r.foot) * heightFactor, ink: r.ink, stroke: r.stroke, free: r.free,
                            })),
                            key: region.liveId !== undefined ? `${region.labelKey ?? region.liveId}` : undefined,
                            // Sets the sizes of its list already, so the labels before it do not change when it comes.
                            hidden: region.lost || (region.silent && !region.waiting) || showsSource(region),
                        })), {
                            measure: labelMeasure(labelDoc, labelFont),
                            glyphs: fontReach?.glyphs,
                            cuts: translatedTextFontStyle === 'auto' ? labelCuts(labelDoc, translatedOverlayFontFamily) : undefined,
                            fontScale,
                            align: translatedTextAlignment,
                            grow: allowLabelGrowth,
                            bounds: { width: imgWidth, height: imgHeight },
                            minFont: Math.max(MIN_FONT_PX, MIN_SCREEN_PX / dpr),
                            maxFont,
                            pageScale,
                            memory: liveMode ? kept.labels : undefined,
                        }, minTextSize * unit);

                        tooLong.current = regions.filter((region, i) => layouts[i].tooLong && !region.pending && !region.waiting);

                        const backdrop = liveMode ? liveBackdrop : shot.backdrop;
                        const spotFor = (look: LabelLook | null | undefined, left: number, top: number, width: number, height: number, angle: number, inPlace: boolean) => {
                            // Under two pixels the picture is not laid out yet, and boxes in shares of it come out huge.
                            if (!backdrop || !look || (look.flat && !look.erased && labelStyle !== 'glass') || labelStyle === 'solid' || imgWidth < 2 || imgHeight < 2) return null;
                            return spotAt(look, backdrop, { left: left / imgWidth, top: top / imgHeight, width: width / imgWidth, height: height / imgHeight }, angle, inPlace);
                        };

                        let plates = layouts;
                        const panelBeside = (index: number, side: -1 | 1, toWall = false) => {
                            const reach = allowLabelGrowth ? null : reachOf(index), own = plates[index], box = scaled[index], { rect } = regions[index];
                            if (own.plain) return 0;
                            const wall = side > 0 ? rect.right * widthFactor + freeTo(regions[index], 'after') - own.left - own.width
                                : own.left - rect.left * widthFactor + freeTo(regions[index], 'before');
                            const panel = toWall ? wall : !reach ? GLASS_PAD : side > 0 ? reach.right - (own.left + own.width - box.left - box.width) : reach.left - (box.left - own.left);
                            return Math.max(0, Math.min(panel, wall));
                        };
                        // Text must not touch the line around its glass, so the plate takes a little room beside it where there is some.
                        const widerBy = (index: number, side: -1 | 1) => plates.reduce((most, other, j) => {
                            const own = plates[index];
                            if (j === index || !other.lines.length || other.top >= own.top + own.height || other.top + other.height <= own.top) return most;
                            const apart = side > 0 ? other.left - own.left - own.width : own.left - other.left - other.width;
                            return apart < -own.width / 2 ? most : Math.max(0, Math.min(most, apart / 2));
                        }, Math.min(GLASS_PAD, panelBeside(index, side)));

                        const inList = (i: number) => layouts[i].lines.length > 0 && !regions[i].lost && !regions[i].silent && !regions[i].angle;
                        const memo = (i: number) => (liveMode ? kept.labels.get(`${regions[i].labelKey ?? regions[i].liveId}`) : undefined);
                        plates = labelStyle === 'glass' ? evenPlates(layouts, inList, i => panelBeside(i, 1), i => panelBeside(i, 1, true), GLASS_PAD, i => memo(i)?.plate) : layouts;
                        plates.forEach((plate, i) => {
                            const known = memo(i);
                            if (known?.layout === layouts[i]) known.plate = plate;
                        });

                        return regions.map((region, index) => {
                            const layout = plates[index];
                            if (region.lost || region.silent || layout.lines.length === 0 || showsSource(region)) return null;
                            const tilt = region.angle ?? 0;
                            const { left, top } = tilt ? turnedPlace(layout, scaled[index], tilt) : layout;
                            const look = region.look ?? shot.looks[index];
                            const { letters } = region, spill = layout.fontSize / 2;
                            // Of bigger letters it is not sure which of the two colours is theirs.
                            const inPlace = !!layout.set && !!letters && layout.lines.length <= letters.length && layout.fontSize <= maxFont && layout.set.x > (region.rect.left + Math.min(...letters.map(r => r.left))) * widthFactor - spill
                                && layout.set.x + layout.set.width < (region.rect.left + Math.max(...letters.map(r => r.right))) * widthFactor + spill;
                            const spot = spotFor(look, left, top, layout.width, layout.height, tilt, inPlace);
                            // A plate that carries on the panel under the text has the panel's own colour.
                            const paint = labelPaint(look?.reach && !spot && labelStyle === 'none' ? { ...look, flat: true } : look, labelOpacity);
                            const inked = look?.accents && region.inks
                                ? inkRows(layout.lines, [region.translatedText, ...(shorterTexts?.get(shorterKey(region)) ?? []), wholeRegion(region).translatedText], region.inks.length, look.accents, region.inkWords)
                                : null;
                            const inkColours = spot ? spot.accents : paint.accents;
                            const { squeeze } = layout;
                            // A font the page does not draw is drawn bigger and shrunk.
                            const shrink = Math.min(1, layout.fontSize / MIN_FONT_PX);
                            const narrow = (layout.set?.narrow ?? squeeze?.narrow ?? 1) * shrink;
                            // The baseline goes on a whole screen pixel, as the game's own does, and the browser rounds the font's height the same way.
                            const { set } = layout, dpr = labelDoc.defaultView?.devicePixelRatio || 1;
                            const fontPx = Math.round(layout.fontSize / shrink * 100) / 100;
                            const placed = set && fontReach ? (() => {
                                const up = Math.round(fontReach.ascent * fontPx * dpr) / dpr, down = Math.round(fontReach.descent * fontPx * dpr) / dpr;
                                const onPixel = (v: number) => Math.round(v * dpr) / dpr;
                                const line = onPixel(set.step) / shrink, first = onPixel(set.baseline);
                                // The browser rounds the room above a row down to whole pixels too.
                                const head = (Math.floor((line - up - down) / 2 * dpr) / dpr + up) * shrink;
                                return {
                                    x: set.x - Math.round(left), y: first - head - Math.round(top), line, width: set.width / narrow,
                                    off: set.rows?.map((at, i) => (onPixel(at) - first) / shrink - i * line),
                                };
                            })() : null;
                            const alignmentStyles =
                                layout.align === 'right'
                                    ? { textAlign: 'right' as const, justifyContent: 'flex-end' as const }
                                    : layout.align === 'center'
                                        ? { textAlign: 'center' as const, justifyContent: 'center' as const }
                                        : { textAlign: 'start' as const, justifyContent: 'flex-start' as const };

                            // A picked label that lost its end, or got much smaller than the game's text, is shown whole over it
                            const gameSize = regionLineHeight(region) * heightFactor * 0.8, comfortable = COMFORTABLE_TEXT * unit;
                            const enlarges = pickedIndex === index && !region.pending && (layout.cut || (layout.fontSize < comfortable && layout.fontSize < 0.8 * gameSize));
                            const own = scaled[index], middle = own.left + own.width / 2;
                            const whole = enlarges && (
                                <div
                                    key={`whole${index}`}
                                    ref={(el) => { if (el) labelRefs.current[index] = el; }}
                                    data-whole={index}
                                    onClick={(ev) => { ev.stopPropagation(); openFromController(index); }}
                                    dir="auto"
                                    style={{
                                        position: 'absolute',
                                        ...(middle < imgWidth / 3 ? { left: `${Math.max(4, own.left)}px` }
                                            : middle > imgWidth * 2 / 3 ? { right: `${Math.max(4, imgWidth - own.left - own.width)}px` }
                                            : { left: `${middle}px`, transform: 'translateX(-50%)' }),
                                        ...(own.top + own.height / 2 > imgHeight / 2
                                            ? { bottom: `${Math.max(4, imgHeight - own.top - own.height)}px` }
                                            : { top: `${Math.max(4, own.top)}px` }),
                                        width: 'max-content',
                                        maxWidth: `${Math.round(Math.max(imgWidth * 0.45, own.width))}px`,
                                        boxSizing: 'border-box',
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        backgroundColor: 'rgba(15, 18, 27, 0.97)',
                                        color: '#ffffff',
                                        outline: outlineOf(lookup?.index === index, true),
                                        zIndex: 2,
                                        fontSize: `${Math.max(comfortable, minTextSize * unit, Math.min(gameSize, comfortable * 1.3))}px`,
                                        lineHeight: 1.2,
                                        ...fontStyle,
                                        fontFamily: translatedOverlayFontFamily,
                                        whiteSpace: 'pre-wrap',
                                        cursor: 'pointer',
                                    }}
                                >{wholeRegion(region).translatedText}</div>
                            );

                            return (
                                <Fragment key={region.liveId !== undefined ? `live${region.labelKey ?? region.liveId}` : index}>
                                <div
                                    ref={(el) => { labelRefs.current[index] = el; }}
                                    onClick={onSendWord && !region.pending ? (ev) => {
                                        ev.stopPropagation();
                                        const at = ev.currentTarget.getBoundingClientRect();
                                        openLookup(index, estimateCharOffset(region,
                                            region.rect.left + (ev.clientX - at.left) / at.width * (region.rect.right - region.rect.left),
                                            region.rect.top + (ev.clientY - at.top) / at.height * (region.rect.bottom - region.rect.top)), ev.clientX, false);
                                    } : undefined}
                                    style={{
                                        position: "absolute",
                                        display: 'flex',
                                        justifyContent: squeeze ? 'flex-start' : alignmentStyles.justifyContent,
                                        alignItems: 'center',
                                        left: `${Math.round(left)}px`,
                                        top: `${Math.round(top)}px`,
                                        rotate: tilt ? `${tilt}deg` : undefined,
                                        // The plate follows the text if the browser sets it wider than it was measured. Squeezed text still counts at its full width there.
                                        width: placed ? `${Math.ceil(layout.width)}px` : squeeze ? undefined : 'max-content',
                                        maxWidth: squeeze ? `${Math.ceil(layout.width)}px` : undefined,
                                        height: squeeze ? `${Math.ceil(layout.height)}px` : undefined,
                                        minWidth: `${Math.ceil(layout.width)}px`,
                                        minHeight: `${Math.ceil(layout.height)}px`,
                                        boxSizing: 'border-box',
                                        cursor: onSendWord ? 'pointer' : undefined,
                                        outline: outlineOf(lookup?.index === index, pickedIndex === index),
                                        // The picked or opened box goes above overlapping neighbours so it can be read
                                        zIndex: pickedIndex === index ? 1 : undefined,

                                        backgroundColor: spot ? undefined : paint.plate,
                                        color: spot?.text ?? paint.text,

                                        padding: `0 ${squeeze?.pad ?? LABEL_PAD_X}px`,
                                        borderRadius: `${Math.max(4, Math.round(5 * generalFactor))}px`,

                                        fontSize: `${placed ? fontPx : Math.round(layout.fontSize / shrink * 10) / 10}px`,
                                        lineHeight: placed ? `${placed.line}px` : layout.rowStep ? `${Math.round(layout.rowStep / shrink * 10) / 10}px` : `${squeeze?.leading ?? LABEL_LINE_HEIGHT}`,
                                        ...fontStyle,
                                        ...(layout.weight ? { fontWeight: layout.weight } : {}),
                                        fontFamily: translatedOverlayFontFamily,

                                        whiteSpace: "nowrap",

                                        opacity: labelsStale ? 0.55 : 1,
                                        // A label that a later read moves glides there instead of jumping, but a new translation starts at its own place
                                        transition: liveMode && drawnTexts.current.get(region.labelKey ?? region.liveId) === region.translatedText ? "opacity 0.15s ease, left 0.15s ease-out, top 0.15s ease-out" : "opacity 0.15s ease",

                                        animation: liveMode ? "fadeInLabel 0.12s ease-out forwards" : "fadeInTranslation 0.2s ease-out forwards"
                                    }}
                                >
                                    {spot?.glass && <PlateGlass spot={spot} wider={[widerBy(index, -1), widerBy(index, 1)]} opacity={labelOpacity} />}
                                    {region.pending ? (
                                        <div style={{
                                            position: 'absolute',
                                            top: '2px', left: '2px', right: '2px', bottom: '2px',
                                            borderRadius: 'inherit',
                                            background: 'linear-gradient(90deg, rgba(255,255,255,0.07) 25%, rgba(255,255,255,0.22) 50%, rgba(255,255,255,0.07) 75%)',
                                            backgroundSize: '200% 100%',
                                            animation: 'dtSkeletonSweep 1.1s linear infinite',
                                            pointerEvents: 'none',
                                        }} />
                                    ) : (
                                    <div dir="auto" style={{
                                        position: placed ? 'absolute' : 'relative',
                                        ...(placed ? { left: `${placed.x}px`, top: `${placed.y}px` } : {}),
                                        width: placed ? `${placed.width + 0.5}px` : `${100 / narrow}%`,
                                        flexShrink: squeeze ? 0 : undefined,
                                        transform: narrow < 1 ? `scale(${narrow}, ${shrink})` : undefined,
                                        transformOrigin: placed ? 'left top' : 'left center',
                                        textAlign: alignmentStyles.textAlign,
                                        letterSpacing: set?.spacing ? `${set.spacing}em` : undefined,
                                        textShadow: spot?.light && !spot.glass ? (spot.scene < 0.5 ? TEXT_SHADOW_ON_PANEL : TEXT_SHADOW) : undefined,
                                    }}>
                                        {layout.lines.map((line, row) => (
                                            <div key={row} style={{
                                                ...(layout.align === 'justify' && row < layout.lines.length - 1 ? { textAlignLast: 'justify' as const } : {}),
                                                ...(placed?.off?.[row] ? { position: 'relative' as const, top: `${placed.off[row]}px` } : {}),
                                            }}>{inked?.[row].map(({ text, accent }, i) => (
                                                accent === undefined ? text : <span key={i} style={{ color: inkColours?.[accent] }}>{text}</span>
                                            )) ?? line}</div>
                                        ))}
                                    </div>
                                    )}
                                </div>
                                {whole}
                                </Fragment>
                            );
                        });
                    })()}

                    {/* The text as the game wrote it, where that is asked for or there is no translation */}
                    {translationsVisible && regions.some(showsSource) && (() => {
                        const { vw, vh } = getViewport();
                        const width = (liveBox ? liveBox.width : imageDimensions.width) || vw, height = (liveBox ? liveBox.height : imageDimensions.height) || vh;
                        const backdrop = liveMode ? liveBackdrop : shot.backdrop;
                        // The same backgrounds and colours as the translations
                        const lookOf = (index: number, place: Box | null, onPlate: boolean): BoxLook => {
                            const look = regions[index].look ?? shot.looks[index];
                            const isBare = labelStyle === 'none' && shot.wiped[index] && !onPlate;
                            const spot = place && backdrop && look && labelStyle !== 'solid' && (labelStyle === 'glass' || (isBare && (!look.flat || look.erased))) && width >= 2 && height >= 2
                                ? spotAt(look, backdrop, { left: place.left / width, top: place.top / height, width: (place.right - place.left) / width, height: (place.bottom - place.top) / height })
                                : null;
                            if (!spot) {
                                const paint = labelPaint(look?.reach && labelStyle === 'none' ? { ...look, flat: true } : look, onPlate ? 1 : labelOpacity);
                                return { background: paint.plate, color: paint.text };
                            }
                            return {
                                color: spot.text,
                                textShadow: spot.light && !spot.glass ? (spot.scene < 0.5 ? TEXT_SHADOW_ON_PANEL : TEXT_SHADOW) : undefined,
                                plate: spot.glass ? <PlateGlass spot={spot} wider={[0, 0]} opacity={onPlate ? 1 : labelOpacity} /> : undefined,
                            };
                        };
                        return (
                            <OriginalText
                                lookOf={lookOf}
                                regions={regions}
                                shown={regions.map(showsSource)}
                                scale={getScalingFactor()}
                                width={width}
                                height={height}
                                unit={unit}
                                fontScale={fontScale}
                                minTextSize={minTextSize}
                                alignment={translatedTextAlignment}
                                fontFamily={buildTranslatedFontFamily(translatedTextFontFamily)}
                                fontStyle={resolveFontStyleCSS(translatedTextFontStyle)}
                                picked={pickedIndex}
                                opened={lookup?.index ?? null}
                                labelRef={(index, el) => { if (el || showsSource(regions[index])) labelRefs.current[index] = el; }}
                                onOpen={(index, offset, x) => openLookup(index, offset, x, false)}
                            />
                        );
                    })()}

                </div>
            )}

            {/* Incognito badge: what is read now is not kept */}
            {incognito && visible && !preview && !lookup && prompt('incognito', { position: 'fixed', top: '28px', left: '20px' }, {
                background: 'rgba(0, 0, 0, 0.7)',
                padding: '4px 10px',
                borderRadius: '14px',
                color: '#b39ddb',
                fontSize: '11px',
                fontWeight: 'bold',
            }, 'Incognito')}

            {/* Dictionary popup for the tapped box */}
            {lookup && regions[lookup.index] && (
                <DictionaryPopup
                    key={lookup.key}
                    ref={popupRef}
                    text={lookup.text}
                    initialOffset={lookup.offset}
                    side={lookup.side}
                    showControllerHints={lookup.viaController}
                    fontFamily={buildTranslatedFontFamily(translatedTextFontFamily)}
                    onClose={closeLookup}
                    onSendText={(text) => onSendRegion?.(text)}
                    onSendWord={(word) => onSendWord?.(word)}
                />
            )}
        </div>
        <StatusTab
            quiet={preview}
            scale={previewScale}
            status={lookup ? null : tabStatus}
            keys={controlKeys}
            actions={actions}
            framed={framed}
            place={tabPlace}
            obstacles={obstacles}
            area={pictureArea}
            dpr={dpr}
            subscribeProgress={subscribeProgress}
            unsubscribeProgress={unsubscribeProgress}
            subscribeToggleHeld={subscribeToggleHeld}
            unsubscribeToggleHeld={unsubscribeToggleHeld}
        />
        </>
    );
};



// Main image overlay component
export const ImageOverlay: VFC<{
    state: ImageState,
    onDismiss: () => void,
    onSendRegion: (text: string) => void,
    onSendWord: (word: string) => void,
    onTooLong?: (regions: TranslatedRegion[]) => void,
    subscribeSelectionMode?: (cb: (active: boolean) => void) => void,
    unsubscribeSelectionMode?: (cb: (active: boolean) => void) => void,
    onEnterSelection?: () => boolean,
    onExitSelection?: () => void,
    subscribeProgress?: (cb: (info: ProgressInfo) => void) => void,
    unsubscribeProgress?: (cb: (info: ProgressInfo) => void) => void,
    subscribeToggleHeld?: (cb: (held: boolean) => void) => void,
    unsubscribeToggleHeld?: (cb: (held: boolean) => void) => void,
}> = ({ state, onDismiss, onSendRegion, onSendWord, onTooLong, subscribeSelectionMode, unsubscribeSelectionMode, onEnterSelection, onExitSelection, subscribeProgress, unsubscribeProgress, subscribeToggleHeld, unsubscribeToggleHeld }) => {
    const [visible, setVisible] = useState<boolean>(false);
    const [imageData, setImageData] = useState<string>("");
    const [regions, setRegions] = useState<TranslatedRegion[]>([]);
    const [coming, setComing] = useState<TextRegion[]>([]);
    const [loading, setLoading] = useState<boolean>(false);
    const [processingStep, setProcessingStep] = useState<string>("");
    const [processingIsError, setProcessingIsError] = useState<boolean>(false);
    const [translationsVisible, setTranslationsVisible] = useState<boolean>(true);
    const [fontScale, setFontScale] = useState<number>(1.0);
    const [allowLabelGrowth, setAllowLabelGrowth] = useState<boolean>(false);
    const [shorterTexts, setShorterTexts] = useState<ShorterTexts>(new Map());
    const [translatedTextAlignment, setTranslatedTextAlignment] = useState<HorizontalTextAlignment>('auto');
    const [translatedTextFontFamily, setTranslatedTextFontFamily] = useState<string>("");
    const [translatedTextFontStyle, setTranslatedTextFontStyle] = useState<FontStyleOption>('auto');
    const [labelLanguage, setLabelLanguage] = useState<string>("");
    const [labelOpacity, setLabelOpacity] = useState<number>(1);
    const [labelStyle, setLabelStyle] = useState<LabelStyle>('solid');
    const [liveBackdrop, setLiveBackdrop] = useState<Backdrop | null>(null);
    const [borderStyle, setBorderStyle] = useState<BorderStyle>('round');
    const [tabPlace, setTabPlace] = useState<TabPlace>('center');
    const [liveMode, setLiveMode] = useState<boolean>(false);
    const [liveFrameDims, setLiveFrameDims] = useState<{ width: number; height: number } | null>(null);
    const [labelsStale, setLabelsStale] = useState<boolean>(false);
    const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
    const [liveHint, setLiveHint] = useState<LiveHint | null>(null);
    const [userHidden, setUserHidden] = useState<boolean>(false);
    const [gameFrozen, setGameFrozen] = useState<boolean | null>(false);
    const [minTextSize, setMinTextSize] = useState<number>(0);
    const [liveSourceText, setLiveSourceText] = useState<LiveSourceText>('paused');
    const [controlKeys, setControlKeys] = useState<ControlKeys>(NO_KEYS);
    const [processingCountdownMs, setProcessingCountdownMs] = useState<number>(0);

    useEffect(() => {
        logger.debug('ImageOverlay', 'useEffect mounting, registering state listener');

        const handleStateChanged = (
            isVisible: boolean,
            imgData: string,
            textRegions: TranslatedRegion[],
            isLoading: boolean,
            currProcessingStep: string,
            currProcessingIsError: boolean,
            areTranslationsVisible: boolean,
            currentFontScale: number,
            currentAllowLabelGrowth: boolean,
            currentTranslatedTextAlignment: HorizontalTextAlignment,
            currentTranslatedTextFontFamily: string,
            currentTranslatedTextFontStyle: FontStyleOption,
            currentLiveMode: boolean,
            currentLiveFrameDims: { width: number; height: number } | null,
            currentLabelsStale: boolean,
            currentLiveStatus: LiveStatus | null,
            currentUserHidden: boolean,
            currentControlKeys: ControlKeys,
            currentProcessingCountdownMs: number,
            currentLiveHint: LiveHint | null
        ) => {
            logger.debug('ImageOverlay', `State changed - visible=${isVisible}, imgData.length=${imgData?.length || 0}, regions=${textRegions?.length || 0}`);
            setVisible(isVisible);
            setImageData(imgData);
            setRegions(textRegions);
            setComing(state.getComing());
            setLoading(isLoading);
            setProcessingStep(currProcessingStep);
            setProcessingIsError(currProcessingIsError);
            setTranslationsVisible(areTranslationsVisible);
            setFontScale(currentFontScale);
            setAllowLabelGrowth(currentAllowLabelGrowth);
            setTranslatedTextAlignment(currentTranslatedTextAlignment);
            setTranslatedTextFontFamily(currentTranslatedTextFontFamily);
            setTranslatedTextFontStyle(currentTranslatedTextFontStyle);
            setLabelLanguage(state.getLabelLanguage());
            setLabelOpacity(state.getLabelOpacity());
            setShorterTexts(state.getShorterTexts());
            setLabelStyle(state.getLabelStyle());
            setLiveBackdrop(state.getBackdrop());
            setBorderStyle(state.getBorderStyle());
            setTabPlace(state.getTabPlace());
            setGameFrozen(state.isGameFrozen());
            setLiveMode(currentLiveMode);
            setLiveFrameDims(currentLiveFrameDims);
            setLabelsStale(currentLabelsStale);
            setLiveStatus(currentLiveStatus);
            setUserHidden(currentUserHidden);
            setMinTextSize(state.getMinTextSize());
            setLiveSourceText(state.getLiveSourceText());
            setControlKeys(currentControlKeys);
            setProcessingCountdownMs(currentProcessingCountdownMs);
            setLiveHint(currentLiveHint);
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
            coming={coming}
            loading={loading}
            processingStep={processingStep}
            processingIsError={processingIsError}
            processingCountdownMs={processingCountdownMs}
            translationsVisible={translationsVisible}
            fontScale={fontScale}
            allowLabelGrowth={allowLabelGrowth}
            shorterTexts={shorterTexts}
            onTooLong={onTooLong}
            translatedTextAlignment={translatedTextAlignment}
            translatedTextFontFamily={translatedTextFontFamily}
            labelLanguage={labelLanguage}
            labelOpacity={labelOpacity}
            labelStyle={labelStyle}
            liveBackdrop={liveBackdrop}
            borderStyle={borderStyle}
            tabPlace={tabPlace}
            translatedTextFontStyle={translatedTextFontStyle}
            liveMode={liveMode}
            liveFrameDims={liveFrameDims}
            labelsStale={labelsStale}
            liveStatus={liveStatus}
            liveHint={liveHint}
            userHidden={userHidden}
            gameFrozen={gameFrozen}
            controlKeys={controlKeys}
            minTextSize={minTextSize}
            liveSourceText={liveSourceText}
            onSendRegion={onSendRegion}
            onSendWord={onSendWord}
            navSource={state}
            onEnterSelection={onEnterSelection}
            subscribeSelectionMode={subscribeSelectionMode}
            unsubscribeSelectionMode={unsubscribeSelectionMode}
            onExitSelection={onExitSelection}
            subscribeProgress={subscribeProgress}
            unsubscribeProgress={unsubscribeProgress}
            subscribeToggleHeld={subscribeToggleHeld}
            unsubscribeToggleHeld={unsubscribeToggleHeld}
        />
    );
};