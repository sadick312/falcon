import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PingTracker from "@core/mod/utils/PingTracker";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";

export default class HatSystem {
    static needTick = 0;
    static sentHatPacket = false;
    private static stopMoveDuration = 0;
    private static readonly CLOWN_PROBE_TICKS = 9; // ~1 s
    private static lastClownProbeTick = -Infinity;

    /** Death: forget bull-tick timing and unconfirmed equips from the old life. */
    static reset() {
        this.needTick = 0;
        this.stopMoveDuration = 0;
        this.lastClownProbeTick = -Infinity; // probe right away if we respawn wearing hat 45
        this.pendingId[0] = -1;
        this.pendingId[1] = -1;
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

    static allowHatSwitch() {
        return this.forcedDefenseHat() === STORE_HAT_MAP.IGNORE;
    }

    static canTick(execute = true) {
        const player = Client.player;
        if (player.shameCount <= 0) {
            this.needTick = 0;
            return false;
        }

        const tickOffset = (ModManager.tick - player.bullTick) % 9;

        if (DefenseSystem.state.totalDamage + 5 >= 100)
            return false; // don't bTick when we can get sync'd by 100+ dmg

        if (!player.skins[STORE_HAT_MAP.BULL_HELMET] || player.clowned)
            return false;

        if (tickOffset === 0 && execute) {
            Client.player.bullTick = ModManager.tick + 1;
            this.needTick++;
        }

        return tickOffset === 0 || this.needTick > 1;
    }

    private static readonly DAGGER_RANGE_SQ = Math.pow((items.weapons[WEAPON_ID_MAP.DAGGERS].range + 63) * 1.3, 2);

    private static isDaggerInRange(enemy: Player) {
        const player = Client.player;
        const rangeSq = this.DAGGER_RANGE_SQ;
        const distSq = getDistSq(player.real_position, enemy.real_position);
        if (distSq <= rangeSq) return true;

        const nextDistSq = getDistSq(player.next_position, enemy.next_position);
        return nextDistSq < distSq && nextDistSq <= rangeSq;
    }

    private static weaponDataArrayBuffer: [0 | 1, number][] = [[0, 0], [1, 15]];

    private static canDaggerEscape(enemy: Player) {
        const trap = enemy.trap;
        if (!trap) return true;

        const weaponData = enemy.weaponData;
        const breakWeapons = this.weaponDataArrayBuffer;
        let checkLength = 1;

        breakWeapons[0][1] = weaponData.primary;
        breakWeapons[1][1] = weaponData.secondary;

        if (weaponData.secondary === WEAPON_ID_MAP.GREAT_HAMMER) {
            checkLength++;
        }

        for (let i = 0; i < checkLength; i++) {
            const group = breakWeapons[i][0];
            const weaponId = breakWeapons[i][1];
            const hitsUntilBreak = BreakerUtils.hitsUntilBreak(enemy, weaponId, trap.health);
            if (hitsUntilBreak !== 1) continue;

            const reload = enemy.getReload(group);
            if (reload === 1) return true;
        }

        return false;
    }

    private static shouldUseDaggerSoldier(enemy: Player) {
        if (Client.player.trap) return true;
        if (!this.canDaggerEscape(enemy)) return false;
        return this.isDaggerInRange(enemy);
    }

    private static readonly POLEARM_TICK_RELOAD = ScriptConfig.SERVER_UPDATE_SPEED / items.weapons[WEAPON_ID_MAP.POLEARM].speed;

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
        return reload + this.POLEARM_TICK_RELOAD >= 1;
    }

    private static readonly DEFENSIVE_GEAR_DIST_SQ = 200 * 200;

    private static shouldUseDefensiveGear(enemy: Player) {
        const primaryId = enemy.weaponData.primary;

        if (primaryId === WEAPON_ID_MAP.DAGGERS) {
            return this.shouldUseDaggerSoldier(enemy);
        }

        if (getDistSq(Client.player.real_position, enemy.real_position) > this.DEFENSIVE_GEAR_DIST_SQ) return false;
        if (primaryId === WEAPON_ID_MAP.POLEARM) return this.shouldUsePolearmSoldier(enemy);
        return true;
    }

