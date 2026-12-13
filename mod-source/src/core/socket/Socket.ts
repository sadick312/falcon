import { deathText } from "@core/Client";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import CustomEncoder from "@core/socket/CustomEncoder";
import MooModdingTranslator from "@core/socket/MooModdingTranslator";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import SocketListener from "@core/socket/SocketListener";
import PacketBatcher from "@core/utils/PacketBatcher";
import PacketManager from "@core/utils/PacketManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import { decode } from "@msgpack/msgpack";
import PacketMap, { MOOMOO_CLIENT_TO_SERVER_MAP, MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import TaskScheduler from "@services/event-timer/TaskScheduler";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import { enterGameBtn } from "@ui/Hook";
import { gameUI, respawnPage } from "@ui/Loader";
import getElem from "@utils/dom/getElem";

type EventKey = keyof MOOMOO_SERVER_TO_CLIENT_MAP;
type EventCallback<K extends EventKey> = (...args: MOOMOO_SERVER_TO_CLIENT_MAP[K]) => void;

export type SendMsgSignature = <K extends keyof MOOMOO_CLIENT_TO_SERVER_MAP>(
    type: K,
    ...args: MOOMOO_CLIENT_TO_SERVER_MAP[K]
) => void;

const disconnectedPage = getElem("disconnected-page");
const disconnectedReason = getElem("disconnected-reason");
export const respawnMainCard = getElem("respawn-page-main-card");

// moomodding.io (MooMoo v1.8.2): plain msgpack both ways, no encryption, captcha or join ticket
export default class Socket extends WebSocket {
    private handlers: {
        [K in EventKey]?: EventCallback<K>
    } = {};

    private manager = new PacketManager();
    private life = 0;

    resetInputs() {
        this.life++;
        this.manager.reset();
    }

    private serverDisconnectReason = "";

    constructor(url: string) {
        super(url);

        this.binaryType = "arraybuffer";
        MooModdingTranslator.reset();

        this.onopen = (ev) => this.onOpen(ev);
        this.onmessage = (ev) => this.onMessage(ev);
        this.onclose = (ev) => this.onClose(ev);
    }

    private onClose(ev: CloseEvent) {
        SocketListener.unhook();

        respawnPage.style.display = "flex";
        disconnectedPage.style.display = "flex";
        respawnMainCard.style.display = "none";
        deathText.style.display = "none";
        gameUI.style.display = "none";

        // 4001 = "Invalid Connection" in moomodding's own client
        disconnectedReason.innerText = ev.reason || this.serverDisconnectReason ||
            (ev.code === 4001 ? "Invalid Connection" : "No reason provided");
        // nothing left to lose once disconnected: don't block the reload with "Are you sure?"
        window.onbeforeunload = null;
    }

    private onOpen(_ev: Event) {
        disconnectedPage.style.display = "none";
        respawnMainCard.style.display = "flex";
        PacketRecorder.init();
        PacketBatcher.init(this);
        enterGameBtn.classList.remove("disabled");
        console.log(`Connected to '${this.url}'`);

        if (!this.url.includes("localhost")) {
            window.onbeforeunload = () => {
                return "Are you sure?";
            };
        }
    }

    processPacket(type: any, data: any[]) {
        if (!Menu.getValue("artificialPing")) {
            this.dispatch(type, data);
            return;
        }

        const parsedAmt = parseInt(Menu.getValue("artificialPingAmt"));
        const artificialPingAmt = isNaN(parsedAmt) ? 20 : parsedAmt;

        TaskScheduler.setTimeout(() => {
            this.dispatch(type, data);
        }, artificialPingAmt / 2);
    }

    private onMessage(ev: MessageEvent) {
        const bytes = new Uint8Array(ev.data);

        let parsed: any[];
        try {
            parsed = decode(bytes) as any[];
        } catch (err) {
            console.error("[Falcon] Failed to decode packet:", err);
            return;
        }
        if (!Array.isArray(parsed) || typeof parsed[0] !== "string") return;

        const type: any = parsed[0];
        // v1.8.2 sends only [socketId]; nothing to set up
        if (type === "io-init") return;

        let data: any[] | null;
        try {
            data = MooModdingTranslator.translate(type, Array.isArray(parsed[1]) ? parsed[1] : []);
        } catch (err) {
            console.error(`[Falcon] Failed to translate packet "${type}":`, err);
            return;
        }
        if (data === null) return;

        // Kick/disconnect: ["B", [reason]]. moomodding's own client runs disconnect(reason) and closes.
        // Handled before batching: PacketBatcher.stop() in onClose drops buffered packets, and the reason with them.
        if (type === PacketMap.SERVER_TO_CLIENT.DISCONNECT) {
            this.serverDisconnectReason = String(data[0] ?? "");
            console.warn(`[Falcon] Server disconnected us: '${this.serverDisconnectReason}'`);
            this.close();
            return;
        }

        if (PacketBatcher.UI_PACKETS.has(type)) {
            this.processPacket(type, data);
            return;
        }

        if (type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
            PlayerUpdateEvent.lastReceive = performance.now();
        }

        if (type === PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION) {
            GameEventTracker.updateTracker(data[0], type);
        }

        PacketBatcher.add(type, data);
    }

    // per packet type: log the first error and every 100th, so one broken handler can't flood the console
    private handlerErrorCounts: Record<string, number> = {};

    // every handler call passes here (direct, batched, artificial-ping delayed, UI packets)
    private dispatch<K extends keyof MOOMOO_SERVER_TO_CLIENT_MAP>(
        type: K,
        data: unknown
    ) {
        const callback = this.handlers[type];
        if (callback) {
            const typedData = data as MOOMOO_SERVER_TO_CLIENT_MAP[K];
            // a throwing handler must not stop the packet pipeline; the packet is still recorded below for replay
            try {
                callback(...typedData);
            } catch (error) {
                const count = (this.handlerErrorCounts[type] ?? 0) + 1;
                this.handlerErrorCounts[type] = count;
                if (count === 1 || count % 100 === 0)
                    console.error(`[Falcon] packet "${String(type)}" handler threw (x${count}):`, error);
            }
        }

        SocketListener.logPacket(type, data as any[]);
    }

    on<K extends EventKey>(event: K, callback: EventCallback<K>) {
        (this.handlers as any)[event] = callback;
    }

    private DATA_BUFFER: any[] = [null, null, null];

    private populateBuffer(arg1?: any, arg2?: any, arg3?: any) {
        // always overwrite every slot: a skipped (undefined) arg must not keep the previous packet's value
        this.DATA_BUFFER.length = 3;
        this.DATA_BUFFER[0] = arg1;
        this.DATA_BUFFER[1] = arg2;
        this.DATA_BUFFER[2] = arg3;

        const len = arg3 !== undefined ? 3 : arg2 !== undefined ? 2 : arg1 !== undefined ? 1 : 0;
        this.DATA_BUFFER.length = len;
        return len;
    }

    private sendActualMsg(type: any) {
        this.send(CustomEncoder.encode(type, this.DATA_BUFFER));
        PacketTracker.add();
    }

    sendMsg: SendMsgSignature = (type: any, arg1?: any, arg2?: any, arg3?: any) => {
        this.populateBuffer(arg1, arg2, arg3);

        if (this.readyState !== WebSocket.OPEN) return;
        if (!this.manager.manage(type, this.DATA_BUFFER)) return;

        if (!Menu.getValue("artificialPing")) {
            this.sendActualMsg(type);
            return;
        }

        const parsedAmt = parseInt(Menu.getValue("artificialPingAmt"));
        const artificialPingAmt = isNaN(parsedAmt) ? 20 : parsedAmt;

        arg1 = this.DATA_BUFFER[0];
        arg2 = this.DATA_BUFFER[1];
        arg3 = this.DATA_BUFFER[2];

        const life = this.life;
        PacketTracker.queue();
        TaskScheduler.setTimeout(() => {
            PacketTracker.dequeue();
            if (life !== this.life && type !== PacketMap.CLIENT_TO_SERVER.PING_SOCKET) return;
            if (this.readyState !== WebSocket.OPEN) return;
            this.populateBuffer(arg1, arg2, arg3);
            this.sendActualMsg(type);
        }, artificialPingAmt / 2);
    }

}
