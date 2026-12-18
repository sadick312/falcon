import GameObject from "@constants/GameObject";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import { Point } from "@mod-types/index";
import { GameObjectSimulationState } from "@simulation/SimulationStates";
import ScriptConfig from "@utils/config/ScriptConfig";
import withinDist from "@utils/geometry/withinDist";

const sortBySid = (a: GameObject, b: GameObject) => a.sid - b.sid;
const DESERT_TOP = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
const PLACEMENT_RADIUS = 300;

function isSpike(o: GameObject) {
    return o.dmg || (o.type === 1 && o.y >= DESERT_TOP);
}

function inPlacement(o: GameObject, x: number, y: number) {
    const dx = o.x - x;
    const dy = o.y - y;
    const r = PLACEMENT_RADIUS + (o.blocker || o.scale);
    return dx * dx + dy * dy <= r * r;
}

export default class ObjectPool {
    closeObjects: GameObject[] = [];
    simObjects: Readonly<GameObjectSimulationState>[] = [];
    simVersion = 0;

    allTraps: GameObject[] = [];
    allSpikes: GameObject[] = [];

    private centerKey?: number;
    private centerChunkX = 0;
    private centerChunkY = 0;
    private placementDirty = false;
    private placementCenter = { x: 0, y: 0 };
    private blockableObjects: GameObject[] = [];

    private membershipDirty = true;
    private removedIndex = -1;

    // 32 x 32 hashed cells, each covering 128 world units.
    // Hash collisions produce harmless extra candidates.
    private readonly heads = new Int32Array(1024);
    private readonly links = new Int32Array(1024);

    // Each bit identifies a SID-sorted pool slot.
    // A second 32-bit mask identifies occupied words.
    private readonly masks = new Uint32Array(32);
    private readonly slots = new Uint16Array(1024);

    private readonly placementScratch: GameObject[] = [];
    private readonly boxScratch: GameObject[] = [];

    private indexed = false;
    private maxPlacement = 0;
    private maxScale = 0;

    private count = 0;
    private windowX = 0;
    private windowY = 0;
    private windowNextX = 0;
    private windowNextY = 0;
    private windowRadius = -1;

    private buildIndex() {
        const heads = this.heads;
        const links = this.links;
        const objects = this.closeObjects;

        heads.fill(-1);

        let placement = 0;
        let scale = 0;

        for (let i = 0, len = objects.length; i < len; i++) {
            const o = objects[i];

            const cell = (Math.floor(o.x / 128) & 31) |
                ((Math.floor(o.y / 128) & 31) << 5);

            links[i] = heads[cell];
            heads[cell] = i;

            placement = Math.max(placement, o.placementRadius);
            scale = Math.max(scale, o.cachedScale);
        }

        this.maxPlacement = placement;
        this.maxScale = scale;
        this.windowRadius = -1;
        this.indexed = true;
    }

    private markCells(
        left: number,
        top: number,
        right: number,
        bottom: number
    ) {
        const heads = this.heads;
        const links = this.links;
        const masks = this.masks;

        let used = 0;

        for (let row = top; row <= bottom; row++) {
            const base = (row & 31) << 5;

            for (let col = left; col <= right; col++) {
                const cell = base | (col & 31);

                for (let i = heads[cell]; i >= 0; i = links[i]) {
                    const word = i >>> 5;

                    masks[word] |= 1 << (i & 31);
                    used |= 1 << word;
                }
            }
        }

        return used;
    }

