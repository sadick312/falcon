import { clearKeep } from "@utils/array/clearKeep";
import { getWeapon, WEAPON_ID_MAP } from "@constants/items";
import { slot } from "@constants/weaponCaps";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Actions, { ActionPriority } from "@core/actions/Actions";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackAction } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ObjectBreaker from "@core/mod/defense/modules/ObjectBreaker";
import { tickState } from "@core/TickState";
import Keybinds from "@menu/Keybinds";
import Menu from "@menu/Menu";
import AutoGrinder from "@placing/modules/AutoGrinder";
import PacketMap from "@root/utils/socket/PacketMap";
import ScriptConfig from "@utils/config/ScriptConfig";
import { SOLDIER_DAMAGE_TAKEN, TURRET_BULLET_DAMAGE } from "@constants/hatNumbers";

type CombatControllerMode =
    "autobreak" | "tankspam" | "autobreakspike" | "bullspam" | "autogrind" | "object breaking" | "pit object breaking" | "none";

/** Why selectWeapon was called (diagnostics and the loop guard). */
type WeaponSwitchReason =
    | "attack"
    | "autoBreak"
    | "tank"
    | "grind"
    | "bull"
    | "objectBreaker"
    | "reload"
    | "restoreBreak"
    | "restoreShot"
    | "best"
    | "placement"
    | "manual";

/** Switches the loop guard may hold back; attack, Auto Break, manual and the rest always go out. */
const LOOP_SUPPRESSIBLE: ReadonlySet<WeaponSwitchReason> = new Set<WeaponSwitchReason>([
    "best",
    "reload",
    "restoreBreak",
    "restoreShot",
    "objectBreaker"
]);
/**
 * Weapon switch priority within one tick: once a switch went out this tick, a later one with a lower number is
 * blocked (switchStats.blockedSwitches). A higher one later in the tick still goes out, as before, and counts as a
 * priority inversion. Only switches to another weapon count: re-sending the selected weapon (PlacementSystem.place
 * after every placement, which inside main() carries main's moduleReason) never blocks and is never blocked.
 * Resets by itself each tick (keyed on tickState.tick) and with resetSwitchGuard.
 *
 * | reason                    | prio | why                                                                       |
 * |---------------------------|------|---------------------------------------------------------------------------|
 * | manual, autoBreak         | 6    | the user's hand pick; getting out of a trap (survival)                     |
 * | attack                    | 5    | attack actions, defensive ones (defKB, pAB) and combos                     |
 * | tank, bull, grind         | 4    | modes the user turned on                                                  |
 * | restoreBreak, restoreShot | 3    | going back to the weapon held before Auto Break / a shot                   |
 * | placement                 | 3    | switch-back after a placement (restore level); in practice always a        |
 * |                           |      | re-send of the selected weapon, so exempt by the rule above               |
 * | objectBreaker             | 2    | automatic object breaking                                                 |
 * | reload                    | 1    | reload checks                                                             |
 * | best                      | 0    | Always Pick Best Weapon                                                   |
 */
const SWITCH_PRIORITY: Readonly<Record<WeaponSwitchReason, number>> = {
    manual: 6,
    autoBreak: 6,
    attack: 5,
    tank: 4,
    bull: 4,
    grind: 4,
    restoreBreak: 3,
    restoreShot: 3,
    placement: 3,
    objectBreaker: 2,
    reload: 1,
    best: 0
};
/** A-B-A-B within this many ticks, with no attack in between, is a loop. */
const LOOP_WINDOW_TICKS = 6;
/** How long suppressible switches are held back once a loop is seen. */
const LOOP_SUPPRESS_TICKS = 4;

export default class CombatController {
    static tankSpam = false;
    /**
     * Auto-gather turned on by hand with E (the server swings by itself while it's on). 1.8.2 resets it on death and
     * for a new connection, and so do we.
     */
    static manualGather = false;
    static attackState = {
        confirm: false,
        status: false
    };

