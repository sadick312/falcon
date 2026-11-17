import { getWeapon, WEAPON_ID_MAP } from "@constants/items";
import { STORE_ACCESSORY_ID, STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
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

type CombatControllerMode = "autobreak" | "tankspam" | "autobreakspike" | "bullspam" | "autogrind" | "object breaking" | "pit object breaking" | "none";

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
    static manualOverride = { active: false, untilTick: Infinity, weapon: 0 };

    /** Attack action reasons that defend us (DefensiveKnockbacker, AntiBuller): a manual override keeps them. */
    static readonly DEFENSIVE_ATTACK_REASONS: ReadonlySet<string> = new Set(["defKB", "pAB"]);

    /** Whether a manual override drops this attack action (every one but the defensive ones). */
    static dropsAttackAction(action: Readonly<AttackAction>) {
        return this.isManualOverride() && !this.DEFENSIVE_ATTACK_REASONS.has(action.reason);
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
        this.manualOverride.untilTick = Menu.getValue("manualOverride:resume") === "seconds"
            ? tickState.tick + Math.ceil(seconds * 1000 / ScriptConfig.SERVER_UPDATE_SPEED)
            : Infinity;
        // The hand pick replaces the weapon Auto Break meant to go back to (Hook.ts clears weaponBeforeShot).
        this.weaponBeforeBreak = null;
    }

    static clearManualOverride() {
        this.manualOverride.active = false;
        this.manualOverride.untilTick = Infinity;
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

        if (mode === "id")
            return hasHammer ? WEAPON_ID_MAP.GREAT_HAMMER : (weapons[0] ?? NaN);

        return (hasHammer ? 1 : 0) as (0 | 1 | 2);
    }

    static selectWeapon(id: number = Client.weaponIndex, requiredSwitchCheck?: boolean) {
        // With requiredSwitchCheck, nothing is sent when we already hold it.
        if (requiredSwitchCheck && this.isHolding(id)) return;
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, id, true);
        Client.weaponIndex = id;
    }

    /** True when we already hold weapon `id` (it was named needsWeaponSwitch, the opposite of what it returns). */
    static isHolding(id: number) {
        return Client.weaponIndex === id && Client.player.weaponIndex === id;
    }

    static sendAutoGather() {
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.AUTO_GATHER, 1);
    }

    static hitOnce() {
        if (Client.player.health <= 0) return;
        this.attackState.confirm = true;
    }

    private static mainEnd() {
        ObjectBreaker.gameObjectQueue.length = 0;
    }

    private static manageHitAction(currentKillAction: Readonly<AttackAction | undefined>) {
        if (!currentKillAction) return false;
        const nearestEnemy = tickState.enemyData.nearest;

        if (!HatSystem.allowHatSwitch()) {
            AttackManager.stopAttackAction();
            return false;
        }

        if (nearestEnemy && currentKillAction.reason === "oneTick") {
            const damages = nearestEnemy.damages;

            for (let i = 0; i < damages.length; i++) {
                const dmg = nearestEnemy.damages[i];
                if (dmg === undefined) continue;
                const dmgAfterSoldier = dmg / SOLDIER_DAMAGE_TAKEN;

                if (Math.abs(dmgAfterSoldier - TURRET_BULLET_DAMAGE) <= .001 || dmg === TURRET_BULLET_DAMAGE) {
                    // one tick failed (turret damage should register after all actions end lol)
                    AttackManager.stopAttackAction();
                    return false;
                }
            }
        }

        if (currentKillAction.reason !== "don't do 1234")
            tickState.activityList.push(currentKillAction.reason);

        const wpnId = currentKillAction.wpnId;
        if (this.weaponBeforeShot === null && !currentKillAction.noAttack && this.heldBeforeAttack !== wpnId &&
            getWeapon(wpnId).projectile !== undefined && !Menu.getValue("selectBestWeapon"))
            this.weaponBeforeShot = this.heldBeforeAttack;

        this.selectWeapon(wpnId);
        if (!currentKillAction.noAttack)
            this.hitOnce();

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
            this.selectWeapon(weapons[group], true);
            return true;
        }

        return false;
    };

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
        this.selectWeapon(id, true);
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
        this.selectWeapon(id, true);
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
            if (action && this.dropsAttackAction(action)) AttackManager.stopAttackAction();
            else if (this.manageHitAction(action)) return;

            // The server's view: Client.weaponIndex stays 0 until we first switch ourselves.
            const heldBeforeBreak = player.weaponIndex;
            if (player.trap && AutoBreaker.main()) {
                activityList.push("autoBreak");
                if (this.weaponBeforeBreak === null) this.weaponBeforeBreak = heldBeforeBreak;
                return;
            }

            if (this.tankSpam) {
                this.currentMode = "tankspam";
                const bestId = Keybinds.isDown("override") ? (player.weapons[0] ?? NaN) : this.bestWeaponForBreak();
                this.selectWeapon(bestId, true);
                activityList.push("tankSpam");

                if (player.getReload(bestId < 9 ? 0 : 1) === 1) {
                    this.skinIndex = STORE_HAT_MAP.TANK_GEAR;
                    this.hitOnce();
                }
                return;
            }

            if (AutoGrinder.main()) {
                this.currentMode = "autogrind";
                activityList.push("autoGrind");
                return;
            }

            if (Keybinds.isDown("bullSpam")) {
                this.currentMode = "bullspam";
                activityList.push("bullSpam");
                const id = player.weapons[0];
                this.selectWeapon(id, true);

                if (player.getReload(0) === 1) {
                    this.skinIndex = STORE_HAT_MAP.BULL_HELMET;
                    AttackManager.prepareBullHitSequence(this.bullHitSequence);
                    AttackManager.setAttackAction(this.bullHitSequence[0]);
                    this.manageHitAction(AttackManager.currentAttackAction);
                }

                return;
            }

            // Everything below picks weapons on its own, so it waits while the user's hand pick stands; only the
            // weapon Auto Break took goes back to the hand pick.
            if (manualOverride) {
                this.restoreWeaponAfterBreak(true);
                return;
            }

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

            if (weapons[1] === WEAPON_ID_MAP.GREAT_HAMMER && (weapons[0] === WEAPON_ID_MAP.POLEARM || weapons[0] === WEAPON_ID_MAP.KATANA)) {
                this.selectWeapon(weapons[1], true);
            } else {
                this.selectWeapon(weapons[0], true);
            }
        } finally {
            this.mainEnd();
        }
    }
}