    private static readonly RIVER_TOP = 6850;
    private static readonly RIVER_BOTTOM = 7550;

    private static fetchBestHat(): STORE_HAT_ID {
        const player = Client.player;
        const currentKillAction = AttackManager.currentAttackAction;
        const activityList = ModManager.activityList;
        const nearestEnemy = ModManager.enemyData.nearest;
        const rangedInstaThreats = ModManager.enemyData.rangedInstaThreats;
        const allowDefensiveHats = !!Menu.getValue("defensiveHatSwitching");
        const hasSoldier = !!player.skins[STORE_HAT_MAP.SOLDIER_HELMET];
        const canUseSpikeGear =
            allowDefensiveHats &&
            AttackManager.antiBuller.consider &&
            !DefenseSystem.canPlaceOnMe &&
            DefenseSystem.state.spikeThreats === 0 &&
            player.skins[STORE_HAT_MAP.SPIKE_GEAR] &&
            this.wornTail() === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;

        if (typeof Client.lastMoveDir === "number")
            this.stopMoveDuration = 0;

        const forcedHat = this.forcedDefenseHat();
        if (forcedHat !== STORE_HAT_MAP.IGNORE) {
            activityList.push(forcedHat === STORE_HAT_MAP.SOLDIER_HELMET ? "forceSoldier" : "forceEMP");
            return forcedHat;
        }

        if (currentKillAction) {
            const id = currentKillAction.skinData[0];
            const isAccessory = currentKillAction.skinData[1];
            if (!isAccessory) return id as STORE_HAT_ID;
        }

        const tapModeHat = AttackManager.oneTicker.getMoveHat();
        if (AttackManager.oneTicker.tapMode && tapModeHat !== STORE_HAT_MAP.IGNORE) {
            return tapModeHat;
        }

        if (CombatController.skinIndex !== STORE_HAT_MAP.IGNORE) {
            if (allowDefensiveHats && CombatController.skinIndex !== STORE_HAT_MAP.TANK_GEAR) {
                if (hasSoldier && (CombatController.mustBeSoldier || DefenseSystem.state.spikeThreats > 0))
                    return STORE_HAT_MAP.SOLDIER_HELMET;

                if (player.skins[STORE_HAT_MAP.EMP_HELMET]) {
                    if (player.turretThreats > 0 || (!AutoBreaker.allSpikesBuffer.length && rangedInstaThreats > 0))
                        return STORE_HAT_MAP.EMP_HELMET;
                }

                if (this.canTick()) {
                    activityList.push("bullTick");
                    return STORE_HAT_MAP.BULL_HELMET;
                }

                if (canUseSpikeGear && !AutoBreaker.allSpikesBuffer.length && CombatController.currentMode !== "autobreakspike")
                    return STORE_HAT_MAP.SPIKE_GEAR;
            }

            return CombatController.skinIndex;
        }

        if (allowDefensiveHats && rangedInstaThreats > 0 && typeof Client.lastMoveDir !== "number" && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return STORE_HAT_MAP.EMP_HELMET;

        if (this.canTick()) {
            activityList.push("bullTick");
            return STORE_HAT_MAP.BULL_HELMET;
        }

        if (allowDefensiveHats && player.turretThreats > 0 && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return STORE_HAT_MAP.EMP_HELMET;

        if (canUseSpikeGear) return STORE_HAT_MAP.SPIKE_GEAR;

        if (allowDefensiveHats && hasSoldier && nearestEnemy && this.shouldUseDefensiveGear(nearestEnemy)) {
            return STORE_HAT_MAP.SOLDIER_HELMET;
        }

        if (player.real_position.y >= this.RIVER_TOP && player.real_position.y <= this.RIVER_BOTTOM && player.skins[STORE_HAT_MAP.FLIPPER_HAT]) {
            return STORE_HAT_MAP.FLIPPER_HAT;
        }

        if (player.real_position.y <= ScriptConfig.SNOW_BIOME_TOP && player.skins[STORE_HAT_MAP.WINTER_CAP]) {
            return STORE_HAT_MAP.WINTER_CAP;
        }

        if (typeof Client.lastMoveDir === "number" && player.skins[STORE_HAT_MAP.BOOSTER_HAT]) {
            return STORE_HAT_MAP.BOOSTER_HAT;
        }

        this.stopMoveDuration++;
        if (this.stopMoveDuration < 2)
            return STORE_HAT_MAP.IGNORE;

        return allowDefensiveHats && hasSoldier ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.IGNORE;
    }

    private static readonly CLOSE_DISTANCE_SQ = 350 * 350;
    private static readonly SUPER_CLOSE_DISTANCE_SQ = 200 * 200;
    private static readonly FORCE_STRIKE_WINGS_DIST_SQ = 125 * 125;

    // Could our primary reach the enemy now, or before Shadow Wings could be back on?
    // Next-tick positions cover one tick; closing speed times ping covers packet delay.
    private static canHitSoon(player: Player, enemy: Player) {
        const wpn = items.weapons[PlayerCombatManager.fetch(player, 0).id];
        if (!wpn) return false;
        const range = wpn.range;
        if (CombatUtils.getCombatDistance(player, enemy, range)) return true;

        const distNowSq = getDistSq(player.real_position, enemy.real_position);
        const distNextSq = getDistSq(player.next_position, enemy.next_position);
        if (distNextSq >= distNowSq) {
            return CombatUtils.getCombatDistance(player, enemy, range, true);
        }

        const closing = Math.sqrt(distNowSq) - Math.sqrt(distNextSq);
        const pingTicks = PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED;

        return CombatUtils.getCombatDistance(player, enemy, range + closing * pingTicks, true);
    }

    private static readonly BLOOD_WINGS_SHAME = 4;

    private static bestCombatWing(player: Player, hasShadowWings: boolean): STORE_ACCESSORY_ID {
        if (hasShadowWings) return STORE_ACCESSORY_MAP.SHADOW_WINGS;
        if (player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS]) return STORE_ACCESSORY_MAP.BLOOD_WINGS;
        return STORE_ACCESSORY_MAP.NO_ACCESSORY;
    }

    private static fetchBestAccessory(targetHat: STORE_HAT_ID = STORE_HAT_MAP.IGNORE): STORE_ACCESSORY_ID {
        const currentKillAction = AttackManager.currentAttackAction;
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        const primaryId = player.weapons[0];
        const hasShadowWings = !!player.tails[STORE_ACCESSORY_MAP.SHADOW_WINGS];
        const hasBloodWings = !!player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS];
        const enemyDistSq = nearestEnemy ? getDistSq(player.real_position, nearestEnemy.real_position) : Infinity;
        const hasHitAction = !!currentKillAction && !currentKillAction.noAttack;
        const isBreakingOrAttacking = CombatController.currentMode !== "none" || hasHitAction;
        const mode = CombatController.currentMode;
        // A real hit never rides Monkey Tail (20% damage): it swaps to a combat wing this tick, even trapped or breaking
        const isBreaking = !hasHitAction && (!!player.trap || mode === "autobreak" || mode === "autobreakspike" || mode === "object breaking" || mode === "pit object breaking");
        const isAttacking = isBreakingOrAttacking && !isBreaking;
        const effectiveHat = targetHat !== STORE_HAT_MAP.IGNORE ? targetHat : this.wornId(false);
        const isBullMelee =
            effectiveHat === STORE_HAT_MAP.BULL_HELMET ||
            (CombatController.currentMode === "bullspam" && primaryId !== WEAPON_ID_MAP.DAGGERS) ||
            (!!currentKillAction && !currentKillAction.noAttack && currentKillAction.skinData[0] === STORE_HAT_MAP.BULL_HELMET);

        if (currentKillAction) {
            const id = currentKillAction.skinData[0];
            const isAccessory = currentKillAction.skinData[1];
            if (isAccessory) return id as STORE_ACCESSORY_ID;
        }

        if (hasShadowWings && AttackManager.currentAttackAction?.tickMode) {
            return STORE_ACCESSORY_MAP.SHADOW_WINGS;
        }

        // Melee combo (old Falcon, user choice 2026-12-09): Bull Helmet + Shadow Wings; Blood Wings only if Shadow is unowned
        if (isBullMelee) return this.bestCombatWing(player, hasShadowWings);

        if (nearestEnemy && AutoPusher.theSpike && primaryId !== WEAPON_ID_MAP.STICK && enemyDistSq <= this.FORCE_STRIKE_WINGS_DIST_SQ) {
            const isNotDaggers = primaryId !== WEAPON_ID_MAP.DAGGERS;
            const daggerBullSpam = !isNotDaggers && parseInt(Menu.getValue("attackInPush:dagger_method")) === 1;

            if (isNotDaggers || daggerBullSpam) {
                const strikeWing = this.bestCombatWing(player, hasShadowWings);
                if (strikeWing !== STORE_ACCESSORY_MAP.NO_ACCESSORY) {
                    ModManager.activityList.push("forceStrikeWings");
                    return strikeWing;
                }
            }
        }

        // Anti shame grind: eating right after a hit raises shame (7 = clown). With high shame,
        // Blood Wings (heal 20% of damage dealt) let us heal by hitting instead of eating.
        if (
            nearestEnemy &&
            Menu.getValue("bloodWingsOptimizations") &&
            hasBloodWings &&
            player.shameCount >= this.BLOOD_WINGS_SHAME &&
            enemyDistSq <= this.CLOSE_DISTANCE_SQ
        ) {
            ModManager.activityList.push("bloodWings");
            return STORE_ACCESSORY_MAP.BLOOD_WINGS;
        }

        if (nearestEnemy && CombatUtils.isAttackPrimary(primaryId) && enemyDistSq <= this.CLOSE_DISTANCE_SQ) {
            const isWithinClosestRange = enemyDistSq <= this.SUPER_CLOSE_DISTANCE_SQ;

            const enemyPrimaryId = nearestEnemy.weaponData.primary;
            const isAntiBullable = CombatUtils.isAntiBullablePrimary(enemyPrimaryId) ||
                (enemyPrimaryId === WEAPON_ID_MAP.DAGGERS && primaryId === WEAPON_ID_MAP.POLEARM && player.weaponData.primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND);

            const hasAntiBullWeapon = CombatUtils.isAttackPrimary(player.weaponData.primary);
            const isAntiBullOn = Menu.getValue("antiBull");
            const canUseCXWings =
                isWithinClosestRange &&
                isAntiBullOn &&
                hasAntiBullWeapon &&
                isAntiBullable &&
                player.tails[STORE_ACCESSORY_MAP.CORRUPT_X_WINGS];

            if (canUseCXWings) return STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;

            // Trapped or breaking (user choice 2026-12-09): Monkey Tail even with an enemy close; only attacking gets Shadow Wings
            if (isBreaking && player.tails[STORE_ACCESSORY_MAP.MONKEY_TAIL]) {
                ModManager.activityList.push("breakerMonkeyTail");
                return STORE_ACCESSORY_MAP.MONKEY_TAIL;
            }

            // Standard defense (#3): Soldier + Shadow Wings when ready to strike,
            // Soldier + Monkey Tail when out of reach or moving mid-cooldown (Daggers stay on Shadow Wings)
            const primaryOnCooldown =
                typeof Client.lastMoveDir === "number" &&
                player.getReload(0) < 0.6;
            if (
                Menu.getValue("speedNearEnemy") &&
                !player.trap &&
                !isBreakingOrAttacking &&
                player.tails[STORE_ACCESSORY_MAP.MONKEY_TAIL] &&
                (!this.canHitSoon(player, nearestEnemy) || primaryOnCooldown)
            ) {
                ModManager.activityList.push("speedNearEnemy");
                return STORE_ACCESSORY_MAP.MONKEY_TAIL;
            }

            if (hasShadowWings) {
                return STORE_ACCESSORY_MAP.SHADOW_WINGS;
            }
        }

        // Trapped or breaking (user choice 2026-12-09): Monkey Tail for speed. Break damage has no tail
        // factor (BreakerUtils.getObjectDamage); player hits while breaking land at 20%.
        if (isBreaking && player.tails[STORE_ACCESSORY_MAP.MONKEY_TAIL]) {
            ModManager.activityList.push("breakerMonkeyTail");
            return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        }

        // Only attacking gets combat wings
        if (isBreaking || isAttacking) {
            return this.bestCombatWing(player, hasShadowWings);
        }

        // No close enemy: Monkey Tail for speed (old Falcon default)
        if (player.tails[STORE_ACCESSORY_MAP.MONKEY_TAIL]) return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        if (hasShadowWings) return STORE_ACCESSORY_MAP.SHADOW_WINGS;
        return STORE_ACCESSORY_MAP.IGNORE;
    }

