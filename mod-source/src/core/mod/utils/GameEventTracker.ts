import PacketMap from "@root/utils/socket/PacketMap";

type TrackableGameEvents = typeof PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION | typeof PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE;

export default class GameEventTracker {
    private static readonly records = new Set<number>();
    private static readonly confirmations = new Set<number>();

    static prepare() {
        if (this.records.size) this.records.clear();
    }

    private static getKey(sid: number, eventType: TrackableGameEvents) {
        const typeBit = eventType === PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION ? 1 : 2;
        return sid * 4 + typeBit;
    }

    static updateTracker(sid: number, eventType: TrackableGameEvents) {
        if (!this.records.size) return;
        const key = this.getKey(sid, eventType);
        if (!this.records.has(key)) return;
        this.confirmations.add(key);
    }

    static confirm(sid: number, eventType: TrackableGameEvents) {
        return this.confirmations.size !== 0 && this.confirmations.has(this.getKey(sid, eventType));
    }

    static track(sid: number, eventType: TrackableGameEvents) {
        this.records.add(this.getKey(sid, eventType));
    }

    static clean() {
        if (this.confirmations.size) this.confirmations.clear();
    }
}