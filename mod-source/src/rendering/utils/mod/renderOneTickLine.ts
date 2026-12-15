import OneTicker from "@combat-modules/OneTicker";
import { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import { mainContext } from "@rendering/RendererSystem";
import { isOnScreen } from "@rendering/RendererUtils";
import getDirComp from "@utils/angle/getDirComp";

export default function renderOneTickLine(xOffset: number, yOffset: number) {
    const player = Client.player;
    const nearestEnemy = ModManager.enemyData.nearest;

    if (!Menu.getValue("dynamicOneTick")) return;
    if (!player || !nearestEnemy) return;
    if (player.health <= 0) return;
    const primaryId = player.weapons[0];
    const primaryVariant = player.weaponData.primaryVariant;
    const canPolearm = primaryId === WEAPON_ID_MAP.POLEARM && primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND;
    const canKatana = primaryId === WEAPON_ID_MAP.KATANA && primaryVariant >= WEAPON_VARIANT_MAP.RUBY;
    if (!canPolearm && !canKatana) return;

    const ex = nearestEnemy.real_position.x - xOffset;
    const ey = nearestEnemy.real_position.y - yOffset;
    if (!isOnScreen(ex, ey, OneTicker.MAX_DIST)) return;

    const dir = getDirComp(player.real_position, nearestEnemy.real_position);

    const prevCap = mainContext.lineCap;
    const prevWidth = mainContext.lineWidth;
    const prevStroke = mainContext.strokeStyle;

    mainContext.strokeStyle = AttackManager.oneTicker.tapMode ? "red" : "white";
    mainContext.lineWidth = 4.5;
    mainContext.lineCap = "round";
    mainContext.beginPath();
    mainContext.moveTo(ex + dir.x * OneTicker.MIN_DIST, ey + dir.y * OneTicker.MIN_DIST);
    mainContext.lineTo(ex + dir.x * OneTicker.MAX_DIST, ey + dir.y * OneTicker.MAX_DIST);
    mainContext.stroke();

    mainContext.lineCap = prevCap;
    mainContext.lineWidth = prevWidth;
    mainContext.strokeStyle = prevStroke;
}