import GameObject from "@constants/GameObject";
import { LIST_ID_MAP } from "@constants/items";
import Menu from "@menu/Menu";
import RenderingConfig from "@rendering/RenderingConfig";
import renderObjectBreakerVisuals from "@rendering/utils/mod/renderObjectBreakerVisuals";
import renderWillBreakVisuals from "@rendering/utils/mod/renderWillBreakVisuals";
import getDistSq from "@utils/geometry/getDistSq";
import Client from "../../../core/Client";
import ObjectManager from "../../../core/logic/ObjectManager";
import CameraManager from "../../core/CameraManager";
import SpriteCache from "../../core/SpriteCache";
import WindowResizer from "../../core/WindowResizer";
import RendererSystem, { mainContext } from "../../RendererSystem";
import RendererUtils, { isOnScreen } from "../../RendererUtils";
import drawCachedLabel from "./drawCachedLabel";

const config = {
    volcanoScale: 320,
    innerVolcanoScale: 100,
    volcanoAnimationDuration: 3200
};

interface VolcanoCanvas {
    animationTime: number;
    body: HTMLCanvasElement | null;
    inner: HTMLCanvasElement | null;
}

const volcanoCanvas: VolcanoCanvas = {
    animationTime: 0,
    body: null,
    inner: null
};
let volcanoPixelDensity = 0;

export function drawVolcanoImages() {
    const volcanoLand = document.createElement("canvas");
    const volcanoLandCanvasSize = config.volcanoScale * 2 * RendererSystem.pixelDensity;
    volcanoLand.width = volcanoLand.height = volcanoLandCanvasSize;

    const ctxLand = volcanoLand.getContext("2d")!;
    ctxLand.strokeStyle = "#3e3e3e";

    const strokeWidth = RendererUtils.outlineWidth * 2;
    ctxLand.lineWidth = strokeWidth;
    ctxLand.fillStyle = "#7f7f7f";

    RendererUtils.drawPolygon(
        ctxLand,
        10,
        volcanoLandCanvasSize / 2,
        volcanoLandCanvasSize / 2,
        (volcanoLandCanvasSize - strokeWidth) / 2
    );

    volcanoCanvas.body = volcanoLand;

    const volcanoInnerCanvasSize = config.innerVolcanoScale * 2 * RendererSystem.pixelDensity;
    const volcanoLava = document.createElement("canvas");
    volcanoLava.width = volcanoLava.height = volcanoInnerCanvasSize;

    const ctxLava = volcanoLava.getContext("2d")!;
    const innerStrokeWidth = RendererUtils.outlineWidth * 1.6;
    ctxLava.lineWidth = innerStrokeWidth;
    ctxLava.fillStyle = "#f54e16";
    ctxLava.strokeStyle = "#f56f16";

    RendererUtils.drawPolygon(
        ctxLava,
        10,
        volcanoInnerCanvasSize / 2,
        volcanoInnerCanvasSize / 2,
        (volcanoInnerCanvasSize - innerStrokeWidth) / 2
    );

    volcanoCanvas.inner = volcanoLava;
    volcanoPixelDensity = RendererSystem.pixelDensity;
}

const TREE_SHADOW = "rgba(0, 0, 0, .6)";
const OWNERSHIP_FONT = "16px Hammersmith One";
const MAX_OBJECT_MARGIN = 400; // magic number!
const renderableGameObjects: GameObject[] = [];
const layerBuckets: GameObject[][] = [
    [], [], [], [], []
];

// Overwrite the previous frame in place, trimming only layers that shrink.
const layerCounts = new Uint32Array(layerBuckets.length);

