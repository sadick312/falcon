import Menu from "@menu/Menu";
import Client from "@core/Client";
import { encode } from "@msgpack/msgpack";
import { PacketLog } from "@root/utils/socket/PacketLogging";
import PacketMap from "@root/utils/socket/PacketMap";

export default class PacketRecorder {
    private static readonly TOTAL_SLOTS = 15;
    static readonly PERMANENT_PACKETS = new Set<string>([
        PacketMap.SERVER_TO_CLIENT.ADD_PLAYER,
        PacketMap.SERVER_TO_CLIENT.SET_ALLIANCE_PLAYERS,
        PacketMap.SERVER_TO_CLIENT.SET_INIT_DATA,
        PacketMap.SERVER_TO_CLIENT.SET_PLAYER_TEAM,
        PacketMap.SERVER_TO_CLIENT.SET_UP_GAME
    ]);

    static readonly IGNORED_PACKETS = new Set<string>([
        PacketMap.SERVER_TO_CLIENT.UPDATE_STORE_ITEMS
    ]);

    private static permanentData = new Map<string, PacketLog>();
    private static permanentPlayers = new Map<string, PacketLog>();
    private static gameObjectSidIndex = new Map<number, number>();
    private static timeSlots: PacketLog[][] = Array.from({ length: PacketRecorder.TOTAL_SLOTS }, () => []);

    private static slotIndex = 0;
    private static lastSlotTime = 0;
    private static intervalId: number | null = null;
    private static isInitialized = false;

    static isRecording(): boolean {
        return this.isInitialized;
    }

    static init() {
        if (this.isInitialized) return;
        // Choose once at connect. Enabling midway would produce a replay without its initial world.
        if (Menu.getValue("recordLocalReplay") === false && !Menu.getValue("improvementLogging")) return;

        this.isInitialized = true;
        this.lastSlotTime = performance.now();
        this.intervalId = window.setInterval(() => this.advanceSlots(performance.now()), 1000);
    }

    private static advanceSlots(now: number) {
        const elapsed = Math.floor((now - this.lastSlotTime) / 1e3);
        if (elapsed <= 0) return;

        const slotsToClear = Math.min(elapsed, this.timeSlots.length);
        for (let i = 1; i <= slotsToClear; i++) {
            const index = (this.slotIndex + i) % this.timeSlots.length;
            this.updatePermanentData(this.timeSlots[index]);
            this.timeSlots[index].length = 0;
        }

        this.slotIndex = (this.slotIndex + elapsed) % this.timeSlots.length;
        this.lastSlotTime += elapsed * 1e3;
    }

    static destroy() {
        if (typeof this.intervalId === "number") {
            clearInterval(this.intervalId);
            this.intervalId = null;
        }
        this.isInitialized = false;
        this.permanentData.clear();
        this.permanentPlayers.clear();
        this.gameObjectSidIndex.clear();
        this.idToSidMap = {};
        this.sidToIdMap = {};
        // the 15 s ring buffer too, or the next session's .fpl starts with the old server's packets
        for (let i = 0; i < this.timeSlots.length; i++) this.timeSlots[i].length = 0;
        this.slotIndex = 0;
    }

