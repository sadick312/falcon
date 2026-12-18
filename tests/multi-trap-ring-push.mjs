import { transformSync } from "esbuild";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function loadTs(relPath, mocks) {
    const src = readFileSync("mod-source/src/" + relPath + ".ts", "utf8");
    const js = transformSync(src, { loader: "ts", format: "cjs" }).code;
    const mod = { exports: {} };
    new Function("module", "exports", "require", js)(mod, mod.exports, k => {
        if (k in mocks) return mocks[k];
        throw new Error(`Unmocked import ${k} in ${relPath}`);
    });
    return mod.exports;
}

const getDir = (a, b) => Math.atan2(a.y - b.y, a.x - b.x);
const getDistSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const getDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const withinDist = (a, b, d) => getDistSq(a, b) <= d * d;
const getAngleDist = (a, b) => {
    const diff = Math.abs(b - a) % (Math.PI * 2);
    return diff > Math.PI ? Math.PI * 2 - diff : diff;
};

class Vec2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    copy(x, y) { this.x = x; this.y = y; return this; }
    add(x, y) { this.x += x; this.y += y; return this; }
    dot(v) { return this.x * v.x + this.y * v.y; }
    magSq() { return this.x * this.x + this.y * this.y; }
}

class Angle {
    constructor(x, y, scale, angle, id) {
        this.x = x; this.y = y; this.scale = scale; this.angle = angle; this.id = id;
    }
    redefine(x, y, scale, angle, id) {
        this.x = x; this.y = y; this.scale = scale; this.angle = angle; this.id = id;
    }
}

const makeObj = (x, y, opts = {}) => ({
    x,
    y,
    scale: opts.scale ?? 50,
    active: opts.active ?? true,
    isGhost: opts.isGhost ?? false,
    willBreak: opts.willBreak ?? false,
    ownerSID: opts.ownerSID ?? 1,
    dmg: opts.dmg ?? 0,
    getScale() { return this.scale; }
});

const makePlayer = (sid, x, y, opts = {}) => ({
    sid,
    health: opts.health ?? 100,
    dir: opts.dir ?? 0,
    real_position: { x, y },
    next_position: { x: opts.nextX ?? x, y: opts.nextY ?? y },
    trap: opts.trap,
    damages: opts.damages ?? [],
    items: opts.items ?? [0, 3, 6, 10, 15]
});

// Shared mutable world state for tests
const menuValues = {
    autoPush: true,
    autoPushRange: 250,
    multiTrapRingPush: true,
    multiTrapRingCount: 4,
    multiTrapRingHold: true,
    multiTrapRingChain: true,
    multiTrapRingMultiTarget: true
};

const Client = {
    player: makePlayer(1, 0, 0),
    isTeam: (player, ownerSID) => player.sid === ownerSID,
    isFriendly: sid => sid === Client.player.sid
};

const lineInCircle = (a, b, c, r) => {
    const lx = b.x - a.x, ly = b.y - a.y;
    const magSq = lx * lx + ly * ly;
    const t = magSq === 0 ? 0 : Math.max(0, Math.min(1, ((c.x - a.x) * lx + (c.y - a.y) * ly) / magSq));
    return withinDist({ x: a.x + t * lx, y: a.y + t * ly }, c, r);
};

const ObjectManager = {
    pool: { allSpikes: [], allTraps: [] },
    checkItem: () => true
};

const ModManager = {
    tick: 10,
    enemyData: { nearest: null, all: [] },
    activityList: []
};

const Input = { keys: {} };
const Pathfinder = { find: async () => [] };

const sharedMocks = {
    "@core/Client": Client,
    "@core/logic/ObjectManager": ObjectManager,
    "@core/ModManager": ModManager,
    "@menu/Menu": { getValue: k => menuValues[k] },
    "@mod-types/geometry/Vec2": Vec2,
    "@ui/Hook": { Input },
    "@utils/angle/getDir": getDir,
    "@utils/angle/getAngleDist": getAngleDist,
    "@utils/geometry/getDist": getDist,
    "@utils/geometry/getDistSq": getDistSq,
    "@utils/geometry/withinDist": withinDist,
    "@utils/geometry/lineInCircle": lineInCircle,
    "@core/mod/defense/utils/hurtsMe": loadTs("core/mod/defense/utils/hurtsMe", {
        "@core/Client": Client,
        "@utils/config/ScriptConfig": { MAP_SIZE: 14400, SNOW_BIOME_TOP: 2400 }
    }),
    "@utils/geometry/placeDistance": { __esModule: true, default: item => 35 + item.scale + (item.placeOffset ?? 0), PLAYER_RADIUS: 35 },
    "../../../../services/pathfinding/Pathfinder": Pathfinder,
    // Behaviour test keeps the TypeScript path; tests/autopush-wasm.mjs covers the WASM path.
    "../../../../wasm/falconWasmCore": { computePushVectorWasm: () => null }
};

