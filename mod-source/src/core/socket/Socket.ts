import { deathText } from "@core/Client";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import CustomEncoder from "@core/socket/CustomEncoder";
import MooModdingTranslator from "@core/socket/MooModdingTranslator";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import SocketListener from "@core/socket/SocketListener";
import { MooMooProtocol } from "@core/utils/CaptchaManager";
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

export type MixKeyFunc = (key: Uint8Array, offset: number) => Uint8Array;

export default class Socket extends WebSocket {
    private handlers: {
        [K in EventKey]?: EventCallback<K>
    } = {};

    private manager = new PacketManager();
    private socketProtocol?: MooMooProtocol;

    // only a local dev server; moomodding.io is public but uses plain packets (see sendActualMsg)
    isPrivateServer = false;

    constructor(url: string, socketProtocol?: MooMooProtocol) {
        super(url);

        this.socketProtocol = socketProtocol;
        this.binaryType = "arraybuffer";
        this.isPrivateServer = url.includes("localhost");
        MooModdingTranslator.reset();

        this.onopen = (ev) => this.onOpen(ev);
        this.onmessage = (ev) => this.onMessage(ev);
        this.onclose = (ev) => this.onClose(ev);
    }

    private onClose(ev: CloseEvent) {
        PacketBatcher.stop();
        PacketRecorder.destroy();
        SocketListener.unhook();

        respawnPage.style.display = "flex";
        disconnectedPage.style.display = "flex";
        respawnMainCard.style.display = "none";
        deathText.style.display = "none";
        gameUI.style.display = "none";

        disconnectedReason.innerText = ev.reason || "No reason provided";
        // nothing left to lose once disconnected: don't block the reload with "Are you sure?"
        window.onbeforeunload = null;
    }

    private onOpen(_ev: Event) {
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
        if (this.manager.tables) this.manager.maskIncoming(bytes);

        let parsed: any[];
        try {
            parsed = decode(bytes) as any[];
        } catch (err) {
            console.error("[Falcon] Failed to decode packet:", err);
            return;
        }
        if (!Array.isArray(parsed) || typeof parsed[0] !== "string") return;

        if (parsed[0] === "io-init") {
            // v1.8.2 sends only [socketId]; there is no seed/salt to set up.
            if (this.socketProtocol) {
                const [id, seed, salt] = parsed[1] as MOOMOO_SERVER_TO_CLIENT_MAP["io-init"];
                this.manager.init(id, seed, salt, this.socketProtocol);
            }
            return;
        }

        const translated = MooModdingTranslator.translate(parsed[0], Array.isArray(parsed[1]) ? parsed[1] : []);
        if (translated === null) return;
        parsed[1] = translated;

        if (this.manager.tables && typeof parsed[0] === "number") {
            parsed[0] = this.manager.tables.s2c.decrypt[parsed[0]];
            if (parsed[0] === undefined) return;
        }

        if (PacketBatcher.UI_PACKETS.has(parsed[0])) {
            this.processPacket(parsed[0], parsed[1]);
            return;
        }

        if (parsed[0] === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
            PlayerUpdateEvent.lastReceive = performance.now();
        }

        if (GameEventTracker.TRACKABLE_PACKETS.has(parsed[0])) {
            const data = parsed[1];
            const sid = parsed[0] === PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE ? data[7] : data[0];
            GameEventTracker.updateTracker(sid, parsed[0]);
        }

        PacketBatcher.add(parsed[0], parsed[1]);
    }

    private dispatch<K extends keyof MOOMOO_SERVER_TO_CLIENT_MAP>(
        type: K,
        data: unknown
    ) {
        const callback = this.handlers[type];
        if (callback) {
            const typedData = data as MOOMOO_SERVER_TO_CLIENT_MAP[K];
            callback(...typedData);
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
        // moomodding.io (v1.8.2) has no encryption tables: send plain msgpack
        if (this.isPrivateServer || !this.manager.tables) {
            const binary = CustomEncoder.encode(type, type, this.DATA_BUFFER);
            this.send(binary);
            PacketTracker.add();
            return;
        }

        this.sendEncrypted(type, this.DATA_BUFFER);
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

        TaskScheduler.setTimeout(() => {
            if (this.readyState !== WebSocket.OPEN) return;
            this.populateBuffer(arg1, arg2, arg3);
            this.sendActualMsg(type);
        }, artificialPingAmt / 2);
    }

    private binaryPacketBuffer = new Uint8Array(1024);

    private sendEncrypted(type: any, data: any[]) {
        const encryptPacketId = this.manager.tables?.c2s.encrypt[type];
        if (encryptPacketId === undefined) return;

        const currentSequence = ++this.manager.sequence;
        const packetData = CustomEncoder.encode(type, encryptPacketId, data, currentSequence);
        const binaryLength = PacketManager.PACKET_PADDING + packetData.length;
        if (binaryLength > this.binaryPacketBuffer.length) {
            this.binaryPacketBuffer = new Uint8Array(binaryLength);
        }
        const bufferSlice = this.binaryPacketBuffer.subarray(0, binaryLength);
        const signatureBuff = this.manager.getPacketSignature(packetData as any);

        const signature = signatureBuff[0];
        const signatureUint = signatureBuff[1];

        bufferSlice.set(signature, 0);
        bufferSlice.set(packetData, PacketManager.PACKET_PADDING);
        this.manager.maskOutcoming(bufferSlice, signatureUint);

        this.send(bufferSlice);
        PacketTracker.add();
    }
}