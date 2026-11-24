import { at } from "@utils/array/at";
import { getWeapon, WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@entities/Player";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Actions, { ActionPriority } from "@core/actions/Actions";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import WingsUtils from "@core/mod/defense/utils/WingsUtils";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import PacketMap from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";
import { isInWater } from "@constants/world";
import Timing from "@core/mod/utils/Timing";

export default class HatSystem {
    /** Soldier helmet against most weapons only when the enemy is this close. */
    private static readonly DEFENSIVE_GEAR_MAX_DIST_SQ = 200 ** 2;
    /** While auto-pushing, wear shadow wings to strike when the nearest enemy is this close. */
    private static readonly PUSH_STRIKE_DIST_SQ = 125 ** 2;

    static needTick = 0;
    static sentHatPacket = false;
    private static stopMoveDuration = 0;

    /**
     * Forgets the counts that belong to one life: a leftover bull count would put the bull helmet on after
     * respawning with no shame at all, and a leftover standing-still count would skip the one tick we keep our hat.
     * Called when we spawn and when a new connection starts.
     */
    static reset() {
        this.needTick = 0;
        this.stopMoveDuration = 0;
        this.pendingHat.id = this.pendingAcc.id = -1;
    }

    /** Remember Sent Equips: the last equip sent for each slot and its tick, until the server shows it on. */
    private static readonly pendingHat = { id: -1, tick: 0 };
    private static readonly pendingAcc = { id: -1, tick: 0 };

    /**
     * Whether `id` was sent for this slot recently enough that the server's report of it may still be coming: within the
     * ticks our ping takes (at least one), plus one tick of grace. Only with Remember Sent Equips on.
     */
    private static onItsWay(pending: { id: number; tick: number }, id: number) {
        if (pending.id !== id || !Menu.getValue("rememberSentEquips")) return false;
        const ticksOfPing = Math.max(1, Timing.roundTripTicks());
        return tickState.tick - pending.tick <= ticksOfPing + 1;
    }

    /** Which rule of the classic contract picked this tick's hat and accessory (shown by the Hat Debug overlay). */
    static hatRule = "";
    static accRule = "";
    /** The hat and accessory those rules picked (-1: keep what is on). */
    static hatPick: number = STORE_HAT_MAP.IGNORE;
    static accPick: number = STORE_ACCESSORY_MAP.IGNORE;

    private static hatBy<T extends STORE_HAT_ID>(rule: string, id: T): T {
        this.hatRule = rule;
        this.hatPick = id;
        return id;
    }

    private static accBy<T extends STORE_ACCESSORY_ID>(rule: string, id: T): T {
        this.accRule = rule;
        this.accPick = id;
        return id;
    }

    static allowHatSwitch() {
        return DefenseSystem.skinIndex === STORE_HAT_MAP.IGNORE;
    }

    static canTick(execute = true) {
        const player = Client.player;
        const tickOffset = (tickState.tick - player.bullTick) % 9;

        if (tickOffset === 0 && execute) {
            Client.player.bullTick = tickState.tick + 1;
        }

        if (DefenseSystem.state.totalDamage + 5 >= 100) return false; // don't bTick when we can get sync'd by 100+ dmg

        if (!player.skins[STORE_HAT_MAP.BULL_HELMET] || player.clowned) return false;

        if (tickOffset === 0 && execute && player.shameCount > 0) {
            this.needTick++;
        }

        return (player.shameCount > 0 && tickOffset === 0) || this.needTick > 1;
    }

    private static isDaggerInRange(enemy: Player) {
        const player = Client.player;
        const HITBOX_OFFSET = 63;
        const range = (getWeapon(WEAPON_ID_MAP.DAGGERS).range + HITBOX_OFFSET) * 1.3;

        const rangeSq = range * range;
        const distSq = getDistSq(player.real_position, enemy.real_position);
        if (distSq <= rangeSq) return true;

        const nextDistSq = getDistSq(player.next_position, enemy.next_position);
        return nextDistSq < distSq && nextDistSq <= rangeSq;
    }

    private static weaponDataArrayBuffer: [[0 | 1, number], [0 | 1, number]] = [
        [0, 0],
        [1, 15]
    ];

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
            const breakWeapon = at(breakWeapons, i);
            const group = breakWeapon[0];
            const weaponId = breakWeapon[1];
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

    private static readonly POLEARM_SPEED = getWeapon(WEAPON_ID_MAP.POLEARM).speed;

    private static shouldUsePolearmSoldier(enemy: Player) {
        const player = Client.player;
        const state = DefenseSystem.state;

        if (player.trap || DefenseSystem.canPlaceOnMe || state.spikeThreats > 0) return true;
        if (player.turretThreats > 0 || tickState.enemyData.rangedInstaThreats > 0) return true;

        for (let i = 0, len = state.sources.length; i < len; i++) {
            if (state.sources[i] !== "primaryDamage") return true;
        }

        if (tickState.enemyData.nearby.length > 1) return true;
        const speed = ScriptConfig.SERVER_UPDATE_SPEED / this.POLEARM_SPEED;
        const reload = enemy.getReload(0);
        return reload + speed >= 1;
    }

    private static shouldUseDefensiveGear(enemy: Player) {
        const primaryId = enemy.weaponData.primary;

        if (primaryId === WEAPON_ID_MAP.DAGGERS) {
            return this.shouldUseDaggerSoldier(enemy);
        }

        if (getDistSq(Client.player.real_position, enemy.real_position) > this.DEFENSIVE_GEAR_MAX_DIST_SQ) return false;
        if (primaryId === WEAPON_ID_MAP.POLEARM) return this.shouldUsePolearmSoldier(enemy);
        return true;
    }

    private static fetchBestHat(): STORE_HAT_ID {
        const player = Client.player;
        const currentKillAction = AttackManager.currentAttackAction;
        const activityList = tickState.activityList;
        const nearestEnemy = tickState.enemyData.nearest;
        const rangedInstaThreats = tickState.enemyData.rangedInstaThreats;
        const canUseSpikeGear =
            AttackManager.antiBuller.consider &&
            !DefenseSystem.canPlaceOnMe &&
            DefenseSystem.state.spikeThreats === 0 &&
            player.tailIndex === STORE_ACCESSORY_MAP.CORRUPT_X_WINGS;

        if (typeof Client.lastMoveDir === "number") this.stopMoveDuration = 0;

        if (DefenseSystem.skinIndex !== STORE_HAT_MAP.IGNORE) {
            activityList.push(DefenseSystem.skinIndex === STORE_HAT_MAP.SOLDIER_HELMET ? "forceSoldier" : "forceEMP");
            return this.hatBy("1 defense forces it", DefenseSystem.skinIndex);
        }

        if (currentKillAction) {
            const id = currentKillAction.skinData[0];
            const isAccessory = currentKillAction.skinData[1];
            if (!isAccessory) return this.hatBy("2 attack combo", id as STORE_HAT_ID);
        }

        const tapModeHat = AttackManager.oneTicker.getMoveHat();
        if (AttackManager.oneTicker.tapMode && tapModeHat !== STORE_HAT_MAP.IGNORE) {
            return this.hatBy("3 One Tick tap mode", tapModeHat);
        }

        if (CombatController.skinIndex !== STORE_HAT_MAP.IGNORE) {
            if (CombatController.skinIndex !== STORE_HAT_MAP.TANK_GEAR) {
                if (CombatController.mustBeSoldier || DefenseSystem.state.spikeThreats > 0)
                    return this.hatBy("4a breaking: soldier needed", STORE_HAT_MAP.SOLDIER_HELMET);

                if (player.skins[STORE_HAT_MAP.EMP_HELMET]) {
                    if (player.turretThreats > 0 || (!AutoBreaker.allSpikesBuffer.length && rangedInstaThreats > 0))
                        return this.hatBy("4b breaking: EMP vs turret/ranged", STORE_HAT_MAP.EMP_HELMET);
                }

                if (this.canTick()) {
                    activityList.push("bullTick");
                    return this.hatBy("4c breaking: bull tick", STORE_HAT_MAP.BULL_HELMET);
                }

                if (canUseSpikeGear && !AutoBreaker.allSpikesBuffer.length && CombatController.currentMode !== "autobreakspike")
                    return this.hatBy("4d breaking: anti-bull", STORE_HAT_MAP.SPIKE_GEAR);
            }

            return this.hatBy("4e breaking/grinding asks", CombatController.skinIndex);
        }

        if (rangedInstaThreats > 0 && typeof Client.lastMoveDir !== "number" && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return this.hatBy("5 EMP vs ranged insta", STORE_HAT_MAP.EMP_HELMET);

        if (this.canTick()) {
            activityList.push("bullTick");
            return this.hatBy("6 bull tick", STORE_HAT_MAP.BULL_HELMET);
        }

        if (player.turretThreats > 0 && player.skins[STORE_HAT_MAP.EMP_HELMET])
            return this.hatBy("7 EMP vs turret", STORE_HAT_MAP.EMP_HELMET);

        if (canUseSpikeGear) return this.hatBy("8 anti-bull", STORE_HAT_MAP.SPIKE_GEAR);

        // Classic Hat Switching (off by default): rules 9-13 work like a classic MooMoo hat changer instead.
        if (Menu.getValue("classicHatSwitching")) return this.classicHat(nearestEnemy);

        // 1.8.2 slows players in water when |y - MAP_SIZE / 2| <= riverWidth / 2 (724 / 2), but not on a platform.
        if (isInWater(player.real_position.y, player.zIndex)) {
            return this.hatBy("9 in the river", STORE_HAT_MAP.FLIPPER_HAT);
        }

        if (nearestEnemy && this.shouldUseDefensiveGear(nearestEnemy)) {
            if (typeof Client.lastMoveDir !== "number" && rangedInstaThreats > 0 && player.skins[STORE_HAT_MAP.EMP_HELMET])
                return this.hatBy("10 enemy close + ranged insta", STORE_HAT_MAP.EMP_HELMET);

            return this.hatBy("10 enemy close", STORE_HAT_MAP.SOLDIER_HELMET);
        }

        if (player.real_position.y <= ScriptConfig.SNOW_BIOME_TOP) {
            return this.hatBy("11 snow", STORE_HAT_MAP.WINTER_CAP);
        }

        if (typeof Client.lastMoveDir === "number") {
            return this.hatBy("12 moving", STORE_HAT_MAP.BOOSTER_HAT);
        }

        this.stopMoveDuration++;
        if (this.stopMoveDuration < 2) return this.hatBy("13 just stopped (keep hat)", STORE_HAT_MAP.IGNORE);

        return this.hatBy("13 standing still", STORE_HAT_MAP.SOLDIER_HELMET);
    }

    /** Classic Hat Switching: soldier helmet whenever an enemy is this close, whatever it holds. */
    private static readonly CLASSIC_ENEMY_DIST_SQ = 300 ** 2;

    /**
     * Classic Hat Switching, in place of rules 9-13 (the rules above, from defense to anti-bull, still come first):
     * soldier helmet with an enemy within 300, else flipper hat in the river, winter cap in the snow, booster hat while
     * moving, and soldier helmet when standing still (straight away, without keeping the hat for a tick).
     */
    private static classicHat(nearestEnemy: Player | null): STORE_HAT_ID {
        const player = Client.player;

        if (nearestEnemy && getDistSq(player.real_position, nearestEnemy.real_position) <= this.CLASSIC_ENEMY_DIST_SQ)
            return this.hatBy("classic: enemy near", STORE_HAT_MAP.SOLDIER_HELMET);

        if (isInWater(player.real_position.y, player.zIndex)) return this.hatBy("classic: river", STORE_HAT_MAP.FLIPPER_HAT);

        if (player.real_position.y <= ScriptConfig.SNOW_BIOME_TOP) return this.hatBy("classic: snow", STORE_HAT_MAP.WINTER_CAP);

        if (typeof Client.lastMoveDir === "number") return this.hatBy("classic: moving", STORE_HAT_MAP.BOOSTER_HAT);

        return this.hatBy("classic: standing still", STORE_HAT_MAP.SOLDIER_HELMET);
    }

    private static readonly CLOSE_DISTANCE_SQ = 350 * 350;
    private static readonly SUPER_CLOSE_DISTANCE_SQ = 200 * 200;
    // Hysteresis for the wing distance rules: once in range, stay until 30 further out, so an enemy hovering at the
    // edge doesn't flip the wings (one store packet each) every tick.
    private static readonly CLOSE_EXIT_SQ = 380 * 380;
    private static readonly SUPER_CLOSE_EXIT_SQ = 230 * 230;
    private static wingClose = false;
    private static wingSuperClose = false;
    /** Blood Wings heals at most the missing health: below this, Shadow Wings' speed is worth more. */
    private static readonly MIN_BLOOD_HEAL = 8;

    private static readonly KB_REASONS = new Set<string>(["turretKB", "turretAPAssist", "barbKB"]);
    /** Standing insta kills: Blood Wings while hurt heals ~20% of the combo, Shadow's speed does nothing here. */
    private static readonly STRIKE_KILL_REASONS = new Set<string>(["autoInstaKill", "ATOS", "pushInstaKill", "appleInsta"]);

    private static fetchBestAccessory(hatId: STORE_HAT_ID): STORE_ACCESSORY_ID {
        const currentKillAction = AttackManager.currentAttackAction;
        const player = Client.player;
        const nearestEnemy = tickState.enemyData.nearest;
        const primaryId = player.weapons[0];

        // Updated every tick, before any rule returns, so the hysteresis tracks the real distance.
        const enemyDistSq = nearestEnemy ? getDistSq(player.real_position, nearestEnemy.real_position) : Infinity;
        this.wingClose = enemyDistSq <= (this.wingClose ? this.CLOSE_EXIT_SQ : this.CLOSE_DISTANCE_SQ);
        this.wingSuperClose = enemyDistSq <= (this.wingSuperClose ? this.SUPER_CLOSE_EXIT_SQ : this.SUPER_CLOSE_DISTANCE_SQ);

        if (currentKillAction) {
            const id = currentKillAction.skinData[0];
            const isAccessory = currentKillAction.skinData[1];
            if (isAccessory) return this.accBy("1 attack combo", id as STORE_ACCESSORY_ID);
        }

        const isHurt = player.health < player.maxHealth;
        const bloodWorthIt = player.maxHealth - player.health >= this.MIN_BLOOD_HEAL;
        // Other attacks wear Blood Wings when its heal is worth it, else Shadow Wings.
        const strikeWings =
            bloodWorthIt && player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS] ? STORE_ACCESSORY_MAP.BLOOD_WINGS : STORE_ACCESSORY_MAP.SHADOW_WINGS;
        const reason = currentKillAction?.reason ?? "";

        // Knockbacks (turret, barbarian) fire as the enemy swings: Corrupt X Wings reflects that hit (Angel Wings if not owned).
        if (this.KB_REASONS.has(reason)) {
            if (player.tails[STORE_ACCESSORY_MAP.CORRUPT_X_WINGS]) return this.accBy("2a knockback", STORE_ACCESSORY_MAP.CORRUPT_X_WINGS);
            if (player.tails[STORE_ACCESSORY_MAP.ANGEL_WINGS]) return this.accBy("2a knockback", STORE_ACCESSORY_MAP.ANGEL_WINGS);
        }

        if (this.STRIKE_KILL_REASONS.has(reason)) return this.accBy("2e insta kill", strikeWings);

        // Dagger push strikes (bull spam, shame strike) wear Shadow Wings.
        if (reason === "daggerSpikeHit" || (reason === "spikeStrikes" && primaryId === WEAPON_ID_MAP.DAGGERS))
            return this.accBy("2d dagger strike", STORE_ACCESSORY_MAP.SHADOW_WINGS);

        // One Tick (it moves into range) and its tap mode wear Shadow Wings for the speed.
        if (
            AttackManager.currentAttackAction?.tickMode ||
            reason === "oneTick" ||
            (!currentKillAction && AttackManager.oneTicker.tapMode && AttackManager.oneTicker.getMoveHat() !== STORE_HAT_MAP.IGNORE)
        ) {
            return this.accBy("2 insta / One Tick", STORE_ACCESSORY_MAP.SHADOW_WINGS);
        }

        // Hat pairs (outside attack combos): bull tick + Blood Wings, EMP Helmet + Monkey Tail.
        if (!currentKillAction) {
            if (
                hatId === STORE_HAT_MAP.BULL_HELMET &&
                tickState.activityList.includes("bullTick") &&
                player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS]
            )
                return this.accBy("2b bull tick pair", STORE_ACCESSORY_MAP.BLOOD_WINGS);
            if (hatId === STORE_HAT_MAP.EMP_HELMET) return this.accBy("2c EMP pair", STORE_ACCESSORY_MAP.MONKEY_TAIL);
        }

        if (nearestEnemy && AutoPusher.theSpike && primaryId !== WEAPON_ID_MAP.STICK) {
            const daggerMethod = parseInt(Menu.getValue("attackInPush:dagger_method"));
            const isWithinRange = getDistSq(player.real_position, nearestEnemy.real_position) <= this.PUSH_STRIKE_DIST_SQ;

            const daggerBullSpam = primaryId === WEAPON_ID_MAP.DAGGERS && daggerMethod === 1;
            const isNotDaggers = primaryId !== WEAPON_ID_MAP.DAGGERS;

            if ((isNotDaggers || daggerBullSpam) && isWithinRange) {
                tickState.activityList.push("forceStrikeWings");
                return this.accBy("3 push strike", isNotDaggers ? strikeWings : STORE_ACCESSORY_MAP.SHADOW_WINGS);
            }
        }

        // Blood Wings Optimizations: a melee hit on an enemy heals 20% of its damage with Blood Wings on, and that
        // healing doesn't add shame (it isn't eating).
        if (
            Menu.getValue("bloodWingsOptimizations") &&
            bloodWorthIt &&
            player.tails[STORE_ACCESSORY_MAP.BLOOD_WINGS] &&
            WingsUtils.willHitPlayer()
        ) {
            tickState.activityList.push("bloodWings");
            return this.accBy("4 Blood Wings heal", STORE_ACCESSORY_MAP.BLOOD_WINGS);
        }

        if (nearestEnemy && CombatUtils.isAttackPrimary(player.weapons[0] ?? NaN)) {
            const isWithinRange = this.wingClose;
            const isWithinClosestRange = this.wingSuperClose;

            const enemyPrimaryId = nearestEnemy.weaponData.primary;
            const isAntiBullable =
                CombatUtils.isAntiBullablePrimary(enemyPrimaryId) ||
                (enemyPrimaryId === WEAPON_ID_MAP.DAGGERS &&
                    player.weapons[0] === WEAPON_ID_MAP.POLEARM &&
                    player.weaponData.primaryVariant >= WEAPON_VARIANT_MAP.DIAMOND);

            const hasAntiBullWeapon = CombatUtils.isAttackPrimary(player.weaponData.primary);
            const isAntiBullOn = Menu.getValue("antiBull");
            const canUseCXWings = isWithinClosestRange && isAntiBullOn && hasAntiBullWeapon && isAntiBullable;

            if (isWithinRange) {
                // Soldier pair: defending with an enemy close wears Angel Wings in place of Shadow Wings.
                if (
                    !canUseCXWings &&
                    !currentKillAction &&
                    hatId === STORE_HAT_MAP.SOLDIER_HELMET &&
                    player.tails[STORE_ACCESSORY_MAP.ANGEL_WINGS]
                )
                    return this.accBy("5 Soldier pair", STORE_ACCESSORY_MAP.ANGEL_WINGS);
                if (canUseCXWings) return this.accBy("5 enemy close", STORE_ACCESSORY_MAP.CORRUPT_X_WINGS);
                if (currentKillAction) return this.accBy("5 enemy close", strikeWings);
                // Not attacking: Angel Wings while hurt (regen, no shame), else Monkey Tail's speed.
                if (isHurt && player.tails[STORE_ACCESSORY_MAP.ANGEL_WINGS])
                    return this.accBy("5 enemy close", STORE_ACCESSORY_MAP.ANGEL_WINGS);
                return this.accBy("5 enemy close", STORE_ACCESSORY_MAP.MONKEY_TAIL);
            }
        }

        // Angel Wings Regen: out of a fight and hurt, regenerate 3 health a second (no shame) instead of Monkey Tail's speed.
        if (Menu.getValue("angelWingsRegen") && isHurt && !this.wingClose && player.tails[STORE_ACCESSORY_MAP.ANGEL_WINGS]) {
            return this.accBy("6 Angel Wings regen", STORE_ACCESSORY_MAP.ANGEL_WINGS);
        }

        return this.accBy("7 default", STORE_ACCESSORY_MAP.MONKEY_TAIL);
    }

    private static readonly HATS_TO_DROP = new Set<number>([STORE_HAT_MAP.BULL_HELMET, STORE_HAT_MAP.TANK_GEAR, STORE_HAT_MAP.TURRET_GEAR]);

    static storeEquip(id: number, isAccessory: boolean) {
        if (this.sentHatPacket) return;

        const player = Client.player;
        const pool = isAccessory ? player.tails : player.skins;
        const curr = isAccessory ? player.tailIndex : player.skinIndex;
        const pending = isAccessory ? this.pendingAcc : this.pendingHat;
        if (curr === pending.id) pending.id = -1; // the server shows it: no longer on its way

        if ((id === 0 || pool[id]) && curr !== id) {
            if (this.onItsWay(pending, id)) return;
            if (
                !Actions.send(
                    "hat",
                    ActionPriority.defence,
                    isAccessory ? "accessory" : "hat",
                    PacketMap.CLIENT_TO_SERVER.STORE,
                    false,
                    id,
                    isAccessory
                )
            )
                return;
            pending.id = id;
            pending.tick = tickState.tick;
            this.sentHatPacket = true;
            if (isAccessory) tickState.brainState.accUsed = id;
            else tickState.brainState.hatUsed = id;
            return;
        }

        if (pool[id]) return;
        if (curr === 0) return;

        // The hat we want isn't owned. Keep the current one (it used to come off, even soldier helmet), unless it has a
        // downside worth dropping: bull helmet drains health, tank gear and turret gear slow us.
        if (!isAccessory && !this.HATS_TO_DROP.has(curr)) return;
        if (this.onItsWay(pending, 0)) return;
        if (!Actions.send("hat", ActionPriority.defence, "drop unowned", PacketMap.CLIENT_TO_SERVER.STORE, false, 0, isAccessory)) return;

        pending.id = 0;
        pending.tick = tickState.tick;
        this.sentHatPacket = true;

        if (isAccessory) tickState.brainState.accUsed = 0;
        else tickState.brainState.hatUsed = 0;
    }

    static storeBuy(id: number, isAccessory: boolean) {
        Actions.send("hat", ActionPriority.background, "buy", PacketMap.CLIENT_TO_SERVER.STORE, true, id, isAccessory);
    }

    static main() {
        const hatId = this.fetchBestHat();
        const accId = this.fetchBestAccessory(hatId);

        if (hatId !== -1) this.storeEquip(hatId, false);
        if (accId !== -1) this.storeEquip(accId, true);
    }
}
