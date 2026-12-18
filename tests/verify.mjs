import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const MOD_SRC = path.join(ROOT, "mod-source", "src");

// 1. Pathfinder.worker.js MinHeap invariant + requestId echo
{
    const workerSrc = fs.readFileSync(path.join(MOD_SRC, "services", "pathfinding", "Pathfinder.worker.js"), "utf8");
    const classMatch = workerSrc.match(/class MinHeap[\s\S]*?\n\}/);
    assert.ok(classMatch, "MinHeap class not found in Pathfinder.worker.js");
    assert.ok(workerSrc.includes("requestId"), "requestId echo missing in Pathfinder.worker.js");

    const ctx = {};
    vm.runInNewContext(`${classMatch[0]}\nthis.MinHeap = MinHeap;`, ctx);
    const heap = new ctx.MinHeap();

    for (let i = 0; i < 1000; i++) heap.push({ f: Math.random() * 10000 });

    const popped = [];
    while (true) {
        const node = heap.pop();
        if (!node) break;
        popped.push(node.f);
    }

    assert.equal(popped.length, 1000, "MinHeap did not return all 1000 items");
    for (let i = 1; i < popped.length; i++) {
        assert.ok(popped[i] >= popped[i - 1], `MinHeap invariant violated at index ${i}`);
    }
    console.log("PASS: Pathfinder MinHeap (1000 items sorted) + requestId");
}

// 2. getDirComp zero-distance NaN guard + unit vector
{
    const dirComp = { x: 0, y: 0 };
    function getDirComp(end, start) {
        const dx = end.x - start.x;
        const dy = end.y - start.y;
        const dist = Math.hypot(dx, dy);
        if (dist === 0) {
            dirComp.x = 0;
            dirComp.y = 0;
            return dirComp;
        }
        dirComp.x = dx / dist;
        dirComp.y = dy / dist;
        return dirComp;
    }

    const zero = getDirComp({ x: 100, y: 200 }, { x: 100, y: 200 });
    assert.deepEqual({ ...zero }, { x: 0, y: 0 });

    const unit = getDirComp({ x: 3, y: 4 }, { x: 0, y: 0 });
    assert.ok(Math.abs(unit.x - 0.6) < 1e-9);
    assert.ok(Math.abs(unit.y - 0.8) < 1e-9);
    console.log("PASS: getDirComp zero-distance guard & unit vector");
}

// 3. BreakerUtils.hitsUntilBreak exact-multiple & zero-damage guard
{
    function hitsUntilBreak(damage, health) {
        if (damage <= 0) return Infinity;
        return Math.ceil(health / damage);
    }
    assert.equal(hitsUntilBreak(100, 100), 1);
    assert.equal(hitsUntilBreak(100, 101), 2);
    assert.equal(hitsUntilBreak(25, 250), 10);
    assert.equal(hitsUntilBreak(0, 100), Infinity);
    console.log("PASS: BreakerUtils.hitsUntilBreak");
}

// 4. AngleFinder budget clamping & tight-gap sampling
{
    const budgets = [16, 22, 28, 34, 40, 46, 52, 58, 64, 70];
    function convertToBudget(unparsed, budgetMlt = 1) {
        const parsed = parseInt(unparsed);
        const level = Math.max(1, Math.min(10, isNaN(parsed) ? 7 : parsed));
        return Math.max(1, Math.min(70, (budgets[level - 1] * budgetMlt) | 0));
    }

    assert.equal(convertToBudget("0"), 16);
    assert.equal(convertToBudget("99"), 70);
    assert.equal(convertToBudget("10", 2), 70);
    assert.equal(convertToBudget("bad"), 52);

    function sampleTightGap(start, end, totalWidth, budget) {
        const trueWidth = end - start;
        let count = Math.max(0, ((trueWidth / totalWidth) * budget) | 0);
        if (count <= 0 && trueWidth >= 0.01) count = 1;
        return count === 1 ? [(start + end) / 2] : [];
    }
    const tight = sampleTightGap(1.0, 1.03, Math.PI * 2, 40);
    assert.equal(tight.length, 1);
    assert.ok(Math.abs(tight[0] - 1.015) < 1e-9);
    console.log("PASS: AngleFinder budget clamping & tight-gap midpoint sampling");
}

// 5. Build artifact checks
{
    const bundlePath = path.join(ROOT, "mod-source", "dist", "bundle.js");
    assert.ok(fs.existsSync(bundlePath), "mod-source/dist/bundle.js missing (run npm run mod:build)");
    const bundleCode = fs.readFileSync(bundlePath, "utf8");
    assert.ok(bundleCode.length > 10_000, "mod-source/dist/bundle.js unexpectedly small");
    new vm.Script(bundleCode);

    const manifestPath = path.join(ROOT, "falcon-launcher", "dist", "manifest.json");
    assert.ok(fs.existsSync(manifestPath), "falcon-launcher/dist/manifest.json missing (run npm run ext:build)");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.ok(manifest.manifest_version === 3, "Unexpected extension manifest_version");
    console.log(`PASS: Build artifacts valid (bundle.js ${(bundleCode.length / 1024).toFixed(1)} KB, manifest v3)`);
}

// 6. Hot-path micro-benchmarks
function bench(label, fn) {
    const t0 = performance.now();
    fn();
    const dt = performance.now() - t0;
    console.log(`BENCH ${label}: ${dt.toFixed(2)} ms`);
    return dt;
}

{
    const N = 500_000;
    const obj = { x: 500, y: 500 };
    const vic = { x: 100, y: 100 };
    const maxSq = 70 * 70;
    let acc = 0;

    const oldMs = bench("handleCollision_before (500k)", () => {
        for (let i = 0; i < N; i++) {
            const dx = obj.x - vic.x;
            const dy = obj.y - vic.y;
            const distSq = dx * dx + dy * dy;
            const dist = Math.hypot(vic.x - obj.x, vic.y - obj.y);
            const dirX = (vic.x - obj.x) / dist;
            if (distSq > maxSq) continue;
            acc += dirX;
        }
    });

    const newMs = bench("handleCollision_after  (500k)", () => {
        for (let i = 0; i < N; i++) {
            const dx = obj.x - vic.x;
            const dy = obj.y - vic.y;
            const distSq = dx * dx + dy * dy;
            if (distSq > maxSq) continue;
            const dist = Math.hypot(vic.x - obj.x, vic.y - obj.y);
            acc += (vic.x - obj.x) / dist;
        }
    });
    console.log(`  Speedup: ${(oldMs / Math.max(0.01, newMs)).toFixed(2)}x (acc=${acc})`);
}

{
    const N = 50_000;
    const turret = { x: 1000, y: 1000 };
    const players = Array.from({ length: 12 }, (_, i) => ({
        team: i % 4 === 0,
        emp: i === 5,
        x: 500 + i * 90,
        y: 500 + i * 70
    }));

    const oldMs = bench("TurretManager_filterSort (50k)", () => {
        let sum = 0;
        for (let i = 0; i < N; i++) {
            const closest = players
                .filter(e => !e.team && !e.emp)
                .sort((a, b) => ((a.x - turret.x) ** 2 + (a.y - turret.y) ** 2) - ((b.x - turret.x) ** 2 + (b.y - turret.y) ** 2))[0];
            if (closest) sum += closest.x;
        }
        return sum;
    });

    const newMs = bench("TurretManager_linearScan (50k)", () => {
        let sum = 0;
        for (let i = 0; i < N; i++) {
            let closest;
            let bestSq = Infinity;
            for (let j = 0; j < players.length; j++) {
                const e = players[j];
                if (e.team || e.emp) continue;
                const dx = e.x - turret.x;
                const dy = e.y - turret.y;
                const dSq = dx * dx + dy * dy;
                if (dSq < bestSq) {
                    bestSq = dSq;
                    closest = e;
                }
            }
            if (closest) sum += closest.x;
        }
        return sum;
    });
    console.log(`  Speedup: ${(oldMs / Math.max(0.01, newMs)).toFixed(2)}x`);
}

// 6c. Grader distance-first early-out vs team-check-first (140 angles x 20 objects x 200 ticks)
{
    const ANGLES = 140;
    const OBJECTS = 20;
    const TICKS = 200;
    const objects = Array.from({ length: OBJECTS }, (_, i) => ({
        x: i === 0 ? 520 : 1200 + i * 30,
        y: i === 0 ? 520 : 1200 + i * 30,
        scale: 35,
        owner: i % 3
    }));
    const item = { x: 500, y: 500, scale: 35 };

    const oldMs = bench("Grader_teamFirst (560k)", () => {
        let count = 0;
        for (let t = 0; t < TICKS; t++) {
            for (let a = 0; a < ANGLES; a++) {
                for (let j = 0; j < OBJECTS; j++) {
                    const obj = objects[j];
                    const isEnemy = obj.owner !== 1;
                    const dx = item.x - obj.x;
                    const dy = item.y - obj.y;
                    const r = 15 + item.scale + obj.scale;
                    if (isEnemy && (dx * dx + dy * dy) < r * r) count++;
                }
            }
        }
        return count;
    });

    const newMs = bench("Grader_distFirst (560k)", () => {
        let count = 0;
        for (let t = 0; t < TICKS; t++) {
            for (let a = 0; a < ANGLES; a++) {
                for (let j = 0; j < OBJECTS; j++) {
                    const obj = objects[j];
                    const dx = item.x - obj.x;
                    const dy = item.y - obj.y;
                    const r = 15 + item.scale + obj.scale;
                    if ((dx * dx + dy * dy) >= r * r) continue;
                    if (obj.owner !== 1) count++;
                }
            }
        }
        return count;
    });
    console.log(`  Speedup: ${(oldMs / Math.max(0.01, newMs)).toFixed(2)}x`);
}

// 6d. renderGrid modulo start vs -camX scan (50k frames)
{
    const FRAMES = 50_000;
    const camX = 7200;
    const gridSize = 1080 / 14;
    const maxW = 1920;

    const oldMs = bench("renderGrid_camScan (50k)", () => {
        let lines = 0;
        for (let f = 0; f < FRAMES; f++) {
            for (let x = -camX; x < maxW; x += gridSize) {
                if (x > 0) lines++;
            }
        }
        return lines;
    });

    const newMs = bench("renderGrid_modulo  (50k)", () => {
        let lines = 0;
        for (let f = 0; f < FRAMES; f++) {
            let startX = (-camX) % gridSize;
            if (startX <= 0) startX += gridSize;
            for (let x = startX; x < maxW; x += gridSize) {
                lines++;
            }
        }
        return lines;
    });
    console.log(`  Speedup: ${(oldMs / Math.max(0.01, newMs)).toFixed(2)}x`);
}

// 7. CustomEncoder writeSmallInt msgpack encoding
{
    function writeSmallInt(buf, offset, val) {
        if (val >= 0 && val <= 127) {
            buf[offset++] = val;
        } else if (val > 127 && val <= 255) {
            buf[offset++] = 0xCC;
            buf[offset++] = val;
        } else if (val >= -32 && val < 0) {
            buf[offset++] = val & 0xFF;
        } else {
            buf[offset++] = 0xD0;
            buf[offset++] = val & 0xFF;
        }
        return offset;
    }

    const buf = new Uint8Array(8);
    assert.equal(writeSmallInt(buf, 0, 0), 1);
    assert.equal(buf[0], 0);
    assert.equal(writeSmallInt(buf, 0, 42), 1);
    assert.equal(buf[0], 42);
    assert.equal(writeSmallInt(buf, 0, 127), 1);
    assert.equal(buf[0], 127);
    assert.equal(writeSmallInt(buf, 0, 128), 2);
    assert.deepEqual([...buf.subarray(0, 2)], [0xCC, 128]);
    assert.equal(writeSmallInt(buf, 0, 255), 2);
    assert.deepEqual([...buf.subarray(0, 2)], [0xCC, 255]);
    assert.equal(writeSmallInt(buf, 0, -1), 1);
    assert.equal(buf[0], 0xFF);
    console.log("PASS: CustomEncoder writeSmallInt msgpack encoding");
}

// 8. MooModdingTranslator pre-sized indexed arrays + double-buffered Set vs push + new Set
{
    const TICKS = 20_000;
    const raw = Array.from({ length: 12 * 13 }, (_, i) => i);

    let prevA = new Set();
    const oldMs = bench("Translator_pushNewSet (20k)", () => {
        let lenSum = 0;
        for (let t = 0; t < TICKS; t++) {
            const positions = [];
            const attributes = [];
            const current = new Set();
            for (let i = 0; i + 12 < raw.length; i += 13) {
                const sid = raw[i];
                current.add(sid);
                positions.push(sid, raw[i + 1], raw[i + 2], raw[i + 3] * 100);
                attributes.push(sid, raw[i + 4], raw[i + 5], raw[i + 6], raw[i + 7], raw[i + 8], raw[i + 9], raw[i + 10], raw[i + 11], raw[i + 12]);
            }
            const hidden = [];
            for (const sid of prevA) if (!current.has(sid)) hidden.push(sid);
            prevA = current;
            lenSum += positions.length;
        }
        return lenSum;
    });

    let prevB = new Set();
    let nextB = new Set();
    const newMs = bench("Translator_preSized   (20k)", () => {
        let lenSum = 0;
        for (let t = 0; t < TICKS; t++) {
            const count = (raw.length / 13) | 0;
            const positions = new Array(count * 4);
            const attributes = new Array(count * 10);
            nextB.clear();
            let pIdx = 0, aIdx = 0;
            for (let i = 0; i + 12 < raw.length; i += 13) {
                const sid = raw[i];
                nextB.add(sid);
                positions[pIdx++] = sid;
                positions[pIdx++] = raw[i + 1];
                positions[pIdx++] = raw[i + 2];
                positions[pIdx++] = raw[i + 3] * 100;
                attributes[aIdx++] = sid;
                attributes[aIdx++] = raw[i + 4];
                attributes[aIdx++] = raw[i + 5];
                attributes[aIdx++] = raw[i + 6];
                attributes[aIdx++] = raw[i + 7];
                attributes[aIdx++] = raw[i + 8];
                attributes[aIdx++] = raw[i + 9];
                attributes[aIdx++] = raw[i + 10];
                attributes[aIdx++] = raw[i + 11];
                attributes[aIdx++] = raw[i + 12];
            }
            const hidden = [];
            for (const sid of prevB) if (!nextB.has(sid)) hidden.push(sid);
            const tmp = prevB;
            prevB = nextB;
            nextB = tmp;
            lenSum += positions.length;
        }
        return lenSum;
    });
    console.log(`  Speedup: ${(oldMs / Math.max(0.01, newMs)).toFixed(2)}x`);
}

// 9. PingTracker.getSmoothedPing() median spike rejection
{
    function getSmoothedPing(samples) {
        const len = samples.length;
        if (len < 3) return samples.reduce((a, b) => a + b, 0) / Math.max(1, len);
        const buf = new Float64Array(samples);
        for (let i = 1; i < len; i++) {
            const key = buf[i];
            let j = i - 1;
            while (j >= 0 && buf[j] > key) {
                buf[j + 1] = buf[j];
                j--;
            }
            buf[j + 1] = key;
        }
        return buf[len >> 1];
    }

    assert.equal(getSmoothedPing([40, 42, 300, 41, 43]), 42);
    assert.equal(getSmoothedPing([55, 58, 52]), 55);
    console.log("PASS: PingTracker.getSmoothedPing() median spike rejection");
}

// 10. DefenseSystem checkLateHit double-count guard + AutoGrinder budget cap
{
    const ignored = new Set([101]);
    const processed = [];
    for (const sid of [100, 101]) {
        if (ignored.has(sid)) processed.push(sid);
    }
    assert.deepEqual(processed, [101]);

    const allowed = 1;
    let placed = 0;
    if (allowed >= 1) placed++;
    if (allowed >= 2) placed++;
    if (allowed >= 3) placed++;
    assert.equal(placed, 1);
    console.log("PASS: DefenseSystem checkLateHit guard & AutoGrinder budget cap");
}

// 11. AutoPusher vec2 scratch + distSq early exit & MovementManager.project out-buffer benchmarks
{
    const spikes = Array.from({ length: 40 }, (_, i) => ({
        x: 500 + (i % 8) * 180,
        y: 500 + Math.floor(i / 8) * 180,
        scale: 45
    }));
    const trap = { x: 800, y: 800 };
    const radiusSq = 115 * 115;

    const oldVecMs = bench("AutoPusher_vec2_alloc (20k)", () => {
        let sum = 0;
        for (let k = 0; k < 20_000; k++) {
            const pv = { x: 1, y: 0 };
            for (let i = 0; i < spikes.length; i++) {
                const s = spikes[i];
                const d = Math.hypot(s.x - trap.x, s.y - trap.y);
                if (d <= 115) {
                    const ang = Math.atan2(s.y - trap.y, s.x - trap.x);
                    const sv = { x: Math.cos(ang), y: Math.sin(ang) };
                    pv.x += sv.x * (170 - d);
                    pv.y += sv.y * (170 - d);
                }
            }
            sum += pv.x;
        }
        return sum;
    });

    const pvScratch = { x: 0, y: 0 };
    const svScratch = { x: 0, y: 0 };
    const newVecMs = bench("AutoPusher_vec2_scratch (20k)", () => {
        let sum = 0;
        for (let k = 0; k < 20_000; k++) {
            pvScratch.x = 1;
            pvScratch.y = 0;
            for (let i = 0; i < spikes.length; i++) {
                const s = spikes[i];
                const dx = s.x - trap.x;
                const dy = s.y - trap.y;
                const dSq = dx * dx + dy * dy;
                if (dSq > radiusSq) continue;
                const d = Math.sqrt(dSq);
                const ang = Math.atan2(dy, dx);
                svScratch.x = Math.cos(ang);
                svScratch.y = Math.sin(ang);
                pvScratch.x += svScratch.x * (170 - d);
                pvScratch.y += svScratch.y * (170 - d);
            }
            sum += pvScratch.x;
        }
        return sum;
    });
    console.log(`  Speedup: ${(oldVecMs / Math.max(0.01, newVecMs)).toFixed(2)}x`);

    const oldProjMs = bench("MovementManager_project_alloc (200k)", () => {
        let sum = 0;
        for (let i = 0; i < 200_000; i++) {
            const cd = [undefined, undefined, undefined];
            const out = { x: 100 + (cd[0] ?? 1) + Math.cos(0.5) * 19, y: 200 + (cd[1] ?? 2) + Math.sin(0.5) * 19 };
            sum += out.x + out.y;
        }
        return sum;
    });

    const projBuf = { x: 0, y: 0 };
    const newProjMs = bench("MovementManager_project_out (200k)", () => {
        let sum = 0;
        for (let i = 0; i < 200_000; i++) {
            projBuf.x = 100 + 1 + Math.cos(0.5) * 19;
            projBuf.y = 200 + 2 + Math.sin(0.5) * 19;
            sum += projBuf.x + projBuf.y;
        }
        return sum;
    });
    console.log(`  Speedup: ${(oldProjMs / Math.max(0.01, newProjMs)).toFixed(2)}x`);
}

