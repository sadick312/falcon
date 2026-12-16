import items from "@constants/items";
import { PlacementTypes } from "@placing/utils/Placer";
import Client from "../../../core/Client";
import Menu from "../../../core/menu/Menu";
import CameraManager from "../../core/CameraManager";
import SpriteCache from "../../core/SpriteCache";
import WindowResizer from "../../core/WindowResizer";
import { mainContext } from "../../RendererSystem";
import RendererUtils, { isOnScreen } from "../../RendererUtils";

export default function renderPlacements(dt: number) {
    const markers = Client.markers;
    if (markers.length === 0) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    const shouldDraw = !!Menu.getValue("renderPlacements");
    let currentAlpha = -1;
    let lastType: number | undefined;
    let lastTrap = false;

    for (let i = 0, len = markers.length; i < len; i++) {
        const marker = markers[i];
        if (!marker || !marker.active) continue;

        marker.life -= dt;
        if (marker.life <= 0) {
            marker.active = false;
            continue;
        }

        if (!shouldDraw) continue;

        const item = items.list[marker.id];
        if (!item) continue;

        const screenX = marker.x - xOffset;
        const screenY = marker.y - yOffset;
        if (!isOnScreen(screenX, screenY, item.scale)) continue;

        if (currentAlpha < 0) mainContext.save();
        else WindowResizer.resetTransform(mainContext);

        mainContext.translate(screenX, screenY);
        mainContext.rotate(marker.dir);
        const type = marker.type;
        const alpha = type !== PlacementTypes.NORMAL ? 1 : marker.id === 15 ? .45 : .65;
        if (alpha !== currentAlpha) {
            mainContext.globalAlpha = alpha;
            currentAlpha = alpha;
        }

        if (type === PlacementTypes.NORMAL) {
            const sprite = SpriteCache.getItemSprite(item);
            mainContext.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
            continue;
        }

        const trap = marker.id == 15;
        if (type !== lastType || trap !== lastTrap) {
            lastType = type;
            lastTrap = trap;
            if (type === PlacementTypes.PREDICTIVE) {
                mainContext.strokeStyle = trap ? "rgba(251, 0, 255, .75)" : "rgba(255, 149, 0, 0.75)";
                mainContext.fillStyle = trap ? "rgba(251, 0, 255, .45)" : "rgba(255, 149, 0, .45)";
            } else if (type === PlacementTypes.PREPLACE) {
                mainContext.strokeStyle = trap ? "rgba(0, 255, 255, .75)" : "rgba(255, 0, 0, .75)";
                mainContext.fillStyle = trap ? "rgba(0, 255, 255, .45)" : "rgba(255, 0, 0, .45)";
            } else if (type === PlacementTypes.REPLACE) {
                mainContext.strokeStyle = trap ? "rgba(128, 255, 0, 0.75)" : "rgba(251, 255, 0, 0.75)";
                mainContext.fillStyle = trap ? "rgba(128, 255, 0, .45)" : "rgba(251, 255, 0, .45)";
            } else if (type === PlacementTypes.RESERVED) {
                mainContext.strokeStyle = "rgba(251, 255, 0, 0.75)";
                mainContext.fillStyle = "rgba(128, 255, 0, .45)";
            }
        }
        RendererUtils.drawCircle(0, 0, mainContext, item.scale);
    }

    if (currentAlpha >= 0) mainContext.restore();
}