    private static updatePermanentData(packetData: PacketLog[]) {
        for (let i = 0; i < packetData.length; i++) {
            const log = packetData[i];
            const packet = log.packetData!;

            if (packet.type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
                const positions = packet.data[0] as number[];
                if (!Array.isArray(positions)) continue;

                for (let j = 0; j + 3 < positions.length; j += 4) {
                    const sid = positions[j];
                    const x = positions[j + 1];
                    const y = positions[j + 2];

                    const playerId = this.sidToIdMap[sid];
                    const logData = playerId ? this.permanentPlayers.get(playerId) : undefined;
                    if (!logData || !Array.isArray(logData.packetData.data[0])) continue;

                    logData.packetData.data[0][3] = x;
                    logData.packetData.data[0][4] = y;
                }
            } else if (packet.type === PacketMap.SERVER_TO_CLIENT.KILL_OBJECT) {
                const gameObjectsMap = this.permanentData.get(PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT);
                if (!gameObjectsMap) continue;

                const packetData = gameObjectsMap.packetData!;
                if (packetData.type !== PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT) continue;

                const gameObjects = packetData.data[0];
                const targetSid = packet.data[0] as number;
                const idx = this.gameObjectSidIndex.get(targetSid);
                if (idx !== undefined) {
                    const len = gameObjects.length;
                    const lastStart = len - 8;
                    this.gameObjectSidIndex.delete(targetSid);
                    if (idx < lastStart && idx + 8 <= len) {
                        const movedSid = gameObjects[lastStart] as number;
                        for (let k = 0; k < 8; k++) {
                            gameObjects[idx + k] = gameObjects[lastStart + k];
                        }
                        if (movedSid !== targetSid) this.gameObjectSidIndex.set(movedSid, idx);
                        gameObjects.length = lastStart;
                    } else if (idx < len) {
                        gameObjects.length = idx;
                    }
                }
            } else if (packet.type === PacketMap.SERVER_TO_CLIENT.KILL_OBJECTS) {
                const gameObjectsMap = this.permanentData.get(PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT);
                if (!gameObjectsMap) continue;

                const packetData = gameObjectsMap.packetData!;
                if (packetData.type !== PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT) continue;

                const gameObjects = packetData.data[0];
                const owner = packet.data[0];
                const length = gameObjects.length;
                let start = 0;
                let write = 0;

                // Move contiguous runs of surviving records at most once.
                for (let j = 0; j < length; j += 8) {
                    if (gameObjects[j + 7] !== owner) continue;

                    if (write < start && start < j) {
                        gameObjects.copyWithin(write, start, j);
                    }

                    write += j - start;
                    start = Math.min(j + 8, length);
                }

                if (start > 0) {
                    if (start < length) {
                        gameObjects.copyWithin(write, start, length);
                    }
                    gameObjects.length = write + (length - start);
                    this.gameObjectSidIndex.clear();
                    for (let j = 0, newLen = gameObjects.length; j < newLen; j += 8) {
                        this.gameObjectSidIndex.set(gameObjects[j] as number, j);
                    }
                }
            } else if (packet.type === PacketMap.SERVER_TO_CLIENT.ADD_PLAYER) {
                const playerId = Array.isArray(packet.data[0]) ? packet.data[0][0] : packet.data[0];
                this.permanentPlayers.set(playerId, log);
            } else if (packet.type === PacketMap.SERVER_TO_CLIENT.REMOVE_PLAYER) {
                const playerId = packet.data[0];
                const playerSid = this.idToSidMap[playerId];

                this.permanentPlayers.delete(playerId);
                delete this.idToSidMap[playerId];
                // This removal is replayed 15 s late: the sid may already belong to a player who joined since.
                if (this.sidToIdMap[playerSid] === playerId) delete this.sidToIdMap[playerSid];
            } else if (packet.type === PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT) {
                const gameObjectsMap = this.permanentData.get(PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT);

                if (!gameObjectsMap) {
                    this.permanentData.set(PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT, log);
                    const arr = packet.data[0];
                    for (let j = 0, len = arr.length; j < len; j += 8) {
                        this.gameObjectSidIndex.set(arr[j] as number, j);
                    }
                } else {
                    const packetData = gameObjectsMap.packetData!;

                    if (packetData.type == PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT) {
                        const target = packetData.data[0];
                        const source = packet.data[0];

                        for (let j = 0, len = source.length; j < len; j += 8) {
                            const sid = source[j] as number;
                            const existingIdx = this.gameObjectSidIndex.get(sid);
                            if (existingIdx !== undefined && existingIdx + 8 <= target.length) {
                                for (let k = 0; k < 8; k++) {
                                    target[existingIdx + k] = source[j + k];
                                }
                            } else {
                                const base = target.length;
                                for (let k = 0; k < 8 && j + k < len; k++) {
                                    target.push(source[j + k]);
                                }
                                this.gameObjectSidIndex.set(sid, base);
                            }
                        }
                    }
                }
            }
        }
    }

    private static idToSidMap: Record<string, number> = {};
    private static sidToIdMap: Record<number, string> = {};