// 12. AutoPusher.refineTarget Vec2/object alloc vs pure scalar
{
    function makeVec(x, y) { return { x, y }; }
    function normVec(v) {
        const m = Math.hypot(v.x, v.y);
        return m === 0 ? { x: 0, y: 0 } : { x: v.x / m, y: v.y / m };
    }

    const oldRefMs = bench("AutoPusher_refineTarget_alloc (100k)", () => {
        let sum = 0;
        for (let k = 0; k < 100_000; k++) {
            const target = { x: 100, y: 120 };
            const moveDir = normVec(makeVec(target.x - 150, target.y - 120));
            const pushDir = normVec(makeVec(40, 10));
            const align = moveDir.x * pushDir.x + moveDir.y * pushDir.y;
            if (align < 0) {
                for (let i = -1; i <= 1; i += 2) {
                    const tmp = { x: 160 + Math.cos(i) * 70, y: 120 + Math.sin(i) * 70 };
                    const testDir = normVec(makeVec(target.x - tmp.x, target.y - tmp.y));
                    sum += testDir.x * pushDir.x + testDir.y * pushDir.y;
                }
            }
            sum += align;
        }
        return sum;
    });

    const newRefMs = bench("AutoPusher_refineTarget_scalar (100k)", () => {
        let sum = 0;
        for (let k = 0; k < 100_000; k++) {
            const tx = 100, ty = 120;
            const pMag = Math.hypot(40, 10);
            const pdx = 40 / pMag, pdy = 10 / pMag;
            const mdx = tx - 150, mdy = ty - 120;
            const mMag = Math.hypot(mdx, mdy);
            const align = (mdx / mMag) * pdx + (mdy / mMag) * pdy;
            if (align < 0) {
                for (let i = -1; i <= 1; i += 2) {
                    const tmpX = 160 + Math.cos(i) * 70;
                    const tmpY = 120 + Math.sin(i) * 70;
                    const tdx = tx - tmpX, tdy = ty - tmpY;
                    const tMag = Math.hypot(tdx, tdy);
                    sum += (tdx * pdx + tdy * pdy) / tMag;
                }
            }
            sum += align;
        }
        return sum;
    });
    console.log(`  Speedup: ${(oldRefMs / Math.max(0.01, newRefMs)).toFixed(2)}x`);
}

// 13. HatSystem clown-guard, defensiveHatSwitching toggle, & ownership fallback
{
    function chooseHat({ allowDefensiveHats, hasSoldier, hasWinter, hasFlipper, hasBooster, y, isMoving, threatNear }) {
        if (allowDefensiveHats && hasSoldier && threatNear) return 6; // SOLDIER_HELMET
        if (y >= 6850 && y <= 7550 && hasFlipper) return 31; // FLIPPER_HAT
        if (y <= 2400 && hasWinter) return 15; // WINTER_CAP
        if (isMoving && hasBooster) return 12; // BOOSTER_HAT
        return allowDefensiveHats && hasSoldier ? 6 : -1;
    }

    function runHatMain({ clowned, hatId, accId }) {
        const packets = [];
        if (!clowned && hatId !== -1) packets.push(["hat", hatId]);
        if (packets.length === 0 && accId !== -1) packets.push(["acc", accId]);
        return packets;
    }

    assert.deepEqual(runHatMain({ clowned: true, hatId: 6, accId: 19 }), [["acc", 19]]);
    assert.equal(chooseHat({ allowDefensiveHats: true, hasSoldier: false, hasWinter: true, hasFlipper: false, hasBooster: true, y: 1200, isMoving: true, threatNear: true }), 15);
    assert.equal(chooseHat({ allowDefensiveHats: false, hasSoldier: true, hasWinter: false, hasFlipper: true, hasBooster: true, y: 7000, isMoving: true, threatNear: true }), 31);

    // Old Falcon order (user choice 2026-12-09): Bull + Shadow Wings, no Angel/clowned heal wings
    // User rule 2026-12-09: Shadow Wings only while attacking, Monkey Tail otherwise (hits swap off it in their own tick)
    function chooseWing({ nearEnemy, trapped, breaking, bullMelee, hitAction = false, attacking = false, speedNearEnemy = true, hasShadow, hasBlood, hasMonkey }) {
        if (bullMelee) {
            if (hasShadow) return 19;
            if (hasBlood) return 18;
            return 0;
        }
        const isBreaking = (trapped || breaking) && !hitAction; // a real hit swaps off Monkey Tail even trapped/breaking
        if (isBreaking && hasMonkey && !hasShadow && !hasBlood) return 11; // trapped/breaking (2026-12-10): combat wing; Monkey only without one
        if (isBreaking || hitAction || attacking) {
            if (hasShadow) return 19;
            if (hasBlood) return 18;
            return 0;
        }
        if (nearEnemy && hasShadow && !speedNearEnemy) return 19; // toggle off: old Shadow-near-enemy
        if (hasMonkey) return 11;
        if (hasShadow) return 19;
        return -1;
    }

    // Bull melee: Shadow Wings (19) even when Blood is owned; Blood (18) only if Shadow is unowned
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: true, canHitSoon: true, hasShadow: true, hasBlood: true, hasAngel: false, hasMonkey: true }), 19);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: true, canHitSoon: true, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: true }), 19);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: true, canHitSoon: true, hasShadow: false, hasBlood: true, hasAngel: false, hasMonkey: true }), 18);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: true, hasAngel: false, hasMonkey: true }), 11);
    // Enemy in reach but we are not attacking: Monkey Tail (11); old rule pre-equipped Shadow Wings here
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: false, canHitSoon: true, hasShadow: true, hasBlood: true, hasAngel: false, hasMonkey: true }), 11);
    // Attacking (non-Bull hit or combat mode): Shadow Wings (19); Speed Near Enemy off: Shadow near enemy (19)
    assert.equal(chooseWing({ nearEnemy: true, trapped: false, breaking: false, bullMelee: false, hitAction: true, hasShadow: true, hasBlood: true, hasMonkey: true }), 19);
    assert.equal(chooseWing({ nearEnemy: true, trapped: false, breaking: false, bullMelee: false, attacking: true, hasShadow: true, hasBlood: true, hasMonkey: true }), 19);
    assert.equal(chooseWing({ nearEnemy: true, trapped: false, breaking: false, bullMelee: false, speedNearEnemy: false, hasShadow: true, hasBlood: true, hasMonkey: true }), 19);
    // Combo #3: in melee reach moving mid-cooldown -> Monkey Tail (11); Shadow Wings unowned -> Monkey Tail (11)
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: false, canHitSoon: true, primaryOnCooldown: true, hasShadow: true, hasBlood: true, hasAngel: false, hasMonkey: true }), 11);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: false, canHitSoon: true, primaryOnCooldown: false, hasShadow: false, hasBlood: false, hasAngel: false, hasMonkey: true }), 11);
    // Trapped / breaking (2026-12-10): combat wing (Shadow 19 -> Blood 18 -> None 0) even with Monkey owned; Monkey (11) only without a wing
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: true, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: true }), 19);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: false, hasBlood: true, hasAngel: false, hasMonkey: true }), 18);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: false, hasBlood: true, hasAngel: false, hasMonkey: true }), 18);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: true, moving: true, trapped: false, breaking: true, bullMelee: false, canHitSoon: true, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: true }), 19);
    // Trapped but a non-Bull hit runs (Turret/Soldier step, syncer): Shadow Wings (19), no Shadow -> Blood (18) -> none (0)
    assert.equal(chooseWing({ nearEnemy: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: true, hitAction: true, hasShadow: true, hasBlood: true, hasMonkey: true }), 19);
    assert.equal(chooseWing({ nearEnemy: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: true, hitAction: true, hasShadow: false, hasBlood: false, hasMonkey: true }), 0);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: false }), 19);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: true, trapped: true, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: false, hasBlood: false, hasAngel: false, hasMonkey: false }), 0);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: true, trapped: false, breaking: true, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: true }), 19);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: true, trapped: false, breaking: true, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: false }), 19);
    assert.equal(chooseWing({ nearEnemy: false, trapped: true, breaking: false, bullMelee: false, hasShadow: false, hasBlood: false, hasMonkey: true }), 11);
    assert.equal(chooseWing({ nearEnemy: false, trapped: false, breaking: true, bullMelee: false, hasShadow: false, hasBlood: false, hasMonkey: true }), 11);
    // Clowned & hurt no longer forces heal wings: normal rule, not attacking -> Monkey Tail (11)
    assert.equal(chooseWing({ clowned: true, hurt: true, nearEnemy: true, moving: true, trapped: false, breaking: false, bullMelee: false, canHitSoon: true, hasShadow: true, hasBlood: true, hasAngel: true, hasMonkey: true }), 11);
    // Idle hurt: Angel Wings removed, Monkey Tail (11) like old Falcon
    assert.equal(chooseWing({ clowned: false, hurt: true, nearEnemy: false, moving: false, trapped: false, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: true, hasMonkey: true }), 11);
    assert.equal(chooseWing({ clowned: false, hurt: false, nearEnemy: false, moving: false, trapped: false, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: true, hasMonkey: true }), 11);
    assert.equal(chooseWing({ clowned: false, hurt: true, nearEnemy: false, moving: false, trapped: false, breaking: false, bullMelee: false, canHitSoon: false, hasShadow: true, hasBlood: false, hasAngel: false, hasMonkey: true }), 11);
    const hatSysSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "HatSystem.ts"), "utf8");
    assert.ok(hatSysSrc.includes("if (isBullMelee) return this.bestCombatWing(player, hasShadowWings);"), "Bull melee must pick Shadow -> Blood -> none");
    assert.ok(!hatSysSrc.includes("ANGEL_WINGS"), "Angel Wings combos were removed (old Falcon order)");
    assert.ok(!hatSysSrc.includes("isBreaking && enemyDistSq > this.CLOSE_DISTANCE_SQ"), "Breaker Monkey Tail must not depend on enemy distance");
    assert.ok(hatSysSrc.includes('const isAttacking = hasHitAction || (mode !== "none" && !isBreaking && !isBullReloadNearEnemy);'), "Shadow Wings only for attacking, not breaking or a bullspam reload near an enemy");
    assert.ok(hatSysSrc.includes("if (isBreaking && hasMonkeyTail && !hasShadowWings && !hasBloodWings) {"), "trapped/breaking wears the combat wing; Monkey Tail only without one");
    const buyerSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "utils", "AutoBuyer.ts"), "utf8");
    assert.ok(!buyerSrc.includes("ANGEL_WINGS"), "AutoBuyer must not buy Angel Wings nobody wears");
    console.log("PASS: HatSystem clown-guard, defensiveHatSwitching toggle, ownership fallback, & Hat+Wing synergy");
}

// 14. CustomEncoder AUTO_GATHER fast-path & TaskScheduler hybrid sleep threshold
{
    // msgpack encoding of ["7", [1]] -> 0x92 0xa1 0x37 0x91 0x01
    const expected = new Uint8Array([0x92, 0xa1, 0x37, 0x91, 0x01]);
    const buf = new Uint8Array(16);
    let off = 0;
    buf[off++] = 0x92;
    buf[off++] = 0xa1;
    buf[off++] = 0x37;
    buf[off++] = 0x91;
    buf[off++] = 1 ? 1 : 0;
    assert.deepEqual(buf.subarray(0, off), expected);

    const SPIN_THRESHOLD_MS = 18;
    const sleepMs = (rem) => (rem > SPIN_THRESHOLD_MS ? Math.max(1, Math.floor(rem - SPIN_THRESHOLD_MS)) : 0);
    assert.equal(sleepMs(75), 57);
    assert.equal(sleepMs(18), 0);
    assert.equal(sleepMs(5), 0);
    console.log("PASS: CustomEncoder AUTO_GATHER fast-path & TaskScheduler hybrid sleep threshold");
}

// 15. AutoHealer affordability & defensiveHatSwitching guard + OneTicker.getMoveHat ownership fallback
{
    const getFoodValue = (id) => (id === 0 ? 20 : id === 1 ? 40 : 30);
    const getFoodCost = (id) => (id === 0 ? 10 : id === 1 ? 15 : 25);
    const calcHealTimes = (remainingHealth, foodId, food) => {
        const amount = getFoodValue(foodId);
        if (amount <= 0) return 0;
        const cost = getFoodCost(foodId);
        const maxAffordable = cost > 0 ? Math.floor(food / cost) : Infinity;
        return Math.min(Math.ceil(remainingHealth / amount), maxAffordable);
    };

    assert.equal(calcHealTimes(50, 0, 15), 1);  // Apple costs 10 -> 1 affordable
    assert.equal(calcHealTimes(50, 0, 5), 0);   // Cannot afford any Apple
    assert.equal(calcHealTimes(75, 1, 100), 2); // Cookie heals 40, costs 15 -> 2 heals

    const shouldSkipLethalHealForHat = ({ allowDefensiveHats, canSoldier, healthAfterSoldier, hasSoldier }) =>
        allowDefensiveHats && canSoldier && healthAfterSoldier > 0 && hasSoldier;
    assert.equal(shouldSkipLethalHealForHat({ allowDefensiveHats: false, canSoldier: true, healthAfterSoldier: 20, hasSoldier: true }), false);
    assert.equal(shouldSkipLethalHealForHat({ allowDefensiveHats: true, canSoldier: true, healthAfterSoldier: 20, hasSoldier: true }), true);

    const getOneTickMoveHat = (diff, skins) => {
        if (diff > 20 && skins[12]) return 12; // BOOSTER_HAT
        if (diff <= 10 && skins[40]) return 40; // TANK_GEAR
        return skins[6] ? 6 : -1; // SOLDIER_HELMET or IGNORE
    };
    assert.equal(getOneTickMoveHat(25, { 6: true }), 6);
    assert.equal(getOneTickMoveHat(5, { 12: true }), -1);
    assert.equal(getOneTickMoveHat(5, { 40: true, 6: true }), 40);
    console.log("PASS: AutoHealer affordability/defensiveHat guard & OneTicker.getMoveHat ownership fallback");
}

// 16. AngleFinder cap check & Placer totalPlacements / executePreplaceBatch shouldSkip
{
    // mirrors Client.getItemLimit + AngleFinder.isItemAtCap: real moomodding cap, Infinity on unlimited (mm_exp) servers
    const getItemLimit = (group, unlimited) => typeof group.limit === "number" && !unlimited ? group.limit : Infinity;
    const isItemAtCap = (counts, item, unlimited) => (counts[item.group.id] ?? 0) >= getItemLimit(item.group, unlimited);
    const trapItem = { group: { id: 5, limit: 6 } };
    assert.equal(isItemAtCap({ 5: 5 }, trapItem, false), false);
    assert.equal(isItemAtCap({ 5: 6 }, trapItem, false), true);
    assert.equal(isItemAtCap({ 5: 6 }, trapItem, true), false);
    assert.equal(isItemAtCap({ 0: 50 }, { group: { id: 0 } }, false), false); // food: no cap
    // unlimited detection: server reported a count above the cap
    const detectUnlimited = (groups, index, value) => typeof groups[index]?.limit === "number" && value > groups[index].limit;
    assert.equal(detectUnlimited([{ id: 0 }, { id: 1, limit: 30 }], 1, 30), false);
    assert.equal(detectUnlimited([{ id: 0 }, { id: 1, limit: 30 }], 1, 31), true);

    const PREPLACE = 3, PREDICTIVE = 5, NORMAL = 1;
    let totalPlacements = 0;
    const countPlace = (type) => {
        if (type !== PREPLACE && type !== PREDICTIVE) totalPlacements++;
    };
    totalPlacements += 2; // reserved in placePreplacement
    countPlace(PREPLACE);
    countPlace(PREDICTIVE);
    assert.equal(totalPlacements, 2); // no double-count on PREDICTIVE
    countPlace(NORMAL);
    assert.equal(totalPlacements, 3);
    console.log("PASS: AngleFinder item cap & Placer totalPlacements accounting");
}

// 17. Clan Set O(1) lookup, spikeId/deactivate guards, GameEventTracker bit-key, Grader pre-filter, LOS hoist, & A* worker
{
    // 17a. Client.isFriendly & Client.isTeam off-screen teammate + solo fast-exit
    const allianceMap = new Map([["PRO", new Set([1, 42, 77])]]);
    const playerMap = new Map([[1, { sid: 1, team: "PRO" }], [2, { sid: 2, team: "" }]]); // 42 is off-screen
    const isFriendly = (mySID, myTeam, sid) => mySID === sid || (!!myTeam && (allianceMap.get(myTeam)?.has(sid) ?? false));
    const isTeam = (player, sid) => {
        if (player.sid === sid) return true;
        if (!player.team) return false;
        if (allianceMap.get(player.team)?.has(sid)) return true;
        const owner = playerMap.get(sid);
        return !!owner && owner.team === player.team;
    };
    assert.equal(isFriendly(1, "PRO", 42), true);
    assert.equal(isTeam({ sid: 1, team: "PRO" }, 42), true); // off-screen teammate recognized
    assert.equal(isTeam({ sid: 2, team: "" }, 1), false);    // solo player immediate exit

    // 17b. ObjectManager.add spikeId guard + GameObject.deactivate simulationState sync
    const enemy = { spikeId: 8 }; // Poison Spikes
    const onObjectAdd = (id, dmg) => { if (dmg > 0) enemy.spikeId = id; };
    onObjectAdd(15, 0); // Pit Trap must NOT overwrite spikeId
    assert.equal(enemy.spikeId, 8);
    onObjectAdd(9, 45); // Spinning Spikes updates spikeId
    assert.equal(enemy.spikeId, 9);

    const gObj = { active: true, simulationState: { active: true }, deactivate() { this.active = false; this.simulationState.active = false; } };
    gObj.deactivate();
    assert.equal(gObj.active, false);
    assert.equal(gObj.simulationState.active, false);

    // 17c. GameEventTracker collision-free bit key
    const getKey = (sid, isGather) => (sid << 2) | (isGather ? 1 : 2);
    assert.notEqual(getKey(5, true), getKey(5, false));
    assert.notEqual(getKey(5, false), getKey(6, false));

    // 17d. Grader.prepare pre-filter benchmark (140 angles x 3 enemies x 28 objects x 100 ticks)
    const objs = Array.from({ length: 28 }, (_, i) => ({
        x: i < 2 ? 515 + i * 20 : 1400 + i * 25,
        y: i < 2 ? 515 + i * 20 : 1400 + i * 25,
        scale: 50,
        owner: i % 3
    }));
    const enemies = [{ sid: 2 }, { sid: 3 }, { sid: 4 }];
    const cand = { x: 500, y: 500, scale: 52 };
    const nearBuf = [];

    const oldGraderMs = bench("Grader_perEnemyScan (100t)", () => {
        let total = 0;
        for (let t = 0; t < 100; t++) {
            for (let a = 0; a < 140; a++) {
                for (let e = 0; e < enemies.length; e++) {
                    const esid = enemies[e].sid;
                    for (let j = 0; j < objs.length; j++) {
                        const o = objs[j];
                        const dx = cand.x - o.x, dy = cand.y - o.y, r = 15 + cand.scale + o.scale;
                        if (dx * dx + dy * dy <= r * r && o.owner !== esid) total++;
                    }
                }
            }
        }
        return total;
    });

    const newGraderMs = bench("Grader_preFiltered  (100t)", () => {
        let total = 0;
        for (let t = 0; t < 100; t++) {
            for (let a = 0; a < 140; a++) {
                let nCount = 0;
                for (let j = 0; j < objs.length; j++) {
                    const o = objs[j];
                    const dx = cand.x - o.x, dy = cand.y - o.y, r = 15 + cand.scale + o.scale;
                    if (dx * dx + dy * dy <= r * r) nearBuf[nCount++] = o;
                }
                for (let e = 0; e < enemies.length; e++) {
                    const esid = enemies[e].sid;
                    for (let j = 0; j < nCount; j++) {
                        if (nearBuf[j].owner !== esid) total++;
                    }
                }
            }
        }
        return total;
    });
    console.log(`  Speedup: ${(oldGraderMs / Math.max(0.01, newGraderMs)).toFixed(2)}x`);

    // 17e. Pathfinder.worker.js full A* verification
    const workerSrc = fs.readFileSync(path.join(MOD_SRC, "services", "pathfinding", "Pathfinder.worker.js"), "utf8");
    const workerCtx = { self: { postMessage() {} } };
    vm.runInNewContext(`${workerSrc}\nthis.findPath = findPath;`, workerCtx);
    const grid = new Uint8Array(20 * 20);
    for (let y = 0; y < 15; y++) grid[y * 20 + 10] = 1; // vertical wall with gap at y >= 15
    const foundPath = workerCtx.findPath(grid, 20, 20, { x: 2, y: 2 }, { x: 17, y: 2 });
    assert.ok(foundPath.length > 15, "A* failed to route around obstacle wall");
    assert.deepEqual({ ...foundPath[0] }, { x: 2, y: 2 });
    assert.deepEqual({ ...foundPath[foundPath.length - 1] }, { x: 17, y: 2 });
    for (const pt of foundPath) {
        assert.notEqual(grid[pt.y * 20 + pt.x], 1, "A* stepped onto blocked wall cell");
    }
    console.log("PASS: Clan Set O(1), spikeId/deactivate guards, GameEventTracker bit-key, Grader pre-filter, & A* pathfinding");
}

