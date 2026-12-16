import GameObject from "@constants/GameObject";
import items from "@constants/items";
import Client from "@core/Client";
import CombatController from "@core/mod/combat/core/CombatController";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import FakeSocket from "@core/socket/FakeSocket";
import RendererUtils from "@rendering/RendererUtils";

function getBreakerColor() {
    switch (CombatController.currentMode) {
        case "autobreak":
        case "autobreakspike":
            return "#0077ff";
        case "object breaking":
            return "#e10000";
        case "tankspam":
        case "autogrind":
            return "#00d700";
        case "pit object breaking":
            return "#ecec00";
    }
}

export default function renderObjectBreakerVisuals(gameObject: GameObject, mainContext: CanvasRenderingContext2D) {
    if (!gameObject.isBreaking) return;
    const color = getBreakerColor();
    if (!color || Client.socket instanceof FakeSocket) return;
    const player = Client.player;
    if (!player) return;

    const wpn = items.weapons[Client.weaponIndex];
    if (!wpn || !BreakerUtils.getObjectAttackDistance(player, gameObject, wpn.range)) return;

    mainContext.globalAlpha = 1;
    mainContext.strokeStyle = color;
    mainContext.lineWidth = 5.5;
    RendererUtils.drawCircle(0, 0, mainContext, gameObject.scale, false, true);
    if (gameObject.hideFromEnemy) mainContext.globalAlpha = .6;
    mainContext.strokeStyle = RendererUtils.outlineColor;
    if (RendererUtils.outlineWidth !== 5.5) mainContext.lineWidth = RendererUtils.outlineWidth;
}
