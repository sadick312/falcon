import { claimUpgrade } from "@core/events/upgradeChoices";
import SocketListener from "@core/socket/SocketListener";
import TickProfiler from "@core/utils/TickProfiler";
import Menu, { ChatLog } from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";

/** Outgoing packet filter: drops duplicate MOVE/AIM/upgrade packets and handles chat commands. */
export default class PacketManager {
    private moveDirection: number | null | undefined;
    private aimDirection?: number;

    reset() {
        this.moveDirection = this.aimDirection = undefined;
    }

    manage(type: string, data: any[]) {
        if (type === PacketMap.CLIENT_TO_SERVER.SEND_CHAT) {
            if (data[0] === "!plog" || data[0] === "!pl") {
                SocketListener.sendFplToDiscord(true);
                return false;
            }

            // !prof: first use starts timing every tick step and frame, second use prints the report
            if (data[0] === "!prof") {
                const report = TickProfiler.toggle();
                if (!report) {
                    Menu.addChatLog(new ChatLog("Profiler on. Type !prof again to see the result."));
                } else {
                    console.log(`[Falcon] ${report.join("\n")}`);
                    for (const line of report.slice(0, 8)) Menu.addChatLog(new ChatLog(line));
                }
                return false;
            }
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE) {
            return claimUpgrade(data[0]);
        } else if (type === PacketMap.CLIENT_TO_SERVER.MOVE) {
            if (this.moveDirection === data[0]) return false;
            this.moveDirection = data[0];
        } else if (type === PacketMap.CLIENT_TO_SERVER.RESET_MOVEMENT_DIR) {
            this.moveDirection = undefined;
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_AIM) {
            if (this.aimDirection === data[0]) return false;
            this.aimDirection = data[0];
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_HIT) {
            this.aimDirection = data[1];
        }

        return true;
    }
}