    static add(packetId: string, log: PacketLog) {
        if (!this.isInitialized) return;
        if (!Number.isFinite(log.timestamp) || !log.packetData) return;
        if (log.packetData.type === PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT) {
            const rows = log.packetData.data[0];
            if (!Array.isArray(rows) || rows.length % 8 !== 0) return;
        }
        this.advanceSlots(log.timestamp);

        if (this.IGNORED_PACKETS.has(packetId)) {
            return;
        }

        if (!this.PERMANENT_PACKETS.has(packetId)) {
            this.timeSlots[this.slotIndex].push(log);
            return;
        }

        if (!log.packetData) throw new Error("PacketRecorder: permanent packet missing packetData");
        const { type, data } = log.packetData;

        if (type === PacketMap.SERVER_TO_CLIENT.ADD_PLAYER) {
            const playerId = data[0][0];
            const playerSid = data[0][1];

            this.idToSidMap[playerId] = playerSid;
            this.sidToIdMap[playerSid] = playerId;

            if (this.permanentPlayers.has(playerId)) {
                this.timeSlots[this.slotIndex].push(log);
                return;
            }

            if (playerSid === Client.mySID) {
                log.timestamp = Math.max(0, log.timestamp - 15e3);
            }

            this.permanentPlayers.set(playerId, log);
        } else if (type === PacketMap.SERVER_TO_CLIENT.SET_UP_GAME) {
            this.permanentData.set(PacketMap.SERVER_TO_CLIENT.SET_UP_GAME, log);
        } else if (type === PacketMap.SERVER_TO_CLIENT.SET_INIT_DATA) {
            this.permanentData.set(PacketMap.SERVER_TO_CLIENT.SET_INIT_DATA, log);
        } else if (type === PacketMap.SERVER_TO_CLIENT.SET_ALLIANCE_PLAYERS) {
            this.permanentData.set(PacketMap.SERVER_TO_CLIENT.SET_ALLIANCE_PLAYERS, log);
        } else if (type === PacketMap.SERVER_TO_CLIENT.SET_PLAYER_TEAM) {
            this.permanentData.set(PacketMap.SERVER_TO_CLIENT.SET_PLAYER_TEAM, log);
        }
    }

    static compileBinaryLog(): Uint8Array | null {
        if (!this.isInitialized) return null;
        this.advanceSlots(performance.now());

        const allPackets: PacketLog[] = [];
        for (const v of this.permanentData.values()) allPackets.push(v);
        for (const v of this.permanentPlayers.values()) allPackets.push(v);
        const permanentCount = allPackets.length;
        const slots = this.timeSlots;
        const slotCount = slots.length;

        for (let i = 1; i <= slotCount; i++) {
            const slot = slots[(this.slotIndex + i) % slotCount];

            for (let j = 0, len = slot.length; j < len; j++) {
                allPackets.push(slot[j]);
            }
        }

        if (allPackets.length === permanentCount) return null;

        const baseTimestamp = allPackets[permanentCount].timestamp;
        const count = allPackets.length;
        const order = new Array<number>(count);
        const timestamps = new Float64Array(count);

        for (let i = 0; i < count; i++) {
            order[i] = i;
            const ts = allPackets[i].timestamp;
            timestamps[i] = i < permanentCount && ts < baseTimestamp ? baseTimestamp : ts;
        }

        order.sort((a, b) => timestamps[a] - timestamps[b]);

        const packets = new Array<Uint8Array>(count);
        const brains = new Array<Uint8Array | undefined>(count);

        // Each record has an 8-byte timestamp and two 4-byte lengths.
        let totalLength = count * 16;

        for (let i = 0; i < count; i++) {
            const packet = allPackets[order[i]];

            const payload = encode([packet.packetData.type, packet.packetData.data]);
            packets[i] = payload;
            totalLength += payload.length;

            if (packet.brainState) {
                const brain = encode(packet.brainState);
                brains[i] = brain;
                totalLength += brain.length;
            }
        }

        const resultBuffer = new Uint8Array(totalLength);
        const view = new DataView(resultBuffer.buffer);
        let offset = 0;

        for (let i = 0; i < count; i++) {
            const payload = packets[i];
            const brain = brains[i];

            view.setFloat64(offset, timestamps[order[i]], true);
            view.setInt32(offset + 8, payload.length, true);
            offset += 12;

            resultBuffer.set(payload, offset);
            offset += payload.length;

            view.setInt32(offset, brain?.length ?? 0, true);
            offset += 4;

            if (brain) {
                resultBuffer.set(brain, offset);
                offset += brain.length;
            }
        }

        return resultBuffer;
    }
}