    // Equips we sent that the server has not echoed back yet, per slot [hat, accessory].
    // The echo takes one RTT: 2 ticks once ping > ~111 ms. Reading only the server value meant every
    // swap was sent twice and a fast swap back (Bull tick -> Soldier) was skipped for a tick.
    private static readonly pendingId = [-1, -1];
    private static readonly pendingTick = [0, 0];

    private static wornId(isAccessory: boolean) {
        const slot = isAccessory ? 1 : 0;
        const player = Client.player;
        const serverId = isAccessory ? player.tailIndex : player.skinIndex;
        const pending = this.pendingId[slot];
        if (pending === -1) return serverId;

        // Clear once the server shows it, or after the echo is overdue (lost/rejected: trust the server again)
        const echoTicks = Math.ceil(PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED) + 1;
        if (serverId === pending || ModManager.tick - this.pendingTick[slot] > echoTicks) {
            this.pendingId[slot] = -1;
            return serverId;
        }
        return pending;
    }

    /** Accessory the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornTail() {
        return this.wornId(true);
    }

    /**
     * Would our hit this tick land with Monkey Tail (20% damage)? A hit action swaps off it in the same tick
     * (fetchBestAccessory + urgentWingSwap in main, sent before the attack packet); only a full packet budget stops that.
     */
    static hitsWithMonkeyTail() {
        return this.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL && PacketTracker.request("HAT_SWITCH", 1) < 1;
    }

