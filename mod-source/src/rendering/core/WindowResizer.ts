import Menu from "@menu/Menu";
import { gameCanvas, mainContext, pixelDensity } from "@rendering/RenderContext";
import RenderingConfig from "../RenderingConfig";

export default class WindowResizer {
    /** Bumped on every resize: setting the canvas size clears it, even to the same size, so a kept frame is gone. */
    static count = 0;

    static resize() {
        this.count++;
        // Back to the centred position from menu.css (undoes a drag). Hard-coding it here had drifted 25 px off-centre.
        Menu.menuElement.style.left = "";
        Menu.menuElement.style.top = "";

        const screenWidth = window.innerWidth;
        const screenHeight = window.innerHeight;

        gameCanvas.width = screenWidth * pixelDensity;
        gameCanvas.height = screenHeight * pixelDensity;
        gameCanvas.style.width = `${screenWidth}px`;
        gameCanvas.style.height = `${screenHeight}px`;

        const scaleFillNative =
            Math.max(screenWidth / RenderingConfig.maxScreenWidth, screenHeight / RenderingConfig.maxScreenHeight) * pixelDensity;

        const transformX = (gameCanvas.width - RenderingConfig.maxScreenWidth * scaleFillNative) / 2;
        const transformY = (gameCanvas.height - RenderingConfig.maxScreenHeight * scaleFillNative) / 2;

        mainContext.setTransform(scaleFillNative, 0, 0, scaleFillNative, transformX, transformY);
    }
    static init() {
        window.addEventListener("resize", () => this.resize());
        this.resize();
    }
}
