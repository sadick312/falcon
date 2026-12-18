import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import CombatController from "@core/mod/combat/core/CombatController";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import PingTracker from "@core/mod/utils/PingTracker";
import ModManager from "@core/ModManager";
import ComboTelemetry from "@core/utils/ComboTelemetry";
import PacketTracker from "@core/utils/PacketTracker";
import TickArbiter, { ArbiterPriority, ArbiterSlot } from "@core/utils/TickArbiter";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";

// Constant Monkey Tail by default (faster + fewer packets); set FALCON_ADAPTIVE_ACCESSORIES=1 for A/B alternation.
declare const __FALCON_ADAPTIVE_ACCESSORIES__: boolean;
const ADAPTIVE_ACCESSORIES = typeof __FALCON_ADAPTIVE_ACCESSORIES__ !== "undefined" && __FALCON_ADAPTIVE_ACCESSORIES__;

export default class HatSystem {
    static needTick = 0;
    static sentHatPacket = false;
    /** This tick's player hit wants a combat wing, but Monkey Tail (hits at 20%) is still worn. */
    static monkeyBlocksHit = false;
    /** OneTicker: put the hit wing on this tick (Turret tick or the tick before), so the Bull tick needs only its hat. */
    static prepWing = false;
    /** Ticks the hit wing is held after a pre-wing while the enemy stays close (no Monkey Tail thrash). */
    static PREP_WING_GRACE = 2;
    private static prepWingUntil = -1;
    private static bullTickPlanned = false;
    private static bullTickCommitted = -1;
    private static bullCreditTick = -1;

    static resetBullCredit() {
        this.bullCreditTick = -1;
        this.needTick = 0;
    }
    private static stopMoveDuration = 0;
    private static readonly CLOWN_PROBE_TICKS = 9; // ~1 s
    private static lastClownProbeTick = -Infinity;

    static beginTick() {
        const player = Client.player;
        if (player) {
            this.settle(0, player.skinIndex);
            this.settle(1, player.tailIndex);
        }
        this.sentHatPacket = false;
        this.monkeyBlocksHit = false;
        const enemy = ModManager.enemyData.nearest;
        this.prepWing = !!player && !!enemy && ModManager.tick <= this.prepWingUntil &&
            getDistSq(player.real_position, enemy.real_position) <= this.CLOSE_DISTANCE_SQ;
        this.bullTickPlanned = false;
        if (player && player.shameCount <= 0) {
            this.resetBullCredit();
        }
    }

    /** Death: forget bull-tick timing and unconfirmed equips from the old life. */
    static reset() {
        this.sentHatPacket = false;
        this.prepWing = false;
        this.prepWingUntil = -1;
        this.resetBullCredit();
        this.bullTickPlanned = false;
        this.bullTickCommitted = -1;
        this.stopMoveDuration = 0;
        this.lastClownProbeTick = -Infinity; // probe right away if we respawn wearing hat 45
        this.pendingId[0] = -1;
        this.pendingId[1] = -1;
        this.pendingTick[0] = -Infinity;
        this.pendingTick[1] = -Infinity;
        this.earliestEcho[0] = -Infinity;
        this.earliestEcho[1] = -Infinity;
        this.echoDeadline.fill(-Infinity);
    }

    /**
     * Hat the defense wants this tick, only if we can actually wear it.
     * DefenseSystem asks for Soldier without checking ownership or the Hat Switching toggle;
     * an unwearable request must not block attacks or Bull/EMP.
     */
    static forcedDefenseHat(): STORE_HAT_ID {
        const id = DefenseSystem.skinIndex;
        if (id === STORE_HAT_MAP.IGNORE || !Menu.getValue("defensiveHatSwitching") || !Client.player.skins[id])
            return STORE_HAT_MAP.IGNORE;
        return id;
    }

    static canUseHat(id: number) {
        const forced = this.forcedDefenseHat();
        return forced === STORE_HAT_MAP.IGNORE || forced === id;
    }