export function prepareGameObjects(delta: number) {
    layerCounts.fill(0);

    const halfWidth = RenderingConfig.maxScreenWidth / 2;
    const halfHeight = RenderingConfig.maxScreenHeight / 2;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    const minX = xOffset - MAX_OBJECT_MARGIN;
    const maxX = CameraManager.camX + halfWidth + MAX_OBJECT_MARGIN;
    const minY = yOffset - MAX_OBJECT_MARGIN;
    const maxY = CameraManager.camY + halfHeight + MAX_OBJECT_MARGIN;

    ObjectManager.refreshRenderCandidates(
        renderableGameObjects,
        minX,
        minY,
        maxX,
        maxY,
        layerBuckets
    );

    for (let i = 0, len = renderableGameObjects.length; i < len; i++) {
        const gameObject = renderableGameObjects[i];
        if (!gameObject || !gameObject.active) continue;

        gameObject.update(delta);

        const tmpX = gameObject.x + gameObject.xWiggle - xOffset;
        const tmpY = gameObject.y + gameObject.yWiggle - yOffset;

        if (!isOnScreen(tmpX, tmpY, gameObject.scale + gameObject.blocker)) continue;
        const targetLayer = gameObject.layer + 1;
        if (!Number.isInteger(targetLayer) || targetLayer < 0 || targetLayer >= layerBuckets.length) continue;
        layerBuckets[targetLayer][layerCounts[targetLayer]++] = gameObject;
    }

    for (let i = 0; i < layerBuckets.length; i++) {
        const bucket = layerBuckets[i];
        if (bucket.length > layerCounts[i]) bucket.length = layerCounts[i];
    }

    volcanoCanvas.animationTime += delta;
    volcanoCanvas.animationTime %= config.volcanoAnimationDuration;
}

function drawVolcano(x: number, y: number) {
    if (volcanoPixelDensity !== RendererSystem.pixelDensity) drawVolcanoImages();
    const halfDuration = config.volcanoAnimationDuration / 2;
    const scaleFactor = 1.7 + 0.3 * (Math.abs(halfDuration - volcanoCanvas.animationTime) / halfDuration);
    const inner = config.innerVolcanoScale * scaleFactor;
    const outer = config.volcanoScale;

    mainContext.drawImage(volcanoCanvas.body!, x - outer, y - outer, outer * 2, outer * 2);
    mainContext.drawImage(volcanoCanvas.inner!, x - inner, y - inner, inner * 2, inner * 2);
}

