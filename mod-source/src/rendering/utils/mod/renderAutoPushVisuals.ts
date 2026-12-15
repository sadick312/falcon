import Client from "@core/Client";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CameraManager from "@rendering/core/CameraManager";
import { mainContext } from "@rendering/RendererSystem";
import RendererUtils from "@rendering/RendererUtils";

export default function renderAutoPushVisuals() {
    const player = Client.player;

    if (!player) return;
    if (!AutoPusher.autoPushing) return;

    const target = AutoPusher.visuals.target;
    if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return;
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    mainContext.fillStyle = "rgba(255, 255, 255, 1)";
    RendererUtils.drawCircle(target.x - xOffset, target.y - yOffset, mainContext, 4, true);
}