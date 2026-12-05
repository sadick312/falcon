import Client from "@core/Client";
import PlayerManager from "@core/logic/players/PlayerManager";
import Menu from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import { mainContext } from "@rendering/RendererSystem";
import { Input } from "@ui/Hook";
import items from "@constants/items";

// sid -> ids that failed to draw; skip that player until its ids change (no retry every frame)
const failedRenders = new Map<number, string>();

function canRender(player: { weaponIndex: number, buildIndex: number, skinIndex: number, tailIndex: number }) {
    // unknown hats/accessories are skipped inside RendererUtils, so only the held item can break render
    return player.buildIndex >= 0 ? !!items.list[player.buildIndex] : !!items.weapons[player.weaponIndex];
}

export default function renderPlayers(delta: number, layer: number) {
    const players = PlayerManager.players.visible.all;
    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    mainContext.globalAlpha = 1;
    for (const player of players) {
        if (player.zIndex == layer) {
            player.animate(delta);
            player.skinRot += .002 * delta;

            const renderKey = `${player.weaponIndex},${player.buildIndex},${player.skinIndex},${player.tailIndex}`;
            if (failedRenders.get(player.sid) === renderKey) continue;

            if (!canRender(player)) {
                failedRenders.set(player.sid, renderKey);
                console.error(`[Falcon] skipped drawing player ${player.sid}: unknown id (weapon ${player.weaponIndex}, build ${player.buildIndex}, skin ${player.skinIndex}, tail ${player.tailIndex})`);
                continue;
            }

            mainContext.save();
            mainContext.translate(player.render_position.x - xOffset, player.render_position.y - yOffset);

            const dir = Client.mode === "normal" && Client.mySID === player.sid ? Menu.getValue("renderRealDir") ? player.dir : Input.getAttackDir() : player.dir;
            mainContext.rotate(dir + player.dirPlus);

            try {
                player.render(mainContext);
            } catch (error) {
                // a throw can leave inner save() calls open; skipping this player stops them piling up every frame
                failedRenders.set(player.sid, renderKey);
                console.error(`[Falcon] failed to render player ${player.sid} (${renderKey}):`, error);
            }

            mainContext.restore();
        }
    }
}