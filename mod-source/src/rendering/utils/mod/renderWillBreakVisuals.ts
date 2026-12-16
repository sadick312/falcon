import GameObject from "@constants/GameObject";
import RendererUtils from "@rendering/RendererUtils";

const TOTAL_ARCS = 6;
const SEGMENT_ANGLE = (Math.PI * 2) / TOTAL_ARCS;
const ARC_LENGTH = SEGMENT_ANGLE * 0.65;
const ARC_COS = new Float64Array(TOTAL_ARCS);
const ARC_SIN = new Float64Array(TOTAL_ARCS);
const ARC_START = new Float64Array(TOTAL_ARCS);
const ARC_END = new Float64Array(TOTAL_ARCS);

for (let i = 0; i < TOTAL_ARCS; i++) {
    const a = i * SEGMENT_ANGLE;
    ARC_COS[i] = Math.cos(a);
    ARC_SIN[i] = Math.sin(a);
    ARC_START[i] = a;
    ARC_END[i] = a + ARC_LENGTH;
}

let ownDarkerColor: string | undefined;
let allyDarkerColor: string | undefined;
let enemyDarkerColor: string | undefined;

const darkerColorCache = new Map<string, string>();

function getDarkerColor(color: string): string {
    switch (color) {
        case "#8ecc51":
            return ownDarkerColor ??= RendererUtils.makeDarker(color, .25);
        case "#ffff00":
            return allyDarkerColor ??= RendererUtils.makeDarker(color, .25);
        case "#cc5151":
            return enemyDarkerColor ??= RendererUtils.makeDarker(color, .25);
    }

    let cached = darkerColorCache.get(color);
    if (cached === undefined) {
        if (darkerColorCache.size >= 32) darkerColorCache.clear();
        cached = RendererUtils.makeDarker(color, .25);
        darkerColorCache.set(color, cached);
    }

    return cached;
}

export default function renderWillBreakVisuals(gameObject: GameObject, mainContext: CanvasRenderingContext2D, color: string) {
    if (!gameObject.willBreak) return;

    const r = gameObject.scale + 10;
    mainContext.globalAlpha = .85;
    mainContext.strokeStyle = getDarkerColor(color);
    mainContext.lineWidth = 5.5;

    mainContext.beginPath();
    for (let i = 0; i < TOTAL_ARCS; i++) {
        mainContext.moveTo(r * ARC_COS[i], r * ARC_SIN[i]);
        mainContext.arc(0, 0, r, ARC_START[i], ARC_END[i]);
    }
    mainContext.stroke();

    mainContext.globalAlpha = gameObject.hideFromEnemy ? .6 : 1;
    mainContext.strokeStyle = RendererUtils.outlineColor;
    if (RendererUtils.outlineWidth !== 5.5) mainContext.lineWidth = RendererUtils.outlineWidth;
}