    /**
     * Manual weapon override: a digit-key weapon pick (Hook.ts) pauses Falcon's automatic weapon switching (attack
     * actions, Object Breaker, reload checks, restores, Always Pick Best Weapon) until the "manualOverride:resume"
     * setting lets it resume. Auto Break while trapped, Tank attacking, Bull Spam, Auto Grind and defensive attack
     * actions still switch; after Auto Break we go back to the hand-picked `weapon`.
     * `untilTick` is the tick it ends at ("After N seconds"), Infinity otherwise.
     */
    static manualOverride = { active: false, untilTick: Infinity, weapon: 0, slot: -1 };

    /** Attack action reasons that defend us (DefensiveKnockbacker, AntiBuller): a manual override keeps them. */
    static readonly DEFENSIVE_ATTACK_REASONS: ReadonlySet<string> = new Set(["defKB", "pAB"]);

    /** Whether a manual override drops this attack action (every one but the defensive ones). */
    static dropsAttackAction(action: Readonly<AttackAction>) {
        return this.isManualOverride() && !this.DEFENSIVE_ATTACK_REASONS.has(action.reason);
    }

    /** Same answer as isManualOverride() without clearing an expired override: safe to call from rendering. */
    static peekManualOverride() {
        const override = this.manualOverride;
        return override.active && tickState.tick < override.untilTick;
    }

    static isManualOverride() {
        const override = this.manualOverride;
        if (override.active && tickState.tick >= override.untilTick) this.clearManualOverride();
        return override.active;
    }

    static startManualOverride(weapon: number) {
        const seconds = Number(Menu.getValue("manualOverride:seconds"));
        this.manualOverride.active = true;
        this.manualOverride.weapon = weapon;
        this.manualOverride.slot = Client.player?.weapons.indexOf(weapon) ?? -1;
        this.manualOverride.untilTick =
            Menu.getValue("manualOverride:resume") === "seconds"
                ? tickState.tick + Math.ceil((seconds * 1000) / ScriptConfig.SERVER_UPDATE_SPEED)
                : Infinity;
        // The hand pick replaces the weapon Auto Break meant to go back to (Hook.ts clears weaponBeforeShot).
        this.weaponBeforeBreak = null;
        this.restoreOverridePending = false;
    }

    static clearManualOverride() {
        this.manualOverride.active = false;
        this.manualOverride.untilTick = Infinity;
        this.restoreOverridePending = false;
    }

    /** Tank Spam, Auto Grind or Bull Spam ran during the override: go back to the hand pick once they end. */
    private static restoreOverridePending = false;

    /** Once Tank Spam / Auto Grind / Bull Spam end while the override still stands, hold the hand-picked weapon again (once). */
    private static restoreOverrideWeapon() {
        if (!this.restoreOverridePending) return;
        this.restoreOverridePending = false;
        const { weapon: id, slot } = this.manualOverride;
        const weapons = Client.player.weapons;
        // An upgrade during the spam replaces the id but keeps the slot: hold whatever the slot has now.
        const target = weapons.includes(id) ? id : weapons[slot];
        if (target !== undefined) this.selectWeapon(target, true, "manual");
    }

    /** The user pressed an attack input (Toggle Attacking, Auto Gather, Bull Spam): ends the override in "attack" mode. */
    static onUserAttackInput() {
        if (Menu.getValue("manualOverride:resume") === "attack") this.clearManualOverride();
    }

    static mustBeSoldier = false;
    static currentMode: CombatControllerMode = "none";
    static skinIndex: STORE_HAT_ID = STORE_HAT_MAP.IGNORE;
    static tailIndex: STORE_ACCESSORY_ID = STORE_ACCESSORY_MAP.IGNORE;

    static bestWeaponForBreak(): number;
    static bestWeaponForBreak(mode: "id"): number;
    static bestWeaponForBreak(mode: "group"): 0 | 1 | 2;

    static bestWeaponForBreak(mode: "id" | "group" = "id"): number | (0 | 1 | 2) {
        const weapons = Client.player.weapons;
        const hasHammer = weapons[1] === WEAPON_ID_MAP.GREAT_HAMMER;

        if (mode === "id") return hasHammer ? WEAPON_ID_MAP.GREAT_HAMMER : (weapons[0] ?? NaN);

        return (hasHammer ? 1 : 0) as 0 | 1 | 2;
    }

