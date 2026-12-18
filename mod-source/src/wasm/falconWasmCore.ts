import type { GameObjectSimulationState, PlayerSimulationState } from "@simulation/SimulationStates";
import { hatMap } from "@constants/store";
import { getFalconWasmModule } from "./falconWasmBytes";

export interface FalconWasmExports {
    memory: WebAssembly.Memory;
    pf_grid_ptr(len: number): number;
    pf_out_ptr(): number;
    pf_find_path(
        xCells: number,
        yCells: number,
        startX: number,
        startY: number,
        goalX: number,
        goalY: number
    ): number;
    sim_obj_f64_ptr(count: number): number;
    sim_obj_i32_ptr(count: number): number;
    sim_sync_objects(count: number): void;
    sim_team_ptr(count: number): number;
    sim_later_players_ptr(count: number): number;
    sim_victim_f64_ptr(): number;
    sim_victim_i32_ptr(): number;
    sim_actions_f64_ptr(count: number): number;
    sim_actions_i32_ptr(count: number): number;
    sim_run(
        ticks: number,
        teamCount: number,
        laterCount: number,
        actionCount: number,
        ignoreObjSid: number,
        optFlags: number
    ): number;
    sim_out_f64_ptr(): number;
    sim_out_i32_ptr(): number;
    sim_out_hits_ptr(): number;
    sim_batch_in_f64_ptr(batchCount: number): number;
    sim_batch_in_i32_ptr(batchCount: number): number;
    sim_run_batch(
        batchCount: number,
        ticks: number,
        teamCount: number,
        laterCount: number,
        extraActionCount: number,
        ignoreObjSid: number,
        optFlags: number
    ): void;
    sim_batch_out_f64_ptr(): number;
    sim_patch_i32_ptr?(count: number): number;
    sim_patch_f64_ptr?(count: number): number;
    sim_patch_objects?(count: number): void;
    sim_tick?(moveDir: number, hasDir: number, teamCount: number, laterCount: number, ignoreObjSid: number, optFlags: number): void;
    sim_tick_out_ptr?(): number;
    sim_batch_out_i32_ptr(): number;
    af_obs_f64_ptr?(count: number): number;
    af_obs_i32_ptr?(count: number): number;
    af_out_counts_ptr?(): number;
    af_out_samples_ptr?(): number;
    af_compute?(
        obsCount: number,
        normX: number,
        normY: number,
        nextX: number,
        nextY: number,
        spikeOffset: number,
        spikeScale: number,
        trapOffset: number,
        trapScale: number,
        budget: number,
        flags: number
    ): number;
}

export interface WasmBatchAction {
    tick: number;
    kind: 1 | 3; // 1 = knockback, 3 = damage
    x: number;
    y: number;
    knockPower: number;
    damage: number;
}

export interface WasmBatchPlacementInput {
    x: number;
    y: number;
    scale: number;
    dmg: number;
    ownerSID: number;
    type: number;
    flags: number;
}

export interface WasmBatchResultViews {
    f64: Float64Array; // stride 3: totalDamage, finalX, finalY
    i32: Int32Array;   // stride 6: spikesHit, trapped, pitTrapped, teleported, oneTicked, trapSid
}

export const WASM_BATCH_F64_STRIDE = 3;
export const WASM_BATCH_I32_STRIDE = 6;

let cachedExports: FalconWasmExports | null = null;
let initAttempted = false;
let syncedWorld: readonly Readonly<GameObjectSimulationState>[] | undefined;
let syncedWorldVersion: number | undefined;

// Cached typed-array views over WASM linear memory, invalidated only when
// exp.memory.buffer is detached/grown or the backing pointer/length changes.
let viewBuf: ArrayBufferLike | null = null;
let vfView: Float64Array | null = null;
let vfPtr = -1;
let viView: Int32Array | null = null;
let viPtr = -1;
let teamView: Int32Array | null = null;
let teamPtr = -1;
let teamCap = 0;
let laterView: Float64Array | null = null;
let laterPtr = -1;
let laterCap = 0;
let actFView: Float64Array | null = null;
let actFPtr = -1;
let actFCap = 0;
let actIView: Int32Array | null = null;
let actIPtr = -1;
let actICap = 0;
let batchInFView: Float64Array | null = null;
let batchInFPtr = -1;
let batchInFCap = 0;
let batchInIView: Int32Array | null = null;
let batchInIPtr = -1;
let batchInICap = 0;
let batchOutFView: Float64Array | null = null;
let batchOutFPtr = -1;
let batchOutFCap = 0;
let batchOutIView: Int32Array | null = null;
let batchOutIPtr = -1;
let batchOutICap = 0;
let afObsFView: Float64Array | null = null;
let afObsFPtr = -1;
let afObsFCap = 0;
let afObsIView: Int32Array | null = null;
let afObsIPtr = -1;
let afObsICap = 0;
let afCountsView: Int32Array | null = null;
let afCountsPtr = -1;
let afSamplesView: Float32Array | null = null;
let afSamplesPtr = -1;
let objFView: Float64Array | null = null;
let objFPtr = -1;
let objFCap = 0;
let objIView: Int32Array | null = null;
let objIPtr = -1;
let objICap = 0;
let simTickOutView: Float64Array | null = null;
let simTickOutPtr = -1;
let simOutFView: Float64Array | null = null;
let simOutFPtr = -1;
let simOutIView: Int32Array | null = null;
let simOutIPtr = -1;
let simHitsView: Int32Array | null = null;
let simHitsPtr = -1;
let simHitsCap = 0;
let fixedVfPtr = -1;
let fixedViPtr = -1;
let fixedAfCountsPtr = -1;
let fixedAfSamplesPtr = -1;
const batchResultScratch: WasmBatchResultViews = {
    f64: new Float64Array(0),
    i32: new Int32Array(0),
};