    static canTick(execute = true) {
        const player = Client.player;
        if (player.shameCount <= 0) return false;

        const damageWithBull = DefenseSystem.state.totalDamage + (DefenseSystem.bullDamageIncluded ? 0 : 5);

        if (damageWithBull >= 100 || damageWithBull >= player.health || player.health <= 25)
            return false;

        if (!player.skins[STORE_HAT_MAP.BULL_HELMET] || player.clowned || player.trap)
            return false;

        const tickOffset = (ModManager.serverTick - player.bullTick) % 9;
        const eligible = tickOffset === 0 || this.needTick > 1;

        if (eligible && execute) {
            this.bullTickPlanned = true;
        }

        return eligible;
    }

    private static commitBullTick() {
        if (!this.bullTickPlanned) return;
        const tick = ModManager.tick;
        if (this.bullTickCommitted === tick) return;
        if (this.wornHat() !== STORE_HAT_MAP.BULL_HELMET) return;

        const player = Client.player;
        const serverTick = ModManager.serverTick;
        if ((serverTick - player.bullTick) % 9 === 0) {
            if (this.pendingId[0] === STORE_HAT_MAP.BULL_HELMET) {
                // Keep the damage estimate conservative, but wait for the server to credit the cycle.
                this.bullCreditTick = serverTick;
            } else {
                player.bullTick = serverTick + 1;
                this.needTick++;
            }
        }

        const wasIncluded = DefenseSystem.bullDamageIncluded;
        DefenseSystem.includeBullDamage();
        if (!wasIncluded) {
            const brain = ModManager.brainState;
            brain.totalDamage = DefenseSystem.state.totalDamage;
            brain.sources.push("bTick");
        }
        this.bullTickCommitted = tick;
    }

    private static readonly DAGGER_RANGE_SQ = Math.pow((items.weapons[WEAPON_ID_MAP.DAGGERS].range + 63) * 1.3, 2);

    private static isDaggerInRange(enemy: Player, distSq: number) {
        const player = Client.player;
        const rangeSq = this.DAGGER_RANGE_SQ;
        if (distSq <= rangeSq) return true;

        const nextDistSq = getDistSq(player.next_position, enemy.next_position);
        return nextDistSq < distSq && nextDistSq <= rangeSq;
    }

    private static canDaggerEscape(enemy: Player) {
        const trap = enemy.trap;
        if (!trap) return true;

        const weaponData = enemy.weaponData;
        const primary = weaponData.primary;
        const secondary = weaponData.secondary;

        if (enemy.getReload(0) === 1 && BreakerUtils.hitsUntilBreak(enemy, primary, trap.health) === 1) return true;

        return secondary === WEAPON_ID_MAP.GREAT_HAMMER &&
            enemy.getReload(1) === 1 &&
            BreakerUtils.hitsUntilBreak(enemy, secondary, trap.health) === 1;
    }

    private static shouldUseDaggerSoldier(enemy: Player, distSq: number) {
        if (Client.player.trap) return true;
        return this.isDaggerInRange(enemy, distSq) && this.canDaggerEscape(enemy);
    }

    private static shouldUsePolearmSoldier(enemy: Player) {
        const player = Client.player;
        const state = DefenseSystem.state;

        if (player.trap || DefenseSystem.canPlaceOnMe || state.spikeThreats > 0) return true;
        if (player.turretThreats > 0 || ModManager.enemyData.rangedInstaThreats > 0) return true;

        for (let i = 0, len = state.sources.length; i < len; i++) {
            if (state.sources[i] !== "primaryDamage") return true;
        }

        if (ModManager.enemyData.nearby.length > 1) return true;
        const reload = enemy.getReload(0);
        return reload + ScriptConfig.SERVER_UPDATE_SPEED / enemy.getReloadSpeed(WEAPON_ID_MAP.POLEARM) >= 1;
    }

    private static readonly DEFENSIVE_GEAR_DIST_SQ = 200 * 200;
    private static readonly POLEARM_THREAT_RANGE_SQ = (items.weapons[WEAPON_ID_MAP.POLEARM].range + 80) ** 2;

