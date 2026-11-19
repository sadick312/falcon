import Client, { pingDisplay } from "@core/Client";
import { gameCanvas, mainContext, pixelDensity } from "@rendering/RenderContext";
import TextManager from "@core/logic/TextManager";
import PacketReplayer, { pauseIcon } from "@core/PacketReplayer";
import { pingDisplayText } from "@ui/pingDisplayText";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import SpriteCache from "@rendering/core/SpriteCache";
import WindowResizer from "@rendering/core/WindowResizer";
import { applyViewDistanceChange } from "@rendering/core/ViewDistance";
import RendererUtils from "@rendering/RendererUtils";
import RenderingConfig from "@rendering/RenderingConfig";
import renderAis from "@rendering/utils/core/renderAis";
import renderBackground from "@rendering/utils/core/renderBackground";
import renderGameObjects, { drawVolcanoImages, prepareGameObjects } from "@rendering/utils/core/renderGameObjects";
import renderMapBorders from "@rendering/utils/core/renderMapBorders";
import renderNames from "@rendering/utils/core/renderNames";
import renderPlayerChats from "@rendering/utils/core/renderPlayerChats";
import renderPlayers from "@rendering/utils/core/renderPlayers";
import renderProjectiles from "@rendering/utils/core/renderProjectiles";
import renderText from "@rendering/utils/core/renderText";
import renderWaterBodies from "@rendering/utils/core/renderWaterBodies";
import renderAutoPlayMovementLine from "@rendering/utils/mod/renderAutoPlayMovementLine";
import renderAutoPushVisuals from "@rendering/utils/mod/renderAutoPushVisuals";
import renderBuildingHealth from "@rendering/utils/mod/renderBuildingHealth";
import renderGrid from "@rendering/utils/mod/renderGrid";
import renderMinimap from "@rendering/utils/mod/renderMinimap";
import renderOneTickLine from "@rendering/utils/mod/renderOneTickLine";
import renderReloadHud from "@rendering/utils/mod/renderReloadHud";
import renderBreakerHud from "@rendering/utils/mod/renderBreakerHud";
import renderManualOverrideHud from "@rendering/utils/mod/renderManualOverrideHud";
import renderAimAssist from "@rendering/utils/mod/renderAimAssist";
import renderBreakerRange from "@rendering/utils/mod/renderBreakerRange";
import renderPathfindPath from "@rendering/utils/mod/renderPathfindPath";
import renderPlacements from "@rendering/utils/mod/renderPlacements";
import { profileEnd, profileLap, profileStart } from "@services/profiler/Profiler";
import { frameStats } from "@rendering/FrameStats";
import { at } from "@utils/array/at";

CanvasRenderingContext2D.prototype.roundRect = function (
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number
): CanvasRenderingContext2D {
    radius = Math.max(0, Math.min(radius, width / 2, height / 2));

    this.beginPath();
    this.moveTo(x + radius, y);
    this.arcTo(x + width, y, x + width, y + height, radius);
    this.arcTo(x + width, y + height, x, y + height, radius);
    this.arcTo(x, y + height, x, y, radius);
    this.arcTo(x, y, x + width, y, radius);
    this.closePath();

    return this;
};

export default class RendererSystem {
    static pixelDensity = pixelDensity;

    private static waterMult = 1;
    private static waterPlus = 0;

    private static lastUpdate = performance.now();

    private static fpsCount = 0;
    private static lastUpdateFrames = 0;

    private static updateFPS() {
        this.fpsCount++;

        if (performance.now() - this.lastUpdateFrames >= 1e3) {
            frameStats.fps = this.fpsCount;
            this.lastUpdateFrames = performance.now();
            this.fpsCount = 0;

            pingDisplay.innerText = pingDisplayText();
        }
    }

    private static updateWaterBodies(delta: number) {
        this.waterMult += this.waterPlus * RendererUtils.waveSpeed * delta;

        if (this.waterMult >= RendererUtils.waveMax) {
            this.waterMult = RendererUtils.waveMax;
            this.waterPlus = -1;
        } else if (this.waterMult <= 1) {
            this.waterMult = this.waterPlus = 1;
        }
    }

    private static drawn = false;
    private static drawnPlayer: unknown;
    private static drawnWidth = 0;
    private static drawnHeight = 0;
    private static idle = false;

    // Menu, death card and disconnected page sit over the canvas: once its frame is current, keep it instead of redrawing the world.
    private static canSkipDraw() {
        if (Client.mode === "replay" || Client.isAlive) return false;
        // A resize clears the canvas; a different player (or none, after a session reset) makes the frame stale.
        return (
            this.drawn &&
            this.drawnPlayer === Client.player &&
            this.drawnWidth === gameCanvas.width &&
            this.drawnHeight === gameCanvas.height
        );
    }