    /**
     * The reason used when a caller passes none: main() sets it around Auto Break and Object Breaker, which call
     * selectWeapon themselves; outside main() it's "placement" (PlacementSystem re-selecting the weapon).
     */
    private static moduleReason: WeaponSwitchReason = "placement";

    /** Weapon-switch diagnostics (read by the dev-only window.__falconDebug). */
    static readonly switchStats = {
        lastReason: null as WeaponSwitchReason | null,
        lastTick: -1,
        /** Switches the loop guard held back. */
        loopSuppressed: 0,
        /** Attack actions stopped before they ran (manual override, hat switch not allowed, failed one tick). */
        droppedActions: 0,
        /** Switches held back because a higher-priority one already went out this tick (SWITCH_PRIORITY). */
        blockedSwitches: 0,
        lastBlockedReason: null as WeaponSwitchReason | null,
        /** A higher-priority switch sent after a lower one in the same tick (both went out). */
        priorityInversions: 0,
        /** Weapon packets not sent: the same weapon already went out this tick with no item select since. */
        duplicatesSuppressed: 0
    };

    /**
     * The tick and weapon of the last weapon packet, to drop an identical one in the same tick (Bull Spam then its hit).
     * PlacementSystem.place resets it after an item select: the re-select after a food/building must go out, since a
     * server-refused one stays selected (d0ed492, reverted in e73a2e6).
     */
    private static weaponSentTick = -1;
    private static weaponSentId = -1;

    /** An item or building was selected: the next weapon packet must go out even if it repeats this tick's. */
    static onItemSelected() {
        this.weaponSentTick = -1;
    }

    /** The tick and highest priority of the switches sent in it, for SWITCH_PRIORITY. */
    private static priorityTick = -1;
    private static tickPriority = -1;

    /** The last 4 weapon-changing switches (ring buffer, oldest at `next`), for the loop guard. */
    private static readonly loopIds = [0, 0, 0, 0];
    private static readonly loopTicks = [0, 0, 0, 0];
    private static loopCount = 0;
    private static loopNext = 0;
    private static loopSuppressUntil = -1;
    /** The tick hitOnce last asked for an attack. */
    private static lastAttackTick = -1;

    static selectWeapon(id: number = Client.weaponIndex, requiredSwitchCheck?: boolean, reason: WeaponSwitchReason = this.moduleReason) {
        // With requiredSwitchCheck, nothing is sent when we already hold it.
        if (requiredSwitchCheck && this.isHolding(id)) return;
        const previous = Client.weaponIndex;
        const tick = tickState.tick;
        // Every item select (digit keys too, via PacketManager) calls onItemSelected, so a re-select after an item passes.
        if (id === previous && id === this.weaponSentId && tick === this.weaponSentTick) {
            this.switchStats.duplicatesSuppressed++;
            return;
        }
        if (tick < this.loopSuppressUntil && LOOP_SUPPRESSIBLE.has(reason)) {
            // Holding it already: nothing was held back.
            if (id !== previous) {
                this.switchStats.loopSuppressed++;
                if (__DEV__) Actions.skip(`weapon switch (${reason}): A-B-A-B loop held back`);
            }
            return;
        }
        // Only weapon-changing switches take part: a re-send of the selected weapon decides nothing.
        if (id !== previous) {
            const priority = SWITCH_PRIORITY[reason];
            if (this.priorityTick !== tick) {
                this.priorityTick = tick;
                this.tickPriority = priority;
            } else if (priority < this.tickPriority) {
                this.switchStats.blockedSwitches++;
                if (__DEV__) Actions.skip(`weapon switch (${reason}): a higher-priority switch went out this tick`);
                this.switchStats.lastBlockedReason = reason;
                return;
            } else if (priority > this.tickPriority) {
                this.switchStats.priorityInversions++;
                this.tickPriority = priority;
            }
        }
        const previousReason = this.switchStats.lastReason;
        const priority =
            reason === "manual" ? ActionPriority.manual : reason === "placement" ? ActionPriority.placement : ActionPriority.combat;
        Actions.send("weapon", priority, reason, PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, id, true);
        Client.weaponIndex = id;
        this.weaponSentTick = tick;
        this.weaponSentId = id;
        // A re-send of the held weapon changed nothing, so it must not overwrite lastReason (Switch Back "last" reads it).
        if (id === previous) return;
        this.switchStats.lastReason = reason;
        this.switchStats.lastTick = tick;
        if (reason === "manual") return;
        // A combo (polearm then musket) must return to the weapon held before it, so only a switch that follows a "best"/"manual"/no switch records.
        if (
            reason !== "best" &&
            reason !== "placement" &&
            (previousReason === null || previousReason === "best" || previousReason === "manual")
        )
            this.weaponBeforeAutoSwitch = previous;
        this.recordSwitch(id, tick);
    }