export interface WasmAngleObstacle {
    x: number;
    y: number;
    active: boolean;
    isGhost?: boolean;
    placementScale: number;
    blocker: number;
    scale: number;
    willBreak: boolean;
    sid: number;
}

export interface WasmAngleResultViews {
    total: number;
    counts: Int32Array;
    samples: Float32Array;
}

const angleResultScratch: WasmAngleResultViews = {
    total: 0,
    counts: new Int32Array(0),
    samples: new Float32Array(0),
};

function ensureBuffer(mem: WebAssembly.Memory): ArrayBufferLike {
    const buf = mem.buffer;
    if (buf !== viewBuf) {
        viewBuf = buf;
        vfView = null;
        viView = null;
        teamView = null;
        laterView = null;
        actFView = null;
        actIView = null;
        batchInFView = null;
        batchInIView = null;
        batchOutFView = null;
        batchOutIView = null;
        afObsFView = null;
        afObsIView = null;
        afCountsView = null;
        afSamplesView = null;
        objFView = null;
        objIView = null;
        simOutFView = null;
        simOutIView = null;
        simTickOutView = null;
        simHitsView = null;
    }
    return buf;
}

export function initFalconWasm(): void {
    if (initAttempted) return;
    initAttempted = true;
    if (typeof WebAssembly === "undefined" || typeof DecompressionStream === "undefined") return;
    void getFalconWasmModule()
        .then((mod) => WebAssembly.instantiate(mod, {}))
        .then((instance) => {
            const exp = instance.exports as unknown as FalconWasmExports;
            if (
                exp &&
                exp.memory instanceof WebAssembly.Memory &&
                typeof exp.sim_sync_objects === "function" &&
                typeof exp.sim_run === "function" &&
                typeof exp.sim_run_batch === "function"
            ) {
                cachedExports = exp;
                fixedVfPtr = exp.sim_victim_f64_ptr();
                fixedViPtr = exp.sim_victim_i32_ptr();
                fixedAfCountsPtr = exp.af_out_counts_ptr ? exp.af_out_counts_ptr() : -1;
                fixedAfSamplesPtr = exp.af_out_samples_ptr ? exp.af_out_samples_ptr() : -1;
            }
        })
        .catch(() => {
            cachedExports = null;
        });
}

export function getFalconWasm(): FalconWasmExports | null {
    if (!initAttempted) initFalconWasm();
    return cachedExports;
}

// Kick off non-blocking WASM decompression & compilation on module load.
initFalconWasm();

// Last fully synced world, for incremental (flag/dir only) updates.
const syncedRefs: (Readonly<GameObjectSimulationState> | undefined)[] = [];
let syncedCount = -1;
let syncedFlags = new Int32Array(0);
let syncedDir = new Float64Array(0);
let syncedSid = new Int32Array(0);
let patchIdx = new Int32Array(64);
let patchFlags = new Int32Array(64);
let patchDir = new Float64Array(64);
/** Diagnostics: full resyncs, incremental patches, version bumps with nothing to send. */
export const simSyncStats = { full: 0, patched: 0, unchanged: 0 };
/** Set false to always copy the whole world (old behaviour). */
export const simSyncConfig = { incremental: true, minObjects: 128 };

function objectFlags(o: Readonly<GameObjectSimulationState>): number {
    return (o.active ? 1 : 0) |
        (o.ignoreCollision ? 2 : 0) |
        (o.trap ? 4 : 0) |
        (o.teleport ? 8 : 0);
}

