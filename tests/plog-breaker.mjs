// Trap encounter report from Falcon packet logs (.fpl, written by PacketRecorder.compileBinaryLog).
// Usage: node tests/plog-breaker.mjs <file.fpl|dir> [...] [--ticks] [--shadow] [--hits] [--json out.json]
//
// Record layout: f64 timestamp, i32 len, msgpack [type, data], i32 brainLen, msgpack ModBrainState (on "a" only).
// Packets between two "a" (UPDATE_PLAYERS) belong to the later tick's batch; the brain on an "a" packet is the
// mod's state after that tick. Trap HP comes from the mod's own estimate ("p" custom packet), not the server.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { decode } = require("@msgpack/msgpack");

const WEAPON_NAMES = ["toolHammer", "handAxe", "greatAxe", "shortSword", "katana", "polearm", "bat", "daggers", "stick",
    "bow", "greatHammer", "shield", "crossbow", "repeater", "mcGrabby", "musket"];
const HAT_NAMES = { 0: "none", 6: "soldier", 7: "bull", 11: "spikeGear", 12: "booster", 22: "emp", 40: "tank", 53: "turret", 31: "flipper", 15: "winter", 26: "barbarian", 20: "samurai", 13: "medic", 45: "clown" };
const TAIL_NAMES = { 0: "none", 11: "monkey", 19: "shadow", 18: "blood", 21: "cxWings", 13: "angel" };
const PIT_TRAP = 15;

export function readFpl(file) {
    const buf = readFileSync(file);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const records = [];
    let off = 0;
    while (off + 16 <= buf.length) {
        const ts = view.getFloat64(off, true);
        const len = view.getInt32(off + 8, true);
        off += 12;
        if (len <= 0 || len > buf.length - off - 4) throw new Error(`Invalid packet length at ${off - 12}`);
        const pkt = decode(buf.subarray(off, off + len));
        off += len;
        const blen = view.getInt32(off, true);
        off += 4;
        if (blen < 0 || blen > buf.length - off) throw new Error(`Invalid brain length at ${off - 4}`);
        const brain = blen ? decode(buf.subarray(off, off + blen)) : null;
        off += blen;
        records.push({ ts, type: pkt[0], data: pkt[1], brain });
    }
    if (off !== buf.length) throw new Error(`Incomplete final record at ${off}`);
    return records;
}

