import Client, { pingDisplay } from "@core/Client";
import PacketReplayer, { pauseIcon } from "@core/PacketReplayer";
import PacketBatcher from "@core/utils/PacketBatcher";
import TickProfiler from "@core/utils/TickProfiler";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import SpriteCache from "@rendering/core/SpriteCache";
import WindowResizer from "@rendering/core/WindowResizer";
import RendererUtils from "@rendering/RendererUtils";
import RenderingConfig from "@rendering/RenderingConfig";
import renderAis from "@rendering/utils/core/renderAis";
import renderBackground from "@rendering/utils/core/renderBackground";
import { drawObjectLayer, drawVolcanoImages, prepareGameObjects } from "@rendering/utils/core/renderGameObjects";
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
import renderPathfindPath from "@rendering/utils/mod/renderPathfindPath";
import renderPlacements from "@rendering/utils/mod/renderPlacements";
import getElem from "@utils/dom/getElem";

if (!CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x: number, y: number, width: number, height: number, radius: number): CanvasRenderingContext2D {
        radius = Math.max(0, Math.min(radius, width / 2, height / 2));

        this.moveTo(x + radius, y);
        this.arcTo(x + width, y, x + width, y + height, radius);
        this.arcTo(x + width, y + height, x, y + height, radius);
        this.arcTo(x, y + height, x, y, radius);
        this.arcTo(x, y, x + width, y, radius);
        this.closePath();

        return this;
    };
}

export const gameCanvas = getElem<"canvas">("game-canvas");
export const mainContext = gameCanvas.getContext("2d", { alpha: false })!;

export default class RendererSystem {
    static get nativePixelDensity() {
        return window.devicePixelRatio || 1;
    }
    static pixelDensity = RendererSystem.nativePixelDensity;

    private static waterMult = 1;
    private static waterPlus = 0;

    // performance.now(): monotonic, so a system clock change can't make a frame delta jump or go negative
    private static lastUpdate = performance.now();

    static fps = 0;
    private static fpsCount = 0;
    private static lastUpdateFrames = 0;

    private static readonly NIGHT_OVERLAY_DARK = "rgba(0, 0, 70, 0.55)";
    private static readonly NIGHT_OVERLAY_LIGHT = "rgba(0, 0, 70, 0.35)";

