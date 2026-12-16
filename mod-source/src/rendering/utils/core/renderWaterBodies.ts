import ScriptConfig from "@utils/config/ScriptConfig";
import RendererUtils from "../../RendererUtils";
import RenderingConfig from "../../RenderingConfig";

export default function renderWaterBodies(yOffset: number, ctx: CanvasRenderingContext2D, padding: number) {
    const riverWidth = RendererUtils.riverWidth + padding;
    const riverY = (ScriptConfig.MAP_SIZE / 2) - yOffset - (riverWidth / 2);

    if (riverY < RenderingConfig.maxScreenHeight && riverY + riverWidth > 0) {
        ctx.fillRect(0, riverY, RenderingConfig.maxScreenWidth, riverWidth);
    }
}