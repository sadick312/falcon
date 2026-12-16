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

type VisiblePlayer = (typeof PlayerManager.players.visible.all)[number];

function renderKey(player: VisiblePlayer) {
    return `${player.weaponIndex},${player.buildIndex},${player.skinIndex},${player.tailIndex}`;
}

function canRender(player: VisiblePlayer) {
    // unknown hats/accessories are skipped inside RendererUtils, so only the held item can break render
    return player.buildIndex >= 0 ? !!items.list[player.buildIndex] : !!items.weapons[player.weaponIndex];
}

export default function renderPlayers(delta: number, layer: number) {
    const players = PlayerManager.players.visible.all;
    const mySID = Client.mySID;
    if (mySID !== lastSessionSid) {
        lastSessionSid = mySID;
        if (failedRenders.size > 0) failedRenders.clear();
    }
    mainContext.globalAlpha = 1;
    if (!players.length) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];
    const useInputDir = Client.mode === "normal" && !Menu.getValue("renderRealDir");
    const skinStep = .002 * delta;
    const hasFailedRenders = failedRenders.size > 0;

    for (let i = 0, len = players.length; i < len; i++) {
        const player = players[i];
        if (player.zIndex != layer) continue;
        player.animate(delta);
        player.skinRot = (player.skinRot + skinStep) % (Math.PI * 2);

        const screenX = player.render_position.x - xOffset;
        const screenY = player.render_position.y - yOffset;
        if (!isOnScreen(screenX, screenY, player.scale + 160)) continue;

        const previousFailure = hasFailedRenders ? failedRenders.get(player.sid) : undefined;
        const key = previousFailure === undefined ? undefined : renderKey(player);
        if (key !== undefined && key === previousFailure) continue;

        if (!canRender(player)) {
            failedRenders.set(player.sid, key ?? renderKey(player));
            console.error(`[Falcon] skipped drawing player ${player.sid}: unknown id (weapon ${player.weaponIndex}, build ${player.buildIndex}, skin ${player.skinIndex}, tail ${player.tailIndex})`);
            continue;
        }
        if (previousFailure !== undefined) failedRenders.delete(player.sid);

        mainContext.translate(screenX, screenY);

        const dir = useInputDir && mySID === player.sid
            ? Input.getAttackDir()
            : player.dir;
        mainContext.rotate(dir + player.dirPlus);

        try {
            player.render(mainContext);
        } catch (error) {
            const failedKey = key ?? renderKey(player);
            failedRenders.set(player.sid, failedKey);
            console.error(`[Falcon] failed to render player ${player.sid} (${failedKey}):`, error);
            mainContext.globalAlpha = 1;
        } finally {
            WindowResizer.resetTransform(mainContext);
        }
    }
}