    /** The weapon held before Falcon's last automatic switch (not counting Always Pick Best Weapon's), for "Switch Back To: Last". */
    static weaponBeforeAutoSwitch: number | null = null;

    /** Loop guard: automation going A-B-A-B within LOOP_WINDOW_TICKS with no attack holds back suppressible switches. */
    private static recordSwitch(id: number, tick: number) {
        const ids = this.loopIds,
            ticks = this.loopTicks;
        const slot = this.loopNext;
        ids[slot] = id;
        ticks[slot] = tick;
        this.loopNext = (slot + 1) & 3;
        if (this.loopCount < 4) this.loopCount++;
        if (this.loopCount < 4) return;

        const oldest = this.loopNext; // after the write, the oldest of the 4
        const a = ids[oldest]!,
            b = ids[(oldest + 1) & 3]!;
        const firstTick = ticks[oldest]!;
        if (
            a !== b &&
            ids[(oldest + 2) & 3] === a &&
            id === b &&
            tick - firstTick <= LOOP_WINDOW_TICKS &&
            this.lastAttackTick < firstTick
        ) {
            this.loopSuppressUntil = tick + 1 + LOOP_SUPPRESS_TICKS;
            this.loopCount = 0;
        }
    }

    /** Clears the loop guard (new game). */
    static resetSwitchGuard() {
        this.loopCount = 0;
        this.loopSuppressUntil = -1;
        this.lastAttackTick = -1;
        this.weaponBeforeAutoSwitch = null;
        this.priorityTick = -1;
        this.weaponSentTick = -1;
    }

    /** New life or connection: drops the weapon state the last one left (override, loop guard, Tank Spam, held weapon). */
    static resetLife(weapon = 0) {
        this.clearManualOverride();
        this.resetSwitchGuard();
        this.tankSpam = false;
        this.weaponSentId = -1;
        Client.weaponIndex = weapon;
    }

    /** True when we already hold weapon `id` (it was named needsWeaponSwitch, the opposite of what it returns). */
    static isHolding(id: number) {
        return Client.weaponIndex === id && Client.player.weaponIndex === id;
    }

    static sendAutoGather() {
        Actions.send("gather", ActionPriority.combat, "auto gather", PacketMap.CLIENT_TO_SERVER.AUTO_GATHER, 1);
    }

    static hitOnce() {
        if (Client.player.health <= 0) return;
        this.attackState.confirm = true;
        this.lastAttackTick = tickState.tick;
    }

    private static mainEnd() {
        clearKeep(ObjectBreaker.gameObjectQueue);
        this.moduleReason = "placement";
    }

    private static dropAttackAction() {
        this.switchStats.droppedActions++;
        if (__DEV__) Actions.skip("attack: dropped (manual override, hat switch not allowed or failed one tick)");
        AttackManager.stopAttackAction();
    }

