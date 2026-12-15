import Client from "@core/Client";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import Socket from "@core/socket/Socket";
import { IncomingServerPackets } from "@root/utils/socket/PacketLogging";
import PacketMap, { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";

export default class PacketBatcher {
    private static buffer: IncomingServerPackets[] = [];
    private static bufferCount = 0;
    private static updateCount = 0;
    private static lastPacketCollected = performance.now();
    private static firstPacketCollected = 0;
    private static channel = new MessageChannel();
    private static generation = 0;

    private static isPolling = false;
    static readonly BATCH_WINDOW = .05;
    private static readonly MAX_BATCH_AGE_MS = .5;

    static effectiveBatchWindow = .05; // relative to updatePlayers
    static realBatchWindow = .05; // relative to the actual last packet received

    static UI_PACKETS = new Set([
        PacketMap.SERVER_TO_CLIENT.PING_RESPONSE, PacketMap.SERVER_TO_CLIENT.PING_MAP,
        PacketMap.SERVER_TO_CLIENT.UPDATE_MINIMAP, PacketMap.SERVER_TO_CLIENT.UPDATE_LEADERBOARD
    ]);

    private static watchdogTimer: number | null = null;
    private static readonly WATCHDOG_MARGIN = 35;
    private static socket: Socket | null = null;
    private static emptyPacketData = [[], [], []];

    static stop() {
        this.generation++;
        this.channel.port1.onmessage = null;
        if (this.watchdogTimer !== null) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        for (let i = 0; i < this.bufferCount; i++) {
            this.buffer[i].data = null as any;
        }
        this.bufferCount = 0;
        this.updateCount = 0;
        this.isPolling = false;
        this.socket = null;
    }

    static init(socket: Socket) {
        this.stop();
        this.socket = socket;
        this.channel.port1.onmessage = event => {
            if (event.data === this.generation) this.poll();
        };
    }

    private static flush() {
        const now = performance.now();
        if (!this.socket) return;

        const count = this.bufferCount;
        const updateType = PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS;
        const updateCount = this.updateCount;

        if (updateCount === 1 && updateCount < count) {
            const buffer = this.buffer;
            const split = count - updateCount;
            let end = count;

            // Leave the correctly ordered update suffix untouched.
            while (end > split && buffer[end - 1].type === updateType) {
                end--;
            }

            if (end > split) {
                let first = 0;

                // Leave the correctly ordered ordinary-packet prefix untouched.
                while (first < end && buffer[first].type !== updateType) {
                    first++;
                }

                // updateCount === 1, so exactly one update sits outside the ordered suffix: move it to the end.
                const update = buffer[first];

                for (let i = first + 1; i < end; i++) {
                    buffer[i - 1] = buffer[i];
                }

                buffer[end - 1] = update;
            }
        }
        this.realBatchWindow = now - this.lastPacketCollected;

        const socket = this.socket;
        for (let i = 0; i < count; i++) {
            if (this.socket !== socket) return;
            const packet = this.buffer[i];

            try {
                if (packet.type === updateType) {
                    this.effectiveBatchWindow = now - PlayerUpdateEvent.lastReceive;
                    PlayerUpdateEvent.lastReceive = now;
                }

                socket.processPacket(packet.type, packet.data);
            } catch (e) {
                console.error(`[Falcon] processing packet "${String(packet.type)}" threw:`, e);
            } finally {
                packet.data = null as any;
            }
        }

        if (this.socket !== socket) return;

        const remaining = this.bufferCount - count;
        if (remaining > 0) {
            for (let i = 0; i < remaining; i++) {
                const dst = this.buffer[i];
                const src = this.buffer[count + i];
                this.buffer[i] = src;
                this.buffer[count + i] = dst;
            }
            this.bufferCount = remaining;
            this.updateCount = Math.max(0, this.updateCount - updateCount);
        } else {
            this.bufferCount = 0;
            this.updateCount = 0;
        }
        if (updateCount) {
            this.armWatchdog();
        } else {
            this.checkAndEmitFakeUpdate(now);
        }
    }

    private static readonly onWatchdog = () => {
        this.watchdogTimer = null;
        this.checkAndEmitFakeUpdate(performance.now());
    };

    private static armWatchdog() {
        if (this.watchdogTimer !== null) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }

        if (!Client.player || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;

        const deadline = PlayerUpdateEvent.lastReceive + ScriptConfig.SERVER_UPDATE_SPEED + this.WATCHDOG_MARGIN;
        const interval = Math.max(1, Math.ceil(deadline - performance.now()));
        this.watchdogTimer = setTimeout(this.onWatchdog, interval);
    }

    private static checkAndEmitFakeUpdate(now: number) {
        if (!Client.player || !this.socket) return;
        // stop faking ticks after disconnect, otherwise the mod brain keeps running forever
        if (this.socket.readyState !== WebSocket.OPEN) return;
        // Never emit a synthetic tick when a real UPDATE_PLAYERS is already buffered.
        if (this.updateCount > 0) return;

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
        if (!this.socket) return;
        const now = performance.now();
        if (this.bufferCount === 0) this.firstPacketCollected = now;
        this.lastPacketCollected = now;
        if (type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) this.updateCount++;
        const idx = this.bufferCount++;
        let slot = this.buffer[idx] as any;
        if (!slot) {
            slot = { type, data };
            this.buffer[idx] = slot;
        } else {
            slot.type = type;
            slot.data = data;
        }

        if (!this.isPolling) {
            this.isPolling = true;
            this.channel.port2.postMessage(this.generation);
        }
    }

    private static poll() {
        if (!this.isPolling) return;
        if (!this.bufferCount) {
            this.isPolling = false;
            return;
        }
        const now = performance.now();
        const dt = now - this.lastPacketCollected;
        const batchAge = now - this.firstPacketCollected;

        if (dt >= this.BATCH_WINDOW || batchAge >= this.MAX_BATCH_AGE_MS) {
            // Clear before flush so packets added synchronously during flush still schedule a next poll.
            this.isPolling = false;
            this.flush();
        } else {
            this.channel.port2.postMessage(this.generation);
        }
    }
}