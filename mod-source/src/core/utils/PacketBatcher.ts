import Client from "@core/Client";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import Socket from "@core/socket/Socket";
import { IncomingServerPackets } from "@root/utils/socket/PacketLogging";
import PacketMap, { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";
import PerfProbe from "@services/perf/PerfProbe";

export default class PacketBatcher {
    private static buffer: IncomingServerPackets[] = [];
    private static bufferCount = 0;
    private static updateBuffer: IncomingServerPackets[] = [];
    private static lastPacketCollected = performance.now();
    private static channel = new MessageChannel();

    private static isPolling = false;
    static readonly BATCH_WINDOW = .25;

    static effectiveBatchWindow = .25; // relative to updatePlayers
    static realBatchWindow = .25; // relative to the actual last packet received

    static UI_PACKETS = new Set([
        PacketMap.SERVER_TO_CLIENT.PING_RESPONSE, PacketMap.SERVER_TO_CLIENT.PING_MAP,
        PacketMap.SERVER_TO_CLIENT.UPDATE_MINIMAP, PacketMap.SERVER_TO_CLIENT.UPDATE_LEADERBOARD
    ]);

    private static watchdogTimer: number | null = null;
    private static readonly WATCHDOG_MARGIN = 35;
    private static socket: Socket;
    private static emptyPacketData = [[], [], []];

    static stop() {
        if (this.watchdogTimer !== null) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        for (let i = 0; i < this.bufferCount; i++) {
            this.buffer[i].data = null as any;
        }
        this.bufferCount = 0;
        this.updateBuffer.length = 0;
        this.isPolling = false;
    }

    static init(socket: Socket) {
        this.stop();
        this.socket = socket;
        this.channel.port1.onmessage = () => this.poll();
    }

    private static flush() {
        const now = performance.now();
        if (!this.socket) return;

        const count = this.bufferCount;
        let needFakeUpdate = true;
        if (count > 1) {
            // Move UPDATE_PLAYERS to the end without allocating a sort comparator
            const updateType = PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS;
            let writeIdx = 0;
            this.updateBuffer.length = 0;
            for (let i = 0; i < count; i++) {
                const pkt = this.buffer[i];
                if (pkt.type === updateType) {
                    this.updateBuffer.push(pkt);
                } else {
                    if (writeIdx !== i) this.buffer[writeIdx] = pkt;
                    writeIdx++;
                }
            }
            for (let i = 0, len = this.updateBuffer.length; i < len; i++) {
                this.buffer[writeIdx + i] = this.updateBuffer[i];
            }
            this.updateBuffer.length = 0;
        }
        this.realBatchWindow = now - this.lastPacketCollected;

        for (let i = 0; i < count; i++) {
            const packet = this.buffer[i];

            try {
                if (packet.type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
                    this.effectiveBatchWindow = now - PlayerUpdateEvent.lastReceive;
                    PlayerUpdateEvent.lastReceive = now;
                    needFakeUpdate = false;
                }

                const perfStart = performance.now();
                this.socket.processPacket(packet.type, packet.data);
                PerfProbe.handler(String(packet.type), performance.now() - perfStart);
            } catch (e) {
                console.error(`[Falcon] processing packet "${String(packet.type)}" threw:`, e);
            } finally {
                packet.data = null as any;
            }
        }

        this.bufferCount = 0;
        PerfProbe.add("batch flush (incl. tick)", performance.now() - now);
        if (!needFakeUpdate) {
            this.armWatchdog();
        } else {
            this.checkAndEmitFakeUpdate(now);
        }
    }

    private static armWatchdog() {
        if (this.watchdogTimer !== null) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }

        if (!Client.player) return;

        const interval = ScriptConfig.SERVER_UPDATE_SPEED + this.WATCHDOG_MARGIN;
        this.watchdogTimer = setTimeout(() => {
            this.checkAndEmitFakeUpdate(performance.now());
        }, interval);
    }

    private static checkAndEmitFakeUpdate(now: number) {
        if (!Client.player || !this.socket) return;
        // stop faking ticks after disconnect, otherwise the mod brain keeps running forever
        if (this.socket.readyState !== WebSocket.OPEN) return;

        const timeSinceLast = now - PlayerUpdateEvent.lastReceive;
        const threshold = ScriptConfig.SERVER_UPDATE_SPEED + this.WATCHDOG_MARGIN;

        if (timeSinceLast >= threshold) {
            PlayerUpdateEvent.lastReceive = now - this.WATCHDOG_MARGIN;

            try {
                this.socket.processPacket(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS, this.emptyPacketData);
            } catch (e) {
                console.error("[Falcon] watchdog fake UPDATE_PLAYERS threw:", e);
            }
        }

        this.armWatchdog();
    }

    static add<K extends keyof MOOMOO_SERVER_TO_CLIENT_MAP>(type: K, data: MOOMOO_SERVER_TO_CLIENT_MAP[K]) {
        const idx = this.bufferCount++;
        let slot = this.buffer[idx] as any;
        if (!slot) {
            slot = { type, data };
            this.buffer[idx] = slot;
        } else {
            slot.type = type;
            slot.data = data;
        }
        this.lastPacketCollected = performance.now();

        if (!this.isPolling) {
            this.isPolling = true;
            this.channel.port2.postMessage(null);
        }
    }

    private static poll() {
        const dt = performance.now() - this.lastPacketCollected;

        if (dt >= this.BATCH_WINDOW) {
            this.flush();
            this.isPolling = false;
        } else {
            this.channel.port2.postMessage(null);
        }
    }
}