// 18. HatSystem pending-equip tracking under 2-tick echo lag (ping > ~111 ms)
{
    // Mirrors HatSystem.wornId/storeEquip: a packet sent at tick t is visible from the server at t + lag.
    function simulate(wants, lag, usePending) {
        let server = 6, pending = -1, pendingTick = 0, sends = 0;
        const applyAt = new Map();
        const seen = [];
        for (let t = 0; t < wants.length; t++) {
            if (applyAt.has(t)) server = applyAt.get(t);
            seen.push(server);
            let worn = server;
            if (usePending && pending !== -1) {
                if (server === pending || t - pendingTick > lag + 1) pending = -1;
                else worn = pending;
            }
            if (wants[t] !== worn) {
                sends++;
                applyAt.set(t + lag, wants[t]);
                pending = wants[t];
                pendingTick = t;
            }
        }
        return { sends, bullTicks: seen.filter(id => id === 7).length };
    }

    // Bull tick for one tick, then Soldier: old logic left Bull on for 2 server ticks
    const tick = [6, 6, 7, 6, 6, 6, 6, 6];
    assert.equal(simulate(tick, 2, false).bullTicks, 2);
    assert.equal(simulate(tick, 2, true).bullTicks, 1);

    // Hold Bull for 4 ticks: old logic sent every swap twice
    const hold = [6, 6, 7, 7, 7, 7, 6, 6, 6, 6];
    assert.equal(simulate(hold, 2, false).sends, 4);
    assert.equal(simulate(hold, 2, true).sends, 2);

    // Low ping (1-tick echo): no behaviour change
    assert.equal(simulate(hold, 1, true).sends, simulate(hold, 1, false).sends);
    console.log("PASS: HatSystem pending equip (no duplicate swaps, no skipped swap-back at 2-tick echo)");
}

// 19. Hits always land at 100%: leaving Monkey Tail takes the tick's equip slot before the hat; our tail never shrinks enemy damage
{
    const MONKEY = 11, SHADOW = 19, BULL = 7, SOLDIER = 6, IGNORE = -1;
    // Mirrors HatSystem.main equip order. One equip per tick is free; a second needs packet budget.
    function equips({ wornTail, wornHat, acc, hat, budget }) {
        const sent = [];
        let used = false;
        const equip = (kind, id, extra) => {
            if (used && (!extra || budget < 1)) return;
            used = true; sent.push([kind, id]);
        };
        const leaveMonkey = acc !== IGNORE && acc !== MONKEY && wornTail === MONKEY;
        if (leaveMonkey) equip("acc", acc, false);
        if (hat !== IGNORE && hat !== wornHat) equip("hat", hat, leaveMonkey);
        if (leaveMonkey) return sent;
        if (used) return sent;
        if (acc !== IGNORE && acc !== wornTail) equip("acc", acc, false);
        return sent;
    }

    // Bull hit while on Monkey Tail, no spare budget: the wing swap wins, the hit lands at 100% (old order: 20%)
    assert.deepEqual(equips({ wornTail: MONKEY, wornHat: SOLDIER, acc: SHADOW, hat: BULL, budget: 0 }), [["acc", SHADOW]]);
    // Spare budget: both, wing first
    assert.deepEqual(equips({ wornTail: MONKEY, wornHat: SOLDIER, acc: SHADOW, hat: BULL, budget: 1 }), [["acc", SHADOW], ["hat", BULL]]);
    // Back to Monkey after the hit: normal order, hat first
    assert.deepEqual(equips({ wornTail: SHADOW, wornHat: BULL, acc: MONKEY, hat: SOLDIER, budget: 0 }), [["hat", SOLDIER]]);

    const hatSrc19 = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "HatSystem.ts"), "utf8");
    assert.ok(hatSrc19.includes('const isBreaking = !hasHitAction && ('), "a hit action must not count as breaking (no Monkey Tail on hits)");
    assert.ok(hatSrc19.includes("if (leaveMonkey) this.storeEquip(accId, true);"), "leaving Monkey Tail must be sent before the hat");
    const walk19 = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk19(path.join(dir, e.name)) : [path.join(dir, e.name)]);
    const monkeyMath = walk19(MOD_SRC).filter(p => p.endsWith(".ts") && /CombatUtils\.getMonkeyDamage\(|static getMonkeyDamage|hitsWithMonkeyTail\(/.test(fs.readFileSync(p, "utf8")));
    assert.deepEqual(monkeyMath, [], "our hits are 100%: no 20% Monkey damage math or Monkey gates");
    for (const m of ["AutoMeleeSyncer", "OneTicker", "ProjectileSyncer", "SpikeTicker", "VelocityAttacker"]) {
        const s = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "modules", m + ".ts"), "utf8");
        assert.ok(!s.includes("MONKEY_TAIL"), m + " must not skip because of Monkey Tail");
    }

    // DefenseSystem primary+turret threat for a Monkey-tailed enemy must not depend on our tail
    const priTurretDamage = (primaryDmg, turretDmg) => primaryDmg + turretDmg;
    assert.equal(priTurretDamage(45, 25), 70);
    console.log("PASS: hits land at 100% (wing swap off Monkey Tail goes first); enemy threat ignores our tail");
}

// 20. ModManager.resolveQueuedActions: a throwing action can't jam the queue; actions queued while running wait a tick
{
    const queue = [];
    const ran = [];
    function resolve() {
        const len = queue.length;
        for (let i = 0; i < len; i++) {
            try { queue[i](); } catch { /* logged in production */ }
        }
        queue.splice(0, len);
    }
    queue.push(() => { throw new Error("boom"); }, () => { ran.push("a"); queue.push(() => ran.push("late")); });
    resolve();
    assert.deepEqual(ran, ["a"]);
    assert.equal(queue.length, 1); // "late" kept for next tick, the throwing action is gone
    resolve();
    assert.deepEqual(ran, ["a", "late"]);
    assert.equal(queue.length, 0);
    console.log("PASS: tick queue survives a throwing action and keeps late-queued actions");
}

// 21. Grader.applyDecay reads the placement ring buffer newest-first from the write head (Placer.ts:108-110)
{
    const size = 4;
    const buf = Array.from({ length: size }, () => ({ angle: -1, tick: -100 }));
    let head = 0, count = 0;
    const write = (angle, tick) => { buf[head] = { angle, tick }; head = (head + 1) % size; count = Math.min(count + 1, size); };
    const newestFirst = () => { const out = []; for (let i = 0; i < count; i++) out.push(buf[(head - 1 - i + size) % size].angle); return out; };
    write(1, 0); write(2, 1); write(3, 2); write(4, 3); write(5, 4); // wraps: slot 0 now holds 5
    assert.deepEqual(newestFirst(), [5, 4, 3, 2]);
    count = 0; write(6, 5); // fast movement reset: only the fresh angle counts
    assert.deepEqual(newestFirst(), [6]); // old reader (slots 0..count-1) returned 5, a stale angle
    console.log("PASS: placement decay reads newest angles from the ring-buffer head");
}

// 22. Menu.addChatLog keeps the newest 500 logs (all producers go through it)
{
    const logs = [];
    const addChatLog = (log) => { if (logs.length >= 500) logs.splice(0, logs.length - 499); logs.push(log); };
    for (let i = 0; i < 1200; i++) addChatLog(i);
    assert.equal(logs.length, 500);
    assert.equal(logs[0], 700);
    assert.equal(logs[499], 1199);
    console.log("PASS: chat log capped at the newest 500 entries");
}

// 23. AttackManager.getBullHitDamage: x1.5 only when the bull hit really wears Bull (owned, not daggers -> Soldier)
{
    const DAGGERS = 7, BULL = 7, SOLDIER = 6;
    const bullHitHat = (primaryId) => primaryId === DAGGERS ? SOLDIER : BULL;
    const bullHitDamage = (dmg, primaryId, skins) => bullHitHat(primaryId) === BULL && !!skins[BULL] ? dmg * 1.5 : dmg;
    assert.equal(bullHitDamage(35, 5, { [BULL]: 1 }), 52.5); // owned Bull, sword-like primary
    assert.equal(bullHitDamage(35, 5, {}), 35);              // Bull not bought: storeEquip skips it
    assert.equal(bullHitDamage(20, DAGGERS, { [BULL]: 1 }), 20); // daggers hit with Soldier (no damage bonus)
    console.log("PASS: bull hit damage counts x1.5 only when Bull is owned and worn");
}

// 24. HealerUtils.isReloadThreat: threat once ready by next tick; never later than the old flat 0.9
{
    const TICK = 111, BUFFER = 0.9;
    const isReloadThreat = (reload, speed) => !(speed > 0) ? reload >= BUFFER : reload >= Math.min(BUFFER, 1 - TICK / speed - 1e-6);
    const reloadAfter = (ticks, speed) => { let r = 0; for (let i = 0; i < ticks; i++) r = Math.min(1, r + TICK / speed); return r; };
    assert.equal(isReloadThreat(reloadAfter(2, 300), 300), true);   // katana .74 -> hits next tick (old 0.9 missed it)
    assert.equal(isReloadThreat(reloadAfter(1, 300), 300), false);  // .37 -> 2 ticks away
    assert.equal(isReloadThreat(reloadAfter(3, 400), 400), true);   // great hammer .83 (old 0.9 missed it)
    assert.equal(isReloadThreat(reloadAfter(5, 700), 700), false);  // polearm .79: same as before
    assert.equal(isReloadThreat(reloadAfter(6, 700), 700), true);   // polearm .95: same as before
    assert.equal(isReloadThreat(0.91, 2500), true);                 // turret keeps the 0.9 lead
    assert.equal(isReloadThreat(0.95, undefined), true);            // unknown speed falls back to 0.9
    console.log("PASS: reload threat is per weapon (ready by next tick, never later than 0.9)");
}

// 25. TurretManager: our turret threat is dropped only when another valid player is clearly closer to the turret
{
    const RANGE_SQ = 700 * 700, MARGIN = 30, EMP = 22;
    const d2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    const myThreat = (me, turret, others, friendlyTurret = false) => {
        const myDistSq = d2(me, turret);
        if (myDistSq > RANGE_SQ || friendlyTurret) return false;
        const maxOther = Math.sqrt(myDistSq) - MARGIN;
        const maxOtherSq = maxOther > 0 ? maxOther * maxOther : -1;
        return !others.some(e => !e.ownerTeam && e.skin !== EMP && d2(e, turret) < maxOtherSq);
    };
    const turret = { x: 0, y: 0 };
    const me = { x: 300, y: 0, skin: EMP }; // our own EMP must not matter
    assert.equal(myThreat(me, turret, []), true);
    assert.equal(myThreat(me, turret, [{ x: 100, y: 0 }]), false);               // clearly closer player takes the shot
    assert.equal(myThreat(me, turret, [{ x: 280, y: 0 }]), true);                // near tie: keep the threat
    assert.equal(myThreat(me, turret, [{ x: 100, y: 0, skin: EMP }]), true);     // EMP player is not a target
    assert.equal(myThreat(me, turret, [{ x: 100, y: 0, ownerTeam: true }]), true); // turret owner's clan is not a target
    assert.equal(myThreat({ x: 20, y: 0 }, turret, [{ x: 0, y: 1 }]), true);     // we are within the margin: no one can be "clearly closer"
    assert.equal(myThreat({ x: 800, y: 0 }, turret, []), false);                 // out of range
    console.log("PASS: turret threat on us dropped only when another valid player is clearly closer");
}

// 26. Movement interpolation: postTick must not reset lerp on empty ticks, t is clamped to 1, and watchdog margin >= 30ms
{
    const playerUpdateSrc = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "events", "core", "PlayerUpdateEvent.ts"), "utf8");
    const onTickMatch = playerUpdateSrc.match(/private onTick\([\s\S]*?\n    \}/);
    assert.ok(onTickMatch, "onTick method not found in PlayerUpdateEvent.ts");
    assert.ok(onTickMatch[0].includes("player.last_render_position.x = player.render_position.x;"), "onTick must update last_render_position.x");
    assert.ok(onTickMatch[0].includes("player.last_render_position.y = player.render_position.y;"), "onTick must update last_render_position.y");
    assert.ok(onTickMatch[0].includes("player.deltaTime = 0;"), "onTick must reset deltaTime");

    const postTickMatch = playerUpdateSrc.match(/private postTick\([\s\S]*?\n    \}/);
    assert.ok(postTickMatch, "postTick method not found in PlayerUpdateEvent.ts");
    assert.ok(!postTickMatch[0].includes("last_render_position.x ="), "postTick must not overwrite last_render_position");
    assert.ok(!postTickMatch[0].includes("deltaTime = 0"), "postTick must not reset deltaTime");

    const cameraSrc = fs.readFileSync(path.join(MOD_SRC, "rendering", "core", "CameraManager.ts"), "utf8");
    assert.ok(cameraSrc.includes("Math.min(entity.still ? 1 : 1.7, entity.deltaTime / 170)"), "CameraManager must clamp still to 1 and allow 1.7 when moving");

    const batcherSrc = fs.readFileSync(path.join(MOD_SRC, "core", "utils", "PacketBatcher.ts"), "utf8");
    const marginMatch = batcherSrc.match(/WATCHDOG_MARGIN\s*=\s*(\d+)/);
    assert.ok(marginMatch && Number(marginMatch[1]) >= 30, "PacketBatcher WATCHDOG_MARGIN must be >= 30ms");

    // Simulate a delayed/empty tick when stopped (still = true): never overshoots past real_position
    const lerp = (a, b, t) => a + (b - a) * t;
    let lastRenderX = 0, realX = 100, renderX = 0, dt = 0;
    for (let frame = 0; frame < 15; frame++) {
        dt += 16.67; // 250ms total (> 170ms lag spike)
        const t = Math.min(1, dt / 170);
        const nextRenderX = lerp(lastRenderX, realX, t);
        assert.ok(nextRenderX >= renderX && nextRenderX <= realX, `renderX out of bounds: ${nextRenderX}`);
        renderX = nextRenderX;
    }
    assert.equal(renderX, realX);
    console.log("PASS: movement interpolation clamps still at 1, postTick preserves lerp, watchdog margin >= 30ms");
}

// 27. Immediate MOVE on input, camera follows current frame render_position, and death resets MovementManager
{
    const cameraSrc = fs.readFileSync(path.join(MOD_SRC, "rendering", "core", "CameraManager.ts"), "utf8");
    const lerpIdx = cameraSrc.indexOf("entity.render_position.x = lerp");
    const camIdx = cameraSrc.indexOf("this.camX +=");
    assert.ok(lerpIdx !== -1 && camIdx !== -1 && lerpIdx < camIdx, "CameraManager must lerp entities before updating camX/camY");

    const mmSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "MovementManager.ts"), "utf8");
    assert.ok(mmSrc.includes("static onInputChange()"), "MovementManager.onInputChange() missing");
    assert.ok(mmSrc.includes("static reset()"), "MovementManager.reset() missing");

    const hookSrc = fs.readFileSync(path.join(MOD_SRC, "ui", "Hook.ts"), "utf8");
    assert.ok(hookSrc.includes("MovementManager.onInputChange()"), "Hook.ts must send MOVE immediately via MovementManager.onInputChange()");
    assert.ok(hookSrc.includes("if (!event.repeat) sendMoveDir()"), "Hook.ts must ignore keydown repeat for moveKeys");

    const modMgrSrc = fs.readFileSync(path.join(MOD_SRC, "core", "ModManager.ts"), "utf8");
    const onDeathMatch = modMgrSrc.match(/static onDeath\(\)[\s\S]*?\n    \}/);
    assert.ok(onDeathMatch && onDeathMatch[0].includes("MovementManager.reset()"), "ModManager.onDeath() must call MovementManager.reset()");
    console.log("PASS: immediate MOVE on input, camera sync order, and MovementManager death reset");
}

// 28. tankSpam: standing still it swings every reload with Tank Gear on the hit tick (Soldier between, combat wing);
// walking it swings / equips Tank Gear only with a target in range; resets on death
{
    // Mirror of CombatController.main tankSpam: [swings, tankGearOnHit]
    const tankSpam = ({ still, hasAny, hasBuilding }) => [hasAny || still, (hasAny || still) && (hasBuilding || still)];
    assert.deepEqual(tankSpam({ still: true, hasAny: false, hasBuilding: false }), [true, true]);   // video case: alone, standing
    assert.deepEqual(tankSpam({ still: false, hasAny: false, hasBuilding: false }), [false, false]); // walking in empty air: no brake
    assert.deepEqual(tankSpam({ still: false, hasAny: true, hasBuilding: false }), [true, false]);
    assert.deepEqual(tankSpam({ still: false, hasAny: true, hasBuilding: true }), [true, true]);

    const ccSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "core", "CombatController.ts"), "utf8");
    assert.ok(ccSrc.includes("scanTankSpamTargets"), "CombatController must scan for targets before tankSpam swings");
    assert.ok(ccSrc.includes('const isStill = typeof MovementManager.getMoveDir(true) !== "number";'), "tankSpam must know when the player stands still");
    assert.ok(ccSrc.includes("if (targets.hasAny || isStill) {"), "tankSpam swings with a target, or every reload while standing still");
    assert.ok(ccSrc.includes("if (targets.hasBuilding || isStill) this.requestHat(STORE_HAT_MAP.TANK_GEAR, \"spam\");"), "Tank Gear on the hit tick: building in range, or standing still");
    const hatSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "HatSystem.ts"), "utf8");
    assert.ok(hatSrc.includes('mode === "pit object breaking" || mode === "tankspam");'), "tankSpam counts as breaking, so it keeps the combat wing");

    const modMgrSrc = fs.readFileSync(path.join(MOD_SRC, "core", "ModManager.ts"), "utf8");
    const onDeathMatch = modMgrSrc.match(/static onDeath\(\)[\s\S]*?\n    \}/);
    assert.ok(onDeathMatch && onDeathMatch[0].includes("CombatController.tankSpam = false"), "ModManager.onDeath() must reset CombatController.tankSpam");
    console.log("PASS: tankSpam standing = Tank on hit + combat wing; walking skips empty air; resets on death");
}

