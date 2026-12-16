import { ais } from "@constants/Ai";
import Client from "@core/Client";
import PlayerManager from "@core/logic/players/PlayerManager";
import Menu from "@menu/Menu";
import RenderingConfig from "@rendering/RenderingConfig";
import lerpAngle from "@utils/angle/lerpAngle";
import ScriptConfig from "@utils/config/ScriptConfig";
import lerp from "@utils/math/lerp";

export default class CameraManager {
    static camX = ScriptConfig.MAP_SIZE / 2;
    static camY = ScriptConfig.MAP_SIZE / 2;

    private static offsetBuf = [0, 0];

    static getOffset() {
        const buf = this.offsetBuf;
        buf[0] = this.camX - RenderingConfig.maxScreenWidth / 2;
        buf[1] = this.camY - RenderingConfig.maxScreenHeight / 2;
        return buf;
    }

    static lerpEntities(delta: number) {
        if (!Number.isFinite(delta) || delta < 0) delta = 0;
        const players = PlayerManager.players.visible.all;
        const animals = ais.all;
        const playersLen = players.length;
        const totalLen = playersLen + animals.length;
        const player = Client.player;
        const clampRemote = playersLen > 0 && Menu.getValue("clampRemoteMotion");

        for (let i = 0; i < totalLen; i++) {
            const entity = i < playersLen
                ? players[i]
                : animals[i - playersLen];

            if (entity.forcePos) {
                entity.render_position.x = entity.real_position.x;
                entity.render_position.y = entity.real_position.y;
                entity.dir = entity.d2;
            } else {
                entity.deltaTime += delta;
                let t = Math.min(entity.still ? 1 : 1.7, entity.deltaTime / 170);
                if (clampRemote && i < playersLen && entity !== player && t > 1) t = 1;

                entity.render_position.x = lerp(entity.last_render_position.x, entity.real_position.x, t);
                entity.render_position.y = lerp(entity.last_render_position.y, entity.real_position.y, t);
                entity.dir = lerpAngle(entity.d1, entity.d2, t);
            }
        }

        if (!player) return;
        const { x, y } = player.render_position;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const dx = x - this.camX;
        const dy = y - this.camY;

        if (dx * dx + dy * dy > 0.0025) {
            const step = Math.min(0.01 * delta, 1);
            this.camX += dx * step;
            this.camY += dy * step;
        } else {
            this.camX = x;
            this.camY = y;
        }
    }
}