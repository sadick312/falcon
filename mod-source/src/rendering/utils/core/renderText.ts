import TextManager from "../../../core/logic/TextManager";
import CameraManager from "../../core/CameraManager";
import { mainContext } from "../../RendererSystem";
import { isOnScreen } from "../../RendererUtils";

export default function renderText(delta: number) {
    const texts = TextManager.texts;
    if (texts.size === 0) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    mainContext.lineJoin = "round";
    mainContext.textAlign = "center";

    let activeFont = "";
    let activeFill = "";
    let activeAlpha = -1;

    for (const text of texts.values()) {
        text.update(delta);

        if (text.life <= 0) {
            texts.delete(text.id);
            continue;
        }

        const screenX = text.x - xOffset;
        const screenY = text.y - yOffset;
        if (!isOnScreen(screenX, screenY, 120)) continue;

        const alpha = text.alpha;
        if (alpha !== activeAlpha) {
            activeAlpha = alpha;
            mainContext.globalAlpha = alpha;
        }

        const font = text.getFont();
        if (font !== activeFont) {
            activeFont = font;
            mainContext.font = font;
        }

        const color = text.getColor();
        if (color !== activeFill) {
            activeFill = color;
            mainContext.fillStyle = color;
        }

        mainContext.fillText(text.getLabel(), screenX, screenY);
    }

    if (activeAlpha !== 1) mainContext.globalAlpha = 1;
}