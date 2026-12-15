import Client from "@core/Client";
import PlayerManager from "@core/logic/players/PlayerManager";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import WindowResizer from "@rendering/core/WindowResizer";
import { mainContext } from "@rendering/RendererSystem";
import { isOnScreen } from "@rendering/RendererUtils";
import { Input } from "@ui/Hook";
import items from "@constants/items";

// sid -> ids that failed to draw; skip that player until its ids change (no retry every frame)
const failedRenders = new Map<number, string>();
let lastSessionSid = -1;

function canRender(player: { weaponIndex: number, buildIndex: number, skinIndex: number, tailIndex: number }) {
    // unknown hats/accessories are skipped inside RendererUtils, so only the held item can break render
    return player.buildIndex >= 0 ? !!items.list[player.buildIndex] : !!items.weapons[player.weaponIndex];
}

export default function renderPlayers(delta: number, layer: number) {
    const players = PlayerManager.players.visible.all;
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    const renderRealDir = Menu.getValue("renderRealDir");
    const useInputDir = Client.mode === "normal" && !renderRealDir;
    if (Client.mySID !== lastSessionSid) {
        lastSessionSid = Client.mySID;
        if (failedRenders.size > 0) failedRenders.clear();
    }
    const hasFailedRenders = failedRenders.size > 0;

    mainContext.globalAlpha = 1;
    for (let i = 0, len = players.length; i < len; i++) {
        const player = players[i];
        if (player.zIndex == layer) {
            player.animate(delta);
            player.skinRot += .002 * delta;

            const screenX = player.render_position.x - xOffset;
            const screenY = player.render_position.y - yOffset;
            if (!isOnScreen(screenX, screenY, player.scale + 160)) continue;

            let renderKey = "";
            let hadPriorFailure = false;
            if (hasFailedRenders) {
                const previousFailure = failedRenders.get(player.sid);

                if (previousFailure !== undefined) {
                    renderKey = `${player.weaponIndex},${player.buildIndex},${player.skinIndex},${player.tailIndex}`;
                    if (previousFailure === renderKey) continue;
                    hadPriorFailure = true;
                }
            }

            if (!canRender(player)) {
                renderKey = renderKey || `${player.weaponIndex},${player.buildIndex},${player.skinIndex},${player.tailIndex}`;
                failedRenders.set(player.sid, renderKey);
                console.error(`[Falcon] skipped drawing player ${player.sid}: unknown id (weapon ${player.weaponIndex}, build ${player.buildIndex}, skin ${player.skinIndex}, tail ${player.tailIndex})`);
                continue;
            }
            if (hadPriorFailure) failedRenders.delete(player.sid);

            mainContext.save();
            mainContext.translate(screenX, screenY);

            const dir = useInputDir && Client.mySID === player.sid
                ? Input.getAttackDir()
                : player.dir;
            mainContext.rotate(dir + player.dirPlus);

            let failed = false;
            try {
                player.render(mainContext);
            } catch (error) {
                failed = true;
                // a throw can leave inner save() calls open; skipping this player stops them piling up every frame
                renderKey = renderKey || `${player.weaponIndex},${player.buildIndex},${player.skinIndex},${player.tailIndex}`;
                failedRenders.set(player.sid, renderKey);
                console.error(`[Falcon] failed to render player ${player.sid} (${renderKey}):`, error);
            } finally {
                mainContext.restore();
                if (failed) {
                    WindowResizer.resetTransform(mainContext);
                    mainContext.globalAlpha = 1;
                }
            }
        }
    }
}