    private static manageHitAction(currentKillAction: Readonly<AttackAction | undefined>) {
        if (!currentKillAction) return false;
        const nearestEnemy = tickState.enemyData.nearest;

        if (!HatSystem.allowHatSwitch()) {
            this.dropAttackAction();
            return false;
        }

        if (nearestEnemy && currentKillAction.reason === "oneTick") {
            const damages = nearestEnemy.damages;

            for (let i = 0; i < damages.length; i++) {
                const dmg = nearestEnemy.damages[i];
                if (dmg === undefined) continue;
                const dmgAfterSoldier = dmg / SOLDIER_DAMAGE_TAKEN;

                if (Math.abs(dmgAfterSoldier - TURRET_BULLET_DAMAGE) <= 0.001 || dmg === TURRET_BULLET_DAMAGE) {
                    // one tick failed (turret damage should register after all actions end lol)
                    this.dropAttackAction();
                    return false;
                }
            }
        }

        if (currentKillAction.reason !== "don't do 1234") tickState.activityList.push(currentKillAction.reason);

        const wpnId = currentKillAction.wpnId;
        if (
            this.weaponBeforeShot === null &&
            !currentKillAction.noAttack &&
            this.heldBeforeAttack !== wpnId &&
            getWeapon(wpnId).projectile !== undefined &&
            !Menu.getValue("selectBestWeapon")
        )
            this.weaponBeforeShot = this.heldBeforeAttack;

        this.selectWeapon(wpnId, false, "attack");
        // A defensive action kept under a manual override changed the weapon: go back to the hand pick afterwards.
        if (this.isManualOverride()) this.restoreOverridePending = true;
        if (!currentKillAction.noAttack) this.hitOnce();

        return true;
    }

    static postTick() {
        const player = Client.player;
        const currentKillAction = AttackManager.currentAttackAction;
        if (!currentKillAction) return;

        const wpnId = currentKillAction.wpnId;
        if (!currentKillAction.noAttack && player.weapons.includes(wpnId) && getWeapon(wpnId).projectile !== undefined)
            player.reloads[currentKillAction.wpnId] = 0;
    }

    private static bullHitSequence = AttackQueuePool.createAttackSequence();
    private static checkReload(group: 0 | 1) {
        const player = Client.player;
        const weapons = player.weapons;

        if (player.getReload(group) !== 1) {
            tickState.activityList.push(`reloading${group === 1 ? "Secondary" : "Primary"}`);
            this.selectWeapon(weapons[group], true, "reload");
            return true;
        }

        return false;
    }

    /** The weapon we held when Auto Break started, for "Restore Weapon After Break"; null when not breaking. */
    static weaponBeforeBreak: number | null = null;

    /**
     * "Restore Weapon After Break" (off by default): once the trap is gone and both weapons are reloaded, hold the weapon
     * we had before breaking. Skipped with "Always Pick Best Weapon", which picks the weapon itself.
     * During a manual override it always goes back to the hand-picked weapon, right when the trap is gone.
     */
    private static restoreWeaponAfterBreak(manualOverride = false) {
        let id = this.weaponBeforeBreak;
        if (id === null || Client.player.trap) return false;
        this.weaponBeforeBreak = null;
        this.weaponBeforeShot = null; // one restore, not a second switch next tick
        if (manualOverride) id = this.manualOverride.weapon;
        else if (!Menu.getValue("autoBreak:restoreWeapon") || Menu.getValue("selectBestWeapon")) return false;
        if (!Client.player.weapons.includes(id)) return false;
        this.selectWeapon(id, true, manualOverride ? "manual" : "restoreBreak");
        return true;
    }

    /** The weapon we held on the last tick without an attack, so a 2-step attack remembers the weapon from before it. */
    private static heldBeforeAttack = 0;
    /**
     * The weapon held before our own attack action chose a projectile weapon (musket); null when none. Set when the
     * action runs, without checking that the shot packet went out. Cleared by a digit-key pick (Hook.ts) and on death.
     */
    static weaponBeforeShot: number | null = null;

    /**
     * With "Always Pick Best Weapon" off: after our attack action chose a projectile weapon and both reloads are done,
     * hold the weapon we had before it, once.
     */
    private static restoreWeaponAfterShot() {
        const id = this.weaponBeforeShot;
        if (id === null) return false;
        this.weaponBeforeShot = null;
        if (Menu.getValue("selectBestWeapon") || !Client.player.weapons.includes(id)) return false;
        this.selectWeapon(id, true, "restoreShot");
        return true;
    }

