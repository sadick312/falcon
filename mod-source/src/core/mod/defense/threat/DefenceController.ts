import { clearKeep } from "@utils/array/clearKeep";
/**
 * Advanced Defence controller (plan section 6). Runs once per tick right after AutoPlacer.preStart and only DECIDES:
 * it never sends a packet. Its decisions reach the game through the existing executors:
 *   - emergency wall/spike: Package 1's PlacementSystem.requestPriorityPlacement (guarded adapter, no-op if missing)
 *   - escape movement: escapeDir, read by MovementManager.getMoveDir (the only mover; Safe Walk still applies)
 *   - hat/heal priority: soldierPriority / healPriority, read by AutoHealer (which sets DefenseSystem.skinIndex for
 *     the Hat System)
 *
 * Everything is off unless "defenceSystem" is on (Menu.getValue undefined = off). Sub-toggles:
 *   defenceThreatDetection  track and rank enemies (without it only the health threshold can cause EMERGENCY)
 *   defencePrediction       look defenceHorizon ticks ahead (default 2, 1..5)
 *   defenceAttackPrediction label "predicted" attacks
 *   defencePlacement + defenceEmergencySpikes / defenceEmergencyWalls  emergency placement
 *   defenceTrapEscape       when trapped and Auto Break can't free us within 2 ticks, escape instead of holding
 *   defenceMovement         escape movement (and escaping at all when not trapped)
 *   defenceHealthThreshold (40), defenceRange (400), defenceDebug (state changes in the activity list)
 */
import { getWeapon } from "@constants/items";
import Player from "@entities/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import DefenseSystem, { MELEE_HITBOX_OFFSET } from "@core/mod/defense/DefenseSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import DefenceStateMachine, {
    DEFENCE_DEFENDING,
    DEFENCE_EMERGENCY,
    DEFENCE_ESCAPING,
    DEFENCE_STATE_NAMES,
    DefenceState
} from "@core/mod/defense/threat/DefenceStateMachine";
import { chooseEscapeDir } from "@core/mod/defense/threat/EscapePlanner";
import { requestPriorityPlacement } from "@core/mod/defense/threat/PlacementAdapter";
import PlacementAdapters from "@placing/utils/PlacementAdapters";
import {
    AttackLabel,
    attackLabel,
    classifyEnemy,
    EnemyThreatInput,
    isAttackPredicted,
    RankedThreat,
    sortThreats,
    survivalLevel,
    THREAT_NONE,
    ThreatLevel,
    timeToReach
} from "@core/mod/defense/threat/ThreatClassifier";
import ThreatTracker, { clampHorizon, MAX_TRACKED, PredictedPosition } from "@core/mod/defense/threat/ThreatTracker";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInCircle from "@utils/geometry/lineInCircle";

export interface ThreatEntry extends RankedThreat {
    /** The enemy (Package 1 reads this field). */
    player: Player | null;
    distance: number;
    closingSpeed: number;
    /** Where it will be after the horizon (its position now when prediction is off). */
    predictedX: number;
    predictedY: number;
    /** How unsure that prediction is, px (0 when prediction is off). */
    uncertainty: number;
    directionChanged: boolean;
    /** Only ever "none" or "predicted" per enemy: which enemy dealt arrived damage is not known. */
    attack: "none" | "predicted";
}

/** A 1.8.2 trap holds a player whose centre is within this distance (player scale 35 + trap collision). */
const TRAP_HOLD_RADIUS = 50;
/** Auto Break must be able to free us within this many ticks, or an escape is needed. */
const BREAK_SOON_TICKS = 2;

function newEntry(): ThreatEntry {
    return {
        sid: -1,
        level: THREAT_NONE,
        timeToReach: Infinity,
        expectedDamage: 0,
        player: null,
        distance: 0,
        closingSpeed: 0,
        predictedX: 0,
        predictedY: 0,
        uncertainty: 0,
        directionChanged: false,
        attack: "none"
    };
}

/** A number setting (sliders hold their text after a change), or `fallback` when missing or not a number. */
function numberSetting(value: unknown, fallback: number) {
    const n = Number(value);
    return value === undefined || value === null || value === "" || !Number.isFinite(n) ? fallback : n;
}

export default class DefenceController {
    static readonly tracker = new ThreatTracker();
    static readonly machine = new DefenceStateMachine();

    /** Set while EMERGENCY/ESCAPING: AutoHealer prefers soldier helmet and heals small losses too. */
    static soldierPriority = false;
    static healPriority = false;
    /** Set while ESCAPING with Defence Movement on: MovementManager moves this way instead of the player's keys. */
    static escapeDir: number | null = null;
    /** Read-only for others: true while EMERGENCY/ESCAPING with "defenceBlockCombos" on; AttackManager starts no new combo. */
    static blockNewCombos = false;
    /** This tick's attack label: "actual" only when damage arrived. */
    static lastAttack: AttackLabel = "none";

    private static readonly pool: ThreatEntry[] = Array.from({ length: MAX_TRACKED }, newEntry);
    private static readonly ranked: ThreatEntry[] = [];
    private static level: ThreatLevel = THREAT_NONE;
    private static lastTick = -1;
    private static lastPlayer: Player | null = null;
    private static placementTick = -1;
    private static registeredThreatSource = false;
    private static readonly input: EnemyThreatInput = {
        distance: 0,
        closingSpeed: 0,
        closingTicks: 0,
        reach: 0,
        inWeaponRange: false,
        detectionRange: 0,
        horizon: 0,
        trapped: false,
        spikeThreats: 0
    };
    private static readonly predicted: PredictedPosition = { x: 0, y: 0, radius: 0 };

    /** Survival level this tick: 0 NONE, 1 LOW, 2 MODERATE, 3 HIGH, 4 CRITICAL. */
    static getThreatLevel(): ThreatLevel {
        return this.level;
    }

    /** Enemies this tick, most dangerous first. The same array every tick (don't keep it across ticks). */
    static getRankedThreats(): readonly ThreatEntry[] {
        return this.ranked;
    }

    static getState(): DefenceState {
        return this.machine.state;
    }

    /** Forgets everything (toggle off, death, reconnect, new player). */
    static reset() {
        this.tracker.reset();
        this.machine.reset();
        clearKeep(this.ranked);
        for (const entry of this.pool) entry.player = null;
        this.level = THREAT_NONE;
        this.soldierPriority = this.healPriority = false;
        this.escapeDir = null;
        this.blockNewCombos = false;
        this.lastAttack = "none";
        this.lastTick = -1;
        this.lastPlayer = null;
        this.placementTick = -1;
    }

    /** One tick. Called by ModManager.main right after AutoPlacer.preStart. */
    static update() {
        // Package 1's placement gating ("defencePlacement") ranks by our threats. Registered here, not at module
        // load: PlacementAdapters -> Player -> ... -> ModManager -> this file is an import cycle, so at load time
        // PlacementAdapters may not exist yet. Harmless while off: the ranking is empty, P1 falls back to the nearest.
        if (!this.registeredThreatSource) {
            this.registeredThreatSource = true;
            PlacementAdapters.setThreatSource(this);
        }

        if (Menu.getValue("defenceSystem") !== true) {
            if (this.lastTick !== -1) this.reset();
            return;
        }

        const player = Client.player as Player | undefined;
        if (!player || !Client.isAlive) {
            if (this.lastTick !== -1) this.reset();
            return;
        }

        const tick = tickState.tick;
        if (tick === this.lastTick) return;
        // A skipped tick means we were dead or disconnected: start clean, old samples and states would mislead.
        if (player !== this.lastPlayer || this.lastTick < 0 || tick - this.lastTick > 1) {
            this.reset();
        }
        this.lastTick = tick;
        this.lastPlayer = player;

        const range = numberSetting(Menu.getValue("defenceRange"), 400);
        const anyInRange = this.assess(player, tick, range);

        const health = player.health;
        const healthLow = health <= numberSetting(Menu.getValue("defenceHealthThreshold"), 40);
        const movement = Menu.getValue("defenceMovement") === true;
        const priority = Menu.getValue("defencePriority");
        let escapeNeeded = player.trap ? Menu.getValue("defenceTrapEscape") === true && !this.canBreakFreeSoon(player) : movement;
        // Survival First: don't run while eating can still save us (stay and heal instead).
        if (priority === "survival" && this.healingCanSave(player)) escapeNeeded = false;

        const before = this.machine.state;
        const state = this.machine.step({ enemyInRange: anyInRange, level: this.level, healthLow, escapeNeeded });
        const emergency = state === DEFENCE_EMERGENCY || state === DEFENCE_ESCAPING;
        const escaping = state === DEFENCE_ESCAPING && movement;
        this.blockNewCombos = emergency && Menu.getValue("defenceBlockCombos") === true;

        if (priority === "survival") {
            // Survival First: hat/heal flags already from DEFENDING, then walls before spikes.
            this.soldierPriority = this.healPriority = emergency || state === DEFENCE_DEFENDING;
            if (emergency) this.requestEmergencyPlacement(player, tick, range, "survival");
            this.escapeDir = escaping ? this.chooseEscape(player) : null;
        } else if (priority === "placement") {
            // Placement First: block (spike, then wall, toward the top threat) already from DEFENDING; move only when
            // no block was accepted this tick. Heal priority only at or below the health threshold.
            const placed =
                emergency || state === DEFENCE_DEFENDING ? this.requestEmergencyPlacement(player, tick, range, "placement") : false;
            this.soldierPriority = emergency;
            this.healPriority = healthLow;
            this.escapeDir = escaping && !placed ? this.chooseEscape(player) : null;
        } else {
            // Balanced (default, also for a missing or unknown value).
            this.soldierPriority = this.healPriority = emergency;
            this.escapeDir = escaping ? this.chooseEscape(player) : null;
            if (emergency) this.requestEmergencyPlacement(player, tick, range, "balanced");
        }

        if (Menu.getValue("defenceDebug") === true && state !== before) {
            tickState.activityList.push(
                `defence:${DEFENCE_STATE_NAMES[before]}->${DEFENCE_STATE_NAMES[state]} level ${this.level} attack ${this.lastAttack}`
            );
        }
    }

    /** Tracks, classifies and ranks the enemies; sets level and lastAttack. Returns whether one is inside `range`. */
    private static assess(player: Player, tick: number, range: number) {
        const ranked = this.ranked;
        let count = 0;
        let anyInRange = false;
        let anyPredicted = false;

        if (Menu.getValue("defenceThreatDetection") === true) {
            const horizon =
                Menu.getValue("defencePrediction") === true ? clampHorizon(numberSetting(Menu.getValue("defenceHorizon"), 2)) : 0;
            const attackPrediction = Menu.getValue("defenceAttackPrediction") === true;
            const myPos = player.real_position;
            const input = this.input;
            input.detectionRange = range;
            input.horizon = horizon;
            input.trapped = !!player.trap;
            input.spikeThreats = DefenseSystem.state.spikeThreats;

            // shortcut: only the first MAX_TRACKED visible enemies are looked at; raise MAX_TRACKED if fights get bigger.
            const enemies = tickState.enemyData.all;
            for (let i = 0, len = enemies.length; i < len && count < MAX_TRACKED; i++) {
                const enemy = enemies[i];
                if (enemy === undefined) continue;
                const pos = enemy.real_position;
                const tracked = this.tracker.update(enemy.sid, pos.x, pos.y, myPos.x, myPos.y, tick);

                const dx = pos.x - myPos.x;
                const dy = pos.y - myPos.y;
                const distance = Math.sqrt(dx * dx + dy * dy);
                const primary = PlayerCombatManager.fetch(enemy, 0);
                const primaryId = primary.id;
                const primaryDmg = primary.dmg;
                const primaryReady = primary.reload === 1;
                const inWeaponRange = DefenseSystem.isInRange(player, enemy, primary);
                const secondary = PlayerCombatManager.fetch(enemy, 1);

                input.distance = distance;
                input.closingSpeed = tracked.closingSpeed;
                input.closingTicks = tracked.closingTicks;
                input.reach = getWeapon(primaryId).range + MELEE_HITBOX_OFFSET;
                input.inWeaponRange = inWeaponRange;

                const entry = this.pool[count]!;
                entry.sid = enemy.sid;
                entry.player = enemy;
                entry.level = classifyEnemy(input);
                entry.timeToReach = timeToReach(input);
                entry.expectedDamage = Math.max(primaryDmg, secondary.dmg);
                entry.distance = distance;
                entry.closingSpeed = tracked.closingSpeed;
                entry.directionChanged = tracked.directionChanged;

                if (horizon > 0) {
                    const predicted = ThreatTracker.predict(tracked, horizon, this.predicted);
                    entry.predictedX = predicted.x;
                    entry.predictedY = predicted.y;
                    entry.uncertainty = predicted.radius;
                } else {
                    entry.predictedX = pos.x;
                    entry.predictedY = pos.y;
                    entry.uncertainty = 0;
                }

                const predictedAttack =
                    attackPrediction &&
                    isAttackPredicted(inWeaponRange, primaryReady || secondary.reload === 1, getAngleDist(enemy.dir, getDir(myPos, pos)));
                entry.attack = predictedAttack ? "predicted" : "none";
                if (predictedAttack) anyPredicted = true;
                if (distance <= range) anyInRange = true;

                ranked[count++] = entry;
            }

            this.tracker.prune(tick);
        } else {
            this.tracker.reset();
        }

        for (let i = count; i < ranked.length; i++) ranked[i]!.player = null;
        ranked.length = count;
        sortThreats(ranked, count);

        const highest = count > 0 ? ranked[0]!.level : THREAT_NONE;
        this.level =
            Menu.getValue("defenceThreatDetection") === true
                ? survivalLevel(highest, DefenseSystem.state.totalDamage, player.health, tickState.enemyData.rangedInstaThreats)
                : THREAT_NONE;
        this.lastAttack = attackLabel(player.damages.length > 0, anyPredicted);
        return anyInRange;
    }

