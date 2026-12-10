import Client, { pingDisplay } from "@core/Client";
import PacketReplayer, { pauseIcon } from "@core/PacketReplayer";
import PacketBatcher from "@core/utils/PacketBatcher";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import SpriteCache from "@rendering/core/SpriteCache";
import WindowResizer from "@rendering/core/WindowResizer";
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
import renderPathfindPath from "@rendering/utils/mod/renderPathfindPath";
import renderPlacements from "@rendering/utils/mod/renderPlacements";
import getElem from "@utils/dom/getElem";
import PerfProbe from "@services/perf/PerfProbe";

CanvasRenderingContext2D.prototype.roundRect = function (x: number, y: number, width: number, height: number, radius: number): CanvasRenderingContext2D {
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

export const gameCanvas = getElem<"canvas">("game-canvas");
export const mainContext = gameCanvas.getContext("2d")!;

export default class RendererSystem {
    static readonly nativePixelDensity = window.devicePixelRatio || 1;
    static pixelDensity = RendererSystem.nativePixelDensity;

    private static waterMult = 1;
    private static waterPlus = 0;

    private static lastUpdate = Date.now();
    private static lastSent = Date.now();

    static fps = 0;
    private static fpsCount = 0;
    private static lastUpdateFrames = 0;

    private static updateFPS() {
        this.fpsCount++;

        if (Date.now() - this.lastUpdateFrames >= 1e3) {
            this.fps = this.fpsCount;
            this.lastUpdateFrames = Date.now();
            this.fpsCount = 0;

            pingDisplay.innerText = `Ping: ${Client.pingTime} ms | FPS: ${this.fps} | BWin: ${PacketBatcher.effectiveBatchWindow.toFixed(1)} ms`;
        }
    }

    private static updateDirection(now: number) {
        if (!this.lastSent || now - this.lastSent >= 200) {
            this.lastSent = now;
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
        const perfStart = performance.now();
        const now = Date.now();
        let delta = Client.mode === "replay" && PacketReplayer.isPaused ? 0 : now - this.lastUpdate;

        if (Client.mode === "replay" && !PacketReplayer.runForOneTick)
            delta *= PacketReplayer.speeds[PacketReplayer.currentSpeedIndex];

        if (delta > 0 && PacketReplayer.slowTime !== 0) {
            delta = PacketReplayer.slowTime;
        }

        this.lastUpdate = now;

        try {
            if (Client.mode === "replay")
                PacketReplayer.update(delta);

            this.updateFPS();

            // Performance Mode toggled (menu click or config load): resize picks the new pixel density
            if ((Menu.getValue("performanceMode") ? 1 : this.nativePixelDensity) !== this.pixelDensity) WindowResizer.resize();

            const player = Client.player;
            if (player) this.updateDirection(now);

            CameraManager.lerpEntities(delta);
            const buf = CameraManager.getOffset();
            const xOffset = buf[0];
            const yOffset = buf[1];

            renderBackground(mainContext);
            this.updateWaterBodies(delta);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = "#dbc666";
            renderWaterBodies(xOffset, yOffset, mainContext, RendererUtils.riverPadding);

            mainContext.fillStyle = "#91b2db";
            renderWaterBodies(xOffset, yOffset, mainContext, (this.waterMult - 1) * 250);

            renderGrid(xOffset, yOffset);
            let perfSection = performance.now();
            PerfProbe.add("render 1 background/water/grid", perfSection - perfStart);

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
            PerfProbe.add("render 2 objects/players/ai/projectiles", performance.now() - perfSection);
            perfSection = performance.now();

            renderBuildingHealth();
            renderPlacements(delta);
            renderMapBorders(mainContext);

            mainContext.globalAlpha = 1;
            mainContext.fillStyle = `rgba(0, 0, 70, ${Menu.getValue("nightMode") ? .55 : .35})`;
            mainContext.fillRect(0, 0, RenderingConfig.maxScreenWidth, RenderingConfig.maxScreenHeight);
            PerfProbe.add("render 3 health/placements/borders/night", performance.now() - perfSection);
            perfSection = performance.now();

            renderAutoPlayMovementLine();
            renderAutoPushVisuals();
            renderPathfindPath();

            renderNames();
            renderPlayerChats(delta);
            renderText(delta);
            renderOneTickLine(xOffset, yOffset);
            PerfProbe.add("render 4 names/chats/text/lines", performance.now() - perfSection);
            perfSection = performance.now();

            if (Client.mode === "replay" && Client.player) {
                mainContext.save();
                mainContext.translate(Client.player.real_position.x - xOffset, Client.player.real_position.y - yOffset);
                mainContext.fillStyle = "rgba(251, 0, 255, 0.15)";
                RendererUtils.drawCircle(0, 0, mainContext, 35, true);
                mainContext.restore();
            }

            renderMinimap();
            PerfProbe.add("render 5 minimap", performance.now() - perfSection);
        } catch (err) {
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
        } finally {
            if (PacketReplayer.slowTime !== 0)
                PacketReplayer.slowTime = 0;

            if (PacketReplayer.runForOneTick) {
                PacketReplayer.runForOneTick = false;
                PacketReplayer.isPaused = true;

                const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
                if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";
            }

            PerfProbe.frame(perfStart, performance.now());
            requestAnimationFrame(this.boundRenderGame);
        }
    }

    private static renderErrorCount = 0;
    private static readonly boundRenderGame = () => RendererSystem.renderGame();

    static async init() {
        drawVolcanoImages();
        SpriteCache.renderIcons();
        WindowResizer.init();
        this.renderGame();
    }
}