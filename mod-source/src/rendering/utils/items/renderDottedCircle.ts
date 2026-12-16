import GameObject from "@constants/GameObject";
import { ListItem } from "@constants/items";
import randInt from "@utils/random/randInt";
import RendererUtils from "../../RendererUtils";

export default function renderDottedCircle(obj: GameObject | ListItem, ctx: CanvasRenderingContext2D, bodyColor: string, dotColor: string) {
    const scale = obj.scale;
    const chips = 4;
    const rotVal = Math.PI * 2 / chips;
    const minRange = scale / 2.5;
    const maxRange = scale / 1.7;

    ctx.fillStyle = bodyColor;
    RendererUtils.drawCircle(0, 0, ctx, scale);

    ctx.fillStyle = dotColor;

    for (let i = 0; i < chips; ++i) {
        const tmpRange = randInt(minRange, maxRange);

        RendererUtils.drawCircle(
            tmpRange * Math.cos(rotVal * i),
            tmpRange * Math.sin(rotVal * i),
            ctx,
            randInt(4, 5),
            true
        );
    }
}