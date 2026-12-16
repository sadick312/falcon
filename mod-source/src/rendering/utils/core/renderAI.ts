import Ai from "@constants/Ai";

const aiSprites: Record<number, HTMLImageElement> = {};

export default function renderAI(ai: Ai, ctx: CanvasRenderingContext2D) {
    const index = ai.index;
    let sprite = aiSprites[index];
    if (!sprite) {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onload = () => {
            image.isLoaded = true;
        };
        image.src = `../../img/animals/${ai.src}.png`;
        sprite = aiSprites[index] = image;
    }

    if (!sprite.isLoaded) return;
    const scale = ai.scale * 1.2 * (ai.spriteMlt || 1);
    ctx.drawImage(sprite, -scale, -scale, scale * 2, scale * 2);
}