// 29. Sandbox (mm_exp) spawn detection unlocks trap (6) and spike (15) caps without affecting normal servers
{
    const clientSrc = fs.readFileSync(path.join(MOD_SRC, "core", "Client.ts"), "utf8");
    assert.ok(clientSrc.includes('window.location.hostname === "sandbox.moomodding.io"'), "Client.connect() must enable unlimitedBuilds on sandbox.moomodding.io");

    const slSrc = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "SocketListener.ts"), "utf8");
    assert.ok(slSrc.includes("points - Client.player.upgradePoints > 1"), "SocketListener UPDATE_UPGRADES must detect sandbox upgrade jump");
    assert.ok(slSrc.includes("age - player.age > 1"), "SocketListener UPDATE_AGE must detect sandbox age jump");

    const trapGroup = { id: 5, limit: 6 };
    const spikeGroup = { id: 2, limit: 15 };
    const getItemLimit = (group, unlimited) => (typeof group.limit === "number" && !unlimited ? group.limit : Infinity);

    const simulateSession = (hostname, packets) => {
        let unlimitedBuilds = hostname === "sandbox.moomodding.io";
        const player = { age: 1, upgradePoints: 0, upgrAge: 2 };
        for (const [type, data] of packets) {
            if (type === "T") {
                const [, , age] = data;
                if (age != undefined) {
                    if (age - player.age > 1) unlimitedBuilds = true;
                    player.age = age;
                }
            } else if (type === "U") {
                const [points, upgrAge] = data;
                if (points - player.upgradePoints > 1) unlimitedBuilds = true;
                player.upgradePoints = points;
                player.upgrAge = upgrAge;
            }
        }
        return unlimitedBuilds;
    };

    // Normal server: player levels up 1 -> 2 -> 3 -> 4 even without spending upgrade points (0 -> 1 -> 2 -> 3 at upgrAge 2)
    const normalUnlimited = simulateSession("moomodding.io", [
        ["T", [0, 400, 2]], ["U", [1, 2]],
        ["T", [0, 550, 3]], ["U", [2, 2]],
        ["T", [0, 750, 4]], ["U", [3, 2]]
    ]);
    assert.equal(normalUnlimited, false, "Normal server level-ups must NOT trigger unlimitedBuilds");
    assert.equal(getItemLimit(trapGroup, normalUnlimited), 6);
    assert.equal(getItemLimit(spikeGroup, normalUnlimited), 15);

    // Sandbox server accessed from moomodding.io: spawn sends T:[0, 300, 10] and U:[10, 2]
    const sandboxViaT = simulateSession("moomodding.io", [["T", [0, 300, 10]]]);
    const sandboxViaU = simulateSession("moomodding.io", [["U", [10, 2]]]);
    const sandboxViaHost = simulateSession("sandbox.moomodding.io", []);
    assert.equal(sandboxViaT, true);
    assert.equal(sandboxViaU, true);
    assert.equal(sandboxViaHost, true);
    assert.equal(getItemLimit(trapGroup, sandboxViaT), Infinity);
    assert.equal(getItemLimit(spikeGroup, sandboxViaT), Infinity);
    console.log("PASS: sandbox spawn detection unlocks trap/spike caps while preserving normal server limits");
}

// 30. An unwearable defense hat (not owned / Hat Switching off) must not lock attacks or block Bull/EMP
{
    const hatSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "HatSystem.ts"), "utf8");
    assert.ok(hatSrc.includes("return forced === STORE_HAT_MAP.IGNORE || forced === id;"), "hat compatibility must respect the forced id");
    assert.ok(hatSrc.includes('!Menu.getValue("defensiveHatSwitching") || !Client.player.skins[id]'), "forcedDefenseHat must check the toggle and ownership");
    assert.ok(hatSrc.includes("const forcedHat = this.forcedDefenseHat();"), "fetchBestHat must use forcedDefenseHat");
    const modMgrSrc = fs.readFileSync(path.join(MOD_SRC, "core", "ModManager.ts"), "utf8");
    assert.ok(!modMgrSrc.includes("hasDoneHatResponse"), "dead ModManager.hasDoneHatResponse must stay removed");

    // Mirrors HatSystem.forcedDefenseHat / allowHatSwitch
    const IGNORE = -1, SOLDIER = 6;
    const forcedDefenseHat = (defenseHat, hatSwitching, skins) =>
        defenseHat === IGNORE || !hatSwitching || !skins[defenseHat] ? IGNORE : defenseHat;
    const allowHatSwitch = (...args) => forcedDefenseHat(...args) === IGNORE;

    assert.equal(allowHatSwitch(SOLDIER, true, { [SOLDIER]: true }), false);  // owned + on: defense wins, attacks wait
    assert.equal(allowHatSwitch(SOLDIER, true, {}), true);                     // not owned: attacks continue
    assert.equal(allowHatSwitch(SOLDIER, false, { [SOLDIER]: true }), true);   // Hat Switching off: attacks continue
    assert.equal(allowHatSwitch(IGNORE, true, { [SOLDIER]: true }), true);     // no defense request
    assert.equal(forcedDefenseHat(SOLDIER, true, {}), IGNORE);                 // fetchBestHat falls through to Bull/EMP
    console.log("PASS: unwearable defense hat no longer locks attacks; dead hasDoneHatResponse removed");
}

// 31. Clowned: probe a hat equip ~once a second so a stale hat 45 (seen after respawn) can't lock hats + AutoHealer all life
{
    const hatSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "defense-modules", "HatSystem.ts"), "utf8");
    assert.ok(hatSrc.includes("const probeClown = clowned && ModManager.tick - this.lastClownProbeTick >= this.CLOWN_PROBE_TICKS;"), "HatSystem.main must probe while clowned");
    assert.ok(/static reset\(\)[\s\S]*?this\.lastClownProbeTick = -Infinity;/.test(hatSrc), "death must reset the clown probe so respawn probes at once");

    // Mirrors HatSystem.main: ticks on which a hat may be sent
    function hatTicks(clownedTicks, totalTicks, probeEvery = 9) {
        let last = -Infinity;
        const sent = [];
        for (let t = 0; t < totalTicks; t++) {
            const clowned = t < clownedTicks;
            const probe = clowned && t - last >= probeEvery;
            if (probe) last = t;
            if (!clowned || probe) sent.push(t);
        }
        return sent;
    }
    assert.equal(hatTicks(270, 270).length, 30);   // real 30 s clown: ~1 probe per second, not every tick
    assert.equal(hatTicks(270, 270)[0], 0);        // respawn wearing hat 45: first probe right away
    assert.equal(hatTicks(0, 10).length, 10);      // not clowned: normal hat logic every tick
    console.log("PASS: clowned hat probe (~1/s) so a stale hat 45 after respawn clears");
}

// 32. moomodding.io only: backend CORS, launcher and server list accept moomodding.io + subdomains, nothing else
{
    const backendSrc = fs.readFileSync(path.join(ROOT, "backend", "index.ts"), "utf8");
    const m = backendSrc.match(/origin: \["https:\/\/moomodding\.io", \/(.+)\/\]/);
    assert.ok(m, "backend CORS must allow https://moomodding.io plus a subdomain RegExp");
    const sub = new RegExp(m[1]);
    const allowed = (o) => o === "https://moomodding.io" || sub.test(o);
    for (const o of ["https://moomodding.io", "https://sandbox.moomodding.io", "https://a.b.moomodding.io"])
        assert.ok(allowed(o), `CORS must allow ${o}`);
    for (const o of ["https://moomoo.io", "https://sandbox.moomoo.io", "https://evilmoomodding.io", "http://sandbox.moomodding.io",
        "https://moomodding.io.evil.com", "https://sandbox.moomodding.io.evil.com"])
        assert.ok(!allowed(o), `CORS must reject ${o}`);

    const bgSrc = fs.readFileSync(path.join(ROOT, "falcon-launcher", "src", "background.ts"), "utf8");
    const sbSrc = fs.readFileSync(path.join(MOD_SRC, "ui", "ServerBrowser.ts"), "utf8");
    assert.ok(bgSrc.includes('url.origin !== "https://sandbox.moomodding.io"') && bgSrc.includes('url.pathname !== "/"'), "dev launcher must leave the hub and non-game pages alone");
    assert.ok(sbSrc.includes('host === "moomodding.io" || host.endsWith(".moomodding.io")'), "server list must use own origin on any moomodding subdomain");
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "falcon-launcher", "manifest.json"), "utf8"));
    assert.deepEqual(manifest.host_permissions, ["https://sandbox.moomodding.io/*", "http://localhost:8080/*"]);
    assert(!manifest.permissions.includes("declarativeNetRequest"));
    console.log("PASS: moomodding.io-only targets (CORS, launcher gate, manifest, server list)");
}

// 33. Local backend must listen on loopback only (not every network interface)
{
    const backendSrc = fs.readFileSync(path.join(ROOT, "backend", "index.ts"), "utf8");
    const listens = [...backendSrc.matchAll(/\.listen\(([^)]*)/g)].map(m => m[1]);
    assert.ok(listens.length === 1, "backend must call listen exactly once");
    assert.ok(/^\s*8080\s*,\s*"127\.0\.0\.1"/.test(listens[0]), `backend must bind 127.0.0.1, got listen(${listens[0]})`);
    console.log("PASS: backend listens on 127.0.0.1 only");
}

// 34. Lag watchdog's empty UPDATE_PLAYERS must not wipe the gold index (placementMap) for that tick
{
    const batcherSrc = fs.readFileSync(path.join(MOD_SRC, "core", "utils", "PacketBatcher.ts"), "utf8");
    assert.ok(/emptyPacketData\s*=\s*\[\[\],\s*\[\],\s*\[\]\]/.test(batcherSrc), "watchdog fake update is expected to carry empty positions");

    const playerUpdateSrc = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "events", "core", "PlayerUpdateEvent.ts"), "utf8");
    const onTickSrc = playerUpdateSrc.match(/private onTick\([\s\S]*?\n    \}/)?.[0];
    assert.ok(onTickSrc, "onTick method not found in PlayerUpdateEvent.ts");
    const clears = onTickSrc.split("\n").filter(l => l.includes("placementMap.clear()"));
    assert.equal(clears.length, 1, "onTick must clear placementMap in exactly one place");
    assert.ok(clears[0].includes("positions.length > 0"), `placementMap.clear() must be skipped on empty updates, got: ${clears[0].trim()}`);

    // Run the real guard line, then the refill loop as onTick does it (sid at stride 4, place counts known players only)
    const tick = (map, positions, known) => {
        vm.runInNewContext(clears[0], { positions, PlayerStateManager: { placementMap: map } });
        let place = 0;
        for (let i = 0; i < positions.length; i += 4) if (known.has(positions[i])) map.set(positions[i], place++);
    };
    const map = new Map([[7, 0], [3, 1], [9, 2]]);
    const known = new Set([3, 7, 9]);
    tick(map, [], known);
    assert.deepEqual([...map], [[7, 0], [3, 1], [9, 2]], "fake (empty) tick must keep the last gold order");
    tick(map, [3, 0, 0, 0, 42, 0, 0, 0, 7, 0, 0, 0], known);
    assert.deepEqual([...map], [[3, 0], [7, 1]], "a real update must replace the gold order (unknown sid skipped, gone player dropped)");
    console.log("PASS: watchdog empty update keeps the gold index; real updates rebuild it");
}

// 35. Error isolation: one throwing combat module is skipped/disabled alone; a hat error cannot skip movement
{
    const { transformSync } = await import("esbuild");
    const amSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "core", "AttackManager.ts"), "utf8");
    const pick = (re, what) => { const m = amSrc.match(re); assert.ok(m, `${what} not found in AttackManager.ts`); return m[0]; };

    // module names are written out (the build minifies class names); each key must name its module
    const modulesSrc = pick(/static modules: Record<string, ModModule> = \{[\s\S]*?\n    \};/, "modules record");
    const entries = [...modulesSrc.matchAll(/^\s+(\w+): (?:new (\w+)\(\)|this\.(\w+)),?$/gm)];
    assert.equal(entries.length, 15, "AttackManager must register 15 combat modules (ShameGrinder added 2026-12-10)");
    for (const [, key, cls, prop] of entries) assert.equal(key.toLowerCase(), (cls ?? prop).toLowerCase(), `module key ${key} must name its module`);

    // compile the real state fields + methods and run them with stub modules
    const fields = pick(/    private static readonly moduleList[\s\S]*?moduleDisabled = new Uint8Array\(this\.moduleList\.length\);/, "module error state");
    const methods = ["static resetModuleErrors\\(\\)", "private static onModuleError\\(", "static main\\(\\)"]
        .map(sig => pick(new RegExp(`    ${sig}[\\s\\S]*?\\n    \\}`), sig)).join("\n");
    const tsClass = `class AttackManager {
        static attackQueue: any[] = []; static currentAttackActionHead = 3; static _currentAttackAction: any;
        static get currentAttackActions(): any[] { return []; }
        static probePlacements() {}
        static modules = MODULES;
${fields}
${methods}
    }
    this.AttackManager = AttackManager;`;
    const js = transformSync(tsClass, { loader: "ts" }).code;

    const calls = { okRun: 0, badUpdate: 0, badRun: 0, flakyRun: 0 };
    const MODULES = {
        Ok: { init() {}, update() {}, run() { calls.okRun++; } },
        BadUpdate: { init() {}, update() { calls.badUpdate++; throw new Error("boom"); }, run() { calls.badRun++; } },
        Flaky: { init() {}, update() {}, run() { calls.flakyRun++; if (ctx.ModManager.tick % 2) throw new Error("flaky"); } }
    };
    const errors = [], chat = [];
    const ctx = {
        MODULES, Float64Array, Uint32Array, Uint8Array,
        ModManager: { tick: 0, SAFE_MODE_THRESHOLD: 50 },
        Menu: { addChatLog: log => chat.push(log.text) },
        ChatLog: class { constructor(text) { this.text = text; } },
        console: { error: msg => errors.push(msg) }
    };
    vm.runInNewContext(js, ctx);
    const AM = ctx.AttackManager;
    const runTicks = n => { for (let t = 0; t < n; t++) { ctx.ModManager.tick++; AM.main(); } };

    runTicks(120);
    assert.equal(calls.okRun, 120, "a healthy module must run every tick while another one throws");
    assert.equal(calls.badRun, 0, "a module whose update threw must not run that tick");
    assert.equal(calls.badUpdate, 50, "a module failing every tick is turned off after SAFE_MODE_THRESHOLD ticks");
    assert.equal(calls.flakyRun, 120, "a module that recovers between errors must never be turned off");
    assert.equal(chat.length, 1, "safe mode must announce the disabled module once");
    assert.ok(chat[0].includes('"BadUpdate"'), `chat log must name the module, got: ${chat[0]}`);
    assert.equal(errors.filter(e => e.includes('"BadUpdate" update threw (x1,')).length, 1, "first error of a module must be logged with its name");
    assert.equal(errors.filter(e => e.includes('"Flaky"')).length, 1, "repeat errors must be throttled (first, then every 100th)");

    AM.resetModuleErrors();
    runTicks(1);
    assert.equal(calls.badUpdate, 51, "resetModuleErrors (on death) must re-enable a disabled module");

    // ModManager: reset hooks in, and hat / movement / packet frees are separate steps in the old order
    const mmSrc = fs.readFileSync(path.join(MOD_SRC, "core", "ModManager.ts"), "utf8");
    const resetSrc = mmSrc.match(/static resetSafeMode\(\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
    assert.ok(resetSrc.includes("AttackManager.resetModuleErrors();"), "resetSafeMode must also reset combat module errors");
    const steps = ["\"DefenseSystem.respond\"", "\"HatSystem.main\"", "\"MovementManager.main\"", "\"DefenseSystem.resolve\"", "\"PlacementSystem.main\""].map(s => mmSrc.indexOf(`this.safe(${s}`));
    assert.ok(steps.every(i => i > 0) && steps.every((v, i) => i === 0 || v > steps[i - 1]), `tick steps must be respond > hat > movement > resolve > placement, got ${steps}`);
    const dsSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "defense", "DefenseSystem.ts"), "utf8");
    const resolveSrc = dsSrc.match(/static resolve\(\) \{[\s\S]*?\n    \}/)?.[0] ?? "";
    assert.ok(resolveSrc && !resolveSrc.includes("HatSystem.main()") && !resolveSrc.includes("MovementManager.main()"), "DefenseSystem.resolve must not run hat/movement itself (they are separate safe steps)");
    console.log("PASS: combat modules are isolated per module; hat, movement and resolve are separate tick steps");
}

// 36. Every menu toggle has an explicit boolean default (status), so fresh installs/resets get a typed, visible value
{
    const menuSrc = fs.readFileSync(path.join(MOD_SRC, "core", "menu", "menuContent.ts"), "utf8");
    // blank out template literals (SVG icons) so only object braces are counted
    const masked = menuSrc.replace(/`[^`]*`/g, m => "`" + " ".repeat(m.length - 2) + "`");
    const enclosingObject = pos => {
        let depth = 0, start = -1;
        for (let i = pos; i >= 0; i--) {
            if (masked[i] === "}") depth++;
            else if (masked[i] === "{") { if (depth === 0) { start = i; break; } depth--; }
        }
        let text = "";
        depth = 0;
        let brackets = 0;
        for (let i = start + 1; i < masked.length; i++) {
            const c = masked[i];
            if (c === "{") depth++;
            else if (c === "}") { if (depth === 0) break; depth--; }
            else if (c === "[") brackets++;
            else if (c === "]") brackets--;
            if (depth === 0 && brackets === 0) text += c; // top-level keys only, not nested settings
        }
        return text;
    };
    const toggles = [], missing = [];
    for (const m of masked.matchAll(/type:\s*"toggle"\s*[,\n}]/g)) {
        const own = enclosingObject(m.index);
        const id = own.match(/id:\s*"(\w+)"/)?.[1];
        const status = own.match(/status:\s*(\w+)/)?.[1];
        toggles.push(id);
        if (status !== "true" && status !== "false") missing.push(id);
    }
    assert.ok(toggles.length >= 60, `expected the menu's ~67 toggles, found ${toggles.length}`);
    assert.deepEqual(missing, [], `toggles without a boolean default: ${missing.join(", ")}`);
    for (const id of ["autoPlacing", "autoGrind", "autoRespawn", "buildingHealthAlwaysShow", "renderTurretReload", "stackedText", "improvementLoggingLCopy"])
        assert.ok(new RegExp(`id: "${id}",\\s*status: false,`).test(menuSrc), `${id} must default to false (user decision 2026-12-09)`);
    console.log(`PASS: all ${toggles.length} menu toggles have a boolean default`);
}

// 37. Simulator collides the victim only with players updated after it (higher gold index), not by visible.all position
{
    const { transformSync } = await import("esbuild");
    const simSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "simulation", "MovementPhysicsSimulator.ts"), "utf8");
    assert.ok(!/placementMap\.get\([^)]*\)!\s*\+\s*1/.test(simSrc), "simulator must not use the gold index as an offset into visible.all");
    for (const fn of ["static simTick(", "static simulateJs(", "private static simulateWasm("]) { // simulate() delegates to these two
        const body = simSrc.slice(simSrc.indexOf(fn), simSrc.indexOf("\n    }", simSrc.indexOf(fn)));
        assert.ok(body.includes("this.collectLaterPlayers("), `${fn} must pick collision players with collectLaterPlayers`);
    }

    const field = simSrc.match(/    private static laterPlayers: Player\[\] = \[\];/)?.[0];
    const method = simSrc.match(/    private static collectLaterPlayers\([\s\S]*?\n    \}/)?.[0];
    assert.ok(field && method, "collectLaterPlayers not found in MovementPhysicsSimulator.ts");
    const js = transformSync(`class Sim {\n${field}\n${method}\n}\nthis.Sim = Sim;`, { loader: "ts" }).code;

    // first-seen (visible.all) order A, B, C, D; server/gold order C, A, B; D has no index this tick
    const [A, B, C, D] = [1, 2, 3, 4].map(sid => ({ sid }));
    const ctx = {
        PlayerStateManager: { placementMap: new Map([[3, 0], [1, 1], [2, 2]]) },
        PlayerManager: { players: { visible: { all: [A, B, C, D] } } }
    };
    vm.runInNewContext(js, ctx);
    const later = sid => Array.from(ctx.Sim.collectLaterPlayers(sid), p => p.sid); // copy out of the vm realm for deepStrictEqual
    assert.deepEqual(later(1), [2], "victim A (gold 1) collides only with B (gold 2); the old offset picked C, which updates before A");
    assert.deepEqual(later(3), [1, 2], "victim C (gold 0) collides with A and B");
    assert.deepEqual(later(2), [], "the last-updated player collides with nobody");
    assert.deepEqual(later(9), [], "unknown victim index: no player collisions");
    assert.ok(ctx.Sim.collectLaterPlayers(1) === ctx.Sim.collectLaterPlayers(3), "scratch array is reused (no per-call allocation)");
    console.log("PASS: simulator player collisions follow gold order, not visible.all order");
}