    private select(
        x: number,
        y: number,
        radius: number,
        nx = x,
        ny = y
    ) {
        // Unusual radii use the existing full-list fallback.
        if (!(radius >= 0 && radius <= 1024)) return -1;

        // Reuse the previous conservative window while both
        // requested boxes remain completely contained.
        const slack = this.windowRadius - radius;

        if (
            slack >= 0 &&
            Math.abs(x - this.windowX) <= slack &&
            Math.abs(y - this.windowY) <= slack &&
            Math.abs(nx - this.windowNextX) <= slack &&
            Math.abs(ny - this.windowNextY) <= slack
        ) {
            return this.count;
        }

        if (!(
            Math.abs(x) < 1e9 &&
            Math.abs(y) < 1e9 &&
            Math.abs(nx) < 1e9 &&
            Math.abs(ny) < 1e9
        )) return -1;

        this.windowX = x;
        this.windowY = y;
        this.windowNextX = nx;
        this.windowNextY = ny;

        // Small movements can reuse the candidate indices.
        this.windowRadius = radius + 64;

        // Keep a conservative margin at floating-point boundaries.
        const extent = this.windowRadius + 1;

        const left = Math.floor((x - extent) / 128);
        const top = Math.floor((y - extent) / 128);
        const right = Math.floor((x + extent) / 128);
        const bottom = Math.floor((y + extent) / 128);

        let used = this.markCells(left, top, right, bottom);

        if (x !== nx || y !== ny) {
            const nextLeft = Math.floor((nx - extent) / 128);
            const nextTop = Math.floor((ny - extent) / 128);
            const nextRight = Math.floor((nx + extent) / 128);
            const nextBottom = Math.floor((ny + extent) / 128);

            if (
                nextLeft !== left ||
                nextTop !== top ||
                nextRight !== right ||
                nextBottom !== bottom
            ) {
                used |= this.markCells(
                    nextLeft,
                    nextTop,
                    nextRight,
                    nextBottom
                );
            }
        }

        const masks = this.masks;
        const slots = this.slots;
        let count = 0;

        // Enumerate set bits from lowest to highest.
        // Pool indices are already ordered by SID.
        while (used) {
            const word = 31 - Math.clz32(used & -used);
            used &= used - 1;

            let bits = masks[word];
            masks[word] = 0;

            while (bits) {
                slots[count++] =
                    (word << 5) + 31 - Math.clz32(bits & -bits);

                bits &= bits - 1;
            }
        }

        this.count = count;
        return count;
    }

    filterSimulation(
        cx: number,
        cy: number,
        pad: number,
        out: Readonly<GameObjectSimulationState>[]
    ): boolean {
        // Between a world mutation and populate(), the two arrays
        // may represent different membership snapshots.
        if (
            this.membershipDirty ||
            this.simObjects.length <= 96 ||
            this.simObjects.length > this.links.length
        ) return false;

        if (!this.indexed) this.buildIndex();

        const count = this.select(cx, cy, pad + this.maxScale);
        if (count < 0) return false;

        const objects = this.simObjects;
        const slots = this.slots;
        let n = 0;

        for (let i = 0; i < count; i++) {
            const o = objects[slots[i]];
            const extent = pad + o.scale;

            if (
                Math.abs(o.x - cx) <= extent &&
                Math.abs(o.y - cy) <= extent
            ) {
                out[n++] = o;
            }
        }

        if (out.length !== n) out.length = n;
        return true;
    }

    placementCandidates(origin: Point, reach: number, next?: Point) {
        const objects = this.closeObjects;

        if (this.placementDirty) return objects;

        const margin = PLACEMENT_RADIUS - reach;

        // Preserve the existing inexpensive local placement path.
        if (
            margin > 0 &&
            withinDist(origin, this.placementCenter, margin) &&
            (!next || withinDist(next, this.placementCenter, margin))
        ) {
            return this.blockableObjects;
        }

        if (objects.length <= 32 || objects.length > this.links.length) {
            return objects;
        }

        if (!this.indexed) this.buildIndex();

        const x = origin.x;
        const y = origin.y;
        const nx = next ? next.x : x;
        const ny = next ? next.y : y;
        const checkNext = nx !== x || ny !== y;

        const count = this.select(
            x,
            y,
            reach + this.maxPlacement,
            nx,
            ny
        );

        if (count < 0) return objects;

        const out = this.placementScratch;
        const slots = this.slots;
        let n = 0;

        for (let i = 0; i < count; i++) {
            const o = objects[slots[i]];
            const r = reach + o.placementRadius;
            const rSq = r * r;

            const dx = o.x - x;
            const dy = o.y - y;

            if (dx * dx + dy * dy <= rSq) {
                out[n++] = o;
            } else if (checkNext) {
                const ex = o.x - nx;
                const ey = o.y - ny;

                if (ex * ex + ey * ey <= rSq) {
                    out[n++] = o;
                }
            }
        }

        if (out.length !== n) out.length = n;
        return out;
    }