    /** Hat the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornHat() {
        return this.wornId(false);
    }

    static storeEquip(id: number, isAccessory: boolean, allowExtraPacket = false) {
        const player = Client.player;
        const pool = isAccessory ? player.tails : player.skins;
        if ((id !== 0 && !pool[id]) || this.wornId(isAccessory) === id) return;

        if (this.sentHatPacket && (!allowExtraPacket || PacketTracker.request("HAT_SWITCH", 1) < 1)) return;

        this.sentHatPacket = true;
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.STORE, false, id, isAccessory);
        const slot = isAccessory ? 1 : 0;
        this.pendingId[slot] = id;
        this.pendingTick[slot] = ModManager.tick;
        if (isAccessory) ModManager.brainState.accUsed = id;
        else ModManager.brainState.hatUsed = id;
    }

    static storeBuy(id: number, isAccessory: boolean) {
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.STORE, true, id, isAccessory);
    }

    static main() {
        // Dead (we left the update list): equips are pointless and only burn packets
        if (!Client.player.visible) return;

        // Server locks hat to Clown Hat (45) while clowned, so hat packets are mostly wasted (accessories still switch).
        // But hat 45 can outlive the clown (seen right after respawn): `clowned` comes only from hat 45, and with no hat
        // ever sent we stayed "clowned" all life (no hats, no AutoHealer). Probe once a second: a real clown ignores
        // the equip, an expired one takes it and clears `clowned`.
        const clowned = Client.player.clowned;
        const probeClown = clowned && ModManager.tick - this.lastClownProbeTick >= this.CLOWN_PROBE_TICKS;
        const hatId = clowned && !probeClown ? STORE_HAT_MAP.IGNORE : this.fetchBestHat();
        if (hatId !== STORE_HAT_MAP.IGNORE) {
            if (probeClown) this.lastClownProbeTick = ModManager.tick;
            this.storeEquip(hatId, false);
        }

        const accId = this.fetchBestAccessory(hatId);
        const urgentWingSwap =
            accId === STORE_ACCESSORY_MAP.BLOOD_WINGS ||
            (this.wornTail() === STORE_ACCESSORY_MAP.MONKEY_TAIL && accId !== STORE_ACCESSORY_MAP.MONKEY_TAIL);

        if (this.sentHatPacket && !urgentWingSwap) return;
        if (accId !== STORE_ACCESSORY_MAP.IGNORE) this.storeEquip(accId, true, urgentWingSwap);
    }
}