    static main() {
        try {
            const player = Client.player;
            const weapons = player.weapons;
            const activityList = tickState.activityList;

            this.currentMode = "none";
            ObjectBreaker.resetTick();
            this.skinIndex = STORE_HAT_MAP.IGNORE;
            this.tailIndex = STORE_ACCESSORY_MAP.IGNORE;

            if (!AttackManager.currentAttackAction) this.heldBeforeAttack = Client.weaponIndex;

            // A manual override drops offensive attack actions (combos switch weapons) instead of running them.
            const manualOverride = this.isManualOverride();
            const action = AttackManager.currentAttackAction;
            if (action && this.dropsAttackAction(action)) this.dropAttackAction();
            else if (this.manageHitAction(action)) return;

            // The server's view: Client.weaponIndex stays 0 until we first switch ourselves.
            const heldBeforeBreak = player.weaponIndex;
            this.moduleReason = "autoBreak";
            if (player.trap && AutoBreaker.main()) {
                activityList.push("autoBreak");
                if (this.weaponBeforeBreak === null) this.weaponBeforeBreak = heldBeforeBreak;
                return;
            }

            if (this.tankSpam) {
                if (manualOverride) this.restoreOverridePending = true;
                this.currentMode = "tankspam";
                const bestId = Keybinds.isDown("override") ? (player.weapons[0] ?? NaN) : this.bestWeaponForBreak();
                this.selectWeapon(bestId, true, "tank");
                activityList.push("tankSpam");

                if (player.getReload(slot(bestId)) === 1) {
                    this.skinIndex = STORE_HAT_MAP.TANK_GEAR;
                    this.hitOnce();
                }
                return;
            }

            if (AutoGrinder.main()) {
                if (manualOverride) this.restoreOverridePending = true;
                this.currentMode = "autogrind";
                activityList.push("autoGrind");
                return;
            }

            if (Keybinds.isDown("bullSpam")) {
                if (manualOverride) this.restoreOverridePending = true;
                this.currentMode = "bullspam";
                activityList.push("bullSpam");
                const id = player.weapons[0];
                this.selectWeapon(id, true, "bull");

                if (player.getReload(0) === 1) {
                    this.skinIndex = STORE_HAT_MAP.BULL_HELMET;
                    AttackManager.prepareBullHitSequence(this.bullHitSequence);
                    AttackManager.setAttackAction(this.bullHitSequence[0]);
                    this.manageHitAction(AttackManager.currentAttackAction);
                }

                return;
            }

            // Everything below picks weapons on its own, so it waits while the user's hand pick stands; only the
            // weapon Auto Break, Tank Spam, Auto Grind or Bull Spam took goes back to the hand pick.
            if (manualOverride) {
                if (!this.restoreWeaponAfterBreak(true)) this.restoreOverrideWeapon();
                return;
            }

            this.moduleReason = "objectBreaker";
            if (ObjectBreaker.main()) {
                this.currentMode = ObjectBreaker.isObjectBreaking ? "object breaking" : "pit object breaking";
                activityList.push("objectBreaker");
                return;
            }

            if (this.checkReload(1)) return;
            if (this.checkReload(0)) return;
            if (this.restoreWeaponAfterBreak()) return;
            if (this.restoreWeaponAfterShot()) return;
            if (!Menu.getValue("selectBestWeapon")) return;

            const switchBack = Menu.getValue("selectBestWeapon:switchBack");
            const last = this.weaponBeforeAutoSwitch;
            if (switchBack === "primary" && weapons[0] !== undefined) {
                this.selectWeapon(weapons[0], true, "best");
            } else if (switchBack === "secondary" && weapons[1] !== undefined) {
                this.selectWeapon(weapons[1], true, "best");
            } else if (switchBack === "last" && last !== null && weapons.includes(last)) {
                this.selectWeapon(last, true, "best");
            } else if (
                weapons[1] === WEAPON_ID_MAP.GREAT_HAMMER &&
                (weapons[0] === WEAPON_ID_MAP.POLEARM || weapons[0] === WEAPON_ID_MAP.KATANA)
            ) {
                // "classic" (and the fallback when the chosen weapon is missing)
                this.selectWeapon(weapons[1], true, "best");
            } else {
                this.selectWeapon(weapons[0], true, "best");
            }
        } finally {
            this.mainEnd();
        }
    }
}
