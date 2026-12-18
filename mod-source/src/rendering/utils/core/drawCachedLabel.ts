import WindowResizer from "@rendering/core/WindowResizer";

const labels = new Map<string, HTMLCanvasElement>();
let cachedScale = 0;
let cachedPixels = 0;

function clearLabels() {
    labels.clear();
    cachedPixels = 0;
}

// Reuse the stroked and filled glyphs at the actual canvas scale, which already includes pixel density.
export default function drawCachedLabel(
    ctx: CanvasRenderingContext2D, text: string, x: number, y: number,
    font: string, fill: string, stroke: string
): boolean {
    if (!text || ctx.globalAlpha === 0) return true;
    const scale = WindowResizer.scale;
    if (!(scale > 0) || !Number.isFinite(scale)) return false;
    if (scale !== cachedScale) {
        if (!cachedScale) document.fonts.addEventListener("loadingdone", clearLabels);
        clearLabels();
        cachedScale = scale;
    }

    const alpha = ctx.globalAlpha;
    const key = `${font}|${fill}|${stroke}|${ctx.lineWidth}|${alpha}|${text}`;
    let image = labels.get(key);
    if (image) {
        // Keep frequently drawn labels at the end of the eviction queue.
        labels.delete(key);
        labels.set(key, image);
    } else {
        const bounds = ctx.measureText(text);
        const pad = ctx.lineWidth / 2;
        const width = 2 * (1 + Math.ceil((Math.max(bounds.actualBoundingBoxLeft, bounds.actualBoundingBoxRight) + pad) * scale));
        const height = 2 * (1 + Math.ceil((Math.max(bounds.actualBoundingBoxAscent, bounds.actualBoundingBoxDescent) + pad) * scale));
        if (!(width > 0 && height > 0) || width > 1024 || height > 256) return false;

        image = document.createElement("canvas");
        image.width = width;
        image.height = height;
        const label = image.getContext("2d");
        if (!label) return false;
        label.setTransform(scale, 0, 0, scale, width / 2, height / 2);
        label.font = font;
        label.textAlign = "center";
        label.textBaseline = "middle";
        label.lineJoin = "round";
        label.fillStyle = fill;
        label.strokeStyle = stroke;
        label.lineWidth = ctx.lineWidth;
        label.globalAlpha = alpha;
        label.strokeText(text, 0, 0);
        label.fillText(text, 0, 0);
        // Limit large high-DPI labels to about 16 MiB of RGBA pixels.
        while (labels.size >= 512 || cachedPixels + width * height > 4 * 1024 * 1024) {
            const oldest = labels.keys().next().value!;
            const evicted = labels.get(oldest)!;
            cachedPixels -= evicted.width * evicted.height;
            labels.delete(oldest);
        }
        cachedPixels += width * height;
        labels.set(key, image);
    }

    // Blit at whole device pixels so Chrome can skip filtering the image.
    ctx.resetTransform();
    if (alpha !== 1) ctx.globalAlpha = 1;
    ctx.drawImage(image, Math.round(x * scale + WindowResizer.tx) - image.width / 2,
        Math.round(y * scale + WindowResizer.ty) - image.height / 2);
    if (alpha !== 1) ctx.globalAlpha = alpha;
    WindowResizer.resetTransform(ctx);
    return true;
}