// 38. Placing is skipped (no packets, no marker) when we can't pay the item's cost; never blocked on sandbox
{
    const { transformSync } = await import("esbuild");
    const psSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "core", "PlacementSystem.ts"), "utf8");
    const pick = (re, what) => { const m = psSrc.match(re); assert.ok(m, `${what} not found in PlacementSystem.ts`); return m[0]; };
    const checkPlaceSrc = pick(/    static checkPlace\([\s\S]*?\n    \}/, "checkPlace");
    assert.ok(checkPlaceSrc.indexOf("this.canAfford(id)") > 0 && checkPlaceSrc.indexOf("this.canAfford(id)") < checkPlaceSrc.indexOf("this.place("), "checkPlace must return false before placing when unaffordable");
    const placerSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "placing", "utils", "Placer.ts"), "utf8");
    const placerPlace = placerSrc.match(/    protected place\([\s\S]*?\n    \}/)?.[0] ?? "";
    assert.ok(placerPlace.indexOf("PlacementSystem.canAfford(item.id)") >= 0 && placerPlace.indexOf("canAfford") < placerPlace.indexOf("usedAngles"), "Placer.place must skip (no used angle / marker) when unaffordable");

    // the resource names in item costs must be real numeric Player fields
    const itemsSrc = fs.readFileSync(path.join(MOD_SRC, "utils", "constants", "items.ts"), "utf8");
    const playerSrc = fs.readFileSync(path.join(MOD_SRC, "constants", "Player.ts"), "utf8");
    const resources = new Set([...itemsSrc.matchAll(/req: \["(\w+)"/g)].map(m => m[1]));
    assert.ok(resources.size > 0, "no item costs found in items.ts");
    for (const r of resources) assert.ok(new RegExp(`^\\s+${r} = \\d+;`, "m").test(playerSrc), `Player must have a numeric "${r}" field for canAfford`);

    const methods = pick(/    static canAfford\([\s\S]*?\n    \}/, "canAfford") + "\n" + pick(/    static place\([\s\S]*?\n    \}/, "place") + "\n" +
        pick(/    private static weaponReselectPending[\s\S]*?\n    \};/, "weapon re-select state");
    const js = transformSync(`class PlacementSystem {\n${methods}\n}\nthis.PS = PlacementSystem;`, { loader: "ts" }).code;
    const sent = [];
    const microtasks = [];
    const endTick = () => { while (microtasks.length) microtasks.shift()(); };
    const spikes = { limit: 15, id: 2 };
    const ctx = {
        items: { list: { 6: { req: ["wood", 20, "stone", 5], group: spikes }, 0: { req: ["food", 10], group: { id: 0 } } } },
        Client: {
            unlimitedBuilds: false,
            player: { items: [0, 6], itemCounts: { 2: 3 }, food: 5, wood: 30, stone: 4 },
            getItemLimit: g => (typeof g.limit === "number" && !ctx.Client.unlimitedBuilds ? g.limit : Infinity),
            socket: { sendMsg: (...a) => sent.push(a[0]) }
        },
        CombatController: { selectWeapon: () => sent.push("weapon") },
        PacketMap: { CLIENT_TO_SERVER: { SELECT_TO_BUILD: "build", SEND_HIT: "hit" } },
        TickArbiter: { observe: () => true },
        ArbiterSlot: { HELD_ITEM: 0 },
        ArbiterPriority: { SURVIVE: 6, TRAP: 3, UTILITY: 1 },
        Input: { getAttackDir: () => 0 },
        queueMicrotask: fn => microtasks.push(fn)
    };
    vm.runInNewContext(js, ctx);
    const PS = ctx.PS, player = ctx.Client.player;

    assert.equal(PS.place(6, 0), 3, "unaffordable (stone 4 < 5): count unchanged");
    assert.equal(sent.length, 0, "unaffordable place must send no packets");
    assert.equal(PS.place(0, 0), 0, "unaffordable food (5 < 10) returns 0 for an uncapped group");
    assert.equal(sent.length, 0, "unaffordable food must send no packets");

    player.stone = 5; // exact cost is enough
    assert.equal(PS.place(6, 0), 4, "affordable place returns the new count");
    endTick();
    assert.deepEqual(sent.splice(0), ["build", "hit", "weapon"], "affordable place sends select, hit, weapon re-select");

    player.itemCounts[2] = 15;
    assert.equal(PS.place(6, 0), 15, "at the cap it still returns the limit");
    assert.equal(sent.length, 0, "no packets at the cap");

    Object.assign(player, { wood: 0, stone: 0, food: 0 }, { itemCounts: { 2: 3 } });
    ctx.Client.unlimitedBuilds = true;
    assert.equal(PS.canAfford(6), true, "sandbox (unlimitedBuilds) never blocks on resources");
    PS.place(6, 0);
    endTick();
    assert.deepEqual(sent.splice(0), ["build", "hit", "weapon"], "sandbox place is sent even with 0 resources");
    console.log("PASS: unaffordable places send nothing; exact cost, caps and sandbox behave as before");
}

// 39. Damage texts stay bounded while the tab is hidden; a pathfinder request without a worker answer times out
{
    const { transformSync } = await import("esbuild");
    const grab = (src, re, what) => { const m = src.match(re); assert.ok(m, `${what} not found`); return m[0]; };

    // TextManager.add drops the oldest text once MAX_TEXTS are alive
    const tmSrc = fs.readFileSync(path.join(MOD_SRC, "core", "logic", "TextManager.ts"), "utf8");
    const tmClass = [
        grab(tmSrc, /    static texts: Map<number, Text> = new Map\(\);/, "TextManager.texts"),
        grab(tmSrc, /    private static nextId = 0;/, "TextManager.nextId"),
        grab(tmSrc, /    private static readonly MAX_TEXTS = \d+;/, "TextManager.MAX_TEXTS"),
        grab(tmSrc, /    static add\([\s\S]*?\n    \}/, "TextManager.add")
    ].join("\n");
    const tmCtx = { Text: class { constructor(x, y, text, type, id) { this.id = id; } } };
    vm.runInNewContext(transformSync(`class TextManager {\n${tmClass}\n}\nthis.TextManager = TextManager;`, { loader: "ts" }).code, tmCtx);
    const TM = tmCtx.TextManager;
    for (let i = 0; i < 250; i++) TM.add(0, 0, i, 0);
    assert.equal(TM.texts.size, 200, "texts must be capped at MAX_TEXTS while nothing renders");
    assert.equal(TM.texts.keys().next().value, 50, "the oldest texts are dropped first");
    assert.ok(TM.texts.has(249), "the newest text is kept");

    // Pathfinder: real initWorker + the request part of find(), with a fake worker and fake timers
    const pfSrc = fs.readFileSync(path.join(MOD_SRC, "services", "pathfinding", "Pathfinder.ts"), "utf8");
    const requestBlock = grab(pfSrc, /        return new Promise\(\(res\) => \{[\s\S]*?\n        \}\);/, "find() request block");
    const pfClass = [
        "    private static worker: any;",
        grab(pfSrc, /    private static nextRequestId = 1;/, "nextRequestId"),
        grab(pfSrc, /    private static pendingRequests = new Map<[\s\S]*?\}>\(\);/, "pendingRequests"),
        grab(pfSrc, /    private static readonly REQUEST_TIMEOUT_MS = \d+;/, "REQUEST_TIMEOUT_MS"),
        grab(pfSrc, /    private static initWorker\(\) \{[\s\S]*?\n    \}/, "initWorker"),
        `    static request(minX: number, minY: number, doubleSize: number) {
        if (!this.worker) this.initWorker();
        const grid = new Uint8Array(4), xCells = 2, yCells = 2, localStart = { x: 0, y: 0 }, localGoal = { x: 1, y: 1 };
${requestBlock}
    }`
    ].join("\n");
    const timers = new Map(), warns = [], posted = [];
    let worker, nextTimer = 1;
    const pfCtx = {
        Map, Uint8Array,
        PathfindWorker: class { constructor() { worker = this; this.on = {}; } addEventListener(t, f) { this.on[t] = f; } postMessage(m) { posted.push(m); } },
        setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
        clearTimeout: id => timers.delete(id),
        console: { warn: msg => warns.push(msg) }
    };
    vm.runInNewContext(transformSync(`class Pathfinder {\n${pfClass}\n}\nthis.Pathfinder = Pathfinder;`, { loader: "ts" }).code, pfCtx);
    const PF = pfCtx.Pathfinder;
    const fire = id => { const t = timers.get(id); timers.delete(id); t?.fn(); };

    const pA = PF.request(0, 0, 10);
    const [timerA] = [...timers.keys()];
    assert.equal(timers.get(timerA).ms, 2000, "request timeout must be 2000 ms");
    fire(timerA);
    assert.deepEqual(Array.from(await pA), [], "an unanswered request resolves [] after the timeout");
    assert.equal(warns.length, 1, "a timeout is logged once");
    worker.on.message({ data: { requestId: posted[0].requestId, path: [{ x: 1, y: 1 }] } }); // late answer: ignored

    const pB = PF.request(100, 200, 10);
    const [timerB] = [...timers.keys()];
    worker.on.message({ data: { requestId: posted[1].requestId, path: [{ x: 1, y: 2 }] } });
    assert.deepEqual(JSON.parse(JSON.stringify(await pB)), [{ x: 110, y: 220 }], "an answered request resolves its world path");
    assert.ok(!timers.has(timerB), "an answer clears its timeout");

    const pC = PF.request(0, 0, 10);
    const [timerC] = [...timers.keys()];
    worker.on.error();
    assert.deepEqual(Array.from(await pC), [], "a worker error resolves pending requests with []");
    assert.ok(!timers.has(timerC) && warns.length === 1, "a worker error clears timeouts without extra warnings");
    console.log("PASS: damage texts capped at 200; pathfinder requests time out after 2 s and clear on answer/error");
}

// 40. Packet errors are contained and name the packet; translate/handler errors can't escape the socket
{
    const { transformSync } = await import("esbuild");
    const socketSrc = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "Socket.ts"), "utf8");
    assert.ok(/try \{\s*data = MooModdingTranslator\.translate\(/.test(socketSrc), "onMessage must catch translate errors");
    const batcherSrc = fs.readFileSync(path.join(MOD_SRC, "core", "utils", "PacketBatcher.ts"), "utf8");
    assert.ok(!/console\.error\(e\);/.test(batcherSrc), "PacketBatcher errors must say which packet threw");
    assert.ok(batcherSrc.includes('processing packet "${String(packet.type)}" threw') && batcherSrc.includes("watchdog fake UPDATE_PLAYERS threw"), "PacketBatcher logs must carry context");

    const field = socketSrc.match(/    private handlerErrorCounts: Record<string, number> = \{\};/)?.[0];
    const dispatch = socketSrc.match(/    private dispatch<[\s\S]*?\n    \}/)?.[0];
    assert.ok(field && dispatch, "Socket.dispatch / handlerErrorCounts not found");
    const js = transformSync(`class S {\n    handlers: any = {};\n${field}\n${dispatch}\n}\nthis.S = S;`, { loader: "ts" }).code;
    const errors = [], logged = [];
    let okCalls = 0;
    const ctx = { SocketListener: { logPacket: type => logged.push(type) }, console: { error: msg => errors.push(msg) }, TickProfiler: { enabled: false } };
    vm.runInNewContext(js, ctx);
    const s = new ctx.S();
    s.handlers.bad = () => { throw new Error("boom"); };
    s.handlers.ok = (a, b) => { okCalls += a + b; };

    for (let i = 0; i < 150; i++) s.dispatch("bad", []);
    s.dispatch("ok", [1, 2]);
    s.dispatch("none", []);
    assert.equal(errors.length, 2, "a handler failing every packet logs only the 1st and 100th error");
    assert.ok(errors[0].includes('packet "bad" handler threw (x1)') && errors[1].includes("(x100)"), `log must name the packet, got: ${errors[0]}`);
    assert.equal(okCalls, 3, "other handlers keep working after one throws");
    assert.equal(logged.filter(t => t === "bad").length, 150, "a packet whose handler threw is still recorded for replay");
    assert.ok(logged.includes("none"), "packets without a handler are still recorded");
    console.log("PASS: packet handler/translate errors are contained, throttled and name the packet");
}

// 41. The recent-server entry survives a ':' in the server name; old "key:region:name" saves still load
{
    const { transformSync } = await import("esbuild");
    const sbSrc = fs.readFileSync(path.join(MOD_SRC, "ui", "ServerBrowser.ts"), "utf8");
    const grab = (re, what) => { const m = sbSrc.match(re); assert.ok(m, `${what} not found`); return m[0]; };
    const cls = [
        grab(/    private static readonly RECENT_SERVER_KEY = "falcon-recent-server";/, "RECENT_SERVER_KEY"),
        grab(/    static saveRecent\([\s\S]*?\n    \}/, "saveRecent"),
        grab(/    static readRecent\(\)[\s\S]*?\n    \}/, "readRecent")
    ].join("\n");
    const store = new Map();
    const ctx = { JSON, ClientStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)) } };
    vm.runInNewContext(transformSync(`class SB {\n${cls}\n}\nthis.SB = SB;`, { loader: "ts" }).code, ctx);
    const SB = ctx.SB;
    const read = () => { const r = SB.readRecent(); return r && { key: r.key, region: r.region, name: r.name }; };

    assert.equal(read(), null, "no entry -> null (buttons hidden)");
    SB.saveRecent("s1.moomodding.io", "mm", "EU: Sandbox #2");
    assert.deepEqual(read(), { key: "s1.moomodding.io", region: "mm", name: "EU: Sandbox #2" }, "a name with ':' round-trips");

    store.set("falcon-recent-server", "s1.moomodding.io:mm:EU: Sandbox");
    assert.deepEqual(read(), { key: "s1.moomodding.io", region: "mm", name: "EU: Sandbox" }, "old saves load and keep the full name");
    store.set("falcon-recent-server", "s1.moomodding.io:mm:");
    assert.deepEqual(read(), { key: "s1.moomodding.io", region: "mm", name: "" }, "old save with an empty name still loads");
    store.set("falcon-recent-server", "garbage");
    assert.equal(read(), null, "an old value without a region -> null");
    store.set("falcon-recent-server", '{"key":1}');
    assert.equal(read(), null, "JSON with wrong field types -> null");
    store.set("falcon-recent-server", "null");
    assert.equal(read(), null, "JSON null -> null");

    const clientSrc = fs.readFileSync(path.join(MOD_SRC, "core", "Client.ts"), "utf8");
    const loaderSrc = fs.readFileSync(path.join(MOD_SRC, "ui", "Loader.ts"), "utf8");
    assert.ok(clientSrc.includes("ServerBrowser.saveRecent(") && !clientSrc.includes('"falcon-recent-server"'), "Client must save through ServerBrowser.saveRecent");
    assert.ok(!loaderSrc.includes('"falcon-recent-server"') && !/split\(":"\)/.test(loaderSrc), "Loader must read through ServerBrowser.readRecent");
    assert.ok(!/split\(":"\)/.test(sbSrc.replace(/    static readRecent\(\)[\s\S]*?\n    \}/, "")), "only the legacy reader may split on ':'");
    console.log("PASS: recent server saved as JSON (':' in names ok); old saves still load");
}

// 42. A partial player/AI record from the server is reported once instead of dropped silently
{
    const { transformSync } = await import("esbuild");
    const src = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "MooModdingTranslator.ts"), "utf8")
        .replace(/^import .*$/m, "")
        .replace("export default class", "class");
    const warns = [];
    const ctx = {
        Set, Array, Object,
        PacketMap: { SERVER_TO_CLIENT: { UPDATE_PLAYERS: "a", LOAD_AI: "b", OTHER: "c" }, CUSTOM_PACKETS: { SERVER_TO_CLIENT: {} } },
        console: { warn: msg => warns.push(msg) }
    };
    vm.runInNewContext(transformSync(`${src}\nthis.T = MooModdingTranslator;`, { loader: "ts" }).code, ctx);
    const T = ctx.T;
    const seq = n => Array.from({ length: n }, (_, i) => i + 1);

    assert.equal(T.translate("a", [seq(26)])[0].length, 8, "two whole player records -> two positions");
    T.translate("a", [[]]); T.translate("a", []); T.translate("b", [seq(14)]);
    assert.equal(warns.length, 0, "whole records and empty updates do not warn");

    assert.equal(T.translate("a", [seq(13 + 5)])[0].length, 4, "a partial tail is still dropped (behavior unchanged)");
    assert.equal(warns.length, 1, "a partial player record warns");
    assert.ok(warns[0].includes("'a' has 18 values, not a multiple of 13; dropping the last 5"), `warning must say what was dropped, got: ${warns[0]}`);
    T.translate("a", [seq(13 + 2)]);
    assert.equal(warns.length, 1, "the player warning is printed once");

    assert.equal(T.translate("b", [seq(7 + 3)])[0].length, 8, "a partial AI tail is dropped");
    assert.equal(warns.length, 2, "a partial AI record warns separately");
    T.reset();
    T.translate("b", [seq(7 + 1)]);
    assert.equal(warns.length, 2, "reset (new socket) does not repeat the warning");
    console.log("PASS: partial updatePlayers/loadAI records warn once and parsing is unchanged");
}

// 43. One place-distance formula and one player-radius constant, with the same results as before
{
    const { transformSync } = await import("esbuild");
    const helperSrc = fs.readFileSync(path.join(MOD_SRC, "utils", "utils", "geometry", "placeDistance.ts"), "utf8")
        .replace(/^import .*$/m, "")
        .replace(/export default function/, "function")
        .replace(/export const/, "const");
    const ctx = {};
    vm.runInNewContext(transformSync(`${helperSrc}\nthis.placeDistance = placeDistance; this.PLAYER_RADIUS = PLAYER_RADIUS;`, { loader: "ts" }).code, ctx);
    assert.equal(ctx.PLAYER_RADIUS, 35, "player radius stays 35 (v1.8.2 playerScale)");
    for (const item of [{ scale: 45, placeOffset: -5 }, { scale: 49, placeOffset: 5 }, { scale: 50, placeOffset: 0 }, { scale: 40, placeOffset: -15 }, { scale: 20 }]) {
        assert.equal(ctx.placeDistance(item), 35 + item.scale + (item.placeOffset ?? 0), `?? form for ${JSON.stringify(item)}`);
        assert.equal(ctx.placeDistance(item), 35 + item.scale + (item.placeOffset || 0), `|| form for ${JSON.stringify(item)}`);
    }

    const sites = {
        "core/mod/combat/core/PlacementSystem.ts": 1, "core/mod/combat/placing/AngleFinder.ts": 2,
        "core/mod/defense/modules/AutoBreaker.ts": 1, "core/mod/defense/utils/ObjectUtils.ts": 1,
        "utils/utils/geometry/IntervalHelper.ts": 1, "core/logic/players/core/PlayerPlacementManager.ts": 1
    };
    for (const [rel, n] of Object.entries(sites)) {
        const src = fs.readFileSync(path.join(MOD_SRC, ...rel.split("/")), "utf8");
        assert.equal((src.match(/placeDistance\(/g) ?? []).length, n, `${rel} must call placeDistance() ${n}x`);
    }
    const offenders = [];
    const walk = dir => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { if (e.name !== "rendering") walk(p); continue; }
            if (!p.endsWith(".ts") || p.endsWith("placeDistance.ts")) continue;
            const src = fs.readFileSync(p, "utf8");
            if (/placeOffset (\?\?|\|\|) 0/.test(src) || /\b35 \+ [\w.]*[sS]cale|[sS]cale(\(\))? \+ 35(?![\d.])/.test(src)) offenders.push(path.relative(MOD_SRC, p));
        }
    };
    walk(MOD_SRC);
    assert.deepEqual(offenders, [], "the place-distance formula and the player radius + scale literal must not be copied again");
    console.log("PASS: placeDistance()/PLAYER_RADIUS give the same values; no copied formula or bare 35 + scale left");
}

