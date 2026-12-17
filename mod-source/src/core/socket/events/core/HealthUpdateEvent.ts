import Player from "@constants/Player";
import { accessoryMap, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerManager from "@core/logic/players/PlayerManager";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import ModManager from "@core/ModManager";
import ComboTelemetry from "@core/utils/ComboTelemetry";
import MessageHandler from "@core/socket/events/utils/MessageHandler";
import Menu, { ChatLog } from "@menu/Menu";
import drawChatLog from "@menu/utils/drawChatLog";
import PacketMap from "@root/utils/socket/PacketMap";

type HealthUpdatePacket = typeof PacketMap.SERVER_TO_CLIENT.UPDATE_HEALTH;

export default class HealthUpdateEvent extends MessageHandler<HealthUpdatePacket> {
    private onHeal(player: Player) {
        if (player.hitTime) {
            // serverTick: a lag watchdog tick between hit and heal must not hide a shame-raising heal.
            const timeSinceHit = ModManager.serverTick - player.hitTime;
            player.hitTime = 0;

            if (timeSinceHit <= 1) {
                player.shameCount++;
                if (player.shameCount > 7) player.shameCount = 0;
            } else {
                player.shameCount = Math.max(0, player.shameCount - 2);
            }
        }
    }

    private onDamage(player: Player, sid: number, delta: number) {

        // The server sums hat and accessory regen into one change: Bull -5, plus Angel Wings +3 (-2) or Apple Basket +1 (-4)
        if (player.skinIndex === STORE_HAT_MAP.BULL_HELMET && delta === -5 + (accessoryMap.get(player.tailIndex)?.healthRegen ?? 0)) {
            player.bullTick = ModManager.serverTick - 1;
            if (sid === Client.mySID) HatSystem.resetBullCredit();
        }

        const d = Math.abs(delta);
        player.hitTime = ModManager.serverTick;
        player.damages.push(d);
    }

    run(sid: number, health: number) {
        const player = PlayerManager.get(sid);
        if (!player || !Number.isFinite(health) || health === player.health) return;

        const wasAlive = player.health > 0;
        const delta = health - player.health;

        if (delta > 0) this.onHeal(player);
        else {
            this.onDamage(player, sid, delta);
            if (ComboTelemetry.enabled) ComboTelemetry.onDamage(sid, -delta, health);
        }

        player.health = health;
        if (wasAlive && health <= 0 && !Client.isFriendly(sid)) {
            Menu.addChatLog(new ChatLog(`${player.name} {${player.sid}} has died (${player.damages.join(",")})`, "death"));
            if (Menu.selectedTab === 5) drawChatLog();
        }
    }
}