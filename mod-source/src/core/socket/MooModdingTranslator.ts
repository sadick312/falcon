import PacketMap from "@root/utils/socket/PacketMap";

/**
 * Converts moomodding.io (MooMoo v1.8.2) server packets into the shapes
 * Falcon's handlers expect (they were written for a newer MooMoo protocol).
 * Only packets whose layout differs are touched; everything else passes through.
 */
export default class MooModdingTranslator {
    private static visiblePlayers = new Set<number>();
    private static nextVisiblePlayers = new Set<number>();
    private static visibleAis = new Set<number>();
    private static nextVisibleAis = new Set<number>();

    private static readonly KNOWN = new Set<string>([
        ...Object.values(PacketMap.SERVER_TO_CLIENT),
        ...Object.values(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT)
    ]);
    private static warned = new Set<string>();
    // moomodding's optional account login (official accountSystem.js); Falcon plays as guest, so these are dropped on purpose
    private static readonly AUTH = new Set<string>(["auth_challenge", "auth_success", "auth_failed"]);

    static reset() {
        this.visiblePlayers.clear();
        this.nextVisiblePlayers.clear();
        this.visibleAis.clear();
        this.nextVisibleAis.clear();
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

    // a partial record means the server layout changed; the loops below drop it, so say so once per page load
    private static warnPartial(type: string, length: number, stride: number) {
        const extra = length % stride;
        if (extra === 0 || this.warned.has(`${type}:partial`)) return;
        this.warned.add(`${type}:partial`);
        console.warn(`[Falcon] '${type}' has ${length} values, not a multiple of ${stride}; dropping the last ${extra}`);
    }

    // v1.8.2: one flat array, stride 13:
    // [sid,x,y,dir,buildIndex,weaponIndex,weaponVariant,team,isLeader,skin,tail,icon,zIndex]
    // Falcon: positions stride 4 [sid,x,y,dir*100], attributes stride 10, hidden sids.
    private static players(raw: number[] | undefined) {
        const list = Array.isArray(raw) ? raw : [];
        this.warnPartial(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS, list.length, 13);
        const count = (list.length / 13) | 0;
        const positions = new Array<number>(count * 4);
        const attributes = new Array<any>(count * 10);
        const current = this.nextVisiblePlayers;
        current.clear();

        let pIdx = 0;
        let aIdx = 0;
        for (let i = 0; i + 12 < list.length; i += 13) {
            const sid = list[i];
            current.add(sid);
            positions[pIdx++] = sid;
            positions[pIdx++] = list[i + 1];
            positions[pIdx++] = list[i + 2];
            positions[pIdx++] = list[i + 3] * 100;

            attributes[aIdx++] = sid;
            attributes[aIdx++] = list[i + 4];
            attributes[aIdx++] = list[i + 5];
            attributes[aIdx++] = list[i + 6];
            attributes[aIdx++] = list[i + 7];
            attributes[aIdx++] = list[i + 8];
            attributes[aIdx++] = list[i + 9];
            attributes[aIdx++] = list[i + 10];
            attributes[aIdx++] = list[i + 11];
            attributes[aIdx++] = list[i + 12];
        }

        // v1.8.2 has no "hidden" list: anyone visible last update but missing now left our view.
        const hidden: number[] = [];
        for (const sid of this.visiblePlayers) {
            if (!current.has(sid)) hidden.push(sid);
        }
        this.nextVisiblePlayers = this.visiblePlayers;
        this.visiblePlayers = current;

        return [positions, attributes, hidden];
    }

    // v1.8.2 stride 7 [sid,index,x,y,dir,health,nameIndex]; Falcon stride 8 with dir*100.
    private static ais(raw: number[] | null | undefined) {
        const list = Array.isArray(raw) ? raw : [];
        this.warnPartial(PacketMap.SERVER_TO_CLIENT.LOAD_AI, list.length, 7);
        const count = (list.length / 7) | 0;
        const data = new Array<number>(count * 8);
        const current = this.nextVisibleAis;
        current.clear();

        let dIdx = 0;
        for (let i = 0; i + 6 < list.length; i += 7) {
            const sid = list[i];
            current.add(sid);
            data[dIdx++] = sid;
            data[dIdx++] = list[i + 1];
            data[dIdx++] = list[i + 2];
            data[dIdx++] = list[i + 3];
            data[dIdx++] = list[i + 4] * 100;
            data[dIdx++] = list[i + 5];
            data[dIdx++] = list[i + 6];
            data[dIdx++] = 0;
        }

        const hidden: number[] = [];
        for (const sid of this.visibleAis) {
            if (!current.has(sid)) hidden.push(sid);
        }
        this.nextVisibleAis = this.visibleAis;
        this.visibleAis = current;

        return [data, hidden];
    }
}