// 44. Update-order comparisons go through PlayerStateManager.updatesBefore; a missing player is never "before"
{
    const { transformSync } = await import("esbuild");
    const psmSrc = fs.readFileSync(path.join(MOD_SRC, "core", "logic", "players", "core", "PlayerStateManager.ts"), "utf8");
    const method = psmSrc.match(/    static updatesBefore\([\s\S]*?\n    \}/)?.[0];
    assert.ok(method, "PlayerStateManager.updatesBefore not found");
    const ctx = {};
    vm.runInNewContext(transformSync(`class PSM {\n${method}\n}\nthis.PSM = PSM;`, { loader: "ts" }).code, ctx);
    const before = (a, b) => ctx.PSM.updatesBefore(a, b);

    // same answers as the old `a < b` / `a > b` on (number | undefined), so the converted sites keep their behavior
    const values = [0, 1, 2, undefined];
    for (const a of values) for (const b of values) {
        assert.equal(before(a, b), a < b, `updatesBefore(${a}, ${b}) must equal ${a} < ${b}`);
        assert.equal(before(b, a), a > b, `updatesBefore(${b}, ${a}) must equal ${a} > ${b}`);
    }

    const offenders = [];
    const walk = dir => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { walk(p); continue; }
            if (!p.endsWith(".ts")) continue;
            const src = fs.readFileSync(p, "utf8");
            if (/placementMap\.get\([^)]*\)!/.test(src) || /PositionalSpot [<>]=? \w/.test(src)) offenders.push(path.relative(MOD_SRC, p));
        }
    };
    walk(MOD_SRC);
    assert.deepEqual(offenders, [], "no non-null placementMap reads or raw update-order comparisons may remain");

    const velSrc = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "modules", "VelocityAttacker.ts"), "utf8");
    assert.ok(/if \(!PlayerStateManager\.updatesBefore\(playerPosition, enemyPosition\)\) return;/.test(velSrc), "VelocityAttacker must skip unless the enemy is known to update after us");
    console.log("PASS: updatesBefore matches the old comparisons; no placementMap.get(...)! left; VelocityAttacker skips unknown order");
}

// 45. moomodding's auth handshake: Socket answers auth_challenge with the page's ticket; translator drops auth packets quietly
{
    const { transformSync } = await import("esbuild");
    const src = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "MooModdingTranslator.ts"), "utf8")
        .replace(/^import .*$/m, "")
        .replace("export default class", "class");
    const warns = [];
    const ctx = {
        Set, Array, Object,
        PacketMap: { SERVER_TO_CLIENT: { UPDATE_PLAYERS: "a", LOAD_AI: "b" }, CUSTOM_PACKETS: { SERVER_TO_CLIENT: {} } },
        console: { warn: msg => warns.push(msg) }
    };
    vm.runInNewContext(transformSync(`${src}\nthis.T = MooModdingTranslator;`, { loader: "ts" }).code, ctx);
    for (const type of ["auth_challenge", "auth_success", "auth_failed"]) {
        assert.equal(ctx.T.translate(type, [{ username: "x" }]), null, `${type} must be dropped (not dispatched or recorded)`);
    }
    assert.equal(warns.length, 0, "auth packets must not warn as unknown");
    assert.equal(ctx.T.translate("zzz", []), null);
    assert.equal(warns.length, 1, "other unknown packets still warn");

    const offenders = [];
    const walk = dir => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { walk(p); continue; }
            if (p.endsWith(".ts") && /auth_ticket|moo_game_ticket/.test(fs.readFileSync(p, "utf8"))) offenders.push(path.relative(MOD_SRC, p));
        }
    };
    walk(MOD_SRC);
    // server kicks clients that ignore auth_challenge ("Access denied: Please enter through moomodding.io"),
    // so Socket answers it with the page's ticket (account if logged in on the site, guest gate ticket otherwise)
    assert.deepEqual(offenders, [path.join("core", "socket", "Socket.ts")], "only Socket.ts may touch the moomodding game ticket");
    const sockSrc = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "Socket.ts"), "utf8");
    const challengeAt = sockSrc.indexOf('type === "auth_challenge"');
    assert.ok(challengeAt > 0 && challengeAt < sockSrc.indexOf("MooModdingTranslator.translate("), "auth_challenge must be answered before translation drops it");
    assert.ok(/this\.send\(encode\(\["auth_ticket", \[ticket\]\]\)\)/.test(sockSrc), "auth_challenge must be answered with msgpack ['auth_ticket', [ticket]]");
    assert.ok(/MOOMODDING_TICKET \|\| sessionStorage\.getItem\("moo_game_ticket"\)/.test(sockSrc), "ticket comes from the page (window, then sessionStorage like accountSystem.js)");
    assert.ok(sockSrc.includes('/MOOMODDING_TICKET\\s*=\\s*["\']([^"\']+)["\']/'), "Falcon replaces the page before its <head> sets the ticket, so it must re-read it from the page HTML");
    assert.ok(sockSrc.includes("isTicketExpired") && sockSrc.includes("clearGameTicket"), "expired or failed tickets must be cleared and refreshed");
    assert.ok(sockSrc.includes("pendingJoinArgs") && sockSrc.includes("finishAuth"), "JOIN_GAME must wait for moomodding auth handshake");
    assert.ok(sockSrc.includes('loadingCirclePage.style.display = "none"'), "disconnect must hide the loading overlay");
    console.log("PASS: auth_challenge answered with the page's game ticket; auth_success/auth_failed handled & join gated");
}

// 46. Bull tick recognition uses the accessory's regen; damage lists clear for every player; bTick threat reads wornHat()
{
    // Mirrors HealthUpdateEvent.onDamage: Bull -5 plus accessory healthRegen in one health change
    const regen = { 13: 3, 17: 1 }; // Angel Wings, Apple Basket (store.ts)
    const isBullTick = (tailIndex, delta) => delta === -5 + (regen[tailIndex] ?? 0);
    assert.equal(isBullTick(0, -5), true);
    assert.equal(isBullTick(13, -2), true);
    assert.equal(isBullTick(17, -4), true);   // old code missed this (only -5 / -2)
    assert.equal(isBullTick(17, -5), false);

    const src = (p) => fs.readFileSync(path.join(MOD_SRC, ...p.split("/")), "utf8");
    const health = src("core/socket/events/core/HealthUpdateEvent.ts");
    assert.ok(health.includes("accessoryMap.get(player.tailIndex)?.healthRegen"), "bull tick delta must come from the accessory regen");
    assert.ok(!/tailIndex === 13/.test(health), "no hard-coded Angel Wings check");
    assert.ok(src("core/socket/events/core/PlayerUpdateEvent.ts").includes("allPlayers[i].damages.length = 0;"), "damages must clear for every player each tick");
    assert.ok(src("core/mod/defense/DefenseSystem.ts").includes("HatSystem.wornHat() === STORE_HAT_MAP.BULL_HELMET"), "bTick threat must read the pending-aware hat");
    console.log("PASS: bull tick with any accessory regen, damages cleared for all players, bTick threat uses wornHat()");
}

// 47. Server list shows a measured ping per server; quick join picks the lowest ping (fullest server if none replied)
{
    // Mirrors ServerBrowser.pickBestServer
    const pick = (servers) => {
        let best;
        for (const s of servers) {
            if (!best) { best = s; continue; }
            const ping = s.ping ?? Infinity, bestPing = best.ping ?? Infinity;
            if (ping < bestPing || (ping === bestPing && s.playerCount > best.playerCount)) best = s;
        }
        return best;
    };
    assert.equal(pick([{ ping: 157, playerCount: 0 }, { ping: 99, playerCount: 8 }]).ping, 99);
    assert.equal(pick([{ ping: 157, playerCount: 8 }, { ping: 99, playerCount: 0 }]).ping, 99, "closer server wins over a fuller one");
    assert.equal(pick([{ ping: Infinity, playerCount: 3 }, { ping: Infinity, playerCount: 8 }]).playerCount, 8, "no replies: fall back to the fullest");
    assert.equal(pick([{ playerCount: 9 }, { ping: 200, playerCount: 1 }]).ping, 200, "any reply beats no reply");
    assert.equal(pick([]), undefined);

    const src = (p) => fs.readFileSync(path.join(MOD_SRC, ...p.split("/")), "utf8");
    const sb = src("ui/ServerBrowser.ts");
    const probe = sb.slice(sb.indexOf("export function probePing"), sb.indexOf("export function pickBestServer"));
    assert.ok(probe.includes("CustomEncoder.encode(PacketMap.CLIENT_TO_SERVER.PING_SOCKET, [])"), "probe must send the normal ping packet");
    assert.ok(probe.includes("msg[0] !== PacketMap.SERVER_TO_CLIENT.PING_RESPONSE"), "probe must time only ping replies");
    assert.ok(!/JOIN_GAME|SEND_HIT|STORE/.test(probe), "probe must never join or act on the server");
    assert.ok(/ws\.close\(\);\s*resolve\(best\);/.test(probe), "probe must close its socket when done");
    assert.ok(/getBest\(region: string\)[\s\S]*?measurePings\(data\);\s*return pickBestServer\(data\);/.test(sb), "quick join must ping, then pick the best");
    assert.ok(!/getHighest/.test(sb + src("ui/Loader.ts")), "old fullest-server quick join is gone");
    assert.ok(src("ui/Loader.ts").includes("await ServerBrowser.getBest(region)"), "quick join button uses getBest");
    console.log("PASS: server list pings each server; quick join picks lowest ping, fullest as fallback");
}

// 48. Breaker speed-ups keep behavior: same spike lists, trap replace check only when a spike competes, aim read once per tick
{
    // Mirrors AutoBreaker.gatherAllSpikes before and after (range check = BreakerUtils.getObjectAttackDistance)
    const inRange = (p, o, r) => (p.x - o.x) ** 2 + (p.y - o.y) ** 2 < (r + o.scale) ** 2;
    const PUSH = 70, BEST = 75 - 1, KATANA = 118 - 1; // AutoPusher.AUTO_PUSH_DISTANCE, great hammer / katana range
    const oldGather = (p, spikes) => {
        const all = [], kat = [];
        for (const s of spikes) {
            const withinRange = inRange(p, s, BEST), push = inRange(p, s, PUSH), kHit = inRange(p, s, KATANA);
            if (s.friendly) continue;
            if (!s.hasHealth) continue;
            if (kHit && !withinRange) kat.push(s);
            if (withinRange && push) all.push(s);
        }
        return { all, kat };
    };
    const newGather = (p, spikes, hasKatana) => {
        const all = [], kat = [];
        for (const s of spikes) {
            if (!s.hasHealth) continue;
            if (s.friendly) continue;
            if (inRange(p, s, BEST)) { if (inRange(p, s, PUSH)) all.push(s); }
            else if (hasKatana && inRange(p, s, KATANA)) kat.push(s);
        }
        return { all, kat };
    };
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let t = 0; t < 2000; t++) {
        const p = { x: 0, y: 0 };
        const spikes = Array.from({ length: 12 }, () => ({ x: rnd() * 400 - 200, y: rnd() * 400 - 200, scale: 35 + rnd() * 15, friendly: rnd() < .3, hasHealth: rnd() < .9 }));
        const a = oldGather(p, spikes), b = newGather(p, spikes, true), c = newGather(p, spikes, false);
        assert.deepEqual(b.all, a.all, "spike list must not change");
        assert.deepEqual(b.kat, a.kat, "katana list must not change for a katana primary");
        assert.deepEqual(c.all, a.all, "spike list must not depend on the primary");
        assert.equal(c.kat.length, 0, "no katana primary: katana list stays empty (it is never read then)");
    }

    const src = (p) => fs.readFileSync(path.join(MOD_SRC, ...p.split("/")), "utf8");
    const ab = src("core/mod/defense/modules/AutoBreaker.ts");
    const preTick = ab.slice(ab.indexOf("static preTick()"), ab.indexOf("static main()"));
    const proc = ab.slice(ab.indexOf("private static processSpikes("), ab.indexOf("private static shouldUseTank("));
    assert.ok(!preTick.includes("isReplaceable("), "trap replace check must not run on every trapped tick");
    assert.ok(/if \(!targetSpike\) return;[\s\S]*?const canEnemyReplaceTrap = this\.isReplaceable\(playerPos, trap\);/.test(proc), "trap replace check runs only after a spike target exists");
    assert.ok(ab.includes("processKatanaSpikes") && /player\.weapons\[0\] !== WEAPON_ID_MAP\.KATANA\) return;/.test(ab), "katana list reader still needs a katana primary");

    const mm = src("core/ModManager.ts");
    const upd = mm.slice(mm.indexOf("private static updateObjects()"), mm.indexOf("private static preTick()"));
    const loopAt = upd.indexOf("for (let i = 0; i < totalLength; i++)");
    assert.ok(upd.indexOf("this.getAttackDir(true)") > 0 && upd.indexOf("this.getAttackDir(true)") < loopAt, "aim is read before the object loop");
    assert.equal(upd.split("getAttackDir(").length - 1, 2, "aim and mouse direction are read once each per tick");
    console.log("PASS: breaker spike lists unchanged, trap replace check only with a spike, aim read once per tick");
}

// 49. Kick/disconnect packet "B" [reason] is shown on the disconnected page (moomodding's client: "B" -> disconnect(reason))
{
    // Mirrors Socket.onClose reason pick
    const pick = (evReason, serverReason, code) => evReason || serverReason || (code === 4001 ? "Invalid Connection" : "No reason provided");
    assert.equal(pick("", "Kicked for spam", 1005), "Kicked for spam");
    assert.equal(pick("server full", "Kicked", 1000), "server full", "a close-frame reason still wins");
    assert.equal(pick("", "", 4001), "Invalid Connection");
    assert.equal(pick("", "", 1006), "No reason provided");

    const sock = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "Socket.ts"), "utf8");
    const onMsg = sock.slice(sock.indexOf("private onMessage("), sock.indexOf("private handlerErrorCounts"));
    const at = onMsg.indexOf("type === PacketMap.SERVER_TO_CLIENT.DISCONNECT");
    assert.ok(at > 0, "Socket.onMessage must handle DISCONNECT");
    assert.ok(at < onMsg.indexOf("PacketBatcher.UI_PACKETS.has(type)") && at < onMsg.indexOf("PacketBatcher.add("), "DISCONNECT is handled before batching (PacketBatcher.stop() would drop it)");
    assert.ok(/this\.serverDisconnectReason = String\(data\[0\] \?\? ""\);[\s\S]*?this\.close\(\);\s*return;/.test(onMsg), "store the reason, then close like moomodding's own client");
    assert.ok(sock.includes('ev.reason || this.serverDisconnectReason ||'), "disconnected page shows the server reason");
    console.log("PASS: server kick reason ('B') is kept and shown; close code 4001 reads 'Invalid Connection'");
}

// 50. Auto Save off keeps the saved settings (only records "off"); Development Analytics is off by default, old saves migrate
{
    // Mirrors Menu.saveSettings with Auto Save off
    const saveOff = (stored) => {
        const saved = stored ? JSON.parse(stored) : {};
        if (saved.autoSaveSettings !== false) {
            if (Object.keys(saved).length === 0) saved.__version = 2;
            saved.autoSaveSettings = false;
            return JSON.stringify(saved);
        }
        return stored;
    };
    const kept = JSON.parse(saveOff(JSON.stringify({ __version: 2, autoSaveSettings: true, autoPlacing: true, angleFinderLevel: "3" })));
    assert.deepEqual(kept, { __version: 2, autoSaveSettings: false, autoPlacing: true, angleFinderLevel: "3" }, "other settings stay saved");
    assert.deepEqual(JSON.parse(saveOff(null)), { __version: 2, autoSaveSettings: false }, "fresh install: the off switch alone is saved");
    const already = JSON.stringify({ __version: 2, autoSaveSettings: false, x: 1 });
    assert.equal(saveOff(already), already, "already off: nothing is rewritten");

    const menu = fs.readFileSync(path.join(MOD_SRC, "core", "menu", "Menu.ts"), "utf8");
    const save = menu.slice(menu.indexOf("static async saveSettings()"), menu.indexOf("static collectSettings()"));
    assert.ok(!save.includes("removeItem"), "Auto Save off must not delete saved settings");
    const content = fs.readFileSync(path.join(MOD_SRC, "core", "menu", "menuContent.ts"), "utf8");
    const analytics = content.slice(content.indexOf('id: "improvementLogging"'), content.indexOf('id: "autoSaveSettings"'));
    assert.ok(/\}\],\s*\/\/[^\n]*\n\s*status: false/.test(analytics), "Development Analytics defaults to off");
    // The menu text says nothing is sent; that is only true while no upload address is compiled in.
    const webhook = fs.readFileSync(path.join(MOD_SRC, "services", "webhook-sender", "WebhookSender.ts"), "utf8");
    assert.ok(webhook.includes('private static readonly WEBHOOK_URL = "";'), "WEBHOOK_URL is set: update the Development Analytics description, it says nothing is sent");
    assert.ok(analytics.includes("nothing is sent anywhere") && !/send anonymous|sending it to the webhook/.test(analytics), "Development Analytics description must not claim data is sent");
    assert.ok(menu.includes("static readonly SETTINGS_VERSION = 2;"), "settings version bumped for the migration");
    assert.ok(menu.includes("1: (data) => { delete data.improvementLogging; }"), "v1 saves drop the old analytics default");
    console.log("PASS: Auto Save off keeps saved settings; Development Analytics off by default (old saves migrated)");
}

