import { ais } from "@constants/Ai";
import CameraManager from "@rendering/core/CameraManager";
import WindowResizer from "@rendering/core/WindowResizer";
import { mainContext } from "@rendering/RendererSystem";
import { isOnScreen } from "@rendering/RendererUtils";
import renderAI from "@rendering/utils/core/renderAI";

export default function renderAis(dt: number) {
    mainContext.globalAlpha = 1;

    const entities = ais.all;
    const len = entities.length;
    if (!len) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    for (let i = 0; i < len; i++) {
        const ai = entities[i];

        if (!ai?.active || !ai.visible) continue;
        ai.animate(dt);

        const screenX = ai.render_position.x - xOffset;
        const screenY = ai.render_position.y - yOffset;
        if (!isOnScreen(screenX, screenY, ai.scale * 2)) continue;

        mainContext.translate(screenX, screenY);
        mainContext.rotate(ai.dir + ai.dirPlus - (Math.PI / 2));

        renderAI(ai, mainContext);
        WindowResizer.resetTransform(mainContext);
    }
}