    private static updateFPS(now: number) {
        this.fpsCount++;

        const elapsed = now - this.lastUpdateFrames;
        if (elapsed >= 1e3) {
            this.fps = Math.round(this.fpsCount * 1000 / elapsed);
            this.lastUpdateFrames = now;
            this.fpsCount = 0;

            pingDisplay.innerText = `Ping: ${Client.pingTime} ms | FPS: ${this.fps} | BWin: ${PacketBatcher.effectiveBatchWindow.toFixed(1)} ms`;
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

    static renderGame() {
        const now = performance.now();
        const isReplay = Client.mode === "replay";
        let delta = now - this.lastUpdate;
        if (isReplay) {
            if (PacketReplayer.isPaused) delta = 0;
            if (!PacketReplayer.runForOneTick)
                delta *= PacketReplayer.speeds[PacketReplayer.currentSpeedIndex];
            if (delta > 0 && PacketReplayer.slowTime !== 0) delta = PacketReplayer.slowTime;
        }
        if (!Number.isFinite(delta) || delta < 0) delta = 0;

        this.lastUpdate = now;
        let frameStart = 0;
        if (TickProfiler.enabled) {
            frameStart = performance.now();
            TickProfiler.frame(now);
        }

        try {
            if (isReplay)
                PacketReplayer.update(delta);

            this.updateFPS(now);

            // Performance Mode toggled (menu click or config load) or wheel zoom: resize picks the new pixel density / transform
            if (WindowResizer.zoomDirty) WindowResizer.resize();
            else if ((Menu.getValue("performanceMode") ? 1 : this.nativePixelDensity) !== this.pixelDensity) WindowResizer.resize();

            CameraManager.lerpEntities(delta);
            const buf = CameraManager.getOffset();
            const xOffset = buf[0];
            const yOffset = buf[1];

            let stageStart = TickProfiler.enabled ? performance.now() : 0;
            renderBackground(mainContext);
            this.updateWaterBodies(delta);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = "#dbc666";
            renderWaterBodies(yOffset, mainContext, RendererUtils.riverPadding);

            mainContext.fillStyle = "#91b2db";
            renderWaterBodies(yOffset, mainContext, (this.waterMult - 1) * 250);

            renderGrid(xOffset, yOffset);

            mainContext.globalAlpha = 1;
            mainContext.strokeStyle = RendererUtils.outlineColor;
            if (TickProfiler.enabled) {
                const end = performance.now();
                TickProfiler.record("render terrain", end - stageStart);
                stageStart = end;
            }
            prepareGameObjects(delta);

            const renderOwnership = Boolean(Menu.getValue("renderOwnership"));
            const buildingOverlay = Boolean(Menu.getValue("buildingOverlay"));

            drawObjectLayer(delta, -1, renderOwnership, buildingOverlay);

            mainContext.globalAlpha = 1;
            mainContext.lineWidth = RendererUtils.outlineWidth;
            renderProjectiles(delta, 0);

            renderPlayers(delta, 0);
            renderAis(delta);
            drawObjectLayer(delta, 0, renderOwnership, buildingOverlay);

            renderProjectiles(delta, 1);
            drawObjectLayer(delta, 1, renderOwnership, buildingOverlay);
            renderPlayers(delta, 1);

            drawObjectLayer(delta, 2, renderOwnership, buildingOverlay);
            drawObjectLayer(delta, 3, renderOwnership, buildingOverlay);

            if (TickProfiler.enabled) {
                const end = performance.now();
                TickProfiler.record("render entities", end - stageStart);
                stageStart = end;
            }
            // Overlays run one by one: a throwing overlay only loses itself for that frame, not every later layer.
            this.overlay(renderBuildingHealth);
            this.overlay(renderPlacements, delta);
            renderMapBorders(mainContext);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = Menu.getValue("nightMode") ? this.NIGHT_OVERLAY_DARK : this.NIGHT_OVERLAY_LIGHT;
            mainContext.fillRect(0, 0, RenderingConfig.maxScreenWidth, RenderingConfig.maxScreenHeight);

            this.overlay(renderAutoPlayMovementLine);
            this.overlay(renderAutoPushVisuals);
            this.overlay(renderPathfindPath);

            this.overlay(renderNames);
            this.overlay(renderPlayerChats, delta);
            this.overlay(renderText, delta);
            this.overlay(renderOneTickLine, xOffset, yOffset);

            const replayPlayer = Client.mode === "replay" && Client.player;
            if (replayPlayer) {
                mainContext.fillStyle = "rgba(251, 0, 255, 0.15)";
                RendererUtils.drawCircle(
                    replayPlayer.real_position.x - xOffset,
                    replayPlayer.real_position.y - yOffset,
                    mainContext,
                    35,
                    true
                );
            }

            this.overlay(renderMinimap);
            if (TickProfiler.enabled) TickProfiler.record("render overlays", performance.now() - stageStart);
        } catch (err) {
            this.recoverRender(err);
        } finally {
            // First, so a throw below can never stop the frame loop.
            requestAnimationFrame(this.boundRenderGame);

            if (TickProfiler.enabled) TickProfiler.record("render frame", performance.now() - frameStart);

            if (isReplay && PacketReplayer.slowTime !== 0)
                PacketReplayer.slowTime = 0;

            if (isReplay && PacketReplayer.runForOneTick) {
                PacketReplayer.runForOneTick = false;
                PacketReplayer.isPaused = true;

                const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
                if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";
            }
        }
    }

    // Function reference plus numbers: no closure is allocated per frame.
    private static overlay(draw: (a: number, b: number) => void, a = 0, b = 0) {
        try {
            draw(a, b);
        } catch (err) {
            this.recoverRender(err);
        }
    }

    private static recoverRender(err: unknown) {
        this.renderErrorCount++;
        if (this.renderErrorCount === 1 || this.renderErrorCount % 120 === 0) {
            console.error(`[Falcon] renderGame error (x${this.renderErrorCount}):`, err);
        }
        // A throw can skip restore(): unwind leaked save()s (restore on an empty stack is a no-op) and put the
        // screen transform back; identity here left the whole game mis-scaled until the window was resized
        for (let i = 0; i < 32; i++) mainContext.restore();
        if (WindowResizer.screenTransform) mainContext.setTransform(WindowResizer.screenTransform);
        else mainContext.setTransform(1, 0, 0, 1, 0, 0);
        mainContext.globalAlpha = 1;
    }

    private static renderErrorCount = 0;
    private static initialized = false;
    private static readonly boundRenderGame = () => RendererSystem.renderGame();

    static async init() {
        if (this.initialized) return;
        this.initialized = true;
        try {
            WindowResizer.init();
            drawVolcanoImages();
            SpriteCache.renderIcons();
            this.lastUpdate = performance.now();
            this.lastUpdateFrames = this.lastUpdate;
            this.renderGame();
        } catch (error) {
            this.initialized = false;
            throw error;
        }
    }
}