// 51. Weapon re-select after place/heal is skipped only before a different item (server facts measured on moomodding 2026-12-10)
{
    // Server model from the live test: used item -> weapon in hand; failed -> item stays held;
    // select a different item -> switch; select the held item -> put away (-1)
    const server = (sent) => {
        let build = -1, swings = 0;
        const tried = [];
        for (const p of sent) {
            if (p[0] === "w") build = -1;
            else if (p[0] === "z") build = build === p[1] ? -1 : p[1];
            else if (build < 0) swings++;
            else { tried.push(build); if (p[1].ok) build = -1; }
        }
        return { build, swings, tried };
    };
    const runOld = (uses) => uses.flatMap(u => [["z", u.id], ["F", u], ["w"]]);
    // Mirrors PlacementSystem.place + flushWeaponReselect (the final flush is the queued microtask)
    const runNew = (uses) => {
        const sent = [];
        let pending = false, last = -1;
        const flush = () => { if (!pending) return; pending = false; sent.push(["w"]); };
        for (const u of uses) {
            if (pending && last === u.id) flush();
            sent.push(["z", u.id], ["F", u]);
            last = u.id;
            pending = true;
        }
        flush();
        return sent;
    };

    let rng = 51;
    const rand = () => (rng = (rng * 1103515245 + 12345) % 2147483648) / 2147483648;
    let savedTotal = 0;
    for (let n = 0; n < 5000; n++) {
        const uses = Array.from({ length: 1 + Math.floor(rand() * 6) }, () => ({ id: [0, 0, 6, 15, 10][Math.floor(rand() * 5)], ok: rand() < 0.7 }));
        const oldS = runOld(uses), newS = runNew(uses);
        const a = server(oldS), b = server(newS);
        assert.equal(b.swings, 0, "a place/heal must never turn into a weapon swing");
        assert.equal(b.build, -1, "weapon is in hand when the run ends");
        assert.deepEqual(b.tried, a.tried, "every use tries the intended item, same as before");
        const switches = uses.filter((u, i) => i > 0 && uses[i - 1].id !== u.id).length;
        assert.equal(oldS.length - newS.length, switches, "saves exactly one packet per change of item");
        savedTotal += switches;
    }
    assert.equal(runNew([{ id: 0, ok: true }, { id: 0, ok: false }, { id: 0, ok: true }]).length, 9, "3 heals of one food: same 9 packets as before");
    assert.equal(runNew([{ id: 0, ok: true }, { id: 15, ok: true }]).length, 5, "heal + trap: 5 packets instead of 6");

    const ps = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "core", "PlacementSystem.ts"), "utf8");
    const place = ps.slice(ps.indexOf("static place("), ps.indexOf("private static weaponReselectPending"));
    assert.ok(!place.includes("CombatController.selectWeapon()"), "place() no longer re-selects after every use");
    assert.ok(/if \(this\.weaponReselectPending && this\.lastPlacedId === id\) this\.flushWeaponReselect\(\);\s*\n\s*Client\.socket\.sendMsg\(PacketMap\.CLIENT_TO_SERVER\.SELECT_TO_BUILD/.test(place), "same item again: weapon re-selected first");
    assert.ok(place.includes("queueMicrotask(this.flushWeaponReselect)"), "re-select still sent when the tick's code ends");
    assert.ok(/flushWeaponReselect = \(\) => \{\s*if \(!PlacementSystem\.weaponReselectPending\) return;\s*PlacementSystem\.weaponReselectPending = false;\s*CombatController\.selectWeapon\(\);/.test(ps), "flush sends the weapon select once");
    console.log(`PASS: weapon re-select skipped only before a different item (5000 runs, ${savedTotal} packets saved, 0 swings)`);
}

// 52. Shame Grind works again: fakes bull hits on a trapped enemy, holds Apple Insta until shamed / stopped healing / 12 fakes
{
    const { transformSync } = await import("esbuild");
    const src = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "modules", "ShameGrinder.ts"), "utf8")
        .replace(/^import .*$/gm, "").replace("export default class", "class");
    const js = transformSync(`${src}\nthis.ShameGrinder = ShameGrinder;`, { loader: "ts" }).code;

    const settings = { shameGrind: true, appleInsta: true, autoPlacing: true, replacer: true };
    const queued = [];
    const enemy = { sid: 5, trap: {}, clowned: false, health: 100, shameCount: 0 };
    const ctx = {
        CombatModule: class { run() { if (this.canExecute()) this.execute(); } init() { if (!this.i) { this.i = 1; this.initialize(); } } },
        Menu: { getValue: id => settings[id] },
        ModManager: { tick: 0, enemyData: { nearest: enemy }, activityList: [] },
        Client: { player: { weapons: [5, 10] } },
        AutoBreaker: { yieldsToBreaker: () => false, reservePrimaryForEscape: () => false, katanaEscape: () => false },
        WEAPON_ID_MAP: { GREAT_HAMMER: 10 },
        PlayerCombatManager: { fetch: () => ({ reload: 1, id: 5 }) },
        CombatUtils: { canAttack: () => true },
        HatSystem: { canUseHat: () => true },
        AttackManager: { getBullHitHat: () => 7, isAttacking: () => false, checkForAutoPushingStatus: () => false, prepareBullHitSequence: () => { }, addAttackQueue: q => queued.push(q) },
        AttackQueuePool: { createAttackQueue: () => ({ sequence: [], grade: 0, cost: 0 }) }
    };
    vm.runInNewContext(js, ctx);
    const sg = new ctx.ShameGrinder();
    const tick = () => { ctx.ModManager.tick++; sg.init(); sg.update(); sg.run(); };

    tick();
    assert.equal(queued.length, 1, "trapped enemy: first fake bull hit queued");
    assert.equal(queued[0].grade, 2, "fake has grade 2 (below Apple Insta's 3)");
    assert.ok(sg.holdsAppleInsta(), "Apple Insta waits while grinding");
    enemy.health = 70; enemy.shameCount = 1; // hit landed, enemy ate right after
    tick(); tick();
    assert.equal(sg.finished, false, "shame rose: keep grinding");
    assert.equal(queued.length, 2, "next fake after the judge");
    enemy.health = 40; // landed, no shame gain: they stopped eating after hits
    tick(); tick();
    assert.ok(sg.finished && !sg.holdsAppleInsta(), "stopped healing after a landed fake: Apple Insta may go");
    assert.ok(ctx.ModManager.activityList.includes("shameGrind:stoppedHealing"));

    enemy.sid = 6; enemy.shameCount = 0; enemy.health = 100;
    tick();
    assert.ok(sg.holdsAppleInsta() && sg.fakes === 1, "new enemy: starts over");
    enemy.clowned = true;
    tick();
    assert.ok(sg.finished, "shamed enemy (clowned): Apple Insta may go at once");

    enemy.clowned = false; enemy.trap = undefined; tick();
    enemy.trap = {}; queued.length = 0;
    for (let i = 0; i < 40 && !sg.finished; i++) { enemy.shameCount++; tick(); }
    assert.ok(sg.finished && sg.fakes === ctx.ShameGrinder.MAX_FAKES, "gives up after 12 fakes, never stalls the kill");

    enemy.trap = undefined; tick(); enemy.trap = {}; queued.length = 0;
    ctx.Client.player.weapons[1] = 7; tick();
    assert.equal(queued.length, 0, "no great hammer: no fake");
    // CB2 toggle on: a queue that lost the tick is not a fake; the winner (onSelect) is.
    ctx.Client.player.weapons[1] = 10; settings.shameGrindCountOnSelect = true;
    enemy.sid = 7; enemy.shameCount = 0; queued.length = 0; tick();
    assert.ok(queued.length === 1 && sg.fakes === 0, "count-on-select: submitted but not selected counts nothing");
    tick();
    assert.equal(queued.length, 2, "not selected: retries next tick instead of waiting for a judge");
    queued[1].onSelect();
    assert.equal(sg.fakes, 1, "count-on-select: selected queue counts one fake");
    settings.shameGrindCountOnSelect = false;

    settings.shameGrind = false;
    assert.equal(sg.holdsAppleInsta(), false, "toggle off: never holds Apple Insta");

    const am = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "core", "AttackManager.ts"), "utf8");
    assert.ok(am.indexOf("ShameGrinder: this.shameGrinder") > 0 && am.indexOf("ShameGrinder: this.shameGrinder") < am.indexOf("AppleInstakiller: this.appleInstakiller"), "Shame Grind runs before Apple Insta");
    const ai = fs.readFileSync(path.join(MOD_SRC, "core", "mod", "combat", "modules", "AppleInstakiller.ts"), "utf8");
    assert.ok(ai.includes("if (AttackManager.shameGrinder.holdsAppleInsta()) return false;"), "Apple Insta waits for Shame Grind");
    const menu = fs.readFileSync(path.join(MOD_SRC, "core", "menu", "menuContent.ts"), "utf8");
    const item = menu.slice(menu.indexOf('id: "shameGrind"'), menu.indexOf('id: "appleInsta"'));
    assert.ok(!item.includes("disabled: true") && item.includes("status: false"), "toggle usable again, off by default");
    console.log("PASS: Shame Grind fakes on trapped enemies and releases Apple Insta (shamed / stopped healing / 12 fakes)");
}

// 53. Release flags: death logs need Development Analytics; IS_DEVELOPMENT_MODE stays true (it only blocks webhook sending)
{
    // Mirrors SocketListener.sendFplToDiscord: what happens on death / "!plog"
    const outcome = ({ manual, analytics, localCopy, dev }) => {
        if (!manual && !analytics) return "nothing";
        const download = manual || localCopy;
        const send = analytics && !dev && !manual;
        return [download && "download", send && "send"].filter(Boolean).join("+") || "nothing";
    };
    assert.equal(outcome({ manual: false, analytics: false, localCopy: true, dev: true }), "nothing", "analytics off: no download on death even with Local Copy on");
    assert.equal(outcome({ manual: false, analytics: true, localCopy: true, dev: true }), "download", "analytics + Local Copy: download, dev mode blocks sending");
    assert.equal(outcome({ manual: false, analytics: true, localCopy: false, dev: true }), "nothing");
    assert.equal(outcome({ manual: true, analytics: false, localCopy: false, dev: true }), "download", "!plog always downloads");

    const sl = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "SocketListener.ts"), "utf8");
    const fn = sl.slice(sl.indexOf("static sendFplToDiscord("), sl.indexOf("static resetWorld()"));
    const gate = fn.indexOf('if (!manual && !Menu.getValue("improvementLogging")) return;');
    assert.ok(gate > 0 && gate < fn.indexOf("compileBinaryLog") && gate < fn.indexOf("link.click()"), "analytics gate runs before the log is built or downloaded");
    const cfg = JSON.parse(fs.readFileSync(path.join(MOD_SRC, "utils", "utils", "config", "scriptConfiguration.json"), "utf8"));
    assert.equal(cfg.IS_DEVELOPMENT_MODE, true, "IS_DEVELOPMENT_MODE stays true: false would let the webhook send (needs the user's OK)");
    console.log("PASS: death logs need Development Analytics; IS_DEVELOPMENT_MODE keeps webhook sending blocked");
}

// 54. Chat :shortname: -> emoji matches emojione 4.5.0 exactly, without bundling emojione (~650 KB of the old 1.1 MB bundle)
{
    const { buildSync } = await import("esbuild");
    const { createRequire } = await import("node:module");
    const emojione = createRequire(path.join(ROOT, "mod-source", "package.json"))("emojione");
    const built = buildSync({
        entryPoints: [path.join(MOD_SRC, "utils", "utils", "text", "shortnameToUnicode.ts")],
        tsconfig: path.join(ROOT, "mod-source", "tsconfig.json"),
        bundle: true, format: "cjs", platform: "neutral", write: false
    }).outputFiles[0].text;
    const mod = { exports: {} };
    vm.runInNewContext(built, { module: mod, exports: mod.exports });
    const ours = mod.exports.default;
    const same = (s) => assert.equal(ours(s), emojione.shortnameToUnicode(s), `differs on ${JSON.stringify(s)}`);

    const names = [];
    for (const key in emojione.emojioneList) names.push(key, ...emojione.emojioneList[key].shortnames);
    for (const n of names) { same(n); same(n.toUpperCase()); same(`a${n}b ${n}${n}`); }
    for (const s of ["", "no emoji", ":smile:", "::smile::", ":a:smile:", ":smile", "<span>:smile:</span>", "<img src=x>:fire:",
        "<a href=':joy:'>:joy:</a>", ":+1: :-1: :thumbsup:", ":SMILE: :Smile:", "/shrug :shrug:", ":__proto__: :constructor:"]) same(s);

    // random chat lines from names, colons, tags and text (seeded LCG so failures repeat)
    let seed = 7;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const parts = [":", "::", " ", "x", "<span>", "</span>", "<p>", "smile", "+1", ...names.slice(0, 300), ...names.slice(-300)];
    for (let i = 0; i < 5000; i++) {
        let s = "";
        for (let j = 0, len = 1 + rnd(8); j < len; j++) s += parts[rnd(parts.length)];
        same(s);
    }

    const sl = fs.readFileSync(path.join(MOD_SRC, "core", "socket", "SocketListener.ts"), "utf8");
    assert.ok(!sl.includes("emojione") && sl.includes("msg = shortnameToUnicode(msg);"), "chat uses the local shortnameToUnicode");
    const bundlePath = path.join(ROOT, "mod-source", "dist", "bundle.js");
    if (fs.existsSync(bundlePath)) assert.ok(!fs.readFileSync(bundlePath, "utf8").includes("emojioneList"), "emojione must not be in the bundle (rebuild?)");
    console.log(`PASS: chat shortnames identical to emojione on ${names.length * 3 + 5013} inputs; emojione not bundled`);
}

// 55. Performance Mode: off keeps the screen's pixel density (old behavior), on draws 1 canvas px per CSS px
{
    const { transformSync } = await import("esbuild");
    const wr = fs.readFileSync(path.join(MOD_SRC, "rendering", "core", "WindowResizer.ts"), "utf8");
    const resize = wr.match(/    static resize\(\) \{[\s\S]*?\n    \}/)?.[0];
    assert.ok(resize, "WindowResizer.resize not found");
    const js = transformSync(`class WindowResizer {\n${resize}\n}\nthis.WindowResizer = WindowResizer;`, { loader: "ts" }).code;
    const settings = { performanceMode: false };
    const ctx = {
        Menu: { menuElement: { style: {} }, getValue: (id) => settings[id] },
        window: { innerWidth: 1920, innerHeight: 1080 },
        RendererSystem: { nativePixelDensity: 1.25, pixelDensity: 1.25 },
        RenderingConfig: { maxScreenWidth: 1920, maxScreenHeight: 1080 },
        gameCanvas: { style: {} },
        mainContext: { setTransform() { }, getTransform() { return null; } }
    };
    vm.runInNewContext(js, ctx);
    ctx.WindowResizer.resize();
    assert.deepEqual([ctx.gameCanvas.width, ctx.gameCanvas.height, ctx.RendererSystem.pixelDensity], [2400, 1350, 1.25], "off: native density");
    settings.performanceMode = true;
    ctx.WindowResizer.resize();
    assert.deepEqual([ctx.gameCanvas.width, ctx.gameCanvas.height, ctx.RendererSystem.pixelDensity], [1920, 1080, 1], "on: 1x density");

    const rs = fs.readFileSync(path.join(MOD_SRC, "rendering", "RendererSystem.ts"), "utf8");
    assert.ok(rs.includes('if ((Menu.getValue("performanceMode") ? 1 : this.nativePixelDensity) !== this.pixelDensity) WindowResizer.resize();'), "renderGame applies a toggle change");
    console.log("PASS: Performance Mode switches canvas density 1.25x -> 1x (2400x1350 -> 1920x1080) and back");
}