export function syncSimWorldToWasm(
    simObjects: readonly Readonly<GameObjectSimulationState>[],
    worldVersion: number
): boolean {
    const exp = getFalconWasm();
    if (!exp) return false;
    if (worldVersion === syncedWorldVersion && simObjects === syncedWorld && simObjects.length === syncedCount) return true;

    const count = simObjects.length;

    // Same object identities in the same order: positions, scales, SIDs and
    // owners cannot have changed, only active/ghost state and rotation.
    // Small worlds copy faster than they diff (see tests/sim-sync-bench.mjs).
    if (simSyncConfig.incremental && count >= simSyncConfig.minObjects && count === syncedCount && simObjects === syncedWorld &&
        exp.sim_patch_objects && exp.sim_patch_i32_ptr && exp.sim_patch_f64_ptr) {
        // A mismatch falls through to a full copy, replacing any partial diff.
        let changed = 0;
        let i = 0;
        for (; i < count; i++) {
            const o = simObjects[i];
            if (o !== syncedRefs[i] || o.sid !== syncedSid[i]) break;
            const flags = objectFlags(o);
            const dir = o.boostSpeed ? (o.dir || 0) : syncedDir[i];
            if (flags !== syncedFlags[i] || dir !== syncedDir[i]) {
                if (changed === patchIdx.length) {
                    const grow = changed * 2;
                    const ni = new Int32Array(grow); ni.set(patchIdx); patchIdx = ni;
                    const nf = new Int32Array(grow); nf.set(patchFlags); patchFlags = nf;
                    const nd = new Float64Array(grow); nd.set(patchDir); patchDir = nd;
                }
                patchIdx[changed] = i;
                patchFlags[changed] = flags;
                patchDir[changed] = dir;
                syncedFlags[i] = flags;
                syncedDir[i] = dir;
                changed++;
            }
        }
        if (i === count) {
            if (changed > 0) {
                const ip = exp.sim_patch_i32_ptr!(changed);
                const fp = exp.sim_patch_f64_ptr!(changed);
                const buf = ensureBuffer(exp.memory);
                const iv = new Int32Array(buf, ip, changed * 2);
                const fv = new Float64Array(buf, fp, changed);
                for (let k = 0; k < changed; k++) {
                    iv[k * 2] = patchIdx[k];
                    iv[k * 2 + 1] = patchFlags[k];
                    fv[k] = patchDir[k];
                }
                exp.sim_patch_objects(changed);
                simSyncStats.patched++;
            } else {
                simSyncStats.unchanged++;
            }
            syncedWorldVersion = worldVersion;
            return true;
        }
    }

    const fPtr = exp.sim_obj_f64_ptr(count);
    const iPtr = exp.sim_obj_i32_ptr(count);
    const buf = ensureBuffer(exp.memory);
    const fNeeded = count * 6;
    const iNeeded = count * 4;
    if (!objFView || objFPtr !== fPtr || objFCap < fNeeded) {
        objFPtr = fPtr;
        objFCap = fNeeded;
        objFView = new Float64Array(buf, fPtr, fNeeded);
    }
    if (!objIView || objIPtr !== iPtr || objICap < iNeeded) {
        objIPtr = iPtr;
        objICap = iNeeded;
        objIView = new Int32Array(buf, iPtr, iNeeded);
    }
    const fView = objFView;
    const iView = objIView;
    if (syncedFlags.length < count) {
        syncedFlags = new Int32Array(count * 2);
        syncedDir = new Float64Array(count * 2);
        syncedSid = new Int32Array(count * 2);
    }

    for (let i = 0; i < count; i++) {
        const o = simObjects[i];
        const fi = i * 6;
        const dir = o.dir || 0;
        fView[fi] = o.x;
        fView[fi + 1] = o.y;
        fView[fi + 2] = o.scale;
        fView[fi + 3] = o.dmg || 0;
        fView[fi + 4] = o.boostSpeed || 0;
        fView[fi + 5] = dir;

        const ii = i * 4;
        const flags = objectFlags(o);
        iView[ii] = o.sid;
        iView[ii + 1] = o.type ?? -1;
        iView[ii + 2] = o.ownerSID ?? -1;
        iView[ii + 3] = flags;

        syncedRefs[i] = o;
        syncedFlags[i] = flags;
        syncedDir[i] = dir;
        syncedSid[i] = o.sid;
    }
    syncedRefs.length = count;
    syncedWorld = simObjects;
    syncedCount = count;

    exp.sim_sync_objects(count);
    simSyncStats.full++;
    syncedWorldVersion = worldVersion;
    return true;
}

