import CombatModule from "@combat-utils/CombatModule";
import CombatUtils from "@combat-utils/CombatUtils";
import items, { WEAPON_ID_MAP, WEAPON_VARIANT_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_ID, STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import MovementPhysicsSimulator, { KnockbackSimAction, SimulationOptions } from "@simulation/MovementPhysicsSimulator";
import { PlayerSimulationState } from "@simulation/SimulationStates";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";
import inRange from "@utils/math/inRange";

type OneTickerSimActions = [
    [KnockbackSimAction]
];

export default class OneTicker extends CombatModule {
    private attackAction!: AttackQueue;
    private simActions: OneTickerSimActions = [
        [{
            type: "knockback",
            pos: { x: 0, y: 0 },
            knockPower: .5
        }]
    ];

    protected initialize() {
        this.attackAction = AttackQueuePool.createAttackQueue();

        const attackAction = this.attackAction;
        const firstAction = attackAction.sequence[0];
        const secondAction = attackAction.sequence[1];

        firstAction.skinData[0] = STORE_HAT_MAP.TURRET_GEAR;
        secondAction.skinData[0] = STORE_HAT_MAP.BULL_HELMET;
        firstAction.skinData[1] = secondAction.skinData[1] = false;

        firstAction.reason = secondAction.reason = "oneTick";
        firstAction.noAttack = true;
        firstAction.dontUse = false;
        secondAction.dontUse = false;

        attackAction.grade = Infinity;
        attackAction.cost = 3;
        attackAction.onSelect = () => { this.tapMode = false; };
    }

    readonly minDist = 204;
    tapMode = false;

    protected canExecute() {
        if (!Menu.getValue("dynamicOneTick") || !ModManager.enemyData.nearest) {
            this.tapMode = false;
            return false;
        }

        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.canUseHat(STORE_HAT_MAP.TURRET_GEAR)) return false;
        if (Client.player.trap || AutoBreaker.allSpikesBuffer.length) return false;
        // the sequence equips turret gear then bull helmet; without them the kill math is wrong
        const player = Client.player;
        return !player.clowned && !!player.skins[STORE_HAT_MAP.TURRET_GEAR] && !!player.skins[STORE_HAT_MAP.BULL_HELMET];
    }

    private static readonly possibleMovements = [0, null, Math.PI] as const;

    private getTickMode(moveIndex: number) {
        return moveIndex === 0 ? "to" : moveIndex === 1 ? "stop" : "away";
    }

    private commit(firstMove: number, firstWeapon: number, secondMove: number, secondWeapon: number) {
        // The Bull tick must need only its hat: the hit wing goes on with the Turret tick, or one tick earlier.
        if (!HatSystem.prepareHitWing()) return;
        const attackAction = this.attackAction;
        const firstAction = attackAction.sequence[0];
        const secondAction = attackAction.sequence[1];

        firstAction.wpnId = firstWeapon;
        firstAction.tickMode = this.getTickMode(firstMove);

        secondAction.wpnId = secondWeapon;
        secondAction.tickMode = this.getTickMode(secondMove);
        AttackManager.addAttackQueue(attackAction);
    }

    private willStayInSoldier(enemy: Player) {
        const bTickOffset = ModManager.serverTick - enemy.bullTick;
        if (enemy.shameCount > 0 && bTickOffset % 9 === 8) return false;
        if (enemy.clowned) return false;
        if (!enemy.findHat(STORE_HAT_MAP.TANK_GEAR)) return true;

        const wpnIndex = enemy.weaponIndex;
        const wpn = items.weapons[wpnIndex];
        if (!wpn) return true;
        const speed = enemy.getReloadSpeed(wpnIndex);
        const wpnReload = enemy.getReload(wpnIndex < 9 ? 0 : 1);

        const tickReload = ScriptConfig.SERVER_UPDATE_SPEED / speed;
        return wpnReload + tickReload < 1;
    }

    getMoveHat(): STORE_HAT_ID {
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;

        if (player.trap) {
            return STORE_HAT_MAP.IGNORE;
        }

        if (!nearestEnemy || player.weapons[0] !== WEAPON_ID_MAP.POLEARM) {
            this.tapMode = false;
            return STORE_HAT_MAP.IGNORE;
        }

        const distSq = getDistSq(nearestEnemy.real_position, player.real_position);
        if ((distSq < OneTicker.GO_TO_MIN_20_SQ || distSq > OneTicker.GO_TO_MAX_20_SQ) &&
            player.skins[STORE_HAT_MAP.BOOSTER_HAT]) return STORE_HAT_MAP.BOOSTER_HAT;
        if (distSq >= OneTicker.GO_TO_MIN_10_SQ && distSq <= OneTicker.GO_TO_MAX_10_SQ &&
            player.skins[STORE_HAT_MAP.TANK_GEAR]) return STORE_HAT_MAP.TANK_GEAR;
        return player.skins[STORE_HAT_MAP.SOLDIER_HELMET] ? STORE_HAT_MAP.SOLDIER_HELMET : STORE_HAT_MAP.IGNORE;
    }

    getMoveDir(peek = false) {
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest;
        const enemyAngle = ModManager.enemyData.angle;

        if (player.trap) {
            return null;
        }

        if (!nearestEnemy || player.weapons[0] !== WEAPON_ID_MAP.POLEARM) {
            if (!peek) this.tapMode = false;
            return null;
        }

        const distSq = getDistSq(nearestEnemy.real_position, player.real_position);

        if (distSq >= OneTicker.GO_TO_MIN_4_SQ && distSq <= OneTicker.GO_TO_MAX_4_SQ)
            return null;

        if (distSq < OneTicker.GO_TO_DIST_SQ) {
            return enemyAngle + Math.PI;
        }

        return enemyAngle;
    }

    static readonly MIN_DIST = 195;
    static readonly MAX_DIST = 265;

    static readonly MIN_DIST_SQ = this.MIN_DIST * this.MIN_DIST;
    static readonly MAX_DIST_SQ = this.MAX_DIST * this.MAX_DIST;

    private static readonly GO_TO_DIST = 204 + 10;
    private static readonly GO_TO_DIST_SQ = this.GO_TO_DIST * this.GO_TO_DIST;
    private static readonly GO_TO_MIN_20_SQ = (this.GO_TO_DIST - 20) ** 2;
    private static readonly GO_TO_MAX_20_SQ = (this.GO_TO_DIST + 20) ** 2;
    private static readonly GO_TO_MIN_10_SQ = (this.GO_TO_DIST - 10) ** 2;
    private static readonly GO_TO_MAX_10_SQ = (this.GO_TO_DIST + 10) ** 2;
    private static readonly GO_TO_MIN_4_SQ = (this.GO_TO_DIST - 4) ** 2;
    private static readonly GO_TO_MAX_4_SQ = (this.GO_TO_DIST + 4) ** 2;

    static canOneTick() {
        const player = Client.player;
        if (!Menu.getValue("dynamicOneTick") || player.trap) return false;
        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy || player.clowned || !player.skins[STORE_HAT_MAP.TURRET_GEAR] || !player.skins[STORE_HAT_MAP.BULL_HELMET]) return false;

        const primary = PlayerCombatManager.fetch(player, 0);
        if (primary.reload !== 1 || primary.dmg * 1.5 + 25 < nearestEnemy.health) return false;

        const turretReloadPerTick = ScriptConfig.SERVER_UPDATE_SPEED / ScriptConfig.TURRET_GEAR_RELOAD;
        if (player.getReload(2) + turretReloadPerTick < 1) return false;

        return CombatUtils.canTurretHit(nearestEnemy);
    }

    protected execute() {
        const player = Client.player;
        const nearestEnemy = ModManager.enemyData.nearest!;
        const enemyAngle = ModManager.enemyData.angle;

        const primary = PlayerCombatManager.fetch(player, 0);
        const isDiamondPolearm = primary.id === WEAPON_ID_MAP.POLEARM && primary.variant >= WEAPON_VARIANT_MAP.DIAMOND;
        const isRubyKatana = primary.id === WEAPON_ID_MAP.KATANA && primary.variant >= WEAPON_VARIANT_MAP.RUBY;
        const isUsingCorrectWeapon = isDiamondPolearm || isRubyKatana;

        if (!isUsingCorrectWeapon || (this.tapMode && primary.id === WEAPON_ID_MAP.KATANA)) {
            this.tapMode = false;
            return;
        }

        if (primary.reload !== 1) return;

        const turretReloadPerTick = ScriptConfig.SERVER_UPDATE_SPEED / ScriptConfig.TURRET_GEAR_RELOAD;
        if (!(player.getReload(2) + turretReloadPerTick >= 1)) return;

        const minDistSq = this.minDist * this.minDist;
        const distanceSq = getDistSq(nearestEnemy.real_position, player.real_position);
        if (!inRange(distanceSq, OneTicker.MIN_DIST_SQ, OneTicker.MAX_DIST_SQ)) return;
        if (!CombatUtils.canTurretHit(nearestEnemy)) return;

        const playerState = player.getSimulationState();
        const possibleMovements = OneTicker.possibleMovements;
        const ignoreHats = Menu.getValue("oneTickIgnoreHats");

        const enemyMoveDir = getDistSq(nearestEnemy.real_position, nearestEnemy.next_position) <= 3 ?
            null : getDir(nearestEnemy.next_position, nearestEnemy.real_position);

        let enemyState = MovementPhysicsSimulator.simTick(nearestEnemy.getSimulationState(), enemyMoveDir);
        let firstStepState: PlayerSimulationState | undefined;
        let firstMove = 0;
        playerState.skinIndex = STORE_HAT_MAP.TURRET_GEAR;

        for (let i = 0, len = possibleMovements.length; i < len; i++) {
            const moveModifier = possibleMovements[i];
            const moveDir = typeof moveModifier !== "number" ? null : enemyAngle + moveModifier;
            const state = MovementPhysicsSimulator.simTick(playerState, moveDir);
            if (getDistSq(state, enemyState) <= minDistSq) continue;

            firstMove = i;
            firstStepState = state;
            break;
        }

        if (!firstStepState) return;

        const firstWeapon = firstStepState.weaponIndex;
        const primaryRange = items.weapons[primary.id].range - 2;
        firstStepState.skinIndex = STORE_HAT_MAP.BULL_HELMET;

        let secondStepState: PlayerSimulationState | undefined;
        let secondMove = 0;
        let secondWeapon = 0;
        enemyState = MovementPhysicsSimulator.simTick(enemyState, enemyMoveDir);
        const stepTwoEnemyAngle = getDir(enemyState, firstStepState);
        firstStepState.weaponIndex = primary.id;

        for (let i = 0, len = possibleMovements.length; i < len; i++) {
            const moveModifier = possibleMovements[i];
            const moveDir = typeof moveModifier !== "number" ? null : stepTwoEnemyAngle + moveModifier;

            const state = MovementPhysicsSimulator.simTick(firstStepState, moveDir);

            if (!CombatUtils.getCombatDistance(state, enemyState, primaryRange)) continue;
            secondMove = i;
            secondStepState = state;
            // Read now: sim states come from a shared ring buffer.
            secondWeapon = state.weaponIndex;
            break;
        }

        if (!secondStepState) return;

        let totalDmg = 25 + primary.dmg * 1.5;
        const bTickOffset = ModManager.serverTick - nearestEnemy.bullTick;

        if (bTickOffset % 9 === 8) totalDmg += 5;

        if (!nearestEnemy.trap || nearestEnemy.damages.length) {
            const order = PlayerStateManager.placementMap;
            const isFasterExecution = PlayerStateManager.updatesBefore(order.get(player.sid), order.get(nearestEnemy.sid));

            const knockbackAction = this.simActions[0][0];
            knockbackAction.pos.x = secondStepState.x;
            knockbackAction.pos.y = secondStepState.y;
            knockbackAction.knockPower = primary.totalKnock;
            knockbackAction.dontUse = !isFasterExecution;

            const simResult = MovementPhysicsSimulator.simulate(enemyState, this.simActions, 1, SimulationOptions.get().toggleGatherRawDamage());
            totalDmg += simResult.totalDamage;
        }

        if (!ignoreHats) {
            const skin = nearestEnemy.skinIndex;
            const wasSoldier = nearestEnemy.lastSkinIndex === STORE_HAT_MAP.SOLDIER_HELMET;
            const soldier = skin === STORE_HAT_MAP.SOLDIER_HELMET ||
                (wasSoldier && (nearestEnemy.clowned || skin === STORE_HAT_MAP.TANK_GEAR));
            if (soldier && this.willStayInSoldier(nearestEnemy)) totalDmg *= .75;
            if (skin === STORE_HAT_MAP.EMP_HELMET) totalDmg -= 25;
        }
        // totalDmg already has the enemy's Soldier/EMP applied above; compare with real health.
        if (!(nearestEnemy.health > 0) || totalDmg < nearestEnemy.health) return;

        this.commit(firstMove, firstWeapon, secondMove, secondWeapon);
    }

    update() { }
}