/** Group packets into ticks: every "a" closes a batch. */
export function buildTicks(records) {
    let mySid = -1;
    const objects = new Map(); // sid -> {x,y,id,owner,scale}
    const ticks = [];
    let batch = [];
    for (const r of records) {
        if (r.type === "C") mySid = r.data[0];
        if (r.type === "H") {
            const d = r.data[0];
            for (let i = 0; i + 7 < d.length; i += 8) {
                objects.set(d[i], { sid: d[i], x: d[i + 1], y: d[i + 2], scale: d[i + 4], id: d[i + 6], owner: d[i + 7] });
            }
        }
        if (r.type !== "a") { batch.push(r); continue; }
        const [positions, attributes] = r.data;
        const players = new Map();
        for (let i = 0; i + 3 < positions.length; i += 4) players.set(positions[i], { sid: positions[i], x: positions[i + 1], y: positions[i + 2], dir: positions[i + 3] / 100 });
        for (let i = 0; i + 9 < attributes.length; i += 10) {
            const p = players.get(attributes[i]) ?? { sid: attributes[i] };
            Object.assign(p, { buildIndex: attributes[i + 1], weaponIndex: attributes[i + 2], weaponVariant: attributes[i + 3], team: attributes[i + 4], skinIndex: attributes[i + 6], tailIndex: attributes[i + 7] });
            players.set(p.sid, p);
        }
        ticks.push({ ts: r.ts, brain: r.brain, players, batch, mySid });
        batch = [];
    }
    return { ticks, objects, mySid, trailing: batch };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function analyze(file) {
    const records = readFpl(file);
    const { ticks, mySid: finalSid, trailing } = buildTicks(records);
    const completeTicks = ticks.length;
    // A death export can close before the next player update. Keep the
    // terminal event, marking its tick as inferred rather than recorded.
    if (trailing.some(r => r.type === "P" || (r.type === "O" && r.data[0] === finalSid && r.data[1] <= 0))) {
        ticks.push({brain:null, players:new Map(), batch:trailing, mySid:finalSid});
    }
    let tick = 0;
    // Use the objects visible at each tick, never future replacements.
    const objects = new Map();
    const encounters = [];
    let cur = null;
    let lastEncounterEnd = -Infinity;
    const myHealth = { v: 100 };
    let died = null;

    // Whole-log facts for --shadow: our weapons and variants, enemy weapons (a held secondary hides the primary),
    // whether we own Tank Gear, our last swing tick per weapon, and the last rows before a death.
    const myWeapons = new Map(), enemyWeapons = new Map(), enemySwings = new Map(), lastSwing = {}, recent = [];
    let tankOwned = false;
    let seq = 0; // row order: a death batch repeats the last tick number

    for (let i = 0; i < ticks.length; i++) {
        const t = ticks[i];
        const b = t.brain;
        tick = b?.tick ?? tick + 1;
        const mySid = t.mySid;
        const me = t.players.get(mySid);
        let killedTrap = false;

        for (const r of t.batch) {
            if (r.type === "H") {
                const d = r.data[0];
                for (let j = 0; j + 7 < d.length; j += 8) {
                    if (d[j + 6] === PIT_TRAP) objects.set(d[j], {sid:d[j], x:d[j+1], y:d[j+2], id:PIT_TRAP, owner:d[j+7]});
                    else objects.delete(d[j]);
                }
            }
            if (r.type === "Q") objects.delete(r.data[0]);
            if (r.type === "O" && r.data[0] === mySid) {
                myHealth.v = r.data[1];
                if (r.data[1] <= 0 && !died) died = { tick, cause: null };
            }
            if (r.type === "P") died ??= { tick, cause: null };
        }

        for (const p of t.players.values()) {
            if (p.weaponIndex === undefined || p.buildIndex !== -1) continue;
            if (p.sid === mySid) myWeapons.set(p.weaponIndex, p.weaponVariant);
            else (enemyWeapons.get(p.sid) ?? enemyWeapons.set(p.sid, new Map()).get(p.sid)).set(p.weaponIndex, p.weaponVariant);
        }
        if (me?.skinIndex === 40) tankOwned = true;

        const trapped = b?.isTrapped == null ? null : !!b.isTrapped;
        if (trapped && !cur) {
            const td = b.trapData;
            let trap = null;
            for (const o of objects.values()) {
                if (o.id === PIT_TRAP && td && Math.abs(o.x - td.x) < 1 && Math.abs(o.y - td.y) < 1) { trap = o; break; }
            }
            cur = {
                file: path.basename(file), trapSid: trap?.sid ?? null, trapOwner: trap?.owner ?? null,
                enterTick: tick, startHp: 500, hp: 500, hits: [], holdOff: 0, antiPreHit: 0,
                firstAttackTick: null, firstHitTick: null, swingCount: 0, breakTick: null, reTrapAfter: tick - lastEncounterEnd, rows: [], enemyNear: 0,
                maxExpected: 0, deathTick: null, firstBreakDecisionTick: null, lastSwing: { ...lastSwing }
            };
        }

        const acts = b?.activityList ?? [];
        const row = {
            tick, hat: me?.skinIndex, tail: me?.tailIndex, wpn: me?.weaponIndex, build: me?.buildIndex,
            acts: acts.filter(a => /Break|HoldOff|antiPreHit|soldier|reload|Tank|tank|waitFor|objectBreaker|defense/i.test(a)),
            expected: b?.healingInternal?.expectedDamage ?? b?.totalDamage ?? 0,
            willDie: !!b?.healingInternal?.willDieIfDoNothing,
            sources: b?.sources ?? [], damages: b?.damages ?? [], hp: myHealth.v, seq: seq++,
            hpSteps: t.batch.filter(r => r.type === "O" && r.data[0] === mySid).map(r => r.data[1]),
            swings: [], trapHp: null, enemies: [], projectiles: 0, turretShots: 0
        };
        for (const r of t.batch) {
            if (r.type === "K") {
                const [sid, didHit, index] = r.data;
                if (sid === mySid) {
                    row.swings.push({ wpn: WEAPON_NAMES[index] ?? index, didHit });
                    lastSwing[index] = tick;
                } else {
                    row.enemies.push({ sid, swing: WEAPON_NAMES[index] ?? index });
                    (enemySwings.get(sid) ?? enemySwings.set(sid, []).get(sid)).push([row.seq, tick, index]);
                }
            }
            if (r.type === "p" && cur?.trapSid != null && r.data[0] === cur.trapSid) row.trapHp = r.data[1];
            if (r.type === "Q" && cur?.trapSid != null && r.data[0] === cur.trapSid) killedTrap = true;
            if (r.type === "X") row.projectiles++;
            if (r.type === "M") row.turretShots++;
        }
        if (me) {
            for (const p of t.players.values()) {
                if (p.sid === mySid || p.x === undefined) continue;
                if (p.team != null && p.team === me.team) continue;
                const d = dist(me, p);
                if (d > 400) continue;
                let e = row.enemies.find(x => x.sid === p.sid && !x.d);
                if (!e) { e = { sid: p.sid }; row.enemies.push(e); }
                Object.assign(e, { d: Math.round(d), wpn: WEAPON_NAMES[p.weaponIndex] ?? p.weaponIndex, hat: HAT_NAMES[p.skinIndex] ?? p.skinIndex });
            }
        }
        row.enemies = row.enemies.filter(e => e.d !== undefined || e.swing);
        recent.push(row);
        if (recent.length > 6) recent.shift();
        if (died && !died.rows) died.rows = recent.slice();

        if (cur) {
            if (row.enemies.some(e => e.d !== undefined && e.d < 300)) cur.enemyNear++;
            cur.maxExpected = Math.max(cur.maxExpected, row.expected);
            if (row.acts.includes("tankHoldOff")) cur.holdOff++;
            if (row.acts.includes("antiPreHit")) cur.antiPreHit++;
            if ((acts.includes("autoBreak") || acts.includes("autoBreakSpike")) && cur.firstBreakDecisionTick === null) cur.firstBreakDecisionTick = tick;
            for (const s of row.swings) {
                if (cur.firstAttackTick === null) cur.firstAttackTick = tick;
                cur.swingCount++;
                if (!s.didHit) continue;
                cur.firstHitTick ??= tick;
                cur.hits.push({ tick, didHit: s.didHit, wpn: s.wpn, hat: HAT_NAMES[row.hat] ?? row.hat, tail: TAIL_NAMES[row.tail] ?? row.tail, trapHpAfter: null });
            }
            // "p" is logged one tick after the swing (ModManager.nextTick): attach to the last hit without HP
            if (row.trapHp !== null) {
                const h = cur.hits.findLast(x => x.tick === tick - 1 && x.trapHpAfter === null);
                if (h) h.trapHpAfter = row.trapHp;
                cur.hp = row.trapHp;
            }
            cur.rows.push(row);
            if (died && died.tick === tick) cur.deathTick = tick;

            if (trapped === false || killedTrap || died) {
                cur.breakTick = !died && (killedTrap || trapped === false) ? tick : null;
                cur.endTick = tick;
                cur.escapeTicks = cur.endTick - cur.enterTick;
                cur.firstAttackDelay = cur.firstAttackTick === null ? null : cur.firstAttackTick - cur.enterTick;
                encounters.push(cur);
                lastEncounterEnd = tick;
                cur = null;
            }
        }
        if (died) {
            died.inferredTick = i === completeTicks;
            ticks.length = i + 1;
            break;
        }
    }
    if (cur) { cur.endTick = cur.rows.at(-1)?.tick; cur.escapeTicks = null; cur.truncated = true; encounters.push(cur); }
    // Do not infer an escape from death or a truncated recording.
    for (const e of encounters) {
        e.outcome = e.deathTick != null ? "death" : e.truncated ? "incomplete" : "escaped";
        if (e.outcome !== "escaped") e.escapeTicks = null;
    }
    const deathWindow = died ? ticks.filter(t => t.brain && t.brain.tick <= died.tick).slice(-60).map(({brain:b}) => ({
        tick:b.tick, trapped:!!b.isTrapped, expected:b.healingInternal?.expectedDamage ?? b.totalDamage ?? 0,
        damage:b.damages ?? [], sources:b.sources ?? [], actions:b.activityList ?? [],
        hat:b.hatUsed, tail:b.accUsed, ping:b.pingTime, runtime:b.modBrainRuntime
    })) : [];
    return { myWeapons, enemyWeapons, enemySwings, tankOwned, file: path.basename(file), mySid: finalSid, ticks: completeTicks, encounters, died, deathWindow };
}

// ------------------------------------------------------------------ --shadow: the new breaker on the logged encounters
// Offline estimate, not a game replay: it plays the real BreakPlanner with AutoBreaker.main's decision rules on each
// logged trap, using the logged threats. Limits: enemies do not react to our different timing; Tank permission is
// the old defense signal (tankHoldOff / expected >= HP) plus the new Tank risk estimated from logged positions and
// weapons (enemy reload and our exact reach are not logged); the chip weapon is assumed ready at the trap; trap HP
// starts at 500 and takes the model's damage.
let lib = null;
function loadLib() {
    if (lib) return lib;
    const { transformSync } = require("esbuild");
    const root = path.join(import.meta.dirname, "..", "mod-source", "src");
    const cfg = JSON.parse(readFileSync(path.join(root, "utils/utils/config/scriptConfiguration.json"), "utf8"));
    const run = (rel, req) => {
        const mod = { exports: {} };
        new Function("module", "exports", "require", transformSync(readFileSync(path.join(root, rel), "utf8"), { loader: "ts", format: "cjs" }).code)(mod, mod.exports, req);
        return mod.exports.default;
    };
    const items = run("utils/constants/items.ts", () => ({}));
    const P = run("core/mod/defense/utils/BreakPlanner.ts", () => ({ __esModule: true, default: cfg }));
    lib = { items, P, cfg, variant: v => cfg.WEAPON_VARIANTS[v]?.val ?? 1 };
    return lib;
}

const GREAT_HAMMER = 10, CHIP_WEAPONS = [4, 7]; // Katana, Daggers

/** Tank Gear risk at a decision row, as DefenseSystem.tankRisk counts it (shot in flight + worst melee hit in Tank reach). */
function tankRiskAt(res, row, trapped) {
    const { items, cfg, variant } = loadLib();
    const shot = row.projectiles > 0 && row.enemies.some(e => e.hat === "turret") ? 25 : 0;
    let mySpd = 0;
    if (!trapped) for (const id of res.myWeapons.keys()) mySpd = Math.max(mySpd, items.weapons[id]?.spdMult ?? 0);
    let worst = 0, by = null;
    for (const e of row.enemies) {
        const ws = e.d === undefined ? null : res.enemyWeapons.get(e.sid);
        if (!ws) continue;
        let spd = 0;
        for (const id of ws.keys()) spd = Math.max(spd, items.weapons[id]?.spdMult ?? 0);
        const step = (mySpd + spd) * 1.566 * cfg.SERVER_UPDATE_SPEED ** 2 * cfg.PLAYER_SPEED;
        const swings = res.enemySwings.get(e.sid) ?? [];
        for (const [id, v] of ws) {
            const w = items.weapons[id];
            if (!w || w.projectile !== undefined || !(w.dmg > 0) || e.d > w.range + 63 + step + 2) continue;
            // HealerUtils.isReloadThreat: ready by the next update. Assumes the weapon was held since its last swing.
            let last = -Infinity;
            for (const [sq, st, wid] of swings) if (wid === id && sq <= row.seq) last = st;
            if (row.tick - last < Math.ceil(w.speed / cfg.SERVER_UPDATE_SPEED - 1)) continue;
            const dmg = w.dmg * variant(v) * 1.5;
            if (dmg > worst) { worst = dmg; by = `${e.sid}:${WEAPON_NAMES[id]}@${e.d}px`; }
        }
    }
    return { risk: Math.max(row.expected, shot + worst), shot, worst, by };
}

/** Trap damage of the logged hits that hit something, with the logged hat. The trap broke on the last one. */
function oldDamage(res, e) {
    const { items, variant } = loadLib();
    let dmg = 0;
    for (const h of e.hits) {
        const id = WEAPON_NAMES.indexOf(h.wpn), w = items.weapons[id];
        if (!h.didHit || !w) continue;
        dmg += w.dmg * (w.sDmg ?? 1) * variant(res.myWeapons.get(id) ?? 0) * (h.hat === "tank" ? 3.3 : 1);
    }
    return dmg;
}

/**
 * New AutoBreaker on one logged encounter. newRisk false: the new timing with the old Tank permission (Tank unless
 * the old code held off for it). newRisk true: also the new Tank Gear check (DefenseSystem.isTankSafe estimated
 * from the log). Returns the estimated escape, or null without a Great Hammer or without logged trap hits.
 */
function replayNew(res, e, newRisk) {
    const { items, P, variant } = loadLib();
    if (!res.myWeapons.has(GREAT_HAMMER)) return null;
    const startHp = Math.min(500, oldDamage(res, e));
    if (!(startHp > 0)) return null;
    const inp = P.input, NEVER = P.NEVER;
    const gh = items.weapons[GREAT_HAMMER], ghS = gh.dmg * gh.sDmg * variant(res.myWeapons.get(GREAT_HAMMER));
    const chipId = CHIP_WEAPONS.find(id => res.myWeapons.has(id)) ?? -1;
    const chS = chipId < 0 ? 0 : items.weapons[chipId].dmg * variant(res.myWeapons.get(chipId));
    const mainCycle = P.cycleTicks(gh.speed), chipCycle = chipId < 0 ? 1 : P.cycleTicks(items.weapons[chipId].speed);
    const E = e.enterTick, s = e.lastSwing[GREAT_HAMMER];
    // A swing seen at tick s was decided at s - 1; the Hammer is ready again cycle + 1 decisions later.
    let mainLeft = s === undefined ? 0 : Math.max(0, s + mainCycle - E), chipLeft = 0, hp = startHp;
    const hits = [];
    const fill = (allowChip) => Object.assign(inp, {
        hp, hp2: 0, mainSoldier: ghS, mainTank: ghS * 3.3, mainCycle, mainLeft, chipSoldier: chS, chipTank: chS * 3.3,
        chipCycle, chipLeft, allowChip, forceAction: -1, forceTank: false
    });
    const choose = (tankNow, tankFrom) => {
        fill(false); inp.tankNow = tankNow; inp.tankFrom = tankFrom;
        let ticks = P.plan(), action = P.firstAction, tank = P.firstTank;
        if (chipId >= 0) {
            fill(true); inp.tankNow = tankNow; inp.tankFrom = tankFrom;
            const c = P.plan();
            if (c < ticks) { ticks = c; action = P.firstAction; tank = P.firstTank; }
        }
        return { action, tank };
    };
    const forced = (action, tank, tankFrom) => {
        fill(action === P.SWING_CHIP); Object.assign(inp, { tankNow: tank, tankFrom, forceAction: action, forceTank: tank });
        return P.plan();
    };
    for (let t = E; t < E + 80; t++) {
        const row = e.rows.find(r => r.tick === t) ?? e.rows.at(-1);
        // Old permission: Tank unless the old code held off for it. New: DefenseSystem.isTankSafe as well.
        const allowed = res.tankOwned && !row.acts.includes("tankHoldOff") && (!newRisk || tankRiskAt(res, row, true).risk < row.hp);
        const chipReady = chipId >= 0 && chipLeft === 0;
        if (mainLeft > 0 && !chipReady) { mainLeft--; continue; }
        let { action, tank } = choose(allowed, allowed ? 1 : NEVER);
        const swing = action === P.SWING_MAIN || action === P.SWING_CHIP;
        if (tank && swing) {
            const soldier1 = forced(action, false, 1), tank1 = forced(action, true, 1);
            tank = tank1 < soldier1 || forced(action, true, NEVER) < forced(action, false, NEVER);
            if (tank && row.acts.includes("antiPreHit")) ({ action, tank } = choose(false, 1));
        }
        if (action === P.SWING_MAIN) {
            hp -= tank ? ghS * 3.3 : ghS;
            mainLeft = mainCycle;
            hits.push(`${t + 1}:greatHammer/${tank ? "tank" : "soldier"}`);
        } else if (action === P.SWING_CHIP) {
            hp -= tank ? chS * 3.3 : chS;
            chipLeft = chipCycle;
            hits.push(`${t + 1}:${WEAPON_NAMES[chipId]}/${tank ? "tank" : "soldier"}`);
        } else if (action === P.HOLD_CHIP) chipLeft--;
        else if (mainLeft > 0) mainLeft--;
        if (hp <= 1e-6) return { escape: t + 1 - E, hits, pastLog: t + 1 > e.endTick };
    }
    return { escape: null, hits, pastLog: true };
}

/**
 * Tank risk at the decision before the update that killed us, and what that update did (health steps, enemy swings).
 * The death update repeats the last tick number, so rows are matched by order.
 */
function deathCheck(res) {
    const rows = res.died?.rows ?? [];
    const k = rows.findIndex(r => r.hp <= 0);
    if (k < 1) return null;
    const row = rows[k - 1], kill = rows[k];
    const trapped = res.encounters.some(e => row.tick >= e.enterTick && row.tick <= (e.endTick ?? Infinity));
    const r = tankRiskAt(res, row, trapped);
    const steps = [row.hp, ...kill.hpSteps];
    const hits = steps.slice(1).map((h, i) => Math.round((steps[i] - h) * 100) / 100);
    const enemySwings = kill.enemies.filter(e => e.swing).map(e => `${e.sid}:${e.swing}`);
    return { tick: row.tick, hp: row.hp, trapped, hat: row.hat, ...r, unsafe: r.risk >= row.hp, onSoldier: (r.shot + r.worst) * 0.75, hits, enemySwings };
}

export function shadow(res) {
    const encounters = [];
    for (const e of res.encounters) {
        if (e.outcome !== "escaped" || e.breakTick == null) continue;
        const timing = replayNew(res, e, false), full = replayNew(res, e, true);
        if (timing && full) encounters.push({
            enter: e.enterTick, trapHp: Math.round(Math.min(500, oldDamage(res, e)) * 10) / 10, old: e.escapeTicks,
            timing: timing.escape, full: full.escape, pastLog: full.pastLog, holdOff: e.holdOff, antiPreHit: e.antiPreHit,
            oldHits: e.hits.map(fmtHit), timingHits: timing.hits, fullHits: full.hits
        });
    }
    return { file: res.file, encounters, death: res.died ? deathCheck(res) : null };
}

function fmtHit(h) {
    return `${h.tick}:${h.wpn}/${h.hat}${h.trapHpAfter != null ? "→" + Math.round(h.trapHpAfter * 10) / 10 : ""}`;
}

if (process.argv[1] && process.argv[1].endsWith("plog-breaker.mjs")) {
    const args = process.argv.slice(2);
    const showTicks = args.includes("--ticks");
    const jsonIdx = args.indexOf("--json");
    const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;
    const inputs = args.filter((a, i) => !a.startsWith("--") && (jsonIdx < 0 || i !== jsonIdx + 1));
    if (jsonIdx >= 0 && !jsonOut) throw new Error("--json requires an output path");
    const files = [];
    for (const inp of inputs) {
        if (statSync(inp).isDirectory()) {
            for (const f of readdirSync(inp)) if (f.endsWith(".fpl")) files.push(path.join(inp, f));
        } else files.push(inp);
    }
    if (!files.length) throw new Error("No FPL recordings selected");
    const all = [];
    for (const f of files.sort()) {
        const res = analyze(f);
        all.push(res);
        console.log(`\n== ${res.file}  ticks=${res.ticks} died=${res.died ? res.died.tick : "no"} encounters=${res.encounters.length}`);
        for (const e of res.encounters) {
            console.log(`  trap ${e.trapSid} enter ${e.enterTick} firstSwing +${e.firstAttackDelay ?? "?"} firstHit ${e.firstHitTick ?? "?"} end ${e.endTick} (${e.escapeTicks ?? "?"} ticks${e.truncated ? ", log ends" : ""}${e.deathTick ? ", DIED" : ""}) holdOff ${e.holdOff} antiPreHit ${e.antiPreHit} enemyNearTicks ${e.enemyNear} maxExp ${Math.round(e.maxExpected)} reTrapAfter ${Number.isFinite(e.reTrapAfter) ? e.reTrapAfter : "-"}`);
            console.log(`    hits: ${e.hits.map(fmtHit).join("  ")}`);
            if (showTicks) for (const r of e.rows) {
                console.log(`    t${r.tick} hp${Math.round(r.hp)} hat${r.hat} tail${r.tail} wpn${r.wpn} exp${Math.round(r.expected)}${r.willDie ? " DIE" : ""} [${r.acts.join(",")}] src[${r.sources.join(",")}] dmg[${r.damages.map(x => Math.round(x * 100) / 100).join(",")}] sw[${r.swings.map(s => s.wpn).join(",")}] en[${r.enemies.map(x => `${x.sid}:${x.d ?? ""}${x.wpn ? "/" + x.wpn : ""}${x.hat ? "/" + x.hat : ""}${x.swing ? "!" + x.swing : ""}`).join(" ")}]${r.projectiles ? " proj" + r.projectiles : ""}${r.turretShots ? " tur" + r.turretShots : ""}${r.trapHp != null ? " trapHp" + Math.round(r.trapHp * 10) / 10 : ""}`);
            }
        }
    }
    if (args.includes("--shadow")) {
        console.log("\n== shadow: new breaker on the logged traps (offline estimate, see shadow() for limits)");
        const sum = { old: 0, timing: 0, full: 0, n: 0, tFaster: 0, tSlower: 0, fFaster: 0, fSlower: 0, pastLog: 0 };
        const tag = (v, old) => v === null ? "no break in 80" : v < old ? `-${old - v}` : v > old ? `+${v - old}` : "=";
        for (const res of all) {
            const s = shadow(res);
            for (const e of s.encounters) {
                console.log(`  ${s.file} enter ${e.enter} trap ${e.trapHp} HP: old ${e.old}, new timing ${e.timing ?? "?"} (${tag(e.timing, e.old)}), ` +
                    `+ Tank risk ${e.full ?? "?"} (${tag(e.full, e.old)})${e.pastLog ? " [past the logged end: stale threats]" : ""} holdOff ${e.holdOff} antiPreHit ${e.antiPreHit}`);
                if (args.includes("--hits")) console.log(`    old: ${e.oldHits.join("  ")}\n    timing: ${e.timingHits.join("  ")}\n    full: ${e.fullHits.join("  ")}`);
                if (e.timing === null || e.full === null) continue;
                sum.n++; sum.old += e.old; sum.timing += e.timing; sum.full += e.full; if (e.pastLog) sum.pastLog++;
                if (e.timing < e.old) sum.tFaster++; else if (e.timing > e.old) sum.tSlower++;
                if (e.full < e.old) sum.fFaster++; else if (e.full > e.old) sum.fSlower++;
            }
            if (s.death) {
                const d = s.death;
                console.log(`  ${s.file} DEATH after tick ${d.tick}: hp ${d.hp}${d.trapped ? " (trapped)" : ""}, shot in flight ${d.shot}, worst melee ${Math.round(d.worst * 100) / 100} ${d.by ?? ""}, Tank risk ${Math.round(d.risk * 100) / 100} -> ${d.unsafe ? "new: no Tank Gear" : "new: Tank allowed"}; on Soldier ${Math.round(d.onSoldier * 100) / 100}; killing update: hits [${d.hits.join(", ")}] enemy swings [${d.enemySwings.join(",")}]`);
            }
        }
        if (sum.n) console.log(`  total over ${sum.n} escapes: old ${sum.old} ticks; new timing ${sum.timing} (faster ${sum.tFaster}, slower ${sum.tSlower}); ` +
            `new timing + Tank risk ${sum.full} (faster ${sum.fFaster}, slower ${sum.fSlower}, ${sum.pastLog} past the logged end)`);
    }
    if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all, null, 1));
}
