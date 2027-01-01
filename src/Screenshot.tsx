// Screenshot.tsx - The captured screen under the translated labels

import { CSSProperties, VFC, RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { logger } from "./Logger";

// A PNG (base64, with or without a data: prefix) as bytes
function toBlob(imageData: string): Blob {
    const binary = atob(imageData.slice(imageData.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
}

/**
 * Draws the screenshot on a canvas. An image element with a data: URL looks the same, but
 * Chromium keeps every such URL (the whole screenshot, about 2 MB) and its decoded
 * picture after the element is gone, so Steam's memory grew with each capture.
 * onDrawn runs once the canvas holds the screenshot, before it is painted. It is given the
 * picture that was drawn: a newer one may be on its way already.
 */
export const Screenshot: VFC<{
    imageData: string;
    canvasRef: RefObject<HTMLCanvasElement>;
    onDrawn: (imageData: string) => void;
    style: CSSProperties;
}> = ({ imageData, canvasRef, onDrawn, style }) => {
    const [drawn, setDrawn] = useState<{ count: number; imageData: string }>({ count: 0, imageData: '' });
    const onDrawnRef = useRef(onDrawn);
    onDrawnRef.current = onDrawn;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        let cancelled = false;
        (async () => {
            const bitmap = await createImageBitmap(toBlob(imageData));
            try {
                if (cancelled) return;
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
            } finally {
                bitmap.close();
            }
            setDrawn(d => ({ count: d.count + 1, imageData }));
        })().catch(error => {
            logger.error('Screenshot', 'Could not draw the screenshot', error);
            if (cancelled) return;
            // The labels still need a picture's size to be placed by
            canvas.width = 1280;
            canvas.height = 800;
            setDrawn(d => ({ count: d.count + 1, imageData }));
        });
        return () => { cancelled = true; };
    }, [imageData]);

    useLayoutEffect(() => {
        if (drawn.count) onDrawnRef.current(drawn.imageData);
    }, [drawn]);

    // Gives the pixels back at once instead of at some later garbage collection
    useEffect(() => {
        const canvas = canvasRef.current;
        return () => { if (canvas) canvas.width = canvas.height = 0; };
    }, []);

    return <canvas ref={canvasRef} width={0} height={0} style={{ ...style, display: drawn.count ? undefined : 'none' }} />;
};