    /**
     * Whether Auto Break can free us from the trap within BREAK_SOON_TICKS ticks: Auto Break on, its chosen weapon
     * (AutoBreaker.preTick, earlier this tick) breaks the trap in one hit and is reloaded by then.
     */
    private static canBreakFreeSoon(player: Player) {
        const trap = player.trap;
        if (!trap || Menu.getValue("autoBreak") !== true) return false;

        const id = AutoBreaker.currentBestId;
        if (BreakerUtils.hitsUntilBreak(player, id, trap.health) > 1) return false;

        const reload = player.getReload(AutoBreaker.currentBestGroup);
        if (reload === 1) return true;
        const speed = getWeapon(id).speed;
        return Number.isFinite(reload) && speed > 0 && reload + (BREAK_SOON_TICKS * ScriptConfig.SERVER_UPDATE_SPEED) / speed >= 1;
    }

    /** Safe Walk's projection says no, or the move would end in an enemy trap. */
    private static readonly isEscapeBlocked = (dir: number) => {
        if (MovementManager.isDirBlocked(dir)) return true;

        const player = Client.player;
        const from = player.real_position;
        const to = MovementManager.project(player, dir, true, undefined, true);
        const traps = ObjectManager.pool.allTraps;
        for (let i = 0, len = traps.length; i < len; i++) {
            const trap = traps[i];
            if (trap === undefined || trap === player.trap || Client.isFriendly(trap.ownerSID ?? -1)) continue;
            if (lineInCircle(from, to, trap, TRAP_HOLD_RADIUS)) return true;
        }
        return false;
    };

    private static chooseEscape(player: Player) {
        const top = this.ranked[0];
        if (top === undefined || top.player === null) return null;
        const pos = player.real_position;
        const threat = top.player.real_position;
        // escapeDir still holds last tick's direction here (null when we weren't escaping): the hysteresis anchor.
        return chooseEscapeDir(pos.x, pos.y, threat.x, threat.y, this.isEscapeBlocked, this.ranked, this.escapeDir);
    }

    /**
     * With Survival First: whether eating back to full health would outlast this tick's predicted damage
     * (DefenseSystem's total). Needs Auto Heal on; it can't see a shame lock or missing food.
     */
    private static healingCanSave(player: Player) {
        return Menu.getValue("autoHeal") === true && player.maxHealth - DefenseSystem.state.totalDamage > 0;
    }

    /**
     * One placement round per tick at most (Package 1 decides whether a request is valid). Only with Defence Placement
     * on and a top threat inside the detection range. Returns whether a request was accepted.
     *   balanced:  a spike (Package 1 picks the spot) if Emergency Spikes is on, else (or if refused) a wall toward the
     *              top threat if Emergency Walls is on
     *   survival:  a wall toward the top threat first, then a spike
     *   placement: a spike toward the top threat first, then a wall toward it
     */
    private static requestEmergencyPlacement(player: Player, tick: number, range: number, priority: "balanced" | "survival" | "placement") {
        if (this.placementTick === tick) return false;
        this.placementTick = tick;
        if (Menu.getValue("defencePlacement") !== true) return false;

        const top = this.ranked[0];
        if (top === undefined || top.player === null || top.distance > range) return false;

        const towardThreat = getDir(top.player.real_position, player.real_position);
        const spikes = Menu.getValue("defenceEmergencySpikes") === true;
        const walls = Menu.getValue("defenceEmergencyWalls") === true;
        const spikeAngle = priority === "placement" ? towardThreat : null;

        let placed = false;
        if (priority === "survival" && walls) placed = requestPriorityPlacement("wall", towardThreat, "defence emergency");
        if (!placed && spikes) placed = requestPriorityPlacement("spike", spikeAngle, "defence emergency");
        if (!placed && walls && priority !== "survival") placed = requestPriorityPlacement("wall", towardThreat, "defence emergency");
        return placed;
    }
}
