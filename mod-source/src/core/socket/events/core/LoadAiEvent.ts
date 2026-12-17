import Ai, { ais } from "@constants/Ai";
import aiTypes from "@constants/aiTypes";
import Client from "@core/Client";
import PacketReplayer from "@core/PacketReplayer";
import MessageHandler from "@core/socket/events/utils/MessageHandler";
import { updateRenderPosition } from "@rendering/core/CameraManager";
import RendererUtils from "@rendering/RendererUtils";
import PacketMap from "@root/utils/socket/PacketMap";

type LoadAiPacket = typeof PacketMap.SERVER_TO_CLIENT.LOAD_AI;

export default class LoadAiEvent extends MessageHandler<LoadAiPacket> {
    run(data: number[], hidden: number[]) {
        if (!Array.isArray(data) || !Array.isArray(hidden)) return;
        for (let i = 0; i < hidden.length; i++) {
            const ai = ais.get(hidden[i]);
            if (!ai) continue;
            ai.visible = false;
        }

        const forceReplay = Client.mode === "replay" && PacketReplayer.slowTime !== 0;
        for (let i = 0; i + 7 < data.length; i += 8) {
            if (!Number.isSafeInteger(data[i]) ||
                !Number.isFinite(data[i + 2]) ||
                !Number.isFinite(data[i + 3]) ||
                !Number.isFinite(data[i + 4]) ||
                !Number.isFinite(data[i + 5])) continue;
            let ai = ais.get(data[i]);

            if (ai) {
                // Restore the last hidden frame before another packet can override forcePos.
                if (ai.renderPending) {
                    updateRenderPosition(ai, 0, false);
                    ai.renderPending = false;
                }
                ai.forcePos = forceReplay || !ai.visible;
                ai.last_render_position.x = ai.render_position.x;
                ai.last_render_position.y = ai.render_position.y;

                ai.still = ai.real_position.x == data[i + 2] && ai.real_position.y == data[i + 3];

                ai.real_position.x = data[i + 2];
                ai.real_position.y = data[i + 3];
                ai.d1 = ai.d2;
                ai.d2 = data[i + 4] / 100;

                ai.lastHealth = ai.health;
                ai.health = data[i + 5];
                ai.deltaTime = 0;

            } else {
                // dir arrives *100 (same as the update path below), the constructor wants radians
                if (!aiTypes[data[i + 1]]) continue;
                ai = new Ai(data[i + 2], data[i + 3], data[i + 4] / 100, data[i + 1]);
                ai.lastHealth = data[i + 5];
                ai.health = data[i + 5];

                if (!aiTypes[data[i + 1]].name)
                    ai.name = RendererUtils.cowNames[data[i + 6]];

                ai.forcePos = true;
                ai.sid = data[i];

                ais.add(ai);
            }

            ai.visible = true;
        }
    }
}