    queryBox(minX: number, minY: number, maxX: number, maxY: number): GameObject[] {
        const objects = this.closeObjects;
        if (objects.length <= 32 || objects.length > this.links.length || this.placementDirty) {
            return objects;
        }

        if (!this.indexed) this.buildIndex();

        const pad = this.maxScale + 1;
        const left = Math.floor((minX - pad) / 128);
        const top = Math.floor((minY - pad) / 128);
        const right = Math.floor((maxX + pad) / 128);
        const bottom = Math.floor((maxY + pad) / 128);

        // Guard against huge boxes or extreme coordinates wrapping/stalling the 32x32 hash table
        if (
            !Number.isSafeInteger(left) ||
            !Number.isSafeInteger(top) ||
            !Number.isSafeInteger(right) ||
            !Number.isSafeInteger(bottom) ||
            right - left >= 31 ||
            bottom - top >= 31
        ) return objects;

        let used = this.markCells(left, top, right, bottom);
        const masks = this.masks;
        const out = this.boxScratch;
        let n = 0;

        while (used) {
            const word = 31 - Math.clz32(used & -used);
            used &= used - 1;

            let bits = masks[word];
            masks[word] = 0;

            while (bits) {
                const idx = (word << 5) + 31 - Math.clz32(bits & -bits);
                bits &= bits - 1;
                out[n++] = objects[idx];
            }
        }

        if (out.length !== n) out.length = n;
        return out;
    }

    invalidate() {
        this.centerKey = undefined;
        this.indexed = false;
        this.removedIndex = -1;
        this.membershipDirty = this.placementDirty = true;
    }

    private containsChunk(key: number) {
        return this.centerKey !== undefined && Math.abs((key >> 16) - this.centerChunkX) <= 1
            && Math.abs(((key << 16) >> 16) - this.centerChunkY) <= 1;
    }

