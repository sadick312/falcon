import Menu from "../../../core/menu/Menu";
import CameraManager from "../../core/CameraManager";
import { mainContext } from "../../RendererSystem";
import RenderingConfig from "../../RenderingConfig";

export default function renderGrid(xOffset: number, yOffset: number) {
    if (!Menu.getValue("renderGrid")) return;
    if (!Number.isFinite(xOffset) || !Number.isFinite(yOffset)) return;

    mainContext.save();

    mainContext.lineWidth = 4;
    mainContext.strokeStyle = "#000";
    mainContext.globalAlpha = 0.06;
    mainContext.beginPath();

    if (Menu.getValue("staticGrid")) {
        const gridSpacing = RenderingConfig.baseScreenHeight / 18;
        const startX = Math.ceil(xOffset / gridSpacing) * gridSpacing;
        const startY = Math.ceil(yOffset / gridSpacing) * gridSpacing;

        for (let sx = startX - xOffset; sx <= RenderingConfig.maxScreenWidth; sx += gridSpacing) {
            mainContext.moveTo(sx, 0);
            mainContext.lineTo(sx, RenderingConfig.maxScreenHeight);
        }

        for (let sy = startY - yOffset; sy <= RenderingConfig.maxScreenHeight; sy += gridSpacing) {
            mainContext.moveTo(0, sy);
            mainContext.lineTo(RenderingConfig.maxScreenWidth, sy);
        }
    } else {
        const gridSize = RenderingConfig.maxScreenHeight / 14;
        if (gridSize > 1) {
            let startX = (-CameraManager.camX) % gridSize;
            if (startX <= 0) startX += gridSize;
            for (let x = startX; x < RenderingConfig.maxScreenWidth; x += gridSize) {
                mainContext.moveTo(x, 0);
                mainContext.lineTo(x, RenderingConfig.maxScreenHeight);
            }

            let startY = (-CameraManager.camY) % gridSize;
            if (startY <= 0) startY += gridSize;
            for (let y = startY; y < RenderingConfig.maxScreenHeight; y += gridSize) {
                mainContext.moveTo(0, y);
                mainContext.lineTo(RenderingConfig.maxScreenWidth, y);
            }
        }
    }

    mainContext.stroke();
    mainContext.restore();
}