    static renderGame() {
        // "View Distance" moved in the menu: show the new view straight away.
        if (applyViewDistanceChange()) WindowResizer.resize();
        const now = performance.now();
        let delta = Client.mode === "replay" && PacketReplayer.isPaused ? 0 : now - this.lastUpdate;

        if (Client.mode === "replay" && !PacketReplayer.runForOneTick) delta *= at(PacketReplayer.speeds, PacketReplayer.currentSpeedIndex);

        if (delta > 0 && PacketReplayer.slowTime !== 0) {
            delta = PacketReplayer.slowTime;
        }

        this.lastUpdate = now;
        const frameStart = __DEV__ ? profileStart() : 0;
        // Development builds only: time each drawing step (the profiler overlay shows "draw.*").
        let lap = frameStart;

        try {
            if (this.canSkipDraw()) {
                this.idle = true;
                return;
            }

            // Texts made while the world wasn't drawn would otherwise fade in now; they used to expire during the pause.
            if (this.idle) {
                this.idle = false;
                TextManager.texts.clear();
            }

            if (Client.mode === "replay") PacketReplayer.update(delta);

            this.updateFPS();
            RendererUtils.spinHats = Menu.getValue("classicHats") !== false;

            CameraManager.lerpEntities(delta);
            const buf = CameraManager.getOffset();
            const xOffset = buf[0];
            const yOffset = buf[1];
            if (__DEV__) lap = profileLap("draw.update", lap);

            renderBackground(mainContext);
            this.updateWaterBodies(delta);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = "#dbc666";
            renderWaterBodies(yOffset, mainContext, RendererUtils.riverPadding);

            mainContext.fillStyle = "#91b2db";
            renderWaterBodies(yOffset, mainContext, (this.waterMult - 1) * 250);

            renderGrid(xOffset, yOffset);
            if (__DEV__) lap = profileLap("draw.background", lap);

            mainContext.globalAlpha = 1;
            mainContext.strokeStyle = RendererUtils.outlineColor;
            prepareGameObjects(delta);
            renderGameObjects(delta, -1);

            mainContext.globalAlpha = 1;
            mainContext.lineWidth = RendererUtils.outlineWidth;
            renderProjectiles(delta, 0);

            renderPlayers(delta, 0);
            renderAis(delta);
            renderGameObjects(delta, 0);

            renderProjectiles(delta, 1);
            renderGameObjects(delta, 1);
            renderPlayers(delta, 1);

            renderGameObjects(delta, 2);
            renderGameObjects(delta, 3);
            if (__DEV__) lap = profileLap("draw.world", lap);

            renderBuildingHealth();
            renderPlacements(delta);
            renderMapBorders(mainContext);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = `rgba(0, 0, 70, ${Menu.getValue("nightMode") ? 0.55 : 0.35})`;
            mainContext.fillRect(0, 0, RenderingConfig.maxScreenWidth, RenderingConfig.maxScreenHeight);
            if (__DEV__) lap = profileLap("draw.health+placements+border+tint", lap);

            renderAutoPlayMovementLine();
            renderAutoPushVisuals();
            renderPathfindPath();

            renderNames();
            renderPlayerChats(delta);
            renderText(delta);
            renderOneTickLine(xOffset, yOffset);
            renderBreakerRange();
            renderReloadHud();
            renderBreakerHud();
            renderManualOverrideHud();
            renderAimAssist();
            if (__DEV__) lap = profileLap("draw.overlays+names+text", lap);

            if (Client.mode === "replay" && Client.player) {
                mainContext.save();
                mainContext.translate(Client.player.real_position.x - xOffset, Client.player.real_position.y - yOffset);
                mainContext.fillStyle = "rgba(251, 0, 255, 0.15)";
                RendererUtils.drawCircle(0, 0, mainContext, 35, true);
                mainContext.restore();
            }

            renderMinimap(now);
            if (__DEV__) profileLap("draw.minimap", lap);

            this.drawn = true;
            this.drawnPlayer = Client.player;
            this.drawnWidth = gameCanvas.width;
            this.drawnHeight = gameCanvas.height;
        } finally {
            if (__DEV__) profileEnd("frame", frameStart);

            if (PacketReplayer.slowTime !== 0) PacketReplayer.slowTime = 0;

            if (PacketReplayer.runForOneTick) {
                PacketReplayer.runForOneTick = false;
                PacketReplayer.isPaused = true;

                const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
                if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";
            }

            requestAnimationFrame(() => this.renderGame());
        }
    }

    static async init() {
        drawVolcanoImages();
        SpriteCache.renderIcons();
        WindowResizer.init();
        this.renderGame();
    }
}