export function runSimBatchWasm(
    victim: Readonly<PlayerSimulationState>,
    isMe: boolean,
    teamSids: readonly number[] | Set<number> | undefined,
    laterPlayers: readonly { real_position: { x: number; y: number } }[],
    candidates: readonly WasmBatchPlacementInput[],
    batchCount: number,
    ticks: number,
    extraActions: readonly WasmBatchAction[],
    extraActionCount: number,
    ignoreObjSid: number,
    optFlags: number
): WasmBatchResultViews | null {
    const exp = getFalconWasm();
    if (!exp ||
        !Number.isSafeInteger(batchCount) || batchCount <= 0 || batchCount > candidates.length ||
        !Number.isSafeInteger(extraActionCount) || extraActionCount < 0 || extraActionCount > extraActions.length) {
        return null;
    }

    const mem = exp.memory;

    const pVf = fixedVfPtr >= 0 ? fixedVfPtr : exp.sim_victim_f64_ptr();
    let buf = ensureBuffer(mem);
    if (!vfView || vfPtr !== pVf) {
        vfPtr = pVf;
        vfView = new Float64Array(buf, pVf, 11);
    }
    vfView[0] = victim.x;
    vfView[1] = victim.y;
    vfView[2] = victim.velX;
    vfView[3] = victim.velY;
    vfView[4] = victim.scale;
    vfView[5] = victim.health;
    vfView[6] = victim.maxHealth;
    vfView[7] = victim.slowMult;
    vfView[8] = victim.spikeDamages;
    vfView[9] = 1.0;
    vfView[10] = 0.75;

    const pVi = fixedViPtr >= 0 ? fixedViPtr : exp.sim_victim_i32_ptr();
    if (!viView || viPtr !== pVi) {
        viPtr = pVi;
        viView = new Int32Array(buf, pVi, 5);
    }
    viView[0] = victim.sid;
    viView[1] = victim.skinIndex;
    viView[2] = victim.lockMove ? 1 : 0;
    viView[3] = isMe ? 1 : 0;
    viView[4] = isWaterImmuneSkin(victim.skinIndex) ? 1 : 0;

    let teamCount = 0;
    if (teamSids) {
        if (teamSids instanceof Set) {
            teamCount = teamSids.size;
            if (teamCount > 0) {
                const ptr = exp.sim_team_ptr(teamCount);
                buf = ensureBuffer(mem);
                if (!teamView || teamPtr !== ptr || teamCap < teamCount) {
                    teamPtr = ptr;
                    teamCap = teamCount;
                    teamView = new Int32Array(buf, ptr, teamCount);
                }
                let idx = 0;
                for (const sid of teamSids) teamView[idx++] = sid;
            }
        } else {
            teamCount = teamSids.length;
            if (teamCount > 0) {
                const ptr = exp.sim_team_ptr(teamCount);
                buf = ensureBuffer(mem);
                if (!teamView || teamPtr !== ptr || teamCap < teamCount) {
                    teamPtr = ptr;
                    teamCap = teamCount;
                    teamView = new Int32Array(buf, ptr, teamCount);
                }
                for (let i = 0; i < teamCount; i++) teamView[i] = teamSids[i];
            }
        }
    }

    const laterCount = laterPlayers.length;
    if (laterCount > 0) {
        const ptr = exp.sim_later_players_ptr(laterCount);
        buf = ensureBuffer(mem);
        const needed = laterCount * 2;
        if (!laterView || laterPtr !== ptr || laterCap < needed) {
            laterPtr = ptr;
            laterCap = needed;
            laterView = new Float64Array(buf, ptr, needed);
        }
        for (let i = 0; i < laterCount; i++) {
            const p = laterPlayers[i].real_position;
            laterView[i * 2] = p.x;
            laterView[i * 2 + 1] = p.y;
        }
    }

    if (extraActionCount > 0) {
        const fp = exp.sim_actions_f64_ptr(extraActionCount);
        const ip = exp.sim_actions_i32_ptr(extraActionCount);
        buf = ensureBuffer(mem);
        const fNeeded = extraActionCount * 5;
        const iNeeded = extraActionCount * 4;
        if (!actFView || actFPtr !== fp || actFCap < fNeeded) {
            actFPtr = fp;
            actFCap = fNeeded;
            actFView = new Float64Array(buf, fp, fNeeded);
        }
        if (!actIView || actIPtr !== ip || actICap < iNeeded) {
            actIPtr = ip;
            actICap = iNeeded;
            actIView = new Int32Array(buf, ip, iNeeded);
        }
        for (let i = 0; i < extraActionCount; i++) {
            const a = extraActions[i];
            const fi = i * 5;
            actFView[fi] = a.x;
            actFView[fi + 1] = a.y;
            actFView[fi + 2] = a.knockPower;
            actFView[fi + 3] = a.damage;
            actFView[fi + 4] = 0;

            const ii = i * 4;
            actIView[ii] = a.tick;
            actIView[ii + 1] = a.kind;
            actIView[ii + 2] = 0;
            actIView[ii + 3] = 0;
        }
    }

    const bfp = exp.sim_batch_in_f64_ptr(batchCount);
    const bip = exp.sim_batch_in_i32_ptr(batchCount);
    buf = ensureBuffer(mem);
    const bfNeeded = batchCount * 4;
    const biNeeded = batchCount * 3;
    if (!batchInFView || batchInFPtr !== bfp || batchInFCap < bfNeeded) {
        batchInFPtr = bfp;
        batchInFCap = bfNeeded;
        batchInFView = new Float64Array(buf, bfp, bfNeeded);
    }
    if (!batchInIView || batchInIPtr !== bip || batchInICap < biNeeded) {
        batchInIPtr = bip;
        batchInICap = biNeeded;
        batchInIView = new Int32Array(buf, bip, biNeeded);
    }
    for (let i = 0; i < batchCount; i++) {
        const c = candidates[i];
        batchInFView[i * 4] = c.x;
        batchInFView[i * 4 + 1] = c.y;
        batchInFView[i * 4 + 2] = c.scale;
        batchInFView[i * 4 + 3] = c.dmg;
        batchInIView[i * 3] = c.ownerSID;
        batchInIView[i * 3 + 1] = c.type;
        batchInIView[i * 3 + 2] = c.flags;
    }

    exp.sim_run_batch(batchCount, ticks, teamCount, laterCount, extraActionCount, ignoreObjSid, optFlags);

    const ofp = exp.sim_batch_out_f64_ptr();
    const oip = exp.sim_batch_out_i32_ptr();
    buf = ensureBuffer(mem);
    const ofNeeded = batchCount * WASM_BATCH_F64_STRIDE;
    const oiNeeded = batchCount * WASM_BATCH_I32_STRIDE;
    if (!batchOutFView || batchOutFPtr !== ofp || batchOutFCap !== ofNeeded) {
        batchOutFPtr = ofp;
        batchOutFCap = ofNeeded;
        batchOutFView = new Float64Array(buf, ofp, ofNeeded);
    }
    if (!batchOutIView || batchOutIPtr !== oip || batchOutICap !== oiNeeded) {
        batchOutIPtr = oip;
        batchOutICap = oiNeeded;
        batchOutIView = new Int32Array(buf, oip, oiNeeded);
    }
    batchResultScratch.f64 = batchOutFView;
    batchResultScratch.i32 = batchOutIView;
    return batchResultScratch;
}

