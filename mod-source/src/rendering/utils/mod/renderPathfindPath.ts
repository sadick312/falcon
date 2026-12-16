import AutoPusher from "@core/mod/combat/core/AutoPusher";
import Menu from "@menu/Menu";
import CameraManager from "../../core/CameraManager";
import { mainContext } from "../../RendererSystem";
import { isOnScreen } from "../../RendererUtils";

const TWO_PI = Math.PI * 2;

export default function renderPathfindPath() {
    if (!Menu.getValue("renderAutoPushingPathfindingLine")) return;

    const path = AutoPusher.currentPath;
    const enemy = AutoPusher.autoPushing && AutoPusher.targetEnemy;
    const showRing = enemy && !!Menu.getValue("multiTrapRingPush");
    if (path.length < 2 && !showRing) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    mainContext.save();

    if (path.length >= 2) {
        mainContext.strokeStyle = "cyan";
        mainContext.lineWidth = 4;
        mainContext.beginPath();
        mainContext.moveTo(path[0].x - xOffset, path[0].y - yOffset);

        for (let i = 1, len = path.length; i < len; i++) {
            const node = path[i];
            mainContext.lineTo(node.x - xOffset, node.y - yOffset);
        }

        mainContext.stroke();
    }

    if (showRing) {
        const ringTraps = AutoPusher.ringTraps;
        const chainTrap = AutoPusher.ringChainTrap;
        const enemyPos = enemy.real_position;
        const target = AutoPusher.visuals.target;

        mainContext.lineWidth = 2.5;
        mainContext.beginPath();
        let hasCyan = false;
        let chainX = 0;
        let chainY = 0;
        let chainR = 0;
        let hasChain = false;

        for (let i = 0, len = ringTraps.length; i < len; i++) {
            const trap = ringTraps[i];
            if (!trap.active || trap.isGhost) continue;
            const tx = trap.x - xOffset;
            const ty = trap.y - yOffset;
            if (!isOnScreen(tx, ty, trap.scale + 4)) continue;

            if (trap === chainTrap) {
                chainX = tx;
                chainY = ty;
                chainR = trap.scale;
                hasChain = true;
            } else {
                mainContext.moveTo(tx + trap.scale, ty);
                mainContext.arc(tx, ty, trap.scale, 0, TWO_PI);
                hasCyan = true;
            }
        }
        if (hasCyan) {
            mainContext.strokeStyle = "#22d3ee";
            mainContext.stroke();
        }

        if (hasChain) {
            mainContext.strokeStyle = "#f59e0b";
            mainContext.beginPath();
            mainContext.arc(chainX, chainY, chainR, 0, TWO_PI);
            mainContext.stroke();
        }

        if (!hasChain) {
            mainContext.strokeStyle = chainTrap ? "#f59e0b" : AutoPusher.ringHoldActive ? "#a855f7" : "#22d3ee";
        }
        mainContext.lineWidth = 2;
        mainContext.beginPath();
        mainContext.moveTo(enemyPos.x - xOffset, enemyPos.y - yOffset);
        mainContext.lineTo(target.x - xOffset, target.y - yOffset);
        mainContext.stroke();
    }

    mainContext.restore();
}