    private static shouldUseDefensiveGear(enemy: Player, distSq: number) {
        const primaryId = enemy.weaponData.primary;

        if (primaryId === WEAPON_ID_MAP.DAGGERS) {
            return this.shouldUseDaggerSoldier(enemy, distSq);
        }

        if (primaryId === WEAPON_ID_MAP.POLEARM) {
            if (distSq > this.POLEARM_THREAT_RANGE_SQ) return false;
            return this.shouldUsePolearmSoldier(enemy);
        }

        if (distSq > this.DEFENSIVE_GEAR_DIST_SQ) return false;
        return true;
    }

    private static readonly RIVER_TOP = ScriptConfig.MAP_SIZE / 2 - 362;
    private static readonly RIVER_BOTTOM = ScriptConfig.MAP_SIZE / 2 + 362;

    private static fetchBestHat(plannedAccId: STORE_ACCESSORY_ID, forcedHat: STORE_HAT_ID, enemyDistSq: number, allowDefensiveHats: boolean): STORE_HAT_ID {
        const player = Client.player;
        const activityList = ModManager.activityList;
        const isMoving = typeof MovementManager.getMoveDir(true) === "number";
        if (isMoving)
            this.stopMoveDuration = 0;

        if (forcedHat !== STORE_HAT_MAP.IGNORE) {
            activityList.push(forcedHat === STORE_HAT_MAP.SOLDIER_HELMET ? "forceSoldier" : "forceEMP");
            return forcedHat;
        }

        const currentKillAction = AttackManager.currentAttackAction;
        if (currentKillAction) {
            const id = currentKillAction.skinData[0];
            const isAccessory = currentKillAction.skinData[1];
            if (!isAccessory && (id === 0 || player.skins[id])) return id as STORE_HAT_ID;
        }

        const tapModeHat = AttackManager.oneTicker.tapMode ? AttackManager.oneTicker.getMoveHat() : STORE_HAT_MAP.IGNORE;
        if (tapModeHat !== STORE_HAT_MAP.IGNORE) {
            return tapModeHat;
        }

        const nearestEnemy = ModManager.enemyData.nearest;
        const rangedInstaThreats = ModManager.enemyData.rangedInstaThreats;
        const hasSoldier = !!player.skins[STORE_HAT_MAP.SOLDIER_HELMET];
        const canUseSpikeGear =
            allowDefensiveHats &&
            AttackManager.antiBuller.consider &&
            !DefenseSystem.canPlaceOnMe &&
            DefenseSystem.state.spikeThreats === 0 &&
            player.skins[STORE_HAT_MAP.SPIKE_GEAR] &&
            (plannedAccId === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS || (plannedAccId === STORE_ACCESSORY_MAP.IGNORE && this.wornTail() === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS));

        const combatHat = CombatController.skinIndex;
        if (combatHat !== STORE_HAT_MAP.IGNORE) {
            const ownsCombatHat = combatHat === 0 || !!player.skins[combatHat];
            if (allowDefensiveHats && (!ownsCombatHat || combatHat !== STORE_HAT_MAP.TANK_GEAR)) {
                if (hasSoldier && (CombatController.mustBeSoldier || DefenseSystem.state.spikeThreats > 0))
                    return STORE_HAT_MAP.SOLDIER_HELMET;

                if (player.skins[STORE_HAT_MAP.EMP_HELMET]) {
                    if (player.turretThreats > 0 || (!AutoBreaker.allSpikesBuffer.length && rangedInstaThreats > 0))
                        return STORE_HAT_MAP.EMP_HELMET;
                }

                if (
                    hasSoldier &&
                    combatHat === STORE_HAT_MAP.SOLDIER_HELMET &&
                    (CombatController.currentMode === "object breaking" || CombatController.currentMode === "pit object breaking")
                ) {
                    return STORE_HAT_MAP.SOLDIER_HELMET;
                }

                if (this.canTick()) {
                    activityList.push("bullTick");
                    return STORE_HAT_MAP.BULL_HELMET;
                }

                if (canUseSpikeGear && !AutoBreaker.allSpikesBuffer.length && CombatController.currentMode !== "autobreakspike")
                    return STORE_HAT_MAP.SPIKE_GEAR;
            }

            if (ownsCombatHat) return combatHat;
        }

        if (allowDefensiveHats && rangedInstaThreats > 0 && !isMoving && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return STORE_HAT_MAP.EMP_HELMET;

        if (this.canTick()) {
            activityList.push("bullTick");
            return STORE_HAT_MAP.BULL_HELMET;
        }

        if (allowDefensiveHats && player.turretThreats > 0 && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return STORE_HAT_MAP.EMP_HELMET;

        if (canUseSpikeGear) return STORE_HAT_MAP.SPIKE_GEAR;

        if (allowDefensiveHats && hasSoldier && nearestEnemy && this.shouldUseDefensiveGear(nearestEnemy, enemyDistSq)) {
            return STORE_HAT_MAP.SOLDIER_HELMET;
        }

        // Stuck in a trap: movement hats (Flipper/Winter/Booster) do nothing; stay in Soldier between break hits.
        if (player.trap) {
            return allowDefensiveHats && hasSoldier ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.IGNORE;
        }

        if (player.real_position.y >= this.RIVER_TOP && player.real_position.y <= this.RIVER_BOTTOM && player.skins[STORE_HAT_MAP.FLIPPER_HAT]) {
            return STORE_HAT_MAP.FLIPPER_HAT;
        }

        if (player.real_position.y <= ScriptConfig.SNOW_BIOME_TOP && player.skins[STORE_HAT_MAP.WINTER_CAP]) {
            return STORE_HAT_MAP.WINTER_CAP;
        }

        if (isMoving && player.skins[STORE_HAT_MAP.BOOSTER_HAT]) {
            return STORE_HAT_MAP.BOOSTER_HAT;
        }

        this.stopMoveDuration++;
        if (this.stopMoveDuration < 2)
            return STORE_HAT_MAP.IGNORE;

        return allowDefensiveHats && hasSoldier ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.IGNORE;
    }

    private static readonly CLOSE_DISTANCE_SQ = 350 * 350;
    private static readonly SUPER_CLOSE_DISTANCE_SQ = 200 * 200;

    private static readonly BLOOD_WINGS_SHAME = 4;

    private static bestCombatWing(player: Player, hasShadowWings: boolean): STORE_ACCESSORY_ID {
        if (hasShadowWings) return STORE_ACCESSORY_MAP.SHADOW_WINGS;
        if (player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS]) return STORE_ACCESSORY_MAP.BLOOD_WINGS;
        return STORE_ACCESSORY_MAP.NO_ACCESSORY;
    }

    // An optional speed switch must never claim the reserved slot ahead of a hat.
    private static fetchBestAccessory(enemyDistSq: number, isBreakingMode: boolean): STORE_ACCESSORY_ID | "alternate" {
        const currentKillAction = AttackManager.currentAttackAction;
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        const primaryId = player.weapons[0];
        const hasShadowWings = !!player.tails[STORE_ACCESSORY_MAP.SHADOW_WINGS];
        const hasHitAction = !!currentKillAction && !currentKillAction.noAttack;
        const mode = CombatController.currentMode;
        const speedNearEnemy = !!Menu.getValue("speedNearEnemy");
        const adaptive = ADAPTIVE_ACCESSORIES && speedNearEnemy;
        // A real hit never rides Monkey Tail: it swaps to a combat wing this tick, even trapped or breaking
        const isBreaking = !hasHitAction && (!!player.trap || isBreakingMode);
        // Speed Near Enemy: a bullspam reload tick near an enemy is not a hit, so it keeps Monkey Tail (+35%)
        // until the swing tick (main() leaves Monkey before the hat). Daggers reload too fast to pay 2 packets per hit.
        const isBullReloadNearEnemy = speedNearEnemy && mode === "bullspam" && !hasHitAction &&
            !CombatController.attackState.confirm && primaryId !== WEAPON_ID_MAP.DAGGERS &&
            !!nearestEnemy && enemyDistSq <= this.CLOSE_DISTANCE_SQ;
        const isAttacking = hasHitAction || (mode !== "none" && !isBreaking && !isBullReloadNearEnemy);
        if (!adaptive) {
            if (currentKillAction?.skinData[1]) return currentKillAction.skinData[0] as STORE_ACCESSORY_ID;
            if (hasShadowWings && currentKillAction?.tickMode) return STORE_ACCESSORY_MAP.SHADOW_WINGS;
            const isBullMelee =
                (mode === "bullspam" && primaryId !== WEAPON_ID_MAP.DAGGERS && !isBullReloadNearEnemy) ||
                (hasHitAction && currentKillAction.skinData[0] === STORE_HAT_MAP.BULL_HELMET);
            if (isBullMelee) return this.bestCombatWing(player, hasShadowWings);
        }

        const isCloseFighter = !!nearestEnemy &&
            enemyDistSq <= this.CLOSE_DISTANCE_SQ &&
            CombatUtils.isAttackPrimary(primaryId);
        const antiBull = (isCloseFighter || (isBreaking && player.trap)) &&
            enemyDistSq <= this.SUPER_CLOSE_DISTANCE_SQ &&
            player.tails[STORE_ACCESSORY_MAP.CORRUPT_X_WINGS] && Menu.getValue("antiBull");
        if (isCloseFighter && antiBull) {

            const enemyPrimaryId = nearestEnemy.weaponData.primary;
            const isAntiBullable = CombatUtils.isAntiBullablePrimary(enemyPrimaryId) ||
                (enemyPrimaryId === WEAPON_ID_MAP.DAGGERS && primaryId === WEAPON_ID_MAP.POLEARM && player.weaponData.primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND);

            if (isAntiBullable) return STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;
        }

        const hasMonkeyTail = !!player.tails[STORE_ACCESSORY_MAP.MONKEY_TAIL];
        // Trapped: close enemy with antiBull uses Corrupt X Wings; trap escape tick uses Monkey Tail;
        // otherwise stay on combat wing (no wasted packets alternating while unable to move).
        if (isBreaking && player.trap) {
            if (nearestEnemy && antiBull) {
                return STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;
            }
            if (player.trap.willBreak && hasMonkeyTail && speedNearEnemy) {
                ModManager.activityList.push("trapEscapeSpeed");
                return STORE_ACCESSORY_MAP.MONKEY_TAIL;
            }
        }

        // Breaking outside a trap (tankSpam / object breaking): Monkey Tail has no building damage penalty,
        // so keeping Monkey Tail gives full break damage + max (+35%) movement speed with zero extra switches.
        if (isBreaking && !player.trap && hasMonkeyTail) {
            ModManager.activityList.push("breakerMonkeyTail");
            return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        }

        const hasBloodWings = !!player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS];
        if (isBreaking && hasMonkeyTail && !hasShadowWings && !hasBloodWings) {
            ModManager.activityList.push("breakerMonkeyTail");
            return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        }

        // Holding a mode through reload is not a hit.
        const hit = adaptive ? hasHitAction || (!isBreaking && CombatController.attackState.confirm) : isAttacking;
        if (isBreaking || hit) {
            // Anti shame grind: eating right after a hit raises shame (7 = clown). With high shame,
            // Blood Wings (heal 20% of damage dealt) let us heal by hitting instead of eating.
            if (
                hit &&
                nearestEnemy &&
                hasBloodWings &&
                player.shameCount >= this.BLOOD_WINGS_SHAME &&
                enemyDistSq <= this.CLOSE_DISTANCE_SQ &&
                Menu.getValue("bloodWingsOptimizations")
            ) {
                ModManager.activityList.push("bloodWings");
                return STORE_ACCESSORY_MAP.BLOOD_WINGS;
            }
            return this.bestCombatWing(player, hasShadowWings);
        }

        // Adaptive A/B mode only: alternate Monkey Tail / Shadow Wings while moving near an enemy.
        if (adaptive && hasMonkeyTail && hasShadowWings && enemyDistSq <= this.CLOSE_DISTANCE_SQ && typeof MovementManager.getMoveDir(true) === "number") {
            ModManager.activityList.push("speedNearEnemy");
            return "alternate";
        }

        // Speed Near Enemy off: old behavior, Shadow Wings whenever a close enemy is in fight range
        if (isCloseFighter && hasShadowWings && !speedNearEnemy) return STORE_ACCESSORY_MAP.SHADOW_WINGS;

        // Not attacking: Monkey Tail for speed (+35%; Shadow Wings only give +10%)
        if (hasMonkeyTail) {
            if (isCloseFighter) ModManager.activityList.push("speedNearEnemy");
            return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        }
        if (hasShadowWings) return STORE_ACCESSORY_MAP.SHADOW_WINGS;
        return STORE_ACCESSORY_MAP.IGNORE;
    }