export function computeAnglesWasm(
    obstacles: readonly (WasmAngleObstacle | undefined)[],
    normX: number,
    normY: number,
    nextX: number,
    nextY: number,
    spikeOffset: number,
    spikeScale: number,
    trapOffset: number,
    trapScale: number,
    budget: number,
    hasSpike: boolean,
    hasTrap: boolean,
    isOurs: boolean,
    preplace: boolean,
    ourTrapSid: number
): WasmAngleResultViews | null {
    const exp = getFalconWasm();
    if (
        !exp ||
        !exp.af_obs_f64_ptr ||
        !exp.af_obs_i32_ptr ||
        !exp.af_out_counts_ptr ||
        !exp.af_out_samples_ptr ||
        !exp.af_compute
    ) {
        return null;
    }

    const rawLen = obstacles.length;
    const mem = exp.memory;
    let written = 0;

    if (rawLen > 0) {
        const fp = exp.af_obs_f64_ptr(rawLen);
        const ip = exp.af_obs_i32_ptr(rawLen);
        const buf = ensureBuffer(mem);
        const fNeeded = rawLen * 4;
        if (!afObsFView || afObsFPtr !== fp || afObsFCap < fNeeded) {
            afObsFPtr = fp;
            afObsFCap = fNeeded;
            afObsFView = new Float64Array(buf, fp, fNeeded);
        }
        if (!afObsIView || afObsIPtr !== ip || afObsICap < rawLen) {
            afObsIPtr = ip;
            afObsICap = rawLen;
            afObsIView = new Int32Array(buf, ip, rawLen);
        }

        for (let i = 0; i < rawLen; i++) {
            const o = obstacles[i];
            if (!o || !o.active || o.isGhost) continue;
            const opening = preplace && o.willBreak;
            const fi = written * 4;
            afObsFView[fi] = o.x;
            afObsFView[fi + 1] = o.y;
            afObsFView[fi + 2] = o.placementScale;
            afObsFView[fi + 3] = o.blocker || o.scale;
            afObsIView[written] =
                (o.blocker ? 1 : 0) |
                (opening ? 2 : 0) |
                (opening && isOurs && ourTrapSid === o.sid ? 4 : 0);
            written++;
        }
    }

    const flags =
        (hasSpike ? 1 : 0) |
        (hasTrap ? 2 : 0) |
        (isOurs ? 4 : 0) |
        (preplace ? 8 : 0);

    const total = exp.af_compute(
        written,
        normX,
        normY,
        nextX,
        nextY,
        spikeOffset,
        spikeScale,
        trapOffset,
        trapScale,
        budget,
        flags
    );

    const cp = fixedAfCountsPtr >= 0 ? fixedAfCountsPtr : exp.af_out_counts_ptr();
    const sp = fixedAfSamplesPtr >= 0 ? fixedAfSamplesPtr : exp.af_out_samples_ptr();
    const buf = ensureBuffer(mem);
    if (!afCountsView || afCountsPtr !== cp) {
        afCountsPtr = cp;
        afCountsView = new Int32Array(buf, cp, 4);
    }
    if (!afSamplesView || afSamplesPtr !== sp) {
        afSamplesPtr = sp;
        afSamplesView = new Float32Array(buf, sp, 280);
    }

    angleResultScratch.total = total;
    angleResultScratch.counts = afCountsView;
    angleResultScratch.samples = afSamplesView;
    return angleResultScratch;
}


