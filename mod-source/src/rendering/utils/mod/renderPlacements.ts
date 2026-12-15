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
    let drewAny = false;
    let savedStyle = false;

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

        if (!savedStyle) {
            savedStyle = true;
            mainContext.save();
        } else if (drewAny) {
            WindowResizer.resetTransform(mainContext);
        }
        drewAny = true;

        mainContext.translate(screenX, screenY);
        mainContext.rotate(marker.dir);
        mainContext.globalAlpha = marker.type !== PlacementTypes.NORMAL ? 1 : marker.id === 15 ? .45 : .65;

        if (marker.type !== PlacementTypes.NORMAL) {
            if (marker.type === PlacementTypes.PREDICTIVE) {
                mainContext.strokeStyle = marker.id == 15 ? "rgba(251, 0, 255, .75)" : "rgba(255, 149, 0, 0.75)";
                mainContext.fillStyle = marker.id == 15 ? "rgba(251, 0, 255, .45)" : "rgba(255, 149, 0, .45)";
            } else if (marker.type === PlacementTypes.PREPLACE) {
                mainContext.strokeStyle = marker.id == 15 ? "rgba(0, 255, 255, .75)" : "rgba(255, 0, 0, .75)";
                mainContext.fillStyle = marker.id == 15 ? "rgba(0, 255, 255, .45)" : "rgba(255, 0, 0, .45)";
            } else if (marker.type === PlacementTypes.REPLACE) {
                mainContext.strokeStyle = marker.id == 15 ? "rgba(128, 255, 0, 0.75)" : "rgba(251, 255, 0, 0.75)";
                mainContext.fillStyle = marker.id == 15 ? "rgba(128, 255, 0, .45)" : "rgba(251, 255, 0, .45)";
            } else if (marker.type === PlacementTypes.RESERVED) {
                mainContext.strokeStyle = "rgba(251, 255, 0, 0.75)";
                mainContext.fillStyle = "rgba(128, 255, 0, .45)";
            }

            RendererUtils.drawCircle(0, 0, mainContext, item.scale);
        } else {
            const sprite = SpriteCache.getItemSprite(item);
            mainContext.drawImage(
                sprite,
                -sprite.width / 2,
                -sprite.height / 2
            );
        }
    }

    if (savedStyle) mainContext.restore();
}