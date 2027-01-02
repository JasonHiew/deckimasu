// index.tsx - Main plugin entry point

import {
    definePlugin,
    routerHook
} from "@decky/api";

import {
    PanelSection,
    PanelSectionRow,
    staticClasses
} from "@decky/ui";

import {
    VFC,
    useState,
    useEffect
} from "react";

import { BsTranslate } from "react-icons/bs";
import { ImageState, ImageOverlay } from "./Overlay";
import { GameTranslatorLogic } from "./Translator";
import { cleanupAllFontDOM } from "./fonts";
import { SettingsProvider, useSettings } from "./SettingsContext";
import { SETTINGS_ROUTE, SettingsPage, TabMain } from "./tabs";

// Main plugin component
const GameTranslator: VFC<{ logic: GameTranslatorLogic }> = ({ logic }) => {
    const { settings, initialized } = useSettings();
    const [overlayVisible, setOverlayVisible] = useState<boolean>(logic.isOverlayVisible());

    useEffect(() => {
        // Don't poll overlay state if plugin is disabled
        if (!settings.enabled) {
            setOverlayVisible(false);
            return;
        }

        const checkOverlayState = () => {
            setOverlayVisible(logic.isOverlayVisible());
        };

        checkOverlayState();
        const intervalId = setInterval(checkOverlayState, 500);

        return () => {
            clearInterval(intervalId);
        };
    }, [logic, settings.enabled]);

    // Show loading state if not initialized
    if (!initialized) {
        return (
            <PanelSection>
                <PanelSectionRow>
                    <div>Loading...</div>
                </PanelSectionRow>
            </PanelSection>
        );
    }

    return <TabMain logic={logic} overlayVisible={overlayVisible} />;
};

// Main App wrapped with Settings provider
const TranslatorApp: VFC<{ logic: GameTranslatorLogic }> = ({ logic }) => {
    return (
        <SettingsProvider logic={logic}>
            <GameTranslator logic={logic}/>
        </SettingsProvider>
    );
};

// Export the plugin
export default definePlugin(() => {
    // Create image state to manage the overlay
    const imageState = new ImageState();

    // Create logic instance
    const logic = new GameTranslatorLogic(imageState);

    // Add image overlay as a global component. Its settings provider loads the settings without the menu ever being opened.
    routerHook.addGlobalComponent("ImageOverlay", () => (
        <SettingsProvider logic={logic}>
        <ImageOverlay
            state={imageState}
            onDismiss={logic.dismiss}
            onSendRegion={logic.sendRegionToPhone}
            onSendWord={logic.sendWordToPhone}
            onTooLong={logic.askShorter}
            subscribeSelectionMode={(cb) => logic.onSelectionModeChanged(cb)}
            unsubscribeSelectionMode={(cb) => logic.offSelectionModeChanged(cb)}
            onEnterSelection={() => logic.enterSelectionMode()}
            onExitSelection={() => logic.exitSelectionMode()}
            subscribeProgress={(cb) => logic.onProgress(cb)}
            unsubscribeProgress={(cb) => logic.offProgress(cb)}
            subscribeToggleHeld={(cb) => logic.onToggleHeld(cb)}
            unsubscribeToggleHeld={(cb) => logic.offToggleHeld(cb)}
        />
        </SettingsProvider>
    ));

    routerHook.addRoute(SETTINGS_ROUTE, () => (
        <SettingsProvider logic={logic}>
            <SettingsPage logic={logic} />
        </SettingsProvider>
    ));

    return {
        title: <div className={staticClasses.Title}>Deckimasu</div>,
        content: <TranslatorApp logic={logic}/>,
        icon: <BsTranslate/>,
        onDismount() {
            // Clean up resources
            logic.cleanup();
            cleanupAllFontDOM();
            routerHook.removeGlobalComponent("ImageOverlay");
            routerHook.removeRoute(SETTINGS_ROUTE);
        },
        alwaysRender: true
    };
});