// ---------------------------------------------------------------------------
// Single simulation (MovementPhysicsSimulator.simulate)
// ---------------------------------------------------------------------------

export const SIM_ACTION_KNOCKBACK = 1;
export const SIM_ACTION_PLACE = 2;
export const SIM_ACTION_DAMAGE = 3;
export const SIM_OPT_CLEAR_VELOCITY = 1;
export const SIM_OPT_GATHER_RAW_DAMAGE = 2;
export const SIM_PLACE_FLAG_BOOST = 16;

export function isWaterImmuneSkin(skinIndex: number): boolean {
    return !!hatMap.get(skinIndex)?.watrImm;
}

export interface WasmSimActionViews {
    f64: Float64Array; // stride 5: x, y, scale_or_knock, dmg, extra
    i32: Int32Array;   // stride 4: tick, kind, owner_sid, flags
}

const actionViewsScratch: WasmSimActionViews = {
    f64: new Float64Array(0),
    i32: new Int32Array(0),
};

/**
 * Reserves `count` action slots in WASM memory and returns views over them.
 * Must be called before runSimWasm; the views are invalid after the next
 * call into WASM that can grow memory.
 */
export function reserveSimActionsWasm(count: number): WasmSimActionViews | null {
    const exp = cachedExports;
    if (!exp || count <= 0) return null;
    const fp = exp.sim_actions_f64_ptr(count);
    const ip = exp.sim_actions_i32_ptr(count);
    const buf = ensureBuffer(exp.memory);
    const fNeeded = count * 5;
    const iNeeded = count * 4;
    if (!actFView || actFPtr !== fp || actFCap < fNeeded) {
        actFPtr = fp;
        actFCap = fNeeded;
        actFView = new Float64Array(buf, fp, fNeeded);
    }
    if (!actIView || actIPtr !== ip || actICap < iNeeded) {
        actIPtr = ip;
        actICap = iNeeded;
        actIView = new Int32Array(buf, ip, iNeeded);
    }
    actionViewsScratch.f64 = actFView;
    actionViewsScratch.i32 = actIView;
    return actionViewsScratch;
}

export interface WasmSingleResultViews {
    f64: Float64Array;  // finalX, finalY, totalDamage, velX, velY, health, spikeDamages, slowMult
    i32: Int32Array;    // spikesHit, trapped, pitTrapped, teleported, oneTicked, trapSid, hitCount, skinIndex, lockMove
    hits: Int32Array;   // unique damaging object SIDs (first `i32[6]` entries)
}

const singleResultScratch: WasmSingleResultViews = {
    f64: new Float64Array(0),
    i32: new Int32Array(0),
    hits: new Int32Array(0),
};

/**
 * Runs one simulation against the world last passed to syncSimWorldToWasm.
 * Actions must already be written through reserveSimActionsWasm(actionCount)
 * (actions after the victim/team/later buffers are written are fine: the
 * buffers are independent).
 */