export function drawObjectLayer(
    delta: number,
    layer: number,
    renderOwnership: boolean,
    buildingOverlay: boolean
) {
    const layerBucket = layerBuckets[layer + 1];
    if (!layerBucket || layerBucket.length === 0) return;

    const player = Client.player;
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];
    let lastOwnerSID: number | undefined;
    let lastOwnerText = "";
    let lastColorSID: number | undefined;
    let allyColor = "";
    let currentFill = "";
    let currentAlpha = -1;
    const fadeStep = delta * 0.0025;
    let dirtyTransform = false;
    let ownershipFontReady = false;
    const cacheTextLabels = renderOwnership && Menu.getValue("cacheTextLabels");

    for (let i = 0, len = layerBucket.length; i < len; i++) {
        const gameObject = layerBucket[i];
        const tmpX = gameObject.x + gameObject.xWiggle - xOffset;
        const tmpY = gameObject.y + gameObject.yWiggle - yOffset;

        const volcano = !gameObject.isItem && gameObject.type == 4;
        const alpha = gameObject.hideFromEnemy && !volcano ? .6 : 1;

        if (alpha !== currentAlpha) {
            mainContext.globalAlpha = alpha;
            currentAlpha = alpha;
        }

        if (gameObject.isItem) {
            const tmpSprite = SpriteCache.getItemSprite(gameObject, false, buildingOverlay);

            if (dirtyTransform) WindowResizer.resetTransform(mainContext);
            dirtyTransform = true;
            mainContext.translate(tmpX, tmpY);
            mainContext.rotate(gameObject.dir);

            mainContext.drawImage(tmpSprite, -(tmpSprite.width / 2), -(tmpSprite.height / 2));

            if (gameObject.blocker) {
                mainContext.strokeStyle = "#db6e6e";
                mainContext.globalAlpha = 0.3;
                mainContext.lineWidth = 6;

                RendererUtils.drawCircle(0, 0, mainContext, gameObject.blocker, false, true);
                mainContext.globalAlpha = alpha;
                mainContext.strokeStyle = RendererUtils.outlineColor;
                mainContext.lineWidth = RendererUtils.outlineWidth;
            }

            const ownerSID = gameObject.ownerSID;
            const showOwner = renderOwnership && typeof ownerSID === "number" && ownerSID !== 6967;
            const turret = gameObject.id === LIST_ID_MAP.TURRET;
            if ((turret || gameObject.willBreak || showOwner) && (!allyColor || ownerSID !== lastColorSID)) {
                lastColorSID = ownerSID;
                allyColor = Client.mySID === ownerSID
                    ? "#8ecc51" : Client.isFriendly(ownerSID ?? -1) ? "#ffff00" : "#cc5151";
            }

            if (turret) {
                mainContext.strokeStyle = allyColor;
                mainContext.beginPath();
                mainContext.arc(0, 0, gameObject.scale, 0, Math.PI * 2 * (gameObject.reload / 20));
                mainContext.stroke();
                mainContext.strokeStyle = RendererUtils.outlineColor;
            }

            if (player && gameObject.isBreaking) renderObjectBreakerVisuals(gameObject, mainContext);

            if (gameObject.willBreak) {
                renderWillBreakVisuals(gameObject, mainContext, allyColor);
            }

            if (showOwner) {
                if (!ownershipFontReady) {
                    mainContext.font = OWNERSHIP_FONT;
                    mainContext.textBaseline = "middle";
                    mainContext.textAlign = "center";
                    mainContext.lineJoin = "round";
                    ownershipFontReady = true;
                }
                mainContext.rotate(-gameObject.dir);
                if (currentFill !== allyColor) {
                    mainContext.fillStyle = allyColor;
                    currentFill = allyColor;
                }
                mainContext.lineWidth = 8;

                if (ownerSID !== lastOwnerSID) {
                    lastOwnerSID = ownerSID;
                    lastOwnerText = ownerSID.toString();
                }

                if (cacheTextLabels && drawCachedLabel(mainContext, lastOwnerText, tmpX, tmpY - 10,
                    OWNERSHIP_FONT, allyColor, RendererUtils.outlineColor)) {
                    // Cached labels already restore the screen transform for the next object.
                    dirtyTransform = false;
                } else {
                    mainContext.strokeText(lastOwnerText, 0, -10);
                    mainContext.fillText(lastOwnerText, 0, -10);
                }
                mainContext.lineWidth = RendererUtils.outlineWidth;
            }
        } else {
            if (dirtyTransform) {
                WindowResizer.resetTransform(mainContext);
                dirtyTransform = false;
            }
            if (volcano) {
                drawVolcano(tmpX, tmpY);
                continue;
            }
            const tmpSprite = SpriteCache.getResSprite(gameObject);
            let treeAlphaChanged = false;

            if (player && gameObject.type === 0) {
                if (currentFill !== TREE_SHADOW) {
                    mainContext.fillStyle = TREE_SHADOW;
                    currentFill = TREE_SHADOW;
                }
                RendererUtils.drawCircle(tmpX, tmpY, mainContext, gameObject.scale * .6, true, false);

                const distSq = getDistSq(gameObject, player.real_position);
                const totalRadius = gameObject.scale + player.scale * 3;

                if (distSq <= totalRadius * totalRadius) {
                    gameObject.globalAlphaDelta = Math.max(gameObject.globalAlphaDelta - fadeStep, 0.3);
                    mainContext.globalAlpha = gameObject.globalAlphaDelta;
                    treeAlphaChanged = true;
                } else if (gameObject.globalAlphaDelta < 1) {
                    gameObject.globalAlphaDelta = Math.min(gameObject.globalAlphaDelta + fadeStep, 1);
                    if (gameObject.globalAlphaDelta < 1) {
                        mainContext.globalAlpha = gameObject.globalAlphaDelta;
                        treeAlphaChanged = true;
                    }
                }
            }

            mainContext.drawImage(tmpSprite, tmpX - (tmpSprite.width / 2), tmpY - (tmpSprite.height / 2));

            if (treeAlphaChanged) {
                mainContext.globalAlpha = 1;
                currentAlpha = 1;
            }
        }
    }

    if (dirtyTransform) WindowResizer.resetTransform(mainContext);
    if (currentAlpha !== 1) mainContext.globalAlpha = 1;
}
