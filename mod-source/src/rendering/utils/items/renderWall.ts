import GameObject from "@constants/GameObject";
import { ListItem } from "@constants/items";
import RendererUtils from "@rendering/RendererUtils";

export default function renderWall(obj: GameObject | ListItem, ctx: CanvasRenderingContext2D, bodyColor: string, innerBodyColor: string, sides: number) {
    const scale = obj.scale;
    ctx.fillStyle = bodyColor;
    RendererUtils.drawPolygon(ctx, sides, 0, 0, scale * 1.1);

    ctx.fillStyle = innerBodyColor;
    RendererUtils.drawPolygon(ctx, sides, 0, 0, scale * 0.65, false, true);
}