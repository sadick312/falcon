import GameObject from "@constants/GameObject";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import { mainContext } from "@rendering/RendererSystem";
import RendererUtils from "@rendering/RendererUtils";
import withinDist from "@utils/geometry/withinDist";

const renderableGameObjects: GameObject[] = [];
const barX: number[] = [];
const barY: number[] = [];
const barW: number[] = [];
// 0 = none, 1 = own (#8ecc51), 2 = ally (#ffff00), 3 = enemy (#cc5151)
const barColorIdx: number[] = [];
const BAR_COLORS = ["", "#8ecc51", "#ffff00", "#cc5151"] as const;

export default function renderBuildingHealth() {
    if (!Menu.getValue("buildingHealthBar")) {
        if (renderableGameObjects.length > 0) renderableGameObjects.length = 0;
        return;
    }

    mainContext.globalAlpha = 1;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    const player = Client.player;
    if (!player) {
        if (renderableGameObjects.length > 0) renderableGameObjects.length = 0;
        return;
    }

    const alwaysShow = Menu.getValue("buildingHealthAlwaysShow");
    const healthBarWidth = RendererUtils.healthBarWidth * 1.25;
    const halfWidth = healthBarWidth / 2;
    const pad = RendererUtils.healthBarPad;
    const outerWidth = healthBarWidth + pad * 2;
    const innerHeight = 17 - pad * 2;
    const outlineColor = RendererUtils.darkOutlineColor;
    const position = player.render_position;
    const px = position.x;
    const py = position.y;
    const mySID = Client.mySID;

    ObjectManager.refreshRenderCandidates(
        renderableGameObjects,
        px - 400,
        py - 400,
        px + 400,
        py + 400
    );

    let count = 0;
    let lastOwner: GameObject["ownerSID"] | undefined;
    let lastColorIdx = 0;
    let colorMask = 0;

    for (let i = 0, len = renderableGameObjects.length; i < len; i++) {
        const gameObject = renderableGameObjects[i];

        if (!gameObject || !gameObject.active || !gameObject.hasHealth) continue;
        if (!alwaysShow && gameObject.health == gameObject.maxHealth) continue;
        if (!withinDist(gameObject, position, 400)) continue;

        const x = gameObject.x + gameObject.xWiggle - xOffset - halfWidth;
        const y = gameObject.y + gameObject.yWiggle - yOffset;
        const maxHealth = gameObject.maxHealth;
        const fillW = maxHealth > 0 && gameObject.health > 0
            ? healthBarWidth * Math.min(1, gameObject.health / maxHealth)
            : 0;

        let colorIdx = 0;
        if (fillW > 0) {
            const owner = gameObject.ownerSID;
            if (!lastColorIdx || owner !== lastOwner) {
                lastOwner = owner;
                lastColorIdx = mySID === owner
                    ? 1
                    : Client.isFriendly(owner ?? -1) ? 2 : 3;
            }
            colorIdx = lastColorIdx;
            colorMask |= 1 << colorIdx;
        }

        barX[count] = x;
        barY[count] = y;
        barW[count] = fillW;
        barColorIdx[count] = colorIdx;
        count++;
    }

    if (count === 0) return;

    // Pass 1: all outer dark frames batched into a single beginPath + fill.
    mainContext.fillStyle = outlineColor;
    mainContext.beginPath();
    for (let i = 0; i < count; i++) {
        mainContext.roundRect(barX[i] - pad, barY[i] - pad, outerWidth, 17, 8);
    }
    mainContext.fill();

    // Pass 2: inner health fills batched into at most 3 fill() calls (one per active color).
    for (let c = 1; c <= 3; c++) {
        if (!(colorMask & (1 << c))) continue;
        mainContext.fillStyle = BAR_COLORS[c];
        mainContext.beginPath();
        for (let i = 0; i < count; i++) {
            if (barColorIdx[i] !== c) continue;
            mainContext.roundRect(barX[i], barY[i], barW[i], innerHeight, 7);
        }
        mainContext.fill();
    }
}
