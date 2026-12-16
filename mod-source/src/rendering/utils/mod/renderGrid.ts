import Menu from "../../../core/menu/Menu";
import CameraManager from "../../core/CameraManager";
import { mainContext } from "../../RendererSystem";
import RenderingConfig from "../../RenderingConfig";

export default function renderGrid(xOffset: number, yOffset: number) {
    if (!Menu.getValue("renderGrid")) return;
    if (!Number.isFinite(xOffset) || !Number.isFinite(yOffset)) return;

    const { maxScreenWidth: width, maxScreenHeight: height } = RenderingConfig;
    mainContext.lineWidth = 4;
    mainContext.strokeStyle = "#000";
    mainContext.globalAlpha = 0.06;
    mainContext.beginPath();

    if (Menu.getValue("staticGrid")) {
        const gridSpacing = RenderingConfig.baseScreenHeight / 18;
        const startX = Math.ceil(xOffset / gridSpacing) * gridSpacing - xOffset;
        const startY = Math.ceil(yOffset / gridSpacing) * gridSpacing - yOffset;

        for (let sx = startX; sx <= width; sx += gridSpacing) {
            mainContext.moveTo(sx, 0);
            mainContext.lineTo(sx, height);
        }

        for (let sy = startY; sy <= height; sy += gridSpacing) {
            mainContext.moveTo(0, sy);
            mainContext.lineTo(width, sy);
        }
    } else {
        const gridSize = height / 14;
        if (gridSize > 1) {
            let startX = (-CameraManager.camX) % gridSize;
            if (startX <= 0) startX += gridSize;
            for (let x = startX; x < width; x += gridSize) {
                mainContext.moveTo(x, 0);
                mainContext.lineTo(x, height);
            }

            let startY = (-CameraManager.camY) % gridSize;
            if (startY <= 0) startY += gridSize;
            for (let y = startY; y < height; y += gridSize) {
                mainContext.moveTo(0, y);
                mainContext.lineTo(width, y);
            }
        }
    }

    mainContext.stroke();
}