const AutoPusher = loadTs("core/mod/combat/core/AutoPusher", sharedMocks).default;

// --- Test 1: Multi-target fallback when nearest enemy is untrapped ---
{
    const trap2 = makeObj(120, 0);
    const spike2 = makeObj(210, 0, { scale: 45, dmg: 35 });
    const enemy1 = makePlayer(2, 50, 0); // nearest, untrapped
    const enemy2 = makePlayer(3, 120, 0, { trap: trap2 }); // trapped in range
    Client.player = makePlayer(1, 60, 0);
    ModManager.enemyData.nearest = enemy1;
    ModManager.enemyData.all = [enemy1, enemy2];
    ObjectManager.pool.allTraps = [trap2];
    ObjectManager.pool.allSpikes = [spike2];
    ModManager.activityList.length = 0;

    AutoPusher.main();
    assert.equal(AutoPusher.autoPushing, true);
    assert.equal(AutoPusher.targetEnemy, enemy2, "should lock onto second trapped enemy when nearest is untrapped");
    assert.equal(AutoPusher.theSpike, spike2);
    assert.ok(ModManager.activityList.includes("multiTrapRingPush"));
}

// --- Test 2: Chain-trap push on trap.willBreak ---
{
    const breakingTrap = makeObj(100, 0, { willBreak: true });
    const intactTrap = makeObj(100, 105, { willBreak: false });
    const enemy = makePlayer(2, 100, 0, { trap: breakingTrap });
    Client.player = makePlayer(1, 100, -70);
    ModManager.enemyData.nearest = enemy;
    ModManager.enemyData.all = [enemy];
    ObjectManager.pool.allTraps = [breakingTrap, intactTrap];
    ObjectManager.pool.allSpikes = [];
    ModManager.activityList.length = 0;

    AutoPusher.main();
    assert.equal(AutoPusher.autoPushing, true);
    assert.equal(AutoPusher.ringChainTrap, intactTrap, "should target intact ring trap when primary trap willBreak");
    assert.equal(AutoPusher.theSpike, undefined, "chain-trap push must not set theSpike");
    assert.ok(ModManager.activityList.includes("multiTrapRingChain"));
}

// --- Test 3: Ring-orbit hold when no spike exists (theSpike stays undefined) ---
{
    const trap = makeObj(100, 0);
    const enemy = makePlayer(2, 100, 0, { trap, dir: 0 });
    Client.player = makePlayer(1, 40, 0);
    ModManager.enemyData.nearest = enemy;
    ModManager.enemyData.all = [enemy];
    ObjectManager.pool.allTraps = [trap];
    ObjectManager.pool.allSpikes = [];
    ModManager.activityList.length = 0;

    AutoPusher.main();
    assert.equal(AutoPusher.autoPushing, true);
    assert.equal(AutoPusher.ringHoldActive, true);
    assert.equal(AutoPusher.theSpike, undefined, "ring hold must leave theSpike undefined for AutoPushStriker safety");
    assert.ok(ModManager.activityList.includes("multiTrapRingHold"));
}

// --- Test 4: Pin-corner & ring-supported spike preference over unsupported gap spike ---
{
    const primaryTrap = makeObj(100, 0);
    const supportTrap = makeObj(100, 100);
    const supportedSpike = makeObj(145, 70, { scale: 45, dmg: 35 });
    const backingSpike = makeObj(195, 70, { scale: 45, dmg: 35 });
    const unsupportedSpike = makeObj(100, -90, { scale: 45, dmg: 35 });
    const enemy = makePlayer(2, 100, 0, { trap: primaryTrap });
    Client.player = makePlayer(1, 30, 0);
    ModManager.enemyData.nearest = enemy;
    ModManager.enemyData.all = [enemy];
    ObjectManager.pool.allTraps = [primaryTrap, supportTrap];
    ObjectManager.pool.allSpikes = [unsupportedSpike, supportedSpike, backingSpike];

    AutoPusher.main();
    assert.equal(AutoPusher.theSpike, supportedSpike, "should prefer ring-supported pin-corner spike");
}

// --- Test 5: ShiftLeft override and reset() cleanup ---
{
    Input.keys["ShiftLeft"] = true;
    AutoPusher.main();
    assert.equal(AutoPusher.autoPushing, false, "ShiftLeft must disable autoPush");
    Input.keys["ShiftLeft"] = false;

    AutoPusher.reset();
    assert.equal(AutoPusher.targetEnemy, undefined);
    assert.equal(AutoPusher.ringTraps.length, 0);
    assert.equal(AutoPusher.ringChainTrap, undefined);
    assert.equal(AutoPusher.ringHoldActive, false);
}

// --- Test 6: MultiTrapRingPlacer geometry, budget, and overlap protection ---
let placedAngles = [];
let packetBudget = 4;
let canAffordFlag = true;
let hasRoomFlag = true;
let trapBlock = { x: -111000, y: -111000, scale: 0, untilTick: -1 };

const PlacementSystemMock = {
    totalPlacements: 0,
    getTrapPlacementBlock: () => trapBlock,
    hasRoom: () => hasRoomFlag,
    canAfford: () => canAffordFlag,
    tryPlace: (id, angle) => {
        if (id !== 15) return false;
        placedAngles.push(angle);
        return true;
    },
    sendMarker: () => {},
    recentPlacements: [],
    inFlightTicks: () => 2,
    overlapsRecentPlacement: () => false
};

const placerMocks = {
    ...sharedMocks,
    "@constants/items": {
        __esModule: true,
        default: { list: { 15: { scale: 50, placeOffset: 0 } } },
        LIST_ID_MAP: { PIT_TRAP: 15 }
    },
    "@core/mod/combat/core/AutoPusher": AutoPusher,
    "@core/mod/combat/core/PlacementSystem": PlacementSystemMock,
    "@core/mod/defense/defense-modules/MovementManager": {
        getMoveDir: () => null,
        project: () => ({ x: 0, y: 0 })
    },
    "@core/utils/PacketTracker": {
        request: (_type, count) => Math.min(count, packetBudget)
    },
    "@placing/Angle": Angle,
    "@placing/utils/Placer": { PlacementTypes: { NORMAL: 1 } }
};

const MultiTrapRingPlacer = loadTs("core/mod/combat/placing/modules/MultiTrapRingPlacer", placerMocks).default;
const ringPlacer = new MultiTrapRingPlacer();

{
    const primaryTrap = makeObj(120, 0, { scale: 50 });
    const enemy = makePlayer(2, 120, 0, { trap: primaryTrap, dir: 0 });
    Client.player = makePlayer(1, 50, 0);
    AutoPusher.targetEnemy = enemy;
    AutoPusher.autoPushing = true;
    ModManager.enemyData.nearest = enemy;
    ObjectManager.pool.allTraps = [primaryTrap];
    ObjectManager.pool.allSpikes = [];
    ObjectManager.checkItem = (x, y) => getDistSq({ x, y }, primaryTrap) >= 95 * 95;
    PlacementSystemMock.totalPlacements = 0;
    placedAngles = [];
    packetBudget = 4;
    ModManager.activityList.length = 0;

    const placed = ringPlacer.execute(Client.player);
    assert.ok(placed >= 1 && placed <= 2, `should place 1-2 ring traps per tick, got ${placed}`);
    assert.equal(PlacementSystemMock.totalPlacements, placed);
    assert.ok(ModManager.activityList.includes("multiTrapRingPlace"));

    // Verify placed traps are at exact placeDistance(pitTrap) = 85 from player and non-overlapping
    const pts = placedAngles.map(a => ({ x: 50 + Math.cos(a) * 85, y: Math.sin(a) * 85 }));
    for (const pt of pts) {
        const d = getDist(pt, enemy.real_position);
        assert.ok(d >= 68 && d <= 152, `placed ring trap distance ${d.toFixed(1)} must lie inside ring band`);
    }
    if (pts.length === 2) {
        assert.ok(getDist(pts[0], pts[1]) >= 99.9, "two traps placed in the same tick must not overlap");
    }
}

// Budget = 0 or unaffordable must place nothing
{
    placedAngles = [];
    packetBudget = 0;
    PlacementSystemMock.totalPlacements = 0;
    assert.equal(ringPlacer.execute(Client.player), 0, "zero packet budget must place nothing");

    packetBudget = 4;
    canAffordFlag = false;
    assert.equal(ringPlacer.execute(Client.player), 0, "unaffordable must place nothing");
    canAffordFlag = true;

    ringPlacer.reset();
    assert.equal(ringPlacer.lastPlacedTick, -1);
}

console.log("PASS: multi-trap ring push (multi-target, chain-trap, ring-hold, pin-corner, geometry, budget, reset)");
