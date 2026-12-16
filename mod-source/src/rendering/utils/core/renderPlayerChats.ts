import PlayerManager from "@core/logic/players/PlayerManager";
import CameraManager from "@rendering/core/CameraManager";
import { mainContext } from "@rendering/RendererSystem";
import { isOnScreen } from "@rendering/RendererUtils";

export default function renderPlayerChats(delta: number) {
    const players = PlayerManager.players.visible.all;
    if (!players.length) return;

    const buf = CameraManager.getOffset();
    const xOffset = buf[0];
    const yOffset = buf[1];

    let configured = false;

    for (let i = 0, len = players.length; i < len; i++) {
        const player = players[i];
        const msgs = player.chatMessages;
        if (msgs.length === 0) continue;

        const screenX = player.render_position.x - xOffset;
        const screenY = player.render_position.y - yOffset;
        const visible = isOnScreen(screenX, screenY, 220);
        const baseY = screenY - 115;

        if (visible && !configured) {
            configured = true;
            mainContext.font = "28px Hammersmith One";
            mainContext.lineJoin = "round";
            mainContext.textAlign = "center";
            mainContext.textBaseline = "middle";
        }

        let write = 0;
        for (let read = 0; read < msgs.length; read++) {
            const chatMessage = msgs[read];

            if (chatMessage) {
                chatMessage.update(delta, write);
                if (visible) chatMessage.render(screenX, baseY, mainContext);
                if (chatMessage.life <= 0) continue;
            }

            if (write !== read) msgs[write] = chatMessage;
            write++;
        }
        if (write !== msgs.length) msgs.length = write;
    }
}