    // Equips we sent that the server has not echoed back yet, per slot [hat, accessory].
    // The echo takes one RTT: 2 ticks once ping > ~111 ms. Reading only the server value meant every
    // swap was sent twice and a fast swap back (Bull -> Soldier -> Bull) was misread as already echoed.
    private static readonly echoDeadline = [-Infinity, -Infinity];
    private static readonly pendingId = [-1, -1];
    private static readonly pendingTick = [-Infinity, -Infinity];
    private static readonly earliestEcho = [-Infinity, -Infinity];

    private static settle(slot: number, serverId: number) {
        const pending = this.pendingId[slot];
        if (pending === -1) return;
        const tick = ModManager.serverTick;
        // A rapid swap back can match a stale update before its own echo.
        if (serverId === pending ? tick < this.earliestEcho[slot] : tick <= this.echoDeadline[slot]) return;
        if (slot === 0 && this.bullCreditTick >= 0) {
            if (serverId === STORE_HAT_MAP.BULL_HELMET && tick <= this.echoDeadline[slot]) {
                Client.player.bullTick = this.bullCreditTick + 1;
                this.needTick++;
            }
            this.bullCreditTick = -1;
        }
        this.pendingId[slot] = -1;
        if (ComboTelemetry.enabled) ComboTelemetry.onEcho(slot === 1, serverId);
    }

