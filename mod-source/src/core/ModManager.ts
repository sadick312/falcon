import CombatUtils from "@combat-utils/CombatUtils";
import GameObject from "@constants/GameObject";
import items, { WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerPlacementManager from "@core/logic/players/core/PlayerPlacementManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import PotentialObjectManager, { PotentialObject } from "@core/logic/PotentialObjectManager";
import ProjectileManager from "@core/logic/ProjectileManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import { AutoHealerInternal } from "@core/mod/defense/defense-modules/AutoHealer";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import DefenseSystem, { ISpikeTickPatternRec } from "@core/mod/defense/DefenseSystem";
import AutoBreaker, { AutoBreakerInternal } from "@core/mod/defense/modules/AutoBreaker";
import ObjectBreaker from "@core/mod/defense/modules/ObjectBreaker";
import TurretManager from "@core/mod/defense/modules/TurretManager";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import AutoBuyer from "@core/mod/utils/AutoBuyer";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import PingTracker from "@core/mod/utils/PingTracker";
import PacketBatcher from "@core/utils/PacketBatcher";
import PacketTracker from "@core/utils/PacketTracker";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import Menu, { ChatLog } from "@menu/Menu";
import TickArbiter, { ArbiterPriority, ArbiterSlot } from "@core/utils/TickArbiter";
import TickProfiler from "@core/utils/TickProfiler";
import ComboTelemetry from "@core/utils/ComboTelemetry";
import { Point } from "@mod-types/index";
import AutoGrinder from "@placing/modules/AutoGrinder";
import PacketMap from "@root/utils/socket/PacketMap";
import MovementPhysicsSimulator from "@simulation/MovementPhysicsSimulator";
import { Input } from "@ui/Hook";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import getElem from "@utils/dom/getElem";
import getDistSq from "@utils/geometry/getDistSq";

type TickTask = () => void;

export interface ModBrainState {
    synthetic: boolean;
    preplaceDrops: number;
    tick: number;
    damages: number[];
    sources: string[];
    preHitChances: number;
    healingResponse: string;
    activityList: string[];
    canPlaceOnMe: boolean;
    pingTime: number;
    shameCount: number;
    packets: number;
    healingUsed: number;
    hatUsed: number;
    accUsed: number;
    modBrainRuntime: number;
    effectiveBatchWindow: number;
    realBatchWindow: number;
    breakerInternal: AutoBreakerInternal;
    healingInternal: AutoHealerInternal;
    totalDamage: number;
    isTrapped: boolean;
    wasTrapped: boolean;
    preHitStates: { sid: number, hits: number }[];
    randomHitStates: { sid: number, hits: number }[];
    latePreHitStates: { sid: number, hits: number }[];
    spikeTickPot: ISpikeTickPatternRec;
    modVersion: string;
    trapData: Point;
    trapHitState: number;
}

interface IEnemyData {
    nearest: Player | null;
    nearby: Player[];
    all: Player[];
    angle: number;
    rangedInstaThreats: number;
}

interface AttackProfile {
    x: number;
    y: number;
    isMe: boolean;
    primaryRange: number;
    primaryDamage: number;
    hammerDamage: number;
    ready: boolean;
}

const activityListDisplay = getElem("activity-list-display");

export default class ModManager {
    static tick = 0;
    /** Real server updates only (watchdog lag ticks excluded). Use for anything aligned to the server's 9-tick regen cycle. */
    static serverTick = 0;
    static activityList: string[] = [];
    static willBreakObjects: GameObject[] = [];
    static enemyData: IEnemyData = {
        nearby: [],
        nearest: null,
        all: [],
        angle: 0,
        rangedInstaThreats: 0
    };

    static brainState: ModBrainState = this.createDefaultState();
    private static readonly brainTemplate: ModBrainState = this.createDefaultState();
    private static readonly reusableBrain: ModBrainState = this.createDefaultState();
    private static tickQueue: TickTask[] = [];

    private static resetBrainState(): ModBrainState {
        // Avoid enumerating the full state with Object.assign on every unrecorded tick.
        const s = this.reusableBrain;
        const d = this.brainTemplate;
        s.synthetic = d.synthetic;
        s.preplaceDrops = d.preplaceDrops;
        s.tick = d.tick;
        s.modBrainRuntime = d.modBrainRuntime;
        s.preHitChances = d.preHitChances;
        s.healingResponse = d.healingResponse;
        s.canPlaceOnMe = d.canPlaceOnMe;
        s.pingTime = d.pingTime;
        s.hatUsed = d.hatUsed;
        s.accUsed = d.accUsed;
        s.shameCount = d.shameCount;
        s.totalDamage = d.totalDamage;
        s.packets = d.packets;
        s.isTrapped = d.isTrapped;
        s.wasTrapped = d.wasTrapped;
        s.modVersion = d.modVersion;
        s.healingUsed = d.healingUsed;
        s.effectiveBatchWindow = d.effectiveBatchWindow;
        s.realBatchWindow = d.realBatchWindow;
        s.trapHitState = d.trapHitState;

        s.damages.length = 0;
        s.sources.length = 0;
        s.activityList.length = 0;
        s.preHitStates.length = 0;
        s.randomHitStates.length = 0;
        s.latePreHitStates.length = 0;

        s.breakerInternal.replaceSpike = d.breakerInternal.replaceSpike;
        s.breakerInternal.replaceTrap = d.breakerInternal.replaceTrap;
        s.breakerInternal.trapBreakFaster = d.breakerInternal.trapBreakFaster;
        s.breakerInternal.isConsidering = d.breakerInternal.isConsidering;
        s.breakerInternal.targetSid = d.breakerInternal.targetSid;
        s.breakerInternal.targetHp = d.breakerInternal.targetHp;
        s.breakerInternal.decision = d.breakerInternal.decision;
        s.breakerInternal.reason = d.breakerInternal.reason;
        s.breakerInternal.weapon = d.breakerInternal.weapon;
        s.breakerInternal.tankRisk = d.breakerInternal.tankRisk;
        s.breakerInternal.tankSafe = d.breakerInternal.tankSafe;
        s.breakerInternal.estBreakTicks = d.breakerInternal.estBreakTicks;
        s.breakerInternal.planRuns = d.breakerInternal.planRuns;

        s.healingInternal.healthAfterDamage = d.healingInternal.healthAfterDamage;
        s.healingInternal.willDieIfDoNothing = d.healingInternal.willDieIfDoNothing;
        s.healingInternal.alreadyForcedHat = d.healingInternal.alreadyForcedHat;
        s.healingInternal.empDamage = d.healingInternal.empDamage;
        s.healingInternal.healthAfterSoldier = d.healingInternal.healthAfterSoldier;
        s.healingInternal.currentHealth = d.healingInternal.currentHealth;
        s.healingInternal.expectedDamage = d.healingInternal.expectedDamage;

        s.spikeTickPot.amount = d.spikeTickPot.amount;
        s.spikeTickPot.resetTicks = d.spikeTickPot.resetTicks;
        s.spikeTickPot.resolveOccurances = d.spikeTickPot.resolveOccurances;
        s.spikeTickPot.hasOccuredBefore = d.spikeTickPot.hasOccuredBefore;
        s.spikeTickPot.currentMax = d.spikeTickPot.currentMax;
        s.spikeTickPot.reset = d.spikeTickPot.reset;
        s.spikeTickPot.max = d.spikeTickPot.max;
        s.spikeTickPot.lastOccured = d.spikeTickPot.lastOccured;

        s.trapData.x = d.trapData.x;
        s.trapData.y = d.trapData.y;

        return s;
    }

    private static createDefaultState(): ModBrainState {
        return {
            synthetic: false,
            preplaceDrops: 0,
            tick: -1,
            modBrainRuntime: -1,
            preHitChances: -1,
            damages: [], sources: [], activityList: [],
            healingResponse: "no response",
            canPlaceOnMe: false,
            pingTime: 6967,
            hatUsed: -1,
            preHitStates: [],
            randomHitStates: [],
            latePreHitStates: [],
            accUsed: -1,
            shameCount: 67,
            totalDamage: 0,
            packets: 10000,
            isTrapped: false,
            wasTrapped: false,
            modVersion: "v1.0.0-pub",
            healingUsed: 9999,
            effectiveBatchWindow: -.5,
            realBatchWindow: -.5,
            breakerInternal: {
                replaceSpike: false, replaceTrap: false, trapBreakFaster: false, isConsidering: false,
                targetSid: -1, targetHp: 0, decision: "none", reason: "", weapon: -1, tankRisk: 0, tankSafe: true, estBreakTicks: -1, planRuns: 0
            },
            trapHitState: -1,
            healingInternal: { healthAfterDamage: -676767, willDieIfDoNothing: true, alreadyForcedHat: false, empDamage: 6967, healthAfterSoldier: Infinity, currentHealth: 0, expectedDamage: 0 },
            spikeTickPot: { amount: 1000, resetTicks: -1, resolveOccurances: 1000, hasOccuredBefore: false, currentMax: 1000, reset: false, max: 1000, lastOccured: 67 },
            trapData: { x: -1, y: -1 }
        };
    }

    static getAttackDir(autoaimmer: true): number | undefined;
    static getAttackDir(autoaimmer?: false): number;

    static getAttackDir(autoaimmer: boolean = false): number | undefined {
        const player = Client.player;

        if (!player) return Input.getAttackDir();
        const action = AttackManager.currentAttackAction;

        if (action) {
            if (action.customAim !== undefined) return action.customAim;
            if (action.aimType === "nearest") return this.enemyData.angle;
            const trap = this.enemyData.nearest?.trap;
            return trap ? getDir(trap, player.real_position) : 0;
        } else if (CombatController.currentMode === "autobreak" || CombatController.currentMode === "autobreakspike") {
            return AutoBreaker.aimAngle;
        } else if (CombatController.currentMode === "object breaking" || CombatController.currentMode === "pit object breaking") {
            return ObjectBreaker.aimAngle;
        } else if (CombatController.currentMode === "autogrind") {
            return AutoGrinder.aimDir;
        } else if (!autoaimmer || CombatController.tankSpam) {
            return Input.getAttackDir();
        }

        return undefined;
    }

    private static aimTick = -1;

    /**
     * @param afterPlacement A delayed placement batch sent its own angle (SEND_HIT) after this tick's aim. The server
     * swings a queued hit with the latest angle, so a module-owned aim (breaker, kill action) is sent again.
     */
    static updateDirection(afterPlacement = false) {
        // A delayed batch may request another restore. Leave aimDirty set for the next tick.
        if (this.aimTick === this.tick && !afterPlacement) return;
        let aimAngle = this.getAttackDir(true);
        // Manual aim keeps the old rule: restored next tick (aimDirty), never an extra packet here.
        if (afterPlacement && this.aimTick === this.tick && aimAngle === undefined) return;
        const restoreManualAim = PlacementSystem.aimDirty && (
            CombatController.manualAutoGather || CombatController.attackState.confirm
        );

        if (aimAngle === undefined && (restoreManualAim ||
            (CombatController.manualAutoGather && Menu.getValue("manualGatherAim")))) {
            aimAngle = Input.getAttackDir();
        }

        if (typeof aimAngle === "number" && Number.isFinite(aimAngle)) {
            Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_AIM, aimAngle);
            this.aimTick = this.tick;
            PlacementSystem.aimDirty = false;
        }
    }

    // fetch() returns a rotating buffer. Keep only the scalars that are
    // invariant across this tick's object scan, indexed by visible player.
    private static readonly attackProfiles: AttackProfile[] = [];

    private static fillAttackProfile(profile: AttackProfile, player: Player) {
        const primary = PlayerCombatManager.fetch(player, 0);
        const secondary = player !== Client.player || player.weapons[1] === WEAPON_ID_MAP.GREAT_HAMMER
            ? PlayerCombatManager.fetch(player, 1) : undefined;
        const interval = ScriptConfig.SERVER_UPDATE_SPEED;
        profile.primaryRange = items.weapons[primary.id].range;
        profile.primaryDamage = primary.reload + interval / primary.reloadSpeed >= 1
            ? BreakerUtils.getObjectDamage(player, 0) : 0;
        profile.hammerDamage = secondary?.id === WEAPON_ID_MAP.GREAT_HAMMER &&
            secondary.reload + interval / secondary.reloadSpeed >= 1 ? BreakerUtils.getObjectDamage(player, 1) : 0;
        profile.ready = true;
    }

    private static updateObjects() {
        const onRenderObjects = PotentialObjectManager.onRenderObjects;
        const closeObjects = ObjectManager.pool.closeObjects;
        const players = PlayerManager.players.visible.all;
        const playerLen = players.length;
        this.willBreakObjects.length = 0;
        const closeObjectsLength = closeObjects.length;
        const totalLength = closeObjectsLength + onRenderObjects.length;
        if (totalLength === 0) return;

        const profiles = this.attackProfiles;
        const hammerRange = items.weapons[WEAPON_ID_MAP.GREAT_HAMMER].range;
        let myMaxWeaponRange = -1;
        for (let j = 0; j < playerLen; j++) {
            const p = players[j];
            const profile = profiles[j] ??= {
                x: 0, y: 0, isMe: false, primaryRange: 0, primaryDamage: 0, hammerDamage: 0, ready: false
            };
            profile.x = p.real_position.x;
            profile.y = p.real_position.y;
            profile.isMe = p.sid === Client.mySID;
            profile.ready = false;
            if (profile.isMe) {
                this.fillAttackProfile(profile, p);
                myMaxWeaponRange = Math.max(profile.primaryRange, hammerRange);
            }
        }
        // Our aim and mouse direction can't change inside this loop: read them once, not once per object
        const aimDir = this.getAttackDir(true);
        const mouseDir = Input.getAttackDir();
        const sameAim = typeof aimDir === "number" && Object.is(aimDir, mouseDir);

        for (let i = 0; i < totalLength; i++) {
            const gameObject: GameObject | PotentialObject = i < closeObjectsLength
                ? closeObjects[i]
                : onRenderObjects[i - closeObjectsLength];
            gameObject.willBreak = false;
            gameObject.totalDamagePotential = 0;
            gameObject.isBreaking = false;
            const isFakeObject = gameObject.isFakeObject;
            const owner = isFakeObject ? gameObject.ownerSID ?? -1 : -1;
            if (isFakeObject && Client.isFriendly(owner)) continue;
            const objX = gameObject.x;
            const objY = gameObject.y;
            const scale = gameObject.scale;
            const nearbyRange = 250 + scale;
            const nearbyRangeSq = nearbyRange * nearbyRange;
            const myRange = myMaxWeaponRange >= 0 ? myMaxWeaponRange + scale : 0;
            const myRangeSq = myRange * myRange;
            const hammerReach = hammerRange + scale;
            const hammerRangeSq = hammerReach * hammerReach;

            for (let j = 0; j < playerLen; j++) {
                const profile = profiles[j];
                const isMe = profile.isMe;

                if (isFakeObject && (isMe || !Client.isTeam(players[j], owner))) continue;

                const dx = profile.x - objX;
                const dy = profile.y - objY;
                const distanceSq = dx * dx + dy * dy;
                if (isMe) {
                    if (distanceSq >= myRangeSq) continue;
                    const tmpDir = Math.atan2(objY - profile.y, objX - profile.x);

                    const withinPrevIntentArc = typeof aimDir === "number" && getAngleDist(aimDir, tmpDir) <= ScriptConfig.GATHER_ANGLE;
                    if (!withinPrevIntentArc &&
                        (sameAim || !(getAngleDist(mouseDir, tmpDir) <= ScriptConfig.GATHER_ANGLE))) continue;
                } else if (!isFakeObject && distanceSq >= nearbyRangeSq) {
                    continue;
                }

                if (!profile.ready) this.fillAttackProfile(profile, players[j]);
                const primaryRange = profile.primaryRange + scale;
                const primaryInRange = distanceSq < primaryRange * primaryRange;
                const hammerInRange = distanceSq < hammerRangeSq;
                const weaponDamage = Math.max(
                    primaryInRange ? profile.primaryDamage : 0,
                    hammerInRange ? profile.hammerDamage : 0
                );

                if (isMe && (primaryInRange || (profile.hammerDamage > 0 && hammerInRange))) gameObject.isBreaking = true;
                if (weaponDamage <= 0) continue;

                gameObject.totalDamagePotential += weaponDamage;
                if (gameObject.health > gameObject.totalDamagePotential) continue;
                if (!gameObject.willBreak && !isFakeObject && i < closeObjectsLength) this.willBreakObjects.push(closeObjects[i]);

                gameObject.willBreak = true;
                if (isMe) break;
            }
        }
    }

    private static preTick() {
        CombatController.beginTick();
        AttackManager.beginTick();
        DefenseSystem.beginTick();
        HatSystem.beginTick();
        MovementManager.sentMovePacket = false;

        const player = Client.player;
        this.brainState = PacketRecorder.isRecording() ? this.createDefaultState() : this.resetBrainState();
        if (player.damages.length) this.brainState.damages.push(...player.damages);
        this.brainState.pingTime = PingTracker.getCurrentPing();
        this.brainState.shameCount = player.shameCount;
        this.brainState.effectiveBatchWindow = PacketBatcher.effectiveBatchWindow;
        this.brainState.realBatchWindow = PacketBatcher.realBatchWindow;

        ObjectManager.pool.populate();
    }

    static nextTick(action: TickTask) {
        this.tickQueue.push(action);
    }

    private static resolveQueuedActions() {
        const queue = this.tickQueue;
        // Run what was queued before this tick; one throwing action must not jam the queue for every later tick,
        // and actions queued while running stay for the next tick
        const len = queue.length;
        for (let i = 0; i < len; i++) {
            try {
                queue[i]();
            } catch (err) {
                console.error("[Falcon] queued tick action failed:", err);
            }
        }
        if (len === 0) return;
        if (queue.length > len) queue.copyWithin(0, len);
        queue.length = Math.max(0, queue.length - len);
    }

    /** Our player died: drop per-life state so nothing from the old life runs after respawn. */
    static onDeath() {
        TickArbiter.resetTick();
        this.tickQueue.length = 0;
        this.enemyData.nearest = null;
        this.enemyData.angle = 0;
        this.enemyData.rangedInstaThreats = 0;
        this.enemyData.all.length = 0;
        this.enemyData.nearby.length = 0;
        this.willBreakObjects.length = 0;
        this.justAttacked.length = 0;
        this.activityList.length = 0;
        this.autoPlayMoveDir = null;
        this.aimTick = -1;
        AttackManager.stopAttackAction();
        AttackManager.beginTick();
        AttackManager.autoInstaToggle = false;
        AttackManager.spikeTicker.consider = false;
        AttackManager.antiBuller.consider = false;
        AttackManager.oneTicker.tapMode = false;
        AttackManager.shameGrinder.reset();
        this.resetSafeMode();
        PlacementSystem.reset();
        GameEventTracker.prepare();
        GameEventTracker.clean();
        AutoPusher.reset();
        AutoGrinder.weaponIndex = AutoGrinder.aimDir = 0;
        CombatController.tankSpam = false;
        CombatController.reset();
        DefenseSystem.reset();
        AutoBreaker.reset();
        HatSystem.reset();
        MovementManager.reset();
    }

    private static updatePlacementAngles() {
        const allEnemies = this.enemyData.all;

        for (let i = 0, len = allEnemies.length; i < len; i++) {
            const enemy = allEnemies[i];
            PlayerPlacementManager.update(enemy);
        }
    }

    private static applyKnockbackOnState(tmpDir: number, kb: number) {
        kb += .3;

        const player = Client.player;
        player.next_state.velX += Math.cos(tmpDir) * kb;
        player.next_state.velY += Math.sin(tmpDir) * kb;
    }

    private static updatePredictedState() {
        const player = Client.player;
        if (!player) return;

        const myPositionalSpot = PlayerStateManager.placementMap.get(player.sid);
        const justAttacked = this.justAttacked;
        const nearbyEnemies = this.enemyData.nearby;

        for (let i = 0; i < nearbyEnemies.length; i++) {
            const otherPlayer = nearbyEnemies[i];
            if (!otherPlayer || Client.isFriendly(otherPlayer.sid)) continue;

            const wpnId = otherPlayer.weaponIndex;
            const wpn = items.weapons[wpnId];
            if (!wpn) continue;

            if (!CombatUtils.getCombatDistance(otherPlayer, player, wpn.range - 1)) continue;
            if (PlayerStateManager.updatesBefore(myPositionalSpot, PlayerStateManager.placementMap.get(otherPlayer.sid))) continue;

            const wpnGroup = wpnId < 9 ? 0 : 1;
            if (otherPlayer.getReload(wpnGroup) !== 1 || otherPlayer.getLastReload(wpnGroup) === 1) continue;
            this.applyKnockbackOnState(getDir(player.real_position, otherPlayer.real_position), wpn.knock ?? 0);
        }

        for (let i = 0; i < justAttacked.length; i++) {
            const otherPlayer = justAttacked[i];
            if (!otherPlayer || Client.isFriendly(otherPlayer.sid)) continue;

            const wpnId = otherPlayer.weaponIndex;
            const wpn = items.weapons[wpnId];
            if (!wpn) continue;

            if (!CombatUtils.getCombatDistance(otherPlayer, player, wpn.range - 1)) continue;
            if (PlayerStateManager.updatesBefore(PlayerStateManager.placementMap.get(otherPlayer.sid), myPositionalSpot)) continue;
            const tmpDir = getDir(player.real_position, otherPlayer.real_position);
            if (getAngleDist(otherPlayer.d2, tmpDir) > ScriptConfig.GATHER_ANGLE) continue;
            this.applyKnockbackOnState(tmpDir, wpn.knock ?? 0);
        }

        const moveDir = MovementManager.getPredictionDir();
        player.next_state.spikeDamages = 0;

        const newState = MovementPhysicsSimulator.simTick(player.next_state, moveDir);
        Player.copyStateTo(newState, player.next_state);
    }

    private static updateStates() {
        PlayerStateManager.updateState();
        TurretManager.updateReloads();
        this.updatePlacementAngles();
        this.updatePredictedState();

        ProjectileManager.update();

        const player = Client.player;
        this.brainState.isTrapped = !!player.trap;
        this.brainState.wasTrapped = player.wasTrapped;
        PotentialObjectManager.update(player.real_position.x, player.real_position.y, 0);
        PotentialObjectManager.query();
    }

    static resolveAttackState() {
        const attackState = CombatController.attackState;
        const desired = !CombatController.suppressAttackThisTick &&
            (attackState.confirm || CombatController.manualAutoGather);

        try {
            // AUTO_GATHER is a toggle. Replaying this step after confirm was
            // consumed would invert an already finalized decision.
            const owner = desired ? "attack_on" : "attack_off";
            const priority = CombatController.suppressAttackThisTick ? ArbiterPriority.SURVIVE
                : desired ? ArbiterPriority.PRESSURE : ArbiterPriority.UTILITY;
            if (!TickArbiter.take(ArbiterSlot.ATTACK, priority, owner, desired ? 1 : 0)) return;
            if (desired !== attackState.status) {
                CombatController.sendAutoGather();
                attackState.status = desired;
            }

            if (desired && attackState.confirm) {
                CombatController.commitProjectileReload();
            }
            if (ComboTelemetry.enabled) ComboTelemetry.onResolve(desired && attackState.confirm);
        } finally {
            attackState.confirm = false;
        }
    }

    private static lastActivityHtml = "";
    private static readonly lastActivities: string[] = [];

    private static updateBrainUI() {
        const previous = this.lastActivities;

        if (!Menu.getValue("showActivity")) {
            previous.length = 0;

            if (this.lastActivityHtml !== "") {
                this.lastActivityHtml = "";
                activityListDisplay.innerHTML = "";
            }

            return;
        }

        const current = this.activityList;
        const len = current.length;

        if (previous.length === len) {
            let i = 0;

            while (i < len && previous[i] === current[i]) i++;

            if (i === len) return;
        }

        let html = "";

        for (let i = 0; i < len; i++) {
            const activity = current[i];
            previous[i] = activity;
            html += `<span>${activity}</span>`;
        }

        previous.length = len;

        if (html !== this.lastActivityHtml) {
            this.lastActivityHtml = html;
            activityListDisplay.innerHTML = html;
        }
    }

    private static postTick() {
        if (Input.keys["ShiftLeft"])
            this.activityList.push("overrideOn");

        const player = Client.player;
        player.hadProjDamages = player.projDamages.length !== 0;
        player.projDamages.length = 0;
        player.justAttacked = false;

        const enemies = this.enemyData.all;
        for (let i = 0, len = enemies.length; i < len; i++) {
            const enemy = enemies[i];
            enemy.projDamages.length = 0;
            enemy.justAttacked = false;
        }

        this.updateBrainUI();
        if (this.activityList.length) this.brainState.activityList.push(...this.activityList);
        this.brainState.packets = PacketTracker.getCurrent();
        this.brainState.tick = this.tick;

        this.activityList.length = 0;
        this.justAttacked.length = 0;
        PlacementSystem.totalPlacements = 0;
    }

    private static readonly orbitTarget: Point = { x: 0, y: 0 };
    static autoPlayMoveDir: number | null = null;
    private static followToRaw: unknown;
    private static followToValue = NaN;

    private static autoPlayMovement() {
        if (Input.keys["ShiftLeft"] || !Menu.getValue("autoPlay")) {
            this.autoPlayMoveDir = null;
            return;
        }

        const rawFollow = Menu.getValue("followTo");
        if (rawFollow !== this.followToRaw) {
            this.followToValue = parseInt(rawFollow);
            this.followToRaw = rawFollow;
        }
        const followTo = this.followToValue;
        let nearest: Player | null | undefined;

        if (!isNaN(followTo)) {
            if (followTo > 0) {
                nearest = PlayerManager.players.visible.get(followTo);
            } else {
                nearest = this.enemyData.nearest;
            }
        }

        const playerPos = Client.player.real_position;

        if (nearest) {
            const enemyPos = nearest.real_position;
            const enemyAngle = nearest === this.enemyData.nearest ? this.enemyData.angle : getDir(enemyPos, playerPos);

            if (getDistSq(enemyPos, playerPos) <= 85 * 85) {
                const targetAngle = enemyAngle + Math.PI / 2;
                const orbitTarget = this.orbitTarget;
                orbitTarget.x = enemyPos.x + Math.cos(targetAngle) * 85;
                orbitTarget.y = enemyPos.y + Math.sin(targetAngle) * 85;

                this.autoPlayMoveDir = getDir(orbitTarget, playerPos);
            } else {
                this.autoPlayMoveDir = enemyAngle;
            }

            return;
        }

        this.autoPlayMoveDir = null;
    }

    static justAttacked: Player[] = [];

    static stepErrorCounts: Record<string, number> = {};

    private static runtimeHistory = new Float64Array(20);
    private static runtimeHead = 0;
    private static runtimeCount = 0;
    private static runtimeSum = 0;
    static avgBrainRuntime = 0;
    static maxBrainRuntime = 0;

    static resetSafeMode() {
        this.safeModeDisabled.clear();
        this.consecutiveStepErrors = {};
        AttackManager.resetModuleErrors();
    }

    // isolates one tick step: a throw is logged and the rest of the tick (incl. cleanup) still runs.
    // fn + thisArg instead of a closure so no function objects are allocated every tick.
    private static safe(name: string, fn: (...args: any[]) => unknown, thisArg: unknown, arg?: unknown): boolean {
        if (this.safeModeDisabled.size && this.safeModeDisabled.has(name)) return false;

        let succeeded = false;
        const t0 = TickProfiler.enabled ? performance.now() : 0;
        try {
            fn.call(thisArg, arg);
            if (this.consecutiveStepErrors[name]) this.consecutiveStepErrors[name] = 0;
            succeeded = true;
        } catch (error) {
            const count = (this.stepErrorCounts[name] ?? 0) + 1;
            this.stepErrorCounts[name] = count;
            // first error, then every 100th, so a broken step cannot flood the console
            if (count === 1 || count % 100 === 0)
                console.error(`[Falcon] tick step "${name}" threw (x${count}, tick ${this.tick}):`, error);

            this.checkSafeMode(name);
        }
        if (TickProfiler.enabled) TickProfiler.record(name, performance.now() - t0);
        return succeeded;
    }

    // safe mode: an optional step that fails every tick for SAFE_MODE_THRESHOLD ticks in a row
    // is switched off until page reload. Core steps (defense, healing, state, cleanup) never are.
    static readonly SAFE_MODE_THRESHOLD = 50;
    private static readonly OPTIONAL_STEPS = new Set([
        "autoPlayMovement",
        "AutoPusher.main",
        "AttackManager.main",
        "CombatController.main",
        "AutoPlacer.preStart",
        "PlacementSystem.main"
    ]);
    static readonly safeModeDisabled = new Set<string>();
    private static consecutiveStepErrors: Record<string, number> = {};

    private static checkSafeMode(name: string) {
        const streak = (this.consecutiveStepErrors[name] ?? 0) + 1;
        this.consecutiveStepErrors[name] = streak;

        if (streak < this.SAFE_MODE_THRESHOLD || !this.OPTIONAL_STEPS.has(name)) return;

        this.safeModeDisabled.add(name);
        const msg = `Safe mode: "${name}" failed ${streak} ticks in a row and was turned off until your next death.`;
        console.error(`[Falcon] ${msg}`);
        Menu.addChatLog(new ChatLog(msg));
    }

    static main(synthetic = false) {
        // Expire decisions even on dead, synthetic and failed updates.
        TickArbiter.resetTick();
        // Dead: modules would only waste packets (watchdog fake ticks keep coming) and carry state into the next life
        if (!Client.alive || !Client.player) {
            // Free this tick's partial reservations so the first tick after respawn starts from a full baseline.
            PacketTracker.allocate();
            return;
        }

        const startTime = performance.now();

        if (!this.safe("preTick", this.preTick, this)) {
            // A partial snapshot may contain last tick's attack or placement.
            AttackManager.stopAttackAction("preTickFailed");
            CombatController.suppressAttack();
            this.safe("PlacementSystem.flushWeaponReselect", PlacementSystem.flushWeaponReselect, PlacementSystem);
            this.safe("resolveAttackState", this.resolveAttackState, this);
            this.safe("PacketTracker.allocate", PacketTracker.allocate, PacketTracker);
            return;
        }
        this.brainState.synthetic = synthetic;
        if (!synthetic) {
            this.safe("resolveQueuedActions", this.resolveQueuedActions, this);
            this.safe("autoPlayMovement", this.autoPlayMovement, this);
        }
        this.safe("updateStates", this.updateStates, this);
        this.safe("GameEventTracker.prepare", GameEventTracker.prepare, GameEventTracker);

        // important stuff
        if (!synthetic) this.safe("AutoBreaker.preTick", AutoBreaker.preTick, AutoBreaker);
        this.safe("DefenseSystem.start", DefenseSystem.start, DefenseSystem);
        this.safe("DefenseSystem.decideSurvivalHat", DefenseSystem.decideSurvivalHat, DefenseSystem);

        if (synthetic) return this.finishSynthetic(startTime);

        // important preprocessing
        this.safe("updateObjects", this.updateObjects, this);
        this.safe("AutoPlacer.preStart", PlacementSystem.AutoPlacer.preStart, PlacementSystem.AutoPlacer, Client.player);

        // less important stuff
        this.safe("AutoPusher.main", AutoPusher.main, AutoPusher);
        if (!this.safe("AttackManager.main", AttackManager.main, AttackManager)) {
            AttackManager.stopAttackAction();
        }
        if (!this.safe("CombatController.main", CombatController.main, CombatController)) {
            AttackManager.stopAttackAction();
            CombatController.suppressAttack();
        }

        if (!CombatController.weaponSelectRequested) PacketTracker.free("WEAPON_SELECT", "ALL");

        // respond to the threats while factoring in what the other modules are trying to do
        this.safe("DefenseSystem.respond", DefenseSystem.respond, DefenseSystem);
        this.safe("CombatController.reconcileDefense", CombatController.reconcileDefense, CombatController);

        // resolve all the important modules; separate steps so a hat error cannot skip movement (Safe Walk)
        const equipped = this.safe("HatSystem.main", HatSystem.main, HatSystem);
        if (!equipped || !this.safe("CombatController.verifyEquipment", CombatController.verifyEquipment, CombatController)) {
            // No swing with unverified gear. Movement and healing still run.
            CombatController.suppressAttack();
            AttackManager.stopAttackAction("equipmentFailed");
        }
        this.safe("MovementManager.main", MovementManager.main, MovementManager);
        this.safe("DefenseSystem.resolve", DefenseSystem.resolve, DefenseSystem);
        this.safe("PlacementSystem.main", PlacementSystem.main, PlacementSystem);
        // Also release skipped plans (grinding, disabled step or exception).
        PlacementSystem.AutoPlacer.releasePlan();
        // Ensure any deferred weapon re-select after heal/placement lands before aim and attack packets.
        this.safe("PlacementSystem.flushWeaponReselect", PlacementSystem.flushWeaponReselect, PlacementSystem);

        // do final actions and clean up
        this.safe("DefenseSystem.conclude", DefenseSystem.conclude, DefenseSystem);
        this.safe("CombatController.postTick", CombatController.postTick, CombatController);
        this.safe("updateDirection", this.updateDirection, this);
        this.safe("resolveAttackState", this.resolveAttackState, this);
        this.safe("AutoBuyer.main", AutoBuyer.main, AutoBuyer);
        this.safe("postTick", this.postTick, this);

        // prep the next tick
        this.safe("PacketTracker.allocate", PacketTracker.allocate, PacketTracker);
        this.safe("GameEventTracker.clean", GameEventTracker.clean, GameEventTracker);
        const runtime = performance.now() - startTime;
        this.brainState.modBrainRuntime = runtime;
        if (TickProfiler.enabled) TickProfiler.record("tick total", runtime);
        const history = this.runtimeHistory;
        const head = this.runtimeHead;
        const expired = this.runtimeCount === history.length ? history[head] : 0;
        this.runtimeSum += runtime - expired;
        history[head] = runtime;
        this.runtimeHead = (head + 1) % history.length;
        this.runtimeCount = Math.min(this.runtimeCount + 1, history.length);

        this.avgBrainRuntime = this.runtimeSum / this.runtimeCount;
        if (runtime >= this.maxBrainRuntime) {
            this.maxBrainRuntime = runtime;
        } else if (expired >= this.maxBrainRuntime) {
            let max = 0;
            for (let i = 0; i < this.runtimeCount; i++) {
                const val = history[i];
                if (val > max) max = val;
            }
            this.maxBrainRuntime = max;
        }
    }

    private static finishSynthetic(startTime: number) {
        // A watchdog update has no new positions. Never start a swing or run placement plans.
        AttackManager.stopAttackAction();
        CombatController.suppressAttack();
        this.safe("DefenseSystem.respond", DefenseSystem.respond, DefenseSystem);
        this.safe("HatSystem.survivalOnly", HatSystem.survivalOnly, HatSystem);
        this.safe("DefenseSystem.resolve", DefenseSystem.resolve, DefenseSystem);
        this.safe("PlacementSystem.flushWeaponReselect", PlacementSystem.flushWeaponReselect, PlacementSystem);
        this.safe("DefenseSystem.conclude", DefenseSystem.conclude, DefenseSystem);
        this.safe("resolveAttackState", this.resolveAttackState, this);
        this.safe("postTick", this.postTick, this);
        this.safe("PacketTracker.allocate", PacketTracker.allocate, PacketTracker);
        this.safe("GameEventTracker.clean", GameEventTracker.clean, GameEventTracker);
        this.brainState.modBrainRuntime = performance.now() - startTime;
    }
}
