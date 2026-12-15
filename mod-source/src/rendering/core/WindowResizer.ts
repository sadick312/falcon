import Menu from "@menu/Menu";
import RendererSystem, { gameCanvas, mainContext } from "../RendererSystem";
import RenderingConfig from "../RenderingConfig";

export default class WindowResizer {
    static zoomDirty = false;

    static resize() {
        Menu.menuElement.style.left = "calc(50% - 450px)";
        Menu.menuElement.style.top = "calc(50% - 300px)";

        const screenWidth = window.innerWidth;
        const screenHeight = window.innerHeight;

        // Performance Mode: draw at 1 canvas pixel per CSS pixel (fewer pixels on high-DPI screens, softer image)
        RendererSystem.pixelDensity = Menu.getValue("performanceMode") ? 1 : RendererSystem.nativePixelDensity;
        const width = Math.floor(screenWidth * RendererSystem.pixelDensity);
        const height = Math.floor(screenHeight * RendererSystem.pixelDensity);
        if (gameCanvas.width !== width) gameCanvas.width = width;
        if (gameCanvas.height !== height) gameCanvas.height = height;
        gameCanvas.style.width = `${screenWidth}px`;
        gameCanvas.style.height = `${screenHeight}px`;

        const scaleFillNative = Math.max(
            screenWidth / RenderingConfig.maxScreenWidth,
            screenHeight / RenderingConfig.maxScreenHeight
        ) * RendererSystem.pixelDensity;

        const transformX = (gameCanvas.width - (RenderingConfig.maxScreenWidth * scaleFillNative)) / 2;
        const transformY = (gameCanvas.height - (RenderingConfig.maxScreenHeight * scaleFillNative)) / 2;

        mainContext.setTransform(
            scaleFillNative, 0,
            0, scaleFillNative,
            transformX, transformY
        );
        this.scale = scaleFillNative;
        this.tx = transformX;
        this.ty = transformY;
        this.screenTransform = mainContext.getTransform();
        this.zoomDirty = false;
    }

    /** Cached base screen transform components to reset transforms without ctx.save()/restore(). */
    static scale = 1;
    static tx = 0;
    static ty = 0;

    static resetTransform(ctx: CanvasRenderingContext2D = mainContext) {
        ctx.setTransform(this.scale, 0, 0, this.scale, this.tx, this.ty);
    }

    /** Screen scale transform every frame relies on (only set here, on resize). */
    static screenTransform: DOMMatrix | null = null;
    static init() {
        window.addEventListener("resize", () => this.resize());
        this.resize();
    }
}