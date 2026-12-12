import PacketMap from "@root/utils/socket/PacketMap";

/**
 * Converts moomodding.io (MooMoo v1.8.2) server packets into the shapes
 * Falcon's handlers expect (they were written for the newer sandbox.moomoo.io protocol).
 * Only packets whose layout differs are touched; everything else passes through.
 */
export default class MooModdingTranslator {
    private static visiblePlayers = new Set<number>();
    private static visibleAis = new Set<number>();

    private static readonly KNOWN = new Set<string>([
        ...Object.values(PacketMap.SERVER_TO_CLIENT),
        ...Object.values(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT)
    ]);
    private static warned = new Set<string>();
    // moomodding's optional account login (official accountSystem.js); Falcon plays as guest, so these are dropped on purpose
    private static readonly AUTH = new Set<string>(["auth_challenge", "auth_success", "auth_failed"]);

    static reset() {
        this.visiblePlayers.clear();
        this.visibleAis.clear();
    }

    /** Returns the translated data array, or null to drop the packet. */
    static translate(type: string, data: any[]): any[] | null {
        if (this.AUTH.has(type)) return null;
        if (!this.KNOWN.has(type)) {
            if (!this.warned.has(type)) {
                this.warned.add(type);
                console.warn(`[Falcon] Unknown moomodding packet '${type}'`, data);
            }
            return null;
        }

        if (type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) return this.players(data[0]);
        if (type === PacketMap.SERVER_TO_CLIENT.LOAD_AI) return this.ais(data[0]);
        return data;
    }

    // v1.8.2: one flat array, stride 13:
    // [sid,x,y,dir,buildIndex,weaponIndex,weaponVariant,team,isLeader,skin,tail,icon,zIndex]
    // Falcon: positions stride 4 [sid,x,y,dir*100], attributes stride 10, hidden sids.
    private static players(raw: number[] | undefined) {
        const list = Array.isArray(raw) ? raw : [];
        const positions: number[] = [];
        const attributes: any[] = [];
        const current = new Set<number>();

        for (let i = 0; i + 12 < list.length; i += 13) {
            const sid = list[i];
            current.add(sid);
            positions.push(sid, list[i + 1], list[i + 2], list[i + 3] * 100);
            attributes.push(sid, list[i + 4], list[i + 5], list[i + 6], list[i + 7], list[i + 8], list[i + 9], list[i + 10], list[i + 11], list[i + 12]);
        }

        // v1.8.2 has no "hidden" list: anyone visible last update but missing now left our view.
        const hidden: number[] = [];
        for (const sid of this.visiblePlayers) {
            if (!current.has(sid)) hidden.push(sid);
        }
        this.visiblePlayers = current;

        return [positions, attributes, hidden];
    }

    // v1.8.2 stride 7 [sid,index,x,y,dir,health,nameIndex]; Falcon stride 8 with dir*100.
    private static ais(raw: number[] | null | undefined) {
        const list = Array.isArray(raw) ? raw : [];
        const data: number[] = [];
        const current = new Set<number>();

        for (let i = 0; i + 6 < list.length; i += 7) {
            current.add(list[i]);
            data.push(list[i], list[i + 1], list[i + 2], list[i + 3], list[i + 4] * 100, list[i + 5], list[i + 6], 0);
        }

        const hidden: number[] = [];
        for (const sid of this.visibleAis) {
            if (!current.has(sid)) hidden.push(sid);
        }
        this.visibleAis = current;

        return [data, hidden];
    }
}
