import { claimUpgrade } from "@core/events/upgradeChoices";
import SocketListener from "@core/socket/SocketListener";
import TickProfiler from "@core/utils/TickProfiler";
import ComboTelemetry from "@core/utils/ComboTelemetry";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import Menu, { ChatLog } from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";

/** Outgoing packet filter: drops redundant MOVE/AIM/weapon-select/upgrade packets and handles chat commands. */
const TWO_PI = Math.PI * 2;
// Match the server's ~0.01 rad wire precision while filtering micro-jitter.
const AIM_DEADBAND_RAD = 0.015;
const MOVE_DEADBAND_RAD = 0.025;

function angleDiff(a: number, b: number): number {
    let diff = Math.abs(a - b);
    if (diff >= TWO_PI) diff %= TWO_PI;
    if (diff > Math.PI) diff = TWO_PI - diff;
    return diff;
}

export default class PacketManager {
    private moveDirection: number | null | undefined;
    private aimDirection?: number;
    private selectedWeapon?: number;
    private holdingItem = false;

    reset() {
        this.moveDirection = this.aimDirection = this.selectedWeapon = undefined;
        this.holdingItem = false;
    }

    manage(type: string, data: any[]) {
        // Ordered by hot-path frequency: AIM -> HIT -> SELECT_TO_BUILD -> MOVE -> rare control packets.
        if (type === PacketMap.CLIENT_TO_SERVER.SEND_AIM) {
            const next = data[0];
            if (!Number.isFinite(next)) return false;

            const previous = this.aimDirection;
            if (previous === next) return false;
            if (previous !== undefined && angleDiff(next, previous) < AIM_DEADBAND_RAD) return false;

            this.aimDirection = next;
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_HIT) {
            if (Number.isFinite(data[1])) this.aimDirection = data[1];
        } else if (type === PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD) {
            const id = data[0];
            if (data[1]) {
                if (!this.holdingItem && this.selectedWeapon === id) return false;
                this.selectedWeapon = id;
                this.holdingItem = false;
            } else {
                this.holdingItem = true;
            }
        } else if (type === PacketMap.CLIENT_TO_SERVER.MOVE) {
            const next = data[0];
            const previous = this.moveDirection;
            if (previous === next) return false;
            if (next !== null) {
                if (!Number.isFinite(next)) return false;
                if (typeof previous === "number" && angleDiff(next, previous) < MOVE_DEADBAND_RAD) return false;
            }
            this.moveDirection = next;
        } else if (type === PacketMap.CLIENT_TO_SERVER.RESET_MOVEMENT_DIR) {
            this.moveDirection = undefined;
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE) {
            if (!claimUpgrade(data[0])) return false;
            // Upgrading can change the server-side equipped weapon; force the next select through.
            this.selectedWeapon = undefined;
            this.holdingItem = false;
            return true;
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_CHAT) {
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
                    for (let i = 0, len = Math.min(report.length, 8); i < len; i++) {
                        Menu.addChatLog(new ChatLog(report[i]));
                    }
                }
                return false;
            }

            // !place: placement accept/reject counts since the last !place (sends nothing)
            if (data[0] === "!place") {
                const report = PlacementSystem.placementReport();
                console.log(`[Falcon] ${report}`);
                Menu.addChatLog(new ChatLog(report));
                return false;
            }

            // !combo: first use starts combo telemetry (listen only), second use prints the summary
            if (data[0] === "!combo") {
                const report = ComboTelemetry.toggle();
                if (!report) {
                    Menu.addChatLog(new ChatLog("Combo telemetry on. Type !combo again to see the result."));
                } else {
                    console.log(`[Falcon] ${report.join("\n")}`);
                    for (let i = 0, len = Math.min(report.length, 8); i < len; i++) {
                        Menu.addChatLog(new ChatLog(report[i]));
                    }
                }
                return false;
            }
        }

        return true;
    }
}
