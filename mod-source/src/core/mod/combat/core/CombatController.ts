import { ais } from "@constants/Ai";
import items, { WEAPON_ID_MAP } from "@constants/items";
import { STORE_ACCESSORY_MAP, STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackAction } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ObjectBreaker from "@core/mod/defense/modules/ObjectBreaker";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import AutoGrinder from "@placing/modules/AutoGrinder";
import PacketMap from "@root/utils/socket/PacketMap";
import TickArbiter, { ArbiterPriority, ArbiterSlot } from "@core/utils/TickArbiter";
import ComboTelemetry from "@core/utils/ComboTelemetry";
import { Input } from "@ui/Hook";
import withinDist from "@utils/geometry/withinDist";

type CombatControllerMode = "autobreak" | "tankspam" | "autobreakspike" | "bullspam" | "autogrind" | "object breaking" | "pit object breaking" | "none";

export default class CombatController {
    static tankSpam = false;
    static manualAutoGather = false;
    static attackState = {
        confirm: false,
        status: false
    };

    static mustBeSoldier = false;
    static currentMode: CombatControllerMode = "none";
    private static requestedHat: STORE_HAT_ID = STORE_HAT_MAP.IGNORE;
    private static readonly hatPriorities = {
        grind: ArbiterPriority.UTILITY, spam: ArbiterPriority.PRESSURE,
        breaker: ArbiterPriority.TRAP, escape: ArbiterPriority.ESCAPE
    } as const;

    static get skinIndex() { return this.requestedHat; }

    static requestHat(id: STORE_HAT_ID, owner: keyof typeof CombatController.hatPriorities) {
        const priority = this.hatPriorities[owner];
        if (TickArbiter.propose(ArbiterSlot.HAT, priority, owner, id)) this.requestedHat = id;
    }
    static suppressAttackThisTick = false;
    static weaponSelectRequested = false;
    private static lastWalkHold = -Infinity;

    static beginTick() {
        this.currentMode = "none";
        this.requestedHat = STORE_HAT_MAP.IGNORE;
        TickArbiter.discard(ArbiterSlot.HAT);
        this.mustBeSoldier = false;
        this.attackState.confirm = false;
        this.suppressAttackThisTick = false;
        this.weaponSelectRequested = false;
    }

    static suppressAttack() {
        this.attackState.confirm = false;
        this.suppressAttackThisTick = true;
    }

    static reset() {
        this.beginTick();
        this.tankSpam = false;
        this.manualAutoGather = false;
        this.attackState.status = false;
        this.lastWalkHold = -Infinity;
    }

    static bestWeaponForBreak(): number;
    static bestWeaponForBreak(mode: "id"): number;
    static bestWeaponForBreak(mode: "group"): 0 | 1 | 2;

    static bestWeaponForBreak(mode: "id" | "group" = "id"): number | (0 | 1 | 2) {
        const weapons = Client.player.weapons;
        const hasHammer = weapons[1] === WEAPON_ID_MAP.GREAT_HAMMER;

        if (mode === "id")
            return hasHammer ? WEAPON_ID_MAP.GREAT_HAMMER : weapons[0];

        return (hasHammer ? 1 : 0) as (0 | 1 | 2);
    }

    private static planningWeapon = false;

    static selectWeapon(id: number = Client.weaponIndex, requiredSwitchCheck?: boolean, temporary = false) {
        // Temporary item swaps must be restored in order, even after the
        // combat choice has already been committed.
        if (this.planningWeapon && !temporary && requiredSwitchCheck) {
            const escape = this.currentMode === "autobreak" || this.currentMode === "autobreakspike";
            const kill = AttackManager.currentAttackAction;
            const priority = escape ? ArbiterPriority.ESCAPE : kill ? ArbiterPriority.KILL : ArbiterPriority.PRESSURE;
            TickArbiter.propose(ArbiterSlot.HELD_ITEM, priority, escape ? "escape" : kill ? "combat" : "weapon", id);
            return;
        }
        if (requiredSwitchCheck && this.needsWeaponSwitch(id)) return;
        this.sendWeapon(id);
    }

