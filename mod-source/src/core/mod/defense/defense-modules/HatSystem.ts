import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import CombatController from "@core/mod/combat/core/CombatController";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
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

    private static readonly BLOOD_WINGS_SHAME = 4;

    // Reused synchronously by main. No per-tick allocation or retained player references.
    private static readonly accessoryState = {
        hit: false, breaking: false, antiBull: false, useBlood: false,
        hasMonkey: false, hasShadow: false, hasBlood: false,
        requested: STORE_ACCESSORY_MAP.IGNORE as STORE_ACCESSORY_ID,
        idle: false, isCloseFighter: false, speedNearEnemy: false, shadowTick: false, hasBudget: false
    };

    private static selectAccessory(s: Readonly<typeof HatSystem.accessoryState>): STORE_ACCESSORY_ID {
        if (s.antiBull) return STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;

        const bestCombatWing = s.hasShadow ? STORE_ACCESSORY_MAP.SHADOW_WINGS :
            s.hasBlood ? STORE_ACCESSORY_MAP.BLOOD_WINGS : STORE_ACCESSORY_MAP.NO_ACCESSORY;
        const breakerFallback = s.hasMonkey && bestCombatWing === STORE_ACCESSORY_MAP.NO_ACCESSORY;
        if (s.breaking) return breakerFallback ? STORE_ACCESSORY_MAP.MONKEY_TAIL : bestCombatWing;
        if (s.hit) return s.useBlood ? STORE_ACCESSORY_MAP.BLOOD_WINGS : bestCombatWing;
        if (s.requested !== STORE_ACCESSORY_MAP.IGNORE) return s.requested;

        if (!s.hasMonkey) return s.hasShadow ? STORE_ACCESSORY_MAP.SHADOW_WINGS : STORE_ACCESSORY_MAP.IGNORE;
        if (!s.hasShadow || !s.isCloseFighter) return STORE_ACCESSORY_MAP.MONKEY_TAIL;
        if (!s.speedNearEnemy) return STORE_ACCESSORY_MAP.SHADOW_WINGS;

        // Monkey +35%, Shadow +10%: about +22% on average, possibly less with packet delay.
        return s.shadowTick && s.hasBudget ? STORE_ACCESSORY_MAP.SHADOW_WINGS : STORE_ACCESSORY_MAP.MONKEY_TAIL;
    }

    private static fetchBestAccessory(): STORE_ACCESSORY_ID {
        const s = this.accessoryState;
        const player = Client.player;
        const tails = player.tails;
        const action = AttackManager.currentAttackAction;
        const mode = CombatController.currentMode;
        const enemy = ModManager.enemyData.nearest;
        const primaryId = player.weapons[0];

        // CombatController has already resolved cancellations and reloads. A queued action can be preparation only.
        s.hit = CombatController.attackState.confirm;
        // A queued player hit still leaves Monkey while trapped. Breaker swings keep the breaker fallback.
        const hasHitAction = s.hit && !!action;
        s.breaking = !hasHitAction && (!!player.trap || mode === "autobreak" || mode === "autobreakspike" ||
            mode === "object breaking" || mode === "pit object breaking" || mode === "tankspam");
        s.hasMonkey = !!tails[STORE_ACCESSORY_MAP.MONKEY_TAIL];
        s.hasShadow = !!tails[STORE_ACCESSORY_MAP.SHADOW_WINGS];
        s.hasBlood = !!tails[STORE_ACCESSORY_MAP.BLOOD_WINGS];

        const distSq = enemy ? getDistSq(player.real_position, enemy.real_position) : Infinity;
        const inRange = distSq <= this.CLOSE_DISTANCE_SQ;
        s.isCloseFighter = inRange && CombatUtils.isAttackPrimary(primaryId);
        s.antiBull = false;
        if (enemy && s.isCloseFighter && distSq <= this.SUPER_CLOSE_DISTANCE_SQ &&
            tails[STORE_ACCESSORY_MAP.CORRUPT_X_WINGS] && Menu.getValue("antiBull") &&
            CombatUtils.isAttackPrimary(player.weaponData.primary)) {
            const enemyPrimary = enemy.weaponData.primary;
            s.antiBull = CombatUtils.isAntiBullablePrimary(enemyPrimary) ||
                (enemyPrimary === WEAPON_ID_MAP.DAGGERS && primaryId === WEAPON_ID_MAP.POLEARM &&
                    player.weaponData.primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND);
        }

        // Healing on hit avoids eating at high shame. Range here does not require an attack primary.
        s.useBlood = s.hit && !s.antiBull && !s.breaking && s.hasBlood && inRange &&
            player.shameCount >= this.BLOOD_WINGS_SHAME && !!Menu.getValue("bloodWingsOptimizations");

        // Preserve explicit preparation requests without treating them as hits.
        s.requested = action?.tickMode && s.hasShadow ? STORE_ACCESSORY_MAP.SHADOW_WINGS : STORE_ACCESSORY_MAP.IGNORE;
        if (action?.skinData[1]) {
            const id = action.skinData[0] as STORE_ACCESSORY_ID;
            if (id === STORE_ACCESSORY_MAP.NO_ACCESSORY || tails[id]) s.requested = id;
        }

        s.idle = !s.antiBull && !s.breaking && !s.hit && s.requested === STORE_ACCESSORY_MAP.IGNORE;
        s.speedNearEnemy = s.idle && s.isCloseFighter && s.hasMonkey && s.hasShadow && !!Menu.getValue("speedNearEnemy");
        s.shadowTick = (ModManager.tick & 1) !== 0;
        // PacketTracker scans history. Only an optional odd-tick swap needs spare headroom.
        s.hasBudget = s.speedNearEnemy && s.shadowTick && PacketTracker.request("HAT_SWITCH", 1) > 0;
        return this.selectAccessory(s);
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

        const age = ModManager.tick - this.pendingTick[slot];
        // Alternating swaps never need the ping median on the send tick or the next one.
        if (isAccessory && age <= 1) return pending;
        const echoTicks = Math.ceil(PingTracker.getSmoothedPing() / ScriptConfig.SERVER_UPDATE_SPEED) + 1;
        // In A -> B -> A the first A can still be on screen. Keep the latest tail through the echo window.
        if (isAccessory && age < echoTicks) return pending;
        if (serverId === pending || age > echoTicks) {
            this.pendingId[slot] = -1;
            return serverId;
        }
        return pending;
    }

    /** Accessory the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornTail() {
        return this.wornId(true);
    }

    /** Hat the server will have when our next packets land (unconfirmed equip, else server value). */
    static wornHat() {
        return this.wornId(false);
    }

    static storeEquip(id: number, isAccessory: boolean) {
        if (this.sentHatPacket) return;
        const player = Client.player;
        const pool = isAccessory ? player.tails : player.skins;
        if ((id !== 0 && !pool[id]) || this.wornId(isAccessory) === id) return;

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

        const accId = this.fetchBestAccessory();
        const state = this.accessoryState;
        if (state.useBlood) ModManager.activityList.push("bloodWings");
        else if (state.breaking && accId === STORE_ACCESSORY_MAP.MONKEY_TAIL) ModManager.activityList.push("breakerMonkeyTail");
        else if (state.speedNearEnemy) ModManager.activityList.push("speedNearEnemy");

        // Server locks hat to Clown Hat (45) while clowned, so hat packets are mostly wasted (accessories still switch).
        // But hat 45 can outlive the clown (seen right after respawn): `clowned` comes only from hat 45, and with no hat
        // ever sent we stayed "clowned" all life (no hats, no AutoHealer). Probe once a second: a real clown ignores
        // the equip, an expired one takes it and clears `clowned`.
        const clowned = Client.player.clowned;
        const probeClown = clowned && ModManager.tick - this.lastClownProbeTick >= this.CLOWN_PROBE_TICKS;
        const hatId = clowned && !probeClown ? STORE_HAT_MAP.IGNORE : this.fetchBestHat();

        // A combat swap owns the reserved slot before resolveAttackState. Idle speed never delays a hat.
        if (hatId !== STORE_HAT_MAP.IGNORE && (state.idle || this.wornTail() === accId)) {
            if (probeClown) this.lastClownProbeTick = ModManager.tick;
            this.storeEquip(hatId, false);
        }
        if (accId !== STORE_ACCESSORY_MAP.IGNORE) this.storeEquip(accId, true);
    }
}
