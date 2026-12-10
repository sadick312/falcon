import items from "@constants/items";
import Client from "@core/Client";
import SocketListener from "@core/socket/SocketListener";
import TickProfiler from "@core/utils/TickProfiler";
import Menu, { ChatLog } from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";

const profanityList = [
    "cunt", "whore", "fuck", "shit", "faggot", "nigger", "mohmoh", "moh ",
    "nigga", "dick", "vagina", "minge", "cock", "rape", "cum", "sex",
    "tits", "penis", "clit", "pussy", "meatcurtain", "jizz", "prune",
    "douche", "wanker", "damn", "bitch", "dick", "fag", "bastard"
];

/** Outgoing packet filter: drops duplicate MOVE/AIM/upgrade packets and handles chat commands. */
export default class PacketManager {
    private data: Record<string, any> = {};
    private aimDirection: number = 0;

    manage(type: string, data: any[]) {
        if (type === PacketMap.CLIENT_TO_SERVER.SEND_CHAT) {
            let chatInput = data[0] as string;

            for (const profanity of profanityList) {
                if (chatInput.indexOf(profanity) > -1) {
                    const tmp = profanity[0] + String.fromCharCode(0) + profanity.slice(1);
                    const regex = new RegExp(profanity, "g");
                    chatInput = chatInput.replace(regex, tmp);
                }
            }

            if (chatInput.split("").filter(e => e !== " ").join("").includes("moh")) {
                const escapedProfanity = "moh".split("").map(char =>
                    char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
                ).join("\\s*");

                const regex = new RegExp(escapedProfanity, "gi");

                chatInput = chatInput.replace(regex, (match) => {
                    return match[0] + "\0" + match.slice(1);
                });
            }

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

            data[0] = chatInput;
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_UPGRADE) {
            if (Client.upgradesObtained.has(data[0])) return false;
            Client.upgradesObtained.add(data[0]);

            const id = data[0];
            if (id < 16) {
                const wpn = items.weapons[id];
                const currWpn = items.weapons[Client.weaponIndex];

                if (wpn && currWpn && currWpn.type === wpn.type) {
                    Client.weaponIndex = id;
                }
            }
        } else if (type === PacketMap.CLIENT_TO_SERVER.MOVE) {
            if (typeof this.data[type] == "undefined") this.data[type] = Infinity;

            if (this.data[type] !== data[0]) {
                this.data[type] = data[0];
            } else {
                return false;
            }
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_AIM) {
            if (typeof this.aimDirection == "undefined") this.aimDirection = Infinity;

            if (this.aimDirection !== data[0]) {
                this.aimDirection = data[0];
            } else {
                return false;
            }
        } else if (type === PacketMap.CLIENT_TO_SERVER.SEND_HIT) {
            if (typeof this.aimDirection == "undefined") this.aimDirection = Infinity;

            if (this.aimDirection !== data[1]) {
                this.aimDirection = data[1];
            }
        }

        return true;
    }
}