    private static wornId(isAccessory: boolean) {
        const pending = this.pendingId[isAccessory ? 1 : 0];
        if (pending !== -1) return pending;
        return isAccessory ? Client.player.tailIndex : Client.player.skinIndex;
    }

    /** Accessory the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornTail() {
        return this.wornId(true);
    }

    /** Hat the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornHat() {
        return this.wornId(false);
    }

    static storeEquip(id: number, isAccessory: boolean, allowExtraPacket = false) {
        const slot = isAccessory ? 1 : 0;
        if (this.pendingTick[slot] === ModManager.tick) return;
        const player = Client.player;
        const pool = isAccessory ? player.tails : player.skins;
        if ((id !== 0 && !pool[id]) || this.wornId(isAccessory) === id) return;

        if (this.sentHatPacket && (!allowExtraPacket || PacketTracker.request("HAT_SWITCH", 1) < 1)) return;

        // Eligibility and packet budget are checked first. A rejected request
        // must not consume the sole equipment packet or start an echo timer.
        const survival = !isAccessory && id === this.forcedDefenseHat();
        const escape = !!player.trap && !AttackManager.currentAttackAction;
        const priority = survival ? ArbiterPriority.SURVIVE
            : escape ? ArbiterPriority.ESCAPE
            : AttackManager.currentAttackAction ? ArbiterPriority.KILL
            : ArbiterPriority.PRESSURE;
        const owner = survival ? "defense" : escape ? "escape"
            : AttackManager.currentAttackAction ? "combat" : isAccessory ? "acc" : "hat";
        if (!TickArbiter.take(isAccessory ? ArbiterSlot.ACCESSORY : ArbiterSlot.HAT, priority, owner, id)) return;
        this.sentHatPacket = true;
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.STORE, false, id, isAccessory);
        if (ComboTelemetry.enabled) ComboTelemetry.onEquip(id, isAccessory);
        // A later ping sample must not shorten a swap-back's echo window.
        const tick = ModManager.tick;
        const arrival = ModManager.serverTick + Math.ceil(PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED);
        const hadPending = this.pendingId[slot] !== -1;
        this.earliestEcho[slot] = hadPending ? Math.max(this.earliestEcho[slot], arrival) : -Infinity;
        this.echoDeadline[slot] = hadPending ? Math.max(this.echoDeadline[slot], arrival + 1) : arrival + 1;
        if (!isAccessory) this.bullCreditTick = -1;
        this.pendingId[slot] = id;
        this.pendingTick[slot] = tick;
        if (isAccessory) ModManager.brainState.accUsed = id;
        else ModManager.brainState.hatUsed = id;
    }

    /**
     * A two-step combo whose second step hits (OneTicker): asks for the hit wing this tick, so the hit tick
     * needs only its hat. False when leaving Monkey Tail cannot ride along with this tick's hat (no spare
     * equip packet): the wing goes on alone now and the combo should start next tick.
     */
    static prepareHitWing() {
        if (!this.preHitWing()) return true;
        return PacketTracker.request("HAT_SWITCH", 1) >= 1;
    }