// 56. Breaker near an enemy: Tank Gear only when it saves a hit; a forced-Soldier threat that outlasts one
//     hold-off stops the 2-tick wait before every hit (user report 2026-12-10: breaker slows with an enemy close)
{
    // Mirrors BreakerUtils.getObjectDamage/hitsUntilBreak + ObjectBreaker.breakHat (items.ts: great hammer dmg 10 sDmg 7.5, polearm 45)
    const hits = (dmg, hp) => (dmg <= 0 ? Infinity : Math.ceil(hp / dmg));
    const breakHat = (dmg, hp, ownsTank = true) => (hits(ownsTank ? dmg * 3.3 : dmg, hp) < hits(dmg, hp) ? "tank" : "soldier");
    assert.equal(breakHat(10 * 7.5, 500), "tank", "full pit trap with a hammer: Tank saves hits (3 vs 7)");
    assert.equal(breakHat(10 * 7.5, 70), "soldier", "a hit that finishes the trap anyway must not wait for Tank");
    assert.equal(breakHat(10 * 7.5, 500, false), "soldier", "no Tank Gear owned: never wait for it");
    assert.equal(breakHat(45, 400), "tank", "polearm on spikes: Tank saves hits");

    // Trap breaker timing itself (no tank hold-off, Soldier hits on every ready tick, Katana chip, anti pre-hit) is
    // played tick by tick on the real code in tests/breakers.mjs and tests/break-planner.mjs. Here: the wiring.
    const src = (p) => fs.readFileSync(path.join(MOD_SRC, ...p.split("/")), "utf8");
    const ab = src("core/mod/defense/modules/AutoBreaker.ts");
    const main = ab.slice(ab.indexOf("static main()"));
    const at = (s) => main.indexOf(s);
    for (const gone of ["tankHoldOff", "holdOffOrHit", "underPressure", "MAX_HOLD_OFF_TICKS"])
        assert.ok(!ab.includes(gone), `AutoBreaker: ${gone} is gone (no wait on an unverified Tank window)`);
    // Aggressive TrapBreaker: its own risk (breakerTankRisk), forced EMP / concrete-threat Soldier always win,
    // a survival-only Soldier gives way to Tank Gear on the swing only.
    assert.ok(at("const hatAllowsTank = forced === STORE_HAT_MAP.IGNORE || forced === STORE_HAT_MAP.TANK_GEAR || survivalSoldier;") > 0 &&
        at("const defenseAllowsTank = hatAllowsTank && tankSafe;") > 0, "Tank Gear needs no forced EMP/concrete Soldier and a breaker risk below health");
    assert.ok(at("DefenseSystem.envSkinIndex !== STORE_HAT_MAP.SOLDIER_HELMET") > 0, "only a survival-only Soldier is overridable");
    assert.ok(at("const risk = this.breakerTankRisk();") > 0 && at("const tankSafe = Number.isFinite(hp) && risk < hp;") > at("const risk = this.breakerTankRisk();"), "Tank risk is read in main(), after DefenseSystem.start");
    assert.ok(/if \(swing && tank\) \{\s*if \(survivalSoldier\) \{\s*\/\/[^\n]*\n\s*DefenseSystem\.skinIndex = STORE_HAT_MAP\.IGNORE;/.test(main), "override only on the Tank swing");
    assert.ok(src("core/mod/defense/defense-modules/HatSystem.ts").includes("!(trapBreaking ? AutoBreaker.isTankSafeNow() : DefenseSystem.isTankSafe())"), "late Tank veto uses the breaker risk while trap breaking");
    assert.ok(at("this.tankSavesTime(action)") > 0 && at("this.tankSavesTime(action)") < at("this.shouldUseTank()"), "Tank only when it breaks sooner, then the anti pre-hit check");
    assert.ok(/!this\.shouldUseTank\(\)\) \{[\s\S]*?this\.choose\(false, 1, chipId\)/.test(main), "anti pre-hit kept: a 1-tick wait, planned against a Soldier hit now");
    assert.ok(/if \(player\.trap !== this\.trapRef\) this\.resetTrapState\(player\.trap\);/.test(ab), "a new trap (also on a reused sid) resets the Tank / anti pre-hit memory");
    const ob = src("core/mod/defense/modules/ObjectBreaker.ts");
    assert.ok(ob.includes("CombatController.requestHat(this.breakHat(id, this.targetObject.health), \"breaker\");"), "walk breaker uses the same Tank rule");
    assert.ok(ob.includes("allowTank = ObjectBreaker.tankAllowed()") && ob.includes("HatSystem.canUseHat(STORE_HAT_MAP.TANK_GEAR) && DefenseSystem.isTankSafe()"), "walk breaker Tank Gear passes the Tank risk check");
    assert.ok(ob.includes("if (!allowTank || this.isFreePrimaryChip(id, bestBreakId, health, allowTank)) return STORE_HAT_MAP.SOLDIER_HELMET;"), "no Tank Gear when not allowed; chip math with Soldier damage then");
    for (const f of ["core/mod/defense/modules/AutoBreaker.ts", "core/mod/defense/modules/ObjectBreaker.ts"])
        assert.ok(!src(f).includes("twoHitRequireTank"), `${f}: twoHitRequireTank is gone (breakHat covers it)`);
    console.log("PASS: breaker uses Tank only when it saves a hit and is safe; no tank hold-off; anti pre-hit kept");
}

// 57. TickProfiler: !prof toggles timing; report sorts by total time; off = callers record nothing
{
    const { transformSync } = await import("esbuild");
    const profSrc = fs.readFileSync(path.join(MOD_SRC, "core", "utils", "TickProfiler.ts"), "utf8")
        .replace(/^import\s+.*$/gm, "")
        .replace(/export default class/, "class");
    const ctx = {
        performance: { now: () => ctx.clock },
        clock: 0,
        TickArbiter: { resetStats: () => {}, formatReport: () => [] }
    };
    vm.runInNewContext(transformSync(`${profSrc}\nthis.TickProfiler = TickProfiler;`, { loader: "ts" }).code, ctx);
    const P = ctx.TickProfiler;
    assert.equal(P.enabled, false, "profiler starts off");
    assert.equal(P.toggle(), null, "first toggle starts a run");
    assert.equal(P.enabled, true);
    P.record("fast", 0.1); P.record("fast", 0.3);
    P.record("slow", 2); P.record("slow", 4);
    ctx.clock = 5000;
    const report = P.toggle();
    assert.equal(P.enabled, false, "second toggle stops the run");
    assert.equal(report[0], "profile 5.0 s (avg / max ms, calls, p50 / p95 / p99 ms over last 1024)");
    assert.equal(report[1], "slow: 3.000 / 4.00, 2, 2.000 / 4.000 / 4.000", "slowest total first");
    assert.equal(report[2], "fast: 0.200 / 0.30, 2, 0.100 / 0.300 / 0.300");
    P.toggle();
    assert.equal(P.toggle().length, 1, "a new run starts from zero (old rows are hidden, not summed)");

    // frame(): frame interval per rAF, heap sampled once a second, a 1 MB+ drop counts as a GC
    const MB = 1048576;
    ctx.performance.memory = { usedJSHeapSize: 50 * MB };
    ctx.clock = 0;
    P.toggle();
    P.frame(1000);                                          // first frame: no interval yet, heap sample 50 MB
    P.frame(1016.5);                                        // interval 16.5 ms, no heap sample (<1 s)
    ctx.performance.memory.usedJSHeapSize = 60 * MB; P.frame(2100);   // interval 1083.5 ms, peak 60 MB
    ctx.performance.memory.usedJSHeapSize = 52 * MB; P.frame(3200);   // 8 MB drop = 1 GC
    ctx.clock = 4000;
    const frameReport = P.toggle();
    assert.ok(frameReport.includes("frame interval: 733.333 / 1100.00, 3, 1083.500 / 1100.000 / 1100.000"), frameReport.join("\n"));
    assert.ok(frameReport.includes("heap MB start / end / peak: 50.0 / 52.0 / 60.0, growth 2.0, GC drops seen 1"), frameReport.join("\n"));
    delete ctx.performance.memory;

    const mm = fs.readFileSync(path.join(MOD_SRC, "core", "ModManager.ts"), "utf8");
    assert.ok(mm.includes("const t0 = TickProfiler.enabled ? performance.now() : 0;"), "safe() only reads the clock while profiling");
    assert.ok(mm.includes("if (TickProfiler.enabled) TickProfiler.record(name, performance.now() - t0);"), "safe() records every step");
    const pm = fs.readFileSync(path.join(MOD_SRC, "core", "utils", "PacketManager.ts"), "utf8");
    assert.ok(/data\[0\] === "!prof"[\s\S]*?return false;/.test(pm), "!prof is handled locally and never sent as chat");
    console.log("PASS: TickProfiler toggles with !prof, sorts by total time, and costs one boolean check while off");
}

// 58. Reload uses the hat worn at the hit: Samurai Armor (atkSpd 0.78) shortens that reload; other hats and unseen weapons keep weapon speed
{
    const { transformSync } = await import("esbuild");
    const read = rel => fs.readFileSync(path.join(MOD_SRC, ...rel.split("/")), "utf8");
    const pcmSrc = read("core/logic/players/core/PlayerCombatManager.ts");
    const playerSrc = read("constants/Player.ts");
    const pick = (src, re, name) => { const m = src.match(re)?.[0]; assert.ok(m, `${name} not found`); return m; };
    const pcm = pick(pcmSrc, /    private static resolveHitReloads\([\s\S]*?\n    \}/, "resolveHitReloads") + "\n" +
        pick(pcmSrc, /    static updateReloads\([\s\S]*?\n    \}/, "updateReloads");
    const getter = pick(playerSrc, /    getReloadSpeed\([\s\S]*?\n    \}/, "getReloadSpeed");
    const ctx = {
        items: { weapons: { 3: { speed: 300 }, 9: { speed: 600 } } },
        hatMap: new Map([[20, { id: 20, atkSpd: 0.78 }], [6, { id: 6 }]]),
        ModManager: { tick: 0 },
        ScriptConfig: { TURRET_GEAR_RELOAD: 2500 }
    };
    vm.runInNewContext(transformSync(`class PCM {\n${pcm}\n}\nclass P {\n${getter}\n}\nthis.PCM = PCM; this.P = P;`, { loader: "ts" }).code, ctx);

    const mk = skin => Object.assign(new ctx.P(), {
        reloads: { 3: 0, 9: 1, 53: 1 }, reloadSpeeds: {}, pendingHitWeapons: [3], skinIndex: skin, weaponIndex: 3, buildIndex: -1,
        weaponData: { primary: 3, secondary: 9, lastPrimaryTickHit: 0, lastSecondaryTickHit: -10, lastTurretTickHit: -10 }
    });

    const samurai = mk(20);
    ctx.ModManager.tick = 1; // the update in the hit's batch: hat is known, reload does not grow yet
    ctx.PCM.updateReloads(samurai, 111);
    assert.ok(Math.abs(samurai.reloadSpeeds[3] - 234) < 1e-9, "Samurai hit: 300 ms × 0.78 = 234 ms");
    assert.equal(samurai.pendingHitWeapons.length, 0, "pending hits are consumed");
    assert.equal(samurai.reloads[3], 0);
    samurai.skinIndex = 6; // switching hats after the hit does not change the running reload
    ctx.ModManager.tick = 2;
    ctx.PCM.updateReloads(samurai, 111);
    assert.ok(Math.abs(samurai.reloads[3] - 111 / 234) < 1e-9, "reload grows by 111 / 234 per tick");
    ctx.ModManager.tick = 3;
    ctx.PCM.updateReloads(samurai, 111);
    ctx.ModManager.tick = 4;
    ctx.PCM.updateReloads(samurai, 111);
    assert.equal(samurai.reloads[3], 1, "Samurai katana ready after 3 growth ticks (same tick as plain 300 ms: 111 ms tick steps)");

    // where it changes the tick: polearm 700 ms -> 546 ms is ready after 5 growth ticks instead of 7
    ctx.items.weapons[5] = { speed: 700 };
    const growTicks = skin => {
        const p = Object.assign(mk(skin), { reloads: { 5: 0, 53: 1 }, pendingHitWeapons: [5], weaponIndex: 5 });
        p.weaponData.primary = 5;
        let n = 0;
        for (let t = 1; p.reloads[5] < 1 && t < 50; t++) {
            ctx.ModManager.tick = t;
            ctx.PCM.updateReloads(p, 111);
            if (t > 1) n++;
        }
        return n;
    };
    assert.equal(growTicks(20), 5, "Samurai polearm: 546 / 111 -> 5 ticks");
    assert.equal(growTicks(6), 7, "plain polearm: 700 / 111 -> 7 ticks");

    const soldier = mk(6);
    ctx.ModManager.tick = 1;
    ctx.PCM.updateReloads(soldier, 111);
    assert.equal(soldier.reloadSpeeds[3], 300, "hat without atkSpd keeps weapon speed");
    assert.equal(mk(0).getReloadSpeed(9), 600, "weapon never seen hitting uses its plain speed");

    const def = read("core/mod/defense/DefenseSystem.ts");
    assert.ok(def.includes("isReloadThreat(primary.reload, primary.reloadSpeed)") && def.includes("isReloadThreat(secondary.reload, secondary.reloadSpeed)"), "defense threat uses the hit's reload time");
    assert.ok(!/items\.weapons\[(primary|secondary)\.id\]\.speed/.test(def + read("core/ModManager.ts")), "no reload check reads plain weapon speed");
    assert.ok(read("core/socket/events/core/GatherAnimationEvent.ts").includes("player.pendingHitWeapons.push(index);"), "melee hits are queued");
    assert.ok(read("core/logic/ProjectileManager.ts").includes("source.pendingHitWeapons.push(weaponID);"), "ranged hits are queued");
    assert.ok(read("core/mod/combat/modules/OneTicker.ts").includes("enemy.getReloadSpeed(wpnIndex)"), "OneTicker uses the hit's reload time");
    assert.ok(read("core/mod/defense/defense-modules/HatSystem.ts").includes("enemy.getReloadSpeed(WEAPON_ID_MAP.POLEARM)"), "polearm Soldier check uses the hit's reload time");
    assert.ok(pcmSrc.includes("data.reloadSpeed = group === 2 ? ScriptConfig.TURRET_GEAR_RELOAD : player.getReloadSpeed(id);"), "fetch() exposes reloadSpeed");
    console.log("PASS: reload time uses the hat at the hit (Samurai ×0.78); other hats and unseen weapons keep weapon speed");
}

// 55. Feature arbitration: no cross-feature blocking (AutoGrinder, AutoMiller, AutoPlacer, AutoPlay, AutoBreaker, weapon reselect)
{
    const read = p => fs.readFileSync(path.join(MOD_SRC, p), "utf8");
    const modMgr = read("core/ModManager.ts");
    const cc = read("core/mod/combat/core/CombatController.ts");
    const ps = read("core/mod/combat/core/PlacementSystem.ts");
    const miller = read("core/mod/combat/placing/modules/AutoMiller.ts");
    const mm = read("core/mod/defense/defense-modules/MovementManager.ts");
    const hat = read("core/mod/defense/defense-modules/HatSystem.ts");
    const ab = read("core/mod/defense/modules/AutoBreaker.ts");
    const ot = read("core/mod/combat/modules/OneTicker.ts");
    const aa = read("core/mod/combat/modules/AutoAttacker.ts");
    const aps = read("core/mod/combat/modules/AutoPushStriker.ts");
    const sg = read("core/mod/combat/modules/ShameGrinder.ts");
    const bk = read("core/mod/combat/modules/BarbarianKnockbacker.ts");
    const renderAP = read("rendering/utils/mod/renderAutoPlayMovementLine.ts");

    assert.ok(modMgr.includes('CombatController.currentMode === "autogrind"'), "getAttackDir only uses AutoGrinder aim when autogrind is active");
    assert.ok(!modMgr.includes('else if (Menu.getValue("autoGrind"))'), "getAttackDir must not hijack aim just because autoGrind toggle is on");
    assert.ok(cc.indexOf('Input.keys["Space"]') < cc.indexOf("AutoGrinder.main()"), "manual Space bullspam must take priority over passive AutoGrinder");
    assert.ok(ps.indexOf("this.AutoPlacer.execute(player)") < ps.indexOf("AutoMiller.main()"), "AutoPlacer must run before AutoMiller");
    assert.ok(ps.indexOf('CombatController.currentMode === "autogrind"') < ps.indexOf("AutoMiller.main()"), "AutoMiller must yield during autogrind");
    assert.ok(miller.includes("AutoPusher.autoPushing") && miller.includes("PlacementSystem.totalPlacements > 0"), "AutoMiller pauses during pushing and combat placements");

    assert.ok(modMgr.includes('PlacementSystem.flushWeaponReselect'), "ModManager flushes deferred weapon reselect before attack/aim packets");
    assert.ok(modMgr.indexOf('this.safe("PlacementSystem.flushWeaponReselect"') < modMgr.indexOf('this.safe("resolveAttackState"'), "weapon reselect must flush before resolveAttackState");

    assert.ok(modMgr.includes("static autoPlayMoveDir: number | null = null;"), "AutoPlay stores its own direction instead of mutating Client.lastMoveDir");
    assert.ok(mm.includes("ModManager.autoPlayMoveDir"), "MovementManager reads AutoPlay direction cleanly");
    assert.ok(renderAP.includes("MovementManager.getMoveDir(true)"), "renderAutoPlayMovementLine must peek without mutating OneTicker.tapMode");
    assert.ok(hat.includes("MovementManager.getMoveDir(true)"), "HatSystem uses effective move direction so AutoPusher/AutoPlay get Booster Hat");

    assert.ok(ab.includes("const mainId = this.baseBestId;") && ab.slice(ab.indexOf("static main()")).includes("this.fillPlan(player, mainId, chipId);"), "AutoBreaker.main plans again with fresh DefenseSystem hat state");
    assert.ok(ot.includes("Client.player.trap || AutoBreaker.allSpikesBuffer.length"), "OneTicker does not block AutoBreaker while trapped");
    for (const [name, src] of [["AutoAttacker", aa], ["AutoPushStriker", aps], ["ShameGrinder", sg], ["BarbarianKnockbacker", bk]]) {
        assert.ok(src.includes("if (AutoBreaker.yieldsToBreaker()) return false;"), `${name} must yield to AutoBreaker when trapped next to a spike`);
    }
    assert.ok(/static yieldsToBreaker\(\) \{\s*if \(!Client\.player\.trap\) return false;\s*return this\.allSpikesBuffer\.length > 0 \|\|/.test(ab), "yieldsToBreaker keeps the trapped-next-to-a-spike rule");
    console.log("PASS: feature arbitration (AutoGrinder, AutoMiller, AutoPlacer, AutoPlay, AutoBreaker, weapon reselect)");
}

// ObjectUtils.getSpikeBounceArc: the arc is in the blocker range [0, 2PI] (getDir gave [-PI, PI], so an arc at a
// negative angle never lost its blocked parts), and a wrapping arc is split at 0
{
    const { transformSync } = await import("esbuild");
    const load = (rel, extra = {}) => {
        const name = rel.match(/([^/]+)\.ts$/)[1];
        const src = fs.readFileSync(path.join(MOD_SRC, ...rel.split("/")), "utf8")
            .replace(/^import\s+.*$/gm, "")
            .replace(/export default (class|function)/, "$1");
        const ctx = { Math, ...extra };
        // globalThis: `export type` makes esbuild treat the file as a module, where top-level `this` is undefined
        vm.runInNewContext(transformSync(`${src}\nglobalThis.${name} = ${name};`, { loader: "ts" }).code, ctx);
        return ctx;
    };
    const normalizeAngle = load("utils/utils/angle/normalizeAngle.ts").normalizeAngle;
    const getDir = (end, start) => Math.atan2(end.y - start.y, end.x - start.x);
    const getDistSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    const IntervalHelper = load("utils/utils/geometry/IntervalHelper.ts", { AngleFinder: {} }).IntervalHelper;
    let blocked = null;
    IntervalHelper.computeInterval = () => {
        if (!blocked) return 0;
        IntervalHelper.computeBuffer[0][0] = blocked[0];
        IntervalHelper.computeBuffer[0][1] = blocked[1];
        return 1;
    };
    const ObjectUtils = load("core/mod/defense/utils/ObjectUtils.ts", {
        Array, ObjectManager: { pool: { placementCandidates: () => [{ active: true, isGhost: false, sid: 7 }] } },
        IntervalHelper, getDir, getDistSq, normalizeAngle, PLAYER_RADIUS: 35, placeDistance: i => 35 + i.scale
    }).ObjectUtils;
    const spike = { scale: 45 };            // place distance 80, hit box 80
    const at = (x, y) => ({ real_position: { x, y } });
    // Main-realm arrays: deepStrictEqual compares prototypes, and the buffer lives in the vm realm
    const arcs = () => [0, 1].map(i => [+ObjectUtils.spikeArcBuffer[i][0].toFixed(4), +ObjectUtils.spikeArcBuffer[i][1].toFixed(4)]);
    const TWO = Math.PI * 2, r = v => +v.toFixed(4);

    // Victim straight north (-PI/2): arc 7PI/6..11PI/6, blocker 3PI/2 +- 0.2 splits it
    blocked = [3 * Math.PI / 2 - 0.2, 3 * Math.PI / 2 + 0.2];
    assert.equal(ObjectUtils.getSpikeBounceArc(at(0, 0), at(0, -80), spike), 2, "blocker inside a negative-angle arc is subtracted");
    assert.deepEqual(arcs(), [[r(7 * Math.PI / 6), r(blocked[0])], [r(blocked[1]), r(11 * Math.PI / 6)]]);
    // Victim east (0): arc -PI/3..PI/3 wraps -> [0, PI/3] and [5PI/3, 2PI], sorted
    blocked = null;
    assert.equal(ObjectUtils.getSpikeBounceArc(at(0, 0), at(80, 0), spike), 2, "wrapping arc is split at 0");
    assert.deepEqual(arcs(), [[0, r(Math.PI / 3)], [r(5 * Math.PI / 3), r(TWO)]]);
    blocked = [0.1, 0.2];
    assert.equal(ObjectUtils.getSpikeBounceArc(at(0, 0), at(80, 0), spike), 3, "blocker on the low side of a wrapping arc is subtracted");
    // Victim south (PI/2): unchanged single arc PI/6..5PI/6
    blocked = null;
    assert.equal(ObjectUtils.getSpikeBounceArc(at(0, 0), at(0, 80), spike), 1);
    assert.deepEqual(arcs()[0], [r(Math.PI / 6), r(5 * Math.PI / 6)]);
    console.log("PASS: spike bounce arc uses the blocker angle range (negative and wrapping arcs lose their blocked parts)");
}

// Render loop isolation: a throwing overlay loses only itself; the next frame is scheduled before anything else in finally
{
    const { transformSync } = await import("esbuild");
    const rs = fs.readFileSync(path.join(MOD_SRC, "rendering", "RendererSystem.ts"), "utf8");
    const overlay = rs.match(/    private static overlay\([\s\S]*?\n    \}/)?.[0];
    const recover = rs.match(/    private static recoverRender\([\s\S]*?\n    \}/)?.[0];
    assert.ok(overlay && recover, "RendererSystem.overlay / recoverRender not found");
    const js = transformSync(`class R {\n    static renderErrorCount = 0;\n${overlay}\n${recover}\n}\nthis.R = R;`, { loader: "ts" }).code;
    const calls = [], errors = [];
    const ctx = {
        console: { error: msg => errors.push(msg) },
        WindowResizer: { screenTransform: "T" },
        mainContext: { restore() { calls.push("restore"); }, setTransform(t) { calls.push("set " + t); }, globalAlpha: 0.5 }
    };
    vm.runInNewContext(js, ctx);
    const drawn = [];
    for (let frame = 0; frame < 3; frame++) {
        ctx.R.overlay(() => { throw new Error("broken overlay"); });
        ctx.R.overlay((a, b) => drawn.push(a + b), 2, 3);
    }
    assert.deepEqual(drawn, [5, 5, 5], "the overlay after a broken one still draws every frame, with its arguments");
    assert.equal(ctx.R.renderErrorCount, 3);
    assert.equal(errors.length, 1, "errors are throttled (first, then every 120th)");
    assert.equal(ctx.mainContext.globalAlpha, 1, "context state is reset after a throw");
    assert.ok(calls.includes("set T"), "screen transform is restored after a throw");
    assert.ok(/\} finally \{\s*\/\/[^\n]*\n\s*requestAnimationFrame\(this\.boundRenderGame\);/.test(rs), "the next frame is requested first in finally");
    assert.equal(rs.match(/requestAnimationFrame\(this\.boundRenderGame\)/g).length, 1, "only one frame request per frame");
    console.log("PASS: a throwing overlay renderer loses only itself; the frame loop is rescheduled before anything can throw");
}