    private lowerBound(sid: number) {
        const objects = this.closeObjects;
        let lo = 0, hi = objects.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (objects[mid].sid < sid) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    onAdd(obj: GameObject, key: number) {
        if (!this.containsChunk(key)) return;

        const objects = this.closeObjects;
        const n = objects.length;
        const slot = this.removedIndex;

        this.indexed = false;
        this.membershipDirty = this.placementDirty = true;

        // A single removal followed by an equivalent SID insertion
        // can preserve the derived arrays when neither object belongs
        // to any of those arrays.
        if (slot >= 0 && (
            n + 1 !== this.simObjects.length ||
            this.simObjects[slot].sid !== obj.sid ||
            obj.trap ||
            isSpike(obj) ||
            inPlacement(obj, this.placementCenter.x, this.placementCenter.y)
        )) {
            this.removedIndex = -1;
        }

        if (!n || obj.sid > objects[n - 1].sid) {
            objects.push(obj);
            return;
        }

        const index = this.removedIndex >= 0
            ? this.removedIndex
            : this.lowerBound(obj.sid);

        if (objects[index].sid === obj.sid) return;

        if (index < (n >>> 1)) {
            // Move the suffix using the native array implementation,
            // then restore only the smaller prefix.
            objects.unshift(obj);

            for (let i = 0; i < index; i++) {
                objects[i] = objects[i + 1];
            }
        } else {
            for (let i = n; i > index; i--) {
                objects[i] = objects[i - 1];
            }
        }

        objects[index] = obj;
    }

    onRemove(obj: GameObject, key: number) {
        if (!this.containsChunk(key)) return;

        const objects = this.closeObjects;
        const index = this.lowerBound(obj.sid);

        if (objects[index] !== obj) return;

        this.removedIndex = (
            this.membershipDirty ||
            obj.trap ||
            isSpike(obj) ||
            inPlacement(obj, this.placementCenter.x, this.placementCenter.y)
        ) ? -1 : index;

        this.indexed = false;
        this.membershipDirty = this.placementDirty = true;

        if (index < (objects.length >>> 1)) {
            for (let i = index; i > 0; i--) {
                objects[i] = objects[i - 1];
            }

            objects.shift();
        } else {
            for (let i = index, last = objects.length - 1; i < last; i++) {
                objects[i] = objects[i + 1];
            }

            objects.pop();
        }
    }

    clear() {
        this.invalidate();

        this.closeObjects.length = 0;
        this.blockableObjects.length = 0;
        this.simObjects.length = 0;
        this.allTraps.length = 0;
        this.allSpikes.length = 0;
        this.placementScratch.length = 0;
        this.boxScratch.length = 0;

        this.heads.fill(-1);
        this.links.fill(-1);
        this.masks.fill(0);
        this.slots.fill(0);

        this.count = 0;
        this.windowRadius = -1;
        this.maxPlacement = 0;
        this.maxScale = 0;
        this.simVersion++;
    }

    populate() {
        const pos = Client.player.real_position;
        const x = pos.x;
        const y = pos.y;

        const objects = this.closeObjects;
        const states = this.simObjects;
        const key = ObjectManager.getKey(x, y);

        if (key !== this.centerKey) {
            // Reuse the backing array across chunk boundaries.
            ObjectManager.getObjects(x, y, objects, -1, 1, true);
            objects.sort(sortBySid);

            this.centerKey = key;
            this.centerChunkX = key >> 16;
            this.centerChunkY = (key << 16) >> 16;

            this.indexed = false;
            this.membershipDirty = this.placementDirty = true;
        } else if (
            this.removedIndex >= 0 &&
            objects.length === states.length
        ) {
            // Same SID, same sorted position, unchanged derived subsets.
            const i = this.removedIndex;

            states[i] = objects[i].getSimulationState();

            this.membershipDirty = this.placementDirty = false;
        }

        this.removedIndex = -1;

        const center = this.placementCenter;
        const blocks = this.blockableObjects;
        const n = objects.length;

        // Stationary player and unchanged membership.
        // No geometric tests or derived-array writes are necessary.
        if (
            !this.membershipDirty &&
            !this.placementDirty &&
            x === center.x &&
            y === center.y
        ) {
            for (let i = 0; i < n; i++) {
                objects[i].syncSimulationState();
            }
            this.simVersion++;

            return;
        }

        let b = 0;

        if (!this.membershipDirty) {
            // Movement within the same chunk window preserves SID
            // order, simulation references, traps and spikes.
            for (let i = 0; i < n; i++) {
                const o = objects[i];

                o.syncSimulationState();

                if (inPlacement(o, x, y)) {
                    blocks[b++] = o;
                }
            }
        } else {
            // Membership changed. Rebuild all derived lists once.
            const spikes = this.allSpikes;
            const traps = this.allTraps;

            let s = 0;
            let t = 0;

            for (let i = 0; i < n; i++) {
                const o = objects[i];

                if (o.trap) traps[t++] = o;
                if (isSpike(o)) spikes[s++] = o;

                if (inPlacement(o, x, y)) {
                    blocks[b++] = o;
                }

                states[i] = o.getSimulationState();
            }

            spikes.length = s;
            traps.length = t;
            states.length = n;

            this.membershipDirty = false;
        }

        if (blocks.length !== b) blocks.length = b;

        center.x = x;
        center.y = y;
        this.placementDirty = false;
        this.simVersion++;
    }
}