    /** Hit wing on this tick, held PREP_WING_GRACE more ticks. False when no packet is needed (wing already on). */
    static preHitWing() {
        const tails = Client.player.tails;
        if (!tails[STORE_ACCESSORY_MAP.SHADOW_WINGS] && !tails[STORE_ACCESSORY_MAP.BLOOD_WINGS]) return false;
        this.prepWing = true;
        this.prepWingUntil = ModManager.tick + this.PREP_WING_GRACE;
        return this.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL;
    }

    static storeBuy(id: number, isAccessory: boolean) {
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.STORE, true, id, isAccessory);
    }

    static survivalOnly() {
        if (!Client.player.visible || Client.player.clowned) return;
        const forced = this.forcedDefenseHat();
        if (forced !== STORE_HAT_MAP.IGNORE) this.storeEquip(forced, false);
    }

    static main() {
        // Dead (we left the update list): equips are pointless and only burn packets
        const player = Client.player;
        if (!player.visible) return;

        // Server locks hat to Clown Hat (45) while clowned, so hat packets are mostly wasted (accessories still switch).
        // But hat 45 can outlive the clown (seen right after respawn): `clowned` comes only from hat 45, and with no hat
        // ever sent we stayed "clowned" all life (no hats, no AutoHealer). Probe once a second: a real clown ignores
        // the equip, an expired one takes it and clears `clowned`.
        // Leaving Monkey Tail (hits at 20%) takes the tick's equip slot before the hat, so a hit this tick
        // always lands at 100%; the hat then needs an extra packet from the budget.
        const enemy = ModManager.enemyData.nearest;
        const enemyDistSq = enemy ? getDistSq(player.real_position, enemy.real_position) : Infinity;
        const currentAction = AttackManager.currentAttackAction;
        const mode = CombatController.currentMode;
        const isBreakingMode = (mode === "autobreak" || mode === "autobreakspike" || mode === "object breaking" || mode === "pit object breaking" || mode === "tankspam");
        const allowDefensiveHats = !!Menu.getValue("defensiveHatSwitching");
        const choice = this.fetchBestAccessory(enemyDistSq, isBreakingMode);
        let accId = choice === "alternate" ? STORE_ACCESSORY_MAP.IGNORE : choice;
        // Only replaces "no wing" or Monkey Tail; a defense/anti-bull wing choice stays.
        if (this.prepWing && (accId === STORE_ACCESSORY_MAP.IGNORE || accId === STORE_ACCESSORY_MAP.MONKEY_TAIL)) {
            const wing = this.bestCombatWing(player, !!player.tails[STORE_ACCESSORY_MAP.SHADOW_WINGS]);
            if (wing !== STORE_ACCESSORY_MAP.NO_ACCESSORY) accId = wing;
        }
        const isPlayerHit = (!!currentAction && !currentAction.noAttack) ||
            (CombatController.attackState.confirm && !isBreakingMode && !player.trap);
        const forcedHat = this.forcedDefenseHat();
        // Only leave Monkey Tail BEFORE the hat on a real player hit (never ahead of a lethal defense hat).
        // Otherwise equip the hat first so hats and wings never race or drop each other in combat.
        const leaveMonkey =
            forcedHat === STORE_HAT_MAP.IGNORE &&
            isPlayerHit &&
            accId !== STORE_ACCESSORY_MAP.IGNORE &&
            accId !== STORE_ACCESSORY_MAP.MONKEY_TAIL &&
            this.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL;
        const clowned = player.clowned;
        const probeClown = clowned && ModManager.tick - this.lastClownProbeTick >= this.CLOWN_PROBE_TICKS;
        if (!clowned) this.lastClownProbeTick = -Infinity;
        const attackHat = currentAction && !currentAction.skinData[1] ? currentAction.skinData[0] : STORE_HAT_MAP.IGNORE;
        // A real request can itself clear a stale clown lock. Never substitute a probe for it.
        const needsHat = forcedHat !== STORE_HAT_MAP.IGNORE || attackHat !== STORE_HAT_MAP.IGNORE;
        let hatId = clowned && !probeClown && !needsHat ? STORE_HAT_MAP.IGNORE :
            this.fetchBestHat(accId, forcedHat, enemyDistSq, allowDefensiveHats);
        // Defense.respond can discover a lethal threat after the break was planned.
        // Recheck before committing the hat. Never replace a forced defensive hat.
        // TrapBreaker judges Tank Gear on its own risk (AutoBreaker.breakerTankRisk); other breakers keep DefenseSystem's.
        const trapBreaking = mode === "autobreak" || mode === "autobreakspike";
        if (hatId === STORE_HAT_MAP.TANK_GEAR && isBreakingMode && forcedHat === STORE_HAT_MAP.IGNORE &&
            !(trapBreaking ? AutoBreaker.isTankSafeNow() : DefenseSystem.isTankSafe())) {
            // Cancel the automatic request even when defensive switching is off.
            // In that case keep the user's current hat instead of forcing Soldier.
            hatId = allowDefensiveHats && player.skins[STORE_HAT_MAP.SOLDIER_HELMET]
                ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.IGNORE;
            const plan = ModManager.brainState.breakerInternal;
            if (plan && plan.targetSid >= 0) {
                plan.reason = "lateTankVeto";
                plan.tankSafe = false;
                plan.tankRisk = DefenseSystem.tankRisk();
                plan.estBreakTicks = -1;
            }
            ModManager.activityList.push("lateTankVeto");
        }
        // The combat proposal has now been reconciled with ownership,
        // forced defense, combo requirements and late Tank safety. Only
        // the validated selection can acquire the physical output slot.
        if (CombatController.skinIndex !== STORE_HAT_MAP.IGNORE) TickArbiter.discard(ArbiterSlot.HAT);
        // A fresh spawn may own no hats. Unequip is still a valid recovery probe.
        if (probeClown && !needsHat && hatId === STORE_HAT_MAP.IGNORE) hatId = 0;
        // Finish planning both slots before sending either packet.
        if (leaveMonkey) this.storeEquip(accId, true);
        if (hatId !== STORE_HAT_MAP.IGNORE) {
            this.storeEquip(hatId, false, leaveMonkey);
            if (probeClown && this.pendingTick[0] === ModManager.tick) this.lastClownProbeTick = ModManager.tick;
        }
        this.commitBullTick();

        if (leaveMonkey) return;
        if (ADAPTIVE_ACCESSORIES && choice === "alternate" && !this.prepWing) {
            const desired = (ModManager.tick & 1) === 0 ? STORE_ACCESSORY_MAP.MONKEY_TAIL : STORE_ACCESSORY_MAP.SHADOW_WINGS;
            // Even with the reserved equip unused, insist on spare capacity for optional traffic.
            // storeEquip checks the same budget itself if a required hat already used the slot.
            if (this.wornTail() !== desired && (this.sentHatPacket || PacketTracker.request("HAT_SWITCH", 1) > 0)) {
                this.storeEquip(desired, true, true);
            }
            return;
        }
        const urgentWingSwap =
            isPlayerHit ||
            this.prepWing ||
            accId === STORE_ACCESSORY_MAP.BLOOD_WINGS ||
            accId === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS ||
            (!!Client.player.trap?.willBreak && accId === STORE_ACCESSORY_MAP.MONKEY_TAIL);
        if (this.sentHatPacket && !urgentWingSwap) return;
        if (accId !== STORE_ACCESSORY_MAP.IGNORE) this.storeEquip(accId, true, urgentWingSwap);
        // A defense hat can take the tick's equip and leave no budget for the wing: the hit must wait.
        this.monkeyBlocksHit = isPlayerHit &&
            accId !== STORE_ACCESSORY_MAP.IGNORE &&
            accId !== STORE_ACCESSORY_MAP.MONKEY_TAIL &&
            this.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL;
    }
}