    private static sendWeapon(id: number) {
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, id, true);
        this.weaponSelectRequested = true;
        Client.weaponIndex = id;
    }

    /** Despite the name: true when `id` is already in hand, so a select can be skipped. */
    static needsWeaponSwitch(id: number) {
        const player = Client.player;
        // The server keeps weaponIndex while an item is held (buildIndex >= 0): a manual item key (1-9) or a
        // place the server rejected leaves the item in hand, and every "hit" then tries to place it instead
        // of swinging. Only skip the select when the server shows no item held.
        return Client.weaponIndex === id && player.weaponIndex === id && !(player.buildIndex >= 0);
    }

    static sendAutoGather() {
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.AUTO_GATHER, 1);
    }

    static hitOnce() {
        if (Client.player.health <= 0 || this.suppressAttackThisTick) return;
        this.attackState.confirm = true;
    }

    private static mainEnd() {
        ObjectBreaker.gameObjectQueue.length = 0;
    }

    private static hasWeapon(weapons: readonly number[], wpnId: number) {
        return weapons[0] === wpnId || weapons[1] === wpnId;
    }

    private static manageHitAction(currentKillAction: Readonly<AttackAction | undefined>) {
        if (!currentKillAction) return false;
        const skin = currentKillAction.skinData;
        const hatIncompatible = !skin[1] && !HatSystem.canUseHat(skin[0]);

        if (!this.hasWeapon(Client.player.weapons, currentKillAction.wpnId) || hatIncompatible) {
            AttackManager.stopAttackAction(hatIncompatible ? "hatIncompatible" : "weaponMissing");
            return false;
        }

        const nearestEnemy = currentKillAction.reason === "oneTick" && ModManager.enemyData.nearest;
        if (nearestEnemy) {
            const damages = nearestEnemy.damages;

            for (let i = 0; i < damages.length; i++) {
                const dmg = damages[i];
                const dmgAfterSoldier = dmg / .75;

                if (Math.abs(dmgAfterSoldier - 25) <= .001 || dmg === 25) {
                    // one tick failed (turret damage should register after all actions end lol)
                    AttackManager.stopAttackAction("oneTickTurretEarly");
                    return false;
                }
            }
        }

        if (currentKillAction.reason !== "don't do 1234")
            ModManager.activityList.push(currentKillAction.reason);
        if (ComboTelemetry.enabled) ComboTelemetry.onStep(currentKillAction);

        // Skip the select when the server already shows this weapon in hand (no item held): it was resent every
        // tick of a kill action, and an unused select leaves the WEAPON_SELECT budget free for heal/place.
        this.selectWeapon(currentKillAction.wpnId, true);
        if (currentKillAction.noAttack) {
            this.suppressAttack();
        } else {
            this.hitOnce();
        }

        return true;
    }

    static reconcileDefense() {
        const action = AttackManager.currentAttackAction;
        if (!action) return;

        const forcedHat = HatSystem.forcedDefenseHat();
        if (forcedHat === STORE_HAT_MAP.IGNORE) return;

        const requestedId = action.skinData[0];
        const isAccessory = action.skinData[1];
        if (isAccessory || requestedId === forcedHat) return;

        this.suppressAttack();
        AttackManager.stopAttackAction("defenseCancelAttack");
        ModManager.activityList.push("defenseCancelAttack");
    }

    static verifyEquipment() {
        const action = AttackManager.currentAttackAction;
        if (!this.attackState.confirm) return;
        if (!action) {
            // Plain mode hit: only Monkey Tail is checked; there is no required hat.
            if (!HatSystem.monkeyBlocksHit) return;
            this.suppressAttack();
            ModManager.activityList.push("waitForEquipment");
            return;
        }
        const required = action.skinData[0];
        const tail = HatSystem.wornTail();
        const ready = action.skinData[1] ? tail === required :
            required === STORE_HAT_MAP.IGNORE || (!Client.player.clowned && HatSystem.wornHat() === required);
        if (ready && tail !== STORE_ACCESSORY_MAP.MONKEY_TAIL) return;

        this.suppressAttack();
        if (ComboTelemetry.enabled) ComboTelemetry.onDefer();
        AttackManager.deferCurrentHit();
        ModManager.activityList.push("waitForEquipment");
    }

    static postTick() {
        const player = Client.player;
        if (!player) return;
        const currentKillAction = AttackManager.currentAttackAction;
        if (
            !currentKillAction &&
            this.attackState.confirm &&
            (this.currentMode === "object breaking" || this.currentMode === "pit object breaking") &&
            this.skinIndex === STORE_HAT_MAP.TANK_GEAR &&
            ModManager.tick !== this.lastWalkHold + 1 &&
            (!HatSystem.canUseHat(STORE_HAT_MAP.TANK_GEAR) || HatSystem.wornHat() !== STORE_HAT_MAP.TANK_GEAR)
        ) {
            this.lastWalkHold = ModManager.tick;
            this.suppressAttack();
        }
    }

    static commitProjectileReload() {
        const action = AttackManager.currentAttackAction;
        const player = Client.player;
        if (!player || !action || action.noAttack) return;
        if (this.suppressAttackThisTick || !this.attackState.status) return;

        const wpnId = action.wpnId;
        if (this.hasWeapon(player.weapons, wpnId) && items.weapons[wpnId]?.projectile !== undefined) {
            player.reloads[wpnId] = 0;
        }
    }

    private static bullHitSequence = AttackQueuePool.createAttackSequence();
    private static checkReload(group: 0 | 1) {
        const player = Client.player;
        const weaponId = player.weapons[group];

        if (typeof weaponId !== "number" || player.getReload(group) === 1) return false;

        ModManager.activityList.push(group === 1 ? "reloadingSecondary" : "reloadingPrimary");
        this.selectWeapon(weaponId, true);
        return true;
    }

    private static tankSpamTargetBuf = { hasAny: false, hasBuilding: false };

    private static scanTankSpamTargets(weaponId: number) {
        const res = this.tankSpamTargetBuf;
        res.hasAny = false;
        res.hasBuilding = false;

        const player = Client.player;
        const range = (items.weapons[weaponId]?.range ?? 65) + 45;
        const playerPos = player.real_position;
        const playerNext = player.next_position;
        const closeObjects = ObjectManager.pool.placementCandidates(playerPos, range, playerNext);

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const obj = closeObjects[i];
            if (!obj.active || obj.isGhost) continue;
            if (res.hasAny && !obj.hasHealth) continue;

            const hitDist = range + obj.scale;
            if (!withinDist(playerPos, obj, hitDist) && !withinDist(playerNext, obj, hitDist)) continue;

            res.hasAny = true;
            if (obj.hasHealth) {
                res.hasBuilding = true;
                return res;
            }
        }

        if (res.hasAny) return res;

        const nearestEnemy = ModManager.enemyData.nearest;
        if (nearestEnemy && withinDist(playerPos, nearestEnemy.real_position, range + nearestEnemy.scale)) {
            res.hasAny = true;
            return res;
        }

        const aiList = ais.all;
        for (let i = 0, len = aiList.length; i < len; i++) {
            const ai = aiList[i];
            if (ai.visible && withinDist(playerPos, ai.real_position, range + ai.scale)) {
                res.hasAny = true;
                return res;
            }
        }

        return res;
    }

    static main() {
        this.planningWeapon = true;
        try {
            this.planCombat();
        } catch (error) {
            TickArbiter.discard(ArbiterSlot.HELD_ITEM);
            TickArbiter.discard(ArbiterSlot.HAT);
            this.requestedHat = STORE_HAT_MAP.IGNORE;
            this.mustBeSoldier = false;
            throw error;
        } finally {
            this.planningWeapon = false;
        }
        // A throwing plan never reaches this point. Select before equipment,
        // placement and aim, and keep the budget free for a no-op.
        const slot = ArbiterSlot.HELD_ITEM;
        const id = TickArbiter.value(slot);
        if (id != null && TickArbiter.finalize(slot) && !this.needsWeaponSwitch(id)) this.sendWeapon(id);
    }

    private static planCombat() {
        try {
            const player = Client.player;
            if (!player) return;
            const weapons = player.weapons;
            const activityList = ModManager.activityList;

            this.currentMode = "none";
            this.mustBeSoldier = false;

            if (this.manageHitAction(AttackManager.currentAttackAction)) return;

            if (player.trap && AutoBreaker.main()) {
                activityList.push("autoBreak");
                return;
            }

            if (this.tankSpam) {
                activityList.push("tankSpam");
                const bestId = Input.keys["ShiftLeft"] ? weapons[0] : this.bestWeaponForBreak();

                // Standing still always permits a hit and Tank Gear.
                // Walking requires a target, and Tank Gear requires a building.
                const isStill = typeof MovementManager.getMoveDir(true) !== "number";
                const targets = isStill ? this.tankSpamTargetBuf : this.scanTankSpamTargets(bestId);

                if (targets.hasAny || isStill) {
                    this.currentMode = "tankspam";
                    this.selectWeapon(bestId, true);

                    if (player.getReload(bestId < 9 ? 0 : 1) === 1) {
                        if (targets.hasBuilding || isStill) this.requestHat(STORE_HAT_MAP.TANK_GEAR, "spam");
                        this.hitOnce();
                    } else if (isStill && !ModManager.enemyData.nearest && !player.turretThreats &&
                        HatSystem.wornHat() === STORE_HAT_MAP.TANK_GEAR) {
                        this.requestHat(STORE_HAT_MAP.TANK_GEAR, "spam");
                    }
                    return;
                }
            }

            if (Input.keys["Space"]) {
                this.currentMode = "bullspam";
                activityList.push("bullSpam");
                const id = weapons[0];
                const hat = AttackManager.getBullHitHat(id);
                if (!HatSystem.canUseHat(hat)) return;
                if (player.getReload(0) === 1) {
                    this.requestHat(hat, "spam");
                    AttackManager.prepareBullHitSequence(this.bullHitSequence);
                    AttackManager.setAttackAction(this.bullHitSequence[0]);
                    this.manageHitAction(AttackManager.currentAttackAction);
                } else {
                    this.selectWeapon(id, true);
                }

                return;
            }

            if (AutoGrinder.main()) {
                this.currentMode = "autogrind";
                activityList.push("autoGrind");
                return;
            }

            if (ObjectBreaker.main()) {
                this.currentMode = ObjectBreaker.isObjectBreaking ? "object breaking" : "pit object breaking";
                activityList.push("objectBreaker");
                return;
            }

            if (this.checkReload(1)) return;
            if (this.checkReload(0)) return;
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
