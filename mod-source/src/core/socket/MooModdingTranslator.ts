import PacketMap from "@root/utils/socket/PacketMap";

/**
 * Converts moomodding.io (MooMoo v1.8.2) server packets into the shapes
 * Falcon's handlers expect (they were written for a newer MooMoo protocol).
 * Only packets whose layout differs are touched; everything else passes through.
 */
export default class MooModdingTranslator {
    private static readonly playerOrder: number[] = [];
    private static readonly aiOrder: number[] = [];
    private static readonly current = new Set<number>();
    private static readonly emptyInput: number[] = [];

    private static readonly KNOWN = new Set<string>([
        ...Object.values(PacketMap.SERVER_TO_CLIENT),
        ...Object.values(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT)
    ]);
    private static warned = new Set<string>();
    // moomodding's optional account login (official accountSystem.js); Falcon plays as guest, so these are dropped on purpose
    private static readonly AUTH = new Set<string>(["auth_challenge", "auth_success", "auth_failed"]);

    static reset() {
        this.playerOrder.length = this.aiOrder.length = 0;
        this.current.clear();
    }

    /** Returns the translated data array, or null to drop the packet. */
    static translate(type: string, data: any[]): any[] | null {
        if (type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) return this.players(data[0]);
        if (type === PacketMap.SERVER_TO_CLIENT.LOAD_AI) return this.ais(data[0]);
        if (!this.KNOWN.has(type)) {
            if (this.AUTH.has(type)) return null;
            if (this.warned.size < 128 && !this.warned.has(type)) {
                this.warned.add(type);
                console.warn(`[Falcon] Unknown moomodding packet '${type}'`);
            }
            return null;
        }

        return data;
    }

    // a partial record means the server layout changed; the loops below drop it, so say so once per page load
    private static warnPartial(type: string, length: number, stride: number) {
        const extra = length % stride;
        if (extra === 0) return;

        const warningKey = `${type}:partial`;
        if (this.warned.has(warningKey)) return;

        this.warned.add(warningKey);
        console.warn(`[Falcon] '${type}' has ${length} values, not a multiple of ${stride}; dropping the last ${extra}`);
    }

    // Stable updates need no hashing. On roster changes preserve the old
    // insertion order and emit each departed SID once, even for duplicate rows.
    private static hidden(order: number[], list: number[], stride: number, count: number) {
        const hidden: number[] = [];
        const previousCount = order.length;

        const shared = Math.min(previousCount, count);
        let prefix = 0;
        while (prefix < shared && order[prefix] === list[prefix * stride]) prefix++;

        // Stable roster or an unchanged prefix followed by new entities.
        if (prefix === previousCount) {
            for (let i = prefix; i < count; i++) order[i] = list[i * stride];
            return hidden;
        }

        if (previousCount === count + 1) {
            let i = prefix;
            while (i < count && order[i + 1] === list[i * stride]) i++;

            if (i === count) {
                const sid = order[prefix];

                if (prefix < count) {
                    order.copyWithin(prefix, prefix + 1);
                }

                order.length = count;

                // A duplicate row may still represent the same SID.
                if (!order.includes(sid)) hidden.push(sid);

                return hidden;
            }
        }

        const current = this.current;
        current.clear();
        for (let i = 0; i < count; i++) current.add(list[i * stride]);
        for (let i = prefix; i < previousCount; i++) {
            const sid = order[i];
            if (!current.has(sid)) {
                hidden.push(sid);
                current.add(sid);
            }
        }
        order.length = count;
        for (let i = prefix; i < count; i++) order[i] = list[i * stride];
        return hidden;
    }

    // v1.8.2: one flat array, stride 13:
    // [sid,x,y,dir,buildIndex,weaponIndex,weaponVariant,team,isLeader,skin,tail,icon,zIndex]
    // Falcon: positions stride 4 [sid,x,y,dir*100], attributes stride 10, hidden sids.
    private static players(raw: number[] | undefined) {
        const list = Array.isArray(raw) ? raw : this.emptyInput;
        this.warnPartial(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS, list.length, 13);
        const count = (list.length / 13) | 0;
        const positions = new Array<number>(count * 4);
        const attributes = new Array<any>(count * 10);

        let pIdx = 0;
        let aIdx = 0;
        for (let i = 0; i + 12 < list.length; i += 13) {
            const sid = list[i];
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
        return [positions, attributes, this.hidden(this.playerOrder, list, 13, count)];
    }

    // v1.8.2 stride 7 [sid,index,x,y,dir,health,nameIndex]; Falcon stride 8 with dir*100.
    private static ais(raw: number[] | null | undefined) {
        const list = Array.isArray(raw) ? raw : this.emptyInput;
        this.warnPartial(PacketMap.SERVER_TO_CLIENT.LOAD_AI, list.length, 7);
        const count = (list.length / 7) | 0;
        const data = new Array<number>(count * 8);

        let dIdx = 0;
        for (let i = 0; i + 6 < list.length; i += 7) {
            const sid = list[i];
            data[dIdx++] = sid;
            data[dIdx++] = list[i + 1];
            data[dIdx++] = list[i + 2];
            data[dIdx++] = list[i + 3];
            data[dIdx++] = list[i + 4] * 100;
            data[dIdx++] = list[i + 5];
            data[dIdx++] = list[i + 6];
            data[dIdx++] = 0;
        }

        return [data, this.hidden(this.aiOrder, list, 7, count)];
    }
}