export function runSimWasm(
    victim: Readonly<PlayerSimulationState>,
    isMe: boolean,
    teamSids: readonly number[],
    teamCount: number,
    laterPlayers: readonly { real_position: { x: number; y: number } }[],
    laterCount: number,
    actionCount: number,
    ticks: number,
    ignoreObjSid: number,
    optFlags: number
): WasmSingleResultViews | null {
    const exp = cachedExports;
    if (!exp) return null;
    const mem = exp.memory;
    let buf = ensureBuffer(mem);

    const pVf = fixedVfPtr;
    if (!vfView || vfPtr !== pVf) {
        vfPtr = pVf;
        vfView = new Float64Array(buf, pVf, 11);
    }
    vfView[0] = victim.x;
    vfView[1] = victim.y;
    vfView[2] = victim.velX;
    vfView[3] = victim.velY;
    vfView[4] = victim.scale;
    vfView[5] = victim.health;
    vfView[6] = victim.maxHealth;
    vfView[7] = victim.slowMult;
    vfView[8] = victim.spikeDamages;
    vfView[9] = 1.0;
    vfView[10] = 0.75;

    const pVi = fixedViPtr;
    if (!viView || viPtr !== pVi) {
        viPtr = pVi;
        viView = new Int32Array(buf, pVi, 5);
    }
    viView[0] = victim.sid;
    viView[1] = victim.skinIndex;
    viView[2] = victim.lockMove ? 1 : 0;
    viView[3] = isMe ? 1 : 0;
    viView[4] = isWaterImmuneSkin(victim.skinIndex) ? 1 : 0;

    if (teamCount > 0) {
        const ptr = exp.sim_team_ptr(teamCount);
        buf = ensureBuffer(mem);
        if (!teamView || teamPtr !== ptr || teamCap < teamCount) {
            teamPtr = ptr;
            teamCap = teamCount;
            teamView = new Int32Array(buf, ptr, teamCount);
        }
        for (let i = 0; i < teamCount; i++) teamView[i] = teamSids[i];
    }

    if (laterCount > 0) {
        const ptr = exp.sim_later_players_ptr(laterCount);
        buf = ensureBuffer(mem);
        const needed = laterCount * 2;
        if (!laterView || laterPtr !== ptr || laterCap < needed) {
            laterPtr = ptr;
            laterCap = needed;
            laterView = new Float64Array(buf, ptr, needed);
        }
        for (let i = 0; i < laterCount; i++) {
            const p = laterPlayers[i].real_position;
            laterView[i * 2] = p.x;
            laterView[i * 2 + 1] = p.y;
        }
    }

    exp.sim_run(ticks, teamCount, laterCount, actionCount, ignoreObjSid, optFlags);

    buf = ensureBuffer(mem);
    const ofp = exp.sim_out_f64_ptr();
    const oip = exp.sim_out_i32_ptr();
    if (!simOutFView || simOutFPtr !== ofp) {
        simOutFPtr = ofp;
        simOutFView = new Float64Array(buf, ofp, 8);
    }
    if (!simOutIView || simOutIPtr !== oip) {
        simOutIPtr = oip;
        simOutIView = new Int32Array(buf, oip, 9);
    }
    const hitCount = simOutIView[6];
    if (hitCount > 0) {
        const hp = exp.sim_out_hits_ptr();
        if (!simHitsView || simHitsPtr !== hp || simHitsCap < hitCount) {
            simHitsPtr = hp;
            simHitsCap = hitCount;
            simHitsView = new Int32Array(buf, hp, simHitsCap);
        }
        singleResultScratch.hits = simHitsView;
    }
    singleResultScratch.f64 = simOutFView;
    singleResultScratch.i32 = simOutIView;
    return singleResultScratch;
}


// ---------------------------------------------------------------------------
// Single tick with movement (MovementPhysicsSimulator.simTick)
// ---------------------------------------------------------------------------

function writeVictimAndContext(
    exp: FalconWasmExports,
    victim: Readonly<PlayerSimulationState>,
    isMe: boolean,
    moveSpdMult: number,
    snowMult: number,
    waterImmune: boolean,
    teamSids: readonly number[],
    teamCount: number,
    laterPlayers: readonly { real_position: { x: number; y: number } }[],
    laterCount: number
) {
    const mem = exp.memory;
    let buf = ensureBuffer(mem);
    if (!vfView || vfPtr !== fixedVfPtr) {
        vfPtr = fixedVfPtr;
        vfView = new Float64Array(buf, fixedVfPtr, 11);
    }
    vfView[0] = victim.x;
    vfView[1] = victim.y;
    vfView[2] = victim.velX;
    vfView[3] = victim.velY;
    vfView[4] = victim.scale;
    vfView[5] = victim.health;
    vfView[6] = victim.maxHealth;
    vfView[7] = victim.slowMult;
    vfView[8] = victim.spikeDamages;
    vfView[9] = moveSpdMult;
    vfView[10] = snowMult;

    if (!viView || viPtr !== fixedViPtr) {
        viPtr = fixedViPtr;
        viView = new Int32Array(buf, fixedViPtr, 5);
    }
    viView[0] = victim.sid;
    viView[1] = victim.skinIndex;
    viView[2] = victim.lockMove ? 1 : 0;
    viView[3] = isMe ? 1 : 0;
    viView[4] = waterImmune ? 1 : 0;

    if (teamCount > 0) {
        const ptr = exp.sim_team_ptr(teamCount);
        buf = ensureBuffer(mem);
        if (!teamView || teamPtr !== ptr || teamCap < teamCount) {
            teamPtr = ptr;
            teamCap = teamCount;
            teamView = new Int32Array(buf, ptr, teamCount);
        }
        for (let i = 0; i < teamCount; i++) teamView[i] = teamSids[i];
    }

    if (laterCount > 0) {
        const ptr = exp.sim_later_players_ptr(laterCount);
        buf = ensureBuffer(mem);
        const needed = laterCount * 2;
        if (!laterView || laterPtr !== ptr || laterCap < needed) {
            laterPtr = ptr;
            laterCap = needed;
            laterView = new Float64Array(buf, ptr, needed);
        }
        for (let i = 0; i < laterCount; i++) {
            const p = laterPlayers[i].real_position;
            laterView[i * 2] = p.x;
            laterView[i * 2 + 1] = p.y;
        }
    }
}

