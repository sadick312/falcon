import { clearKeep } from "@utils/array/clearKeep";
import Client from "@core/Client";
import { at } from "@utils/array/at";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import Socket from "@core/socket/Socket";
import { IncomingServerPackets } from "@root/utils/socket/PacketLogging";
import PacketMap, { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";

export default class PacketBatcher {
    private static buffer: IncomingServerPackets[] = [];
    private static lastPacketCollected = performance.now();
    private static channel = new MessageChannel();

    private static isPolling = false;
    static readonly BATCH_WINDOW = 0.5;

    static effectiveBatchWindow = 0.5; // relative to updatePlayers
    static realBatchWindow = 0.5; // relative to the actual last packet received

    static UI_PACKETS = new Set([
        PacketMap.SERVER_TO_CLIENT.PING_RESPONSE,
        PacketMap.SERVER_TO_CLIENT.PING_MAP,
        PacketMap.SERVER_TO_CLIENT.UPDATE_MINIMAP,
        PacketMap.SERVER_TO_CLIENT.UPDATE_LEADERBOARD
    ]);

    /** Smoothed deviation of real UPDATE_PLAYERS arrivals from the server tick rate (ms). High on Wi-Fi. */
    static tickJitter = 0;
    private static lastRealTick = 0;
    private static readonly MIN_FAKE_MARGIN = 5;
    private static readonly MAX_FAKE_MARGIN = 40;

    private static watchdogTimer: number | null = null;
    private static socket: Socket;
    private static emptyPacketData = [[], [], []];

    static init(socket: Socket) {
        this.socket = socket;
        this.channel.port1.onmessage = () => this.poll();
    }

    /** Drops packets still waiting from the previous connection and stops its fake-tick watchdog. */
    static reset() {
        clearKeep(this.buffer);
        clearKeep(this.ordered);
        if (this.watchdogTimer !== null) {
            clearTimeout(this.watchdogTimer);
            this.watchdogTimer = null;
        }
        this.tickJitter = 0;
        this.lastRealTick = 0;
    }

    private static trackTickJitter(now: number) {
        const interval = now - this.lastRealTick;
        this.lastRealTick = now;

        // Skip long gaps (tab in background, respawn) so they don't inflate the estimate.
        if (interval > 1e3) return;

        const deviation = Math.abs(interval - ScriptConfig.SERVER_UPDATE_SPEED);
        this.tickJitter += (deviation - this.tickJitter) / 8;
    }

    /**
     * How late a tick may be before a fake one is emitted. A fixed 5ms margin made jittery
     * connections run an extra fake tick and then the real one, so actions doubled and positions snapped back.
     */
    private static getFakeUpdateThreshold() {
        const margin = Math.min(this.MAX_FAKE_MARGIN, Math.max(this.MIN_FAKE_MARGIN, this.tickJitter * 2));
        return ScriptConfig.SERVER_UPDATE_SPEED + margin;
    }

    private static ordered: IncomingServerPackets[] = [];

    /**
     * Orders a batch for processing: each player update comes after the packets that arrived before it, and packets
     * after the last update still go before it. One tick's batch comes out as before (everything, then the update).
     * Sorting every update to the end made tick N of a lag burst run with tick N+1's swings and health changes
     * already counted.
     */
    private static orderBatch(buffer: IncomingServerPackets[]) {
        const ordered = this.ordered;
        clearKeep(ordered);

        let lastUpdate = -1;
        for (let i = buffer.length - 1; i >= 0; i--) {
            if (buffer[i]?.type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
                lastUpdate = i;
                break;
            }
        }

        for (let i = 0; i < buffer.length; i++) {
            if (i !== lastUpdate) ordered.push(at(buffer, i));
        }
        if (lastUpdate !== -1) ordered.push(at(buffer, lastUpdate));

        return ordered;
    }

    private static flush() {
        const now = performance.now();
        if (!this.socket) return;

        let needFakeUpdate = true;
        const batch = this.orderBatch(this.buffer);
        this.realBatchWindow = now - this.lastPacketCollected;

        for (let i = 0, len = batch.length; i < len; i++) {
            const packet = batch[i];
            if (!packet) continue;

            try {
                if (packet.type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
                    this.trackTickJitter(now);
                    this.effectiveBatchWindow = now - PlayerUpdateEvent.lastReceive;
                    PlayerUpdateEvent.lastReceive = now;
                    needFakeUpdate = false;
                }

                this.socket.processPacket(packet.type, packet.data);
            } catch (e) {
                console.error(e);
            }
        }

        clearKeep(this.buffer);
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

        // The server sends no ticks while we're dead; faking them would run every module on the death screen.
        if (!Client.player || !Client.isAlive) return;

        const interval = this.getFakeUpdateThreshold();
        this.watchdogTimer = window.setTimeout(() => {
            this.checkAndEmitFakeUpdate(performance.now());
        }, interval);
    }

    private static checkAndEmitFakeUpdate(now: number) {
        // Stop the watchdog loop once the socket is gone instead of faking ticks forever.
        if (!Client.player || !Client.isAlive || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;

        const timeSinceLast = now - PlayerUpdateEvent.lastReceive;
        const threshold = this.getFakeUpdateThreshold();

        if (timeSinceLast >= threshold) {
            PlayerUpdateEvent.lastReceive = now - 5;

            try {
                this.socket.processPacket(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS, this.emptyPacketData);
            } catch (e) {
                console.error(e);
            }
        }

        this.armWatchdog();
    }

    static add<K extends keyof MOOMOO_SERVER_TO_CLIENT_MAP>(type: K, data: MOOMOO_SERVER_TO_CLIENT_MAP[K]) {
        // TypeScript cannot match a generic K to one member of the union, but { type: K, data: Map[K] } is one.
        this.buffer.push({ type, data } as IncomingServerPackets);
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