/**
 * One simTick in Rust against the world last synced with syncSimWorldToWasm.
 * Returns [x, y, velX, velY, health, spikeDamages, slowMult, lockMove] or null.
 */
export function runSimTickWasm(
    victim: Readonly<PlayerSimulationState>,
    isMe: boolean,
    moveDir: number | null,
    moveSpdMult: number,
    snowMult: number,
    waterImmune: boolean,
    teamSids: readonly number[],
    teamCount: number,
    laterPlayers: readonly { real_position: { x: number; y: number } }[],
    laterCount: number,
    ignoreObjSid: number,
    optFlags: number
): Float64Array | null {
    const exp = cachedExports;
    if (!exp || !exp.sim_tick || !exp.sim_tick_out_ptr) return null;
    writeVictimAndContext(exp, victim, isMe, moveSpdMult, snowMult, waterImmune, teamSids, teamCount, laterPlayers, laterCount);
    const hasDir = typeof moveDir === "number";
    exp.sim_tick(hasDir ? moveDir : 0, hasDir ? 1 : 0, teamCount, laterCount, ignoreObjSid, optFlags);
    const buf = ensureBuffer(exp.memory);
    const ptr = exp.sim_tick_out_ptr();
    if (!simTickOutView || simTickOutPtr !== ptr) {
        simTickOutPtr = ptr;
        simTickOutView = new Float64Array(buf, ptr, 8);
    }
    return simTickOutView;
}

// ---------------------------------------------------------------------------
// AutoPusher.calculatePushVector weighting loop
// ---------------------------------------------------------------------------

interface PusherSpike { x: number; y: number; scale: number; getScale(): number }
interface PusherRing { x: number; y: number; willBreak?: boolean }

const pusherOut = new Float64Array(3);

/**
 * Runs the spike weighting loop in Rust. `localSpikes[0..localCount)` are the
 * hostile spikes near the enemy, `target` the closest one (processed first),
 * `targetLocal` its index in localSpikes or -1. Returns [pushX, pushY, slot]
 * where slot is a localSpikes index, `localCount` for the target, or -1.
 */
export function computePushVectorWasm(
    localSpikes: readonly PusherSpike[],
    localCount: number,
    target: PusherSpike,
    targetLocal: number,
    rings: readonly PusherRing[],
    enemyRing: number,
    enemyX: number,
    enemyY: number,
    trapX: number,
    trapY: number,
    pushX: number,
    pushY: number,
    ringMode: boolean
): Float64Array | null {
    const exp = cachedExports as (FalconWasmExports & {
        ap_spikes_ptr?(n: number): number;
        ap_rings_ptr?(n: number): number;
        ap_out_ptr?(): number;
        ap_push_vector?(l: number, t: number, r: number, er: number, ex: number, ey: number, tx: number, ty: number, px: number, py: number, rm: number): void;
    }) | null;
    if (!exp || !exp.ap_spikes_ptr || !exp.ap_rings_ptr || !exp.ap_out_ptr || !exp.ap_push_vector) return null;

    const ringCount = rings.length;
    const sp = exp.ap_spikes_ptr(localCount + 1);
    const rp = ringCount > 0 ? exp.ap_rings_ptr(ringCount) : 0;
    const buf = ensureBuffer(exp.memory);
    const sv = new Float64Array(buf, sp, (localCount + 1) * 4);
    for (let i = 0; i < localCount; i++) {
        const s = localSpikes[i];
        const k = i * 4;
        sv[k] = s.x;
        sv[k + 1] = s.y;
        sv[k + 2] = s.scale;
        sv[k + 3] = s.getScale();
    }
    const k = localCount * 4;
    sv[k] = target.x;
    sv[k + 1] = target.y;
    sv[k + 2] = target.scale;
    sv[k + 3] = target.getScale();
    if (ringCount > 0) {
        const rv = new Float64Array(buf, rp, ringCount * 3);
        for (let i = 0; i < ringCount; i++) {
            const r = rings[i];
            rv[i * 3] = r.x;
            rv[i * 3 + 1] = r.y;
            rv[i * 3 + 2] = r.willBreak ? 1 : 0;
        }
    }
    exp.ap_push_vector(localCount, targetLocal, ringCount, enemyRing, enemyX, enemyY, trapX, trapY, pushX, pushY, ringMode ? 1 : 0);
    const out = new Float64Array(ensureBuffer(exp.memory), exp.ap_out_ptr(), 3);
    pusherOut[0] = out[0];
    pusherOut[1] = out[1];
    pusherOut[2] = out[2];
    return pusherOut;
}
