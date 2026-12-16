import items, { WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerCombatManager, { WeaponFetchData } from "@core/logic/players/core/PlayerCombatManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import MovementPhysicsSimulator, { DamageSimAction, KnockbackSimAction, SimulationOptions, SimulationResult } from "@core/mod/simulation/MovementPhysicsSimulator";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";
import lineInRect from "@utils/geometry/lineInRect";
import withinDist from "@utils/geometry/withinDist";

type AutoInstakillerSimActions = [
    [DamageSimAction, DamageSimAction, KnockbackSimAction],
    [DamageSimAction, DamageSimAction, KnockbackSimAction, KnockbackSimAction, KnockbackSimAction],
    [KnockbackSimAction, KnockbackSimAction]
];

export default class AutoInstakiller extends CombatModule {
    private normalAttackAction!: AttackQueue;
    private reverseAttackAction!: AttackQueue;

    private createAction(action: AttackQueue, firstHat: number, secondHat: number) {
        const firstAction = action.sequence[0];
        const secondAction = action.sequence[1];

        firstAction.skinData[0] = firstHat;
        secondAction.skinData[0] = secondHat;
        firstAction.dontUse = secondAction.dontUse = false;
    }

    protected initialize() {
        this.normalAttackAction = AttackQueuePool.createAttackQueue();
        this.reverseAttackAction = AttackQueuePool.createAttackQueue();

        const normalAttackAction = this.normalAttackAction;
        const reverseAttackAction = this.reverseAttackAction;

        this.createAction(normalAttackAction, STORE_HAT_MAP.BULL_HELMET, STORE_HAT_MAP.TURRET_GEAR);
        this.createAction(reverseAttackAction, STORE_HAT_MAP.TURRET_GEAR, STORE_HAT_MAP.BULL_HELMET);
        normalAttackAction.cost = reverseAttackAction.cost = 3;
        normalAttackAction.onSelect = reverseAttackAction.onSelect = () => {
            AttackManager.autoInstaToggle = false;
        };
    }

    protected canExecute() {
        if (AttackManager.isAttacking()) return false;
        if (!ModManager.enemyData.nearest) return false;
        const player = Client.player;
        // both sequences need turret gear (25 dmg) and bull helmet; without them the insta cannot kill
        if (player.clowned || !player.skins[STORE_HAT_MAP.TURRET_GEAR] || !player.skins[STORE_HAT_MAP.BULL_HELMET]) return false;
        if (AttackManager.autoInstaToggle) return true;
        if (AttackManager.placeIntent.retrap) return false;
        if (!Menu.getValue("attackFactoringKB:insta")) return false;
        if (player.trap && (!Menu.getValue("attackFactoringKB:insta:allowInTrap") || AutoBreaker.allSpikesBuffer.length))
            return false;

        return true;
    }

    private simulationActions: AutoInstakillerSimActions = [
        [{
            type: "damage",
            damage: 0
        }, {
            type: "damage",
            dontUse: true,
            damage: 0
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }],
        [{
            type: "damage",
            damage: 0
        }, {
            type: "damage",
            dontUse: true,
            damage: 0
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }],
        [{
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }, {
            type: "knockback",
            dontUse: true,
            pos: { x: 0, y: 0 },
            knockPower: 99
        }]
    ];

    private modifySimulationActions(player: Player, nearestEnemy: Player, reverse: boolean, hasProjectile: boolean, primary: WeaponFetchData, secondary: WeaponFetchData) {
        const order = PlayerStateManager.placementMap;
        const sameTick = PlayerStateManager.updatesBefore(order.get(player.sid), order.get(nearestEnemy.sid));
        const first = this.simulationActions[0];
        const second = this.simulationActions[1];
        const third = this.simulationActions[2];

        // The first damage action in steps one and two is always enabled.
        first[1].dontUse = !reverse;
        second[1].dontUse = reverse;

        const firstKnockNow = sameTick && !(reverse && hasProjectile);
        first[2].dontUse = !firstKnockNow;
        second[2].dontUse = firstKnockNow;
        const firstKnock = firstKnockNow ? first[2] : second[2];

        if (reverse) {
            // first tick
            first[0].damage = 25;
            first[1].damage = secondary.dmg;
            firstKnock.pos = hasProjectile ? player.next_position : player.real_position;
            firstKnock.knockPower = secondary.totalKnock;
            const turret = second[3];
            turret.dontUse = false;
            turret.pos = player.real_position;
            turret.knockPower = .3;

            // second tick
            second[0].damage = primary.dmg * 1.5;
            second[4].dontUse = !sameTick;
            third[0].dontUse = sameTick;
            third[1].dontUse = true;
            const primaryKnock = sameTick ? second[4] : third[0];
            primaryKnock.pos = player.next_position;
            primaryKnock.knockPower = primary.totalKnock;
        } else {
            // first tick
            first[0].damage = primary.dmg * 1.5;
            firstKnock.pos = player.real_position;
            firstKnock.knockPower = primary.totalKnock;

            // second tick
            second[0].damage = 25;
            second[1].damage = secondary.dmg;
            second[3].dontUse = !sameTick;
            second[4].dontUse = true;
            third[1].dontUse = sameTick;
            const turret = third[0];
            turret.dontUse = false;
            turret.pos = player.next_position;
            turret.knockPower = .3;
            const secondaryKnock = sameTick ? second[3] : third[1];
            secondaryKnock.pos = player.next_position;
            secondaryKnock.knockPower = secondary.totalKnock;
        }

        return third[0].dontUse && third[1].dontUse ? 2 : 3;
    }

    private isTrapPush(player: Player, nearestEnemy: Player, simResult: Readonly<SimulationResult>) {
        const simTrap = simResult.trap;
        if (!simTrap || player.trap) return false;

        if (!nearestEnemy.wasTrapped && (player.weapons[0] === WEAPON_ID_MAP.STICK || player.weapons[0] === WEAPON_ID_MAP.DAGGERS)) {
            return false;
        }

        if (!Client.isFriendly(simTrap.ownerSID ?? -1)) return false;

        const playerPos = player.real_position;
        const maxRange = 200;
        const goldHammerDamage = 272.25;
        if (!withinDist(playerPos, simTrap, maxRange) || simTrap.health <= goldHammerDamage) return false;

        const closeObjects = ObjectManager.pool.closeObjects;
        const desertTop = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
        let isPushable = false;
        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];

            if (!gameObject.active || gameObject.isGhost || gameObject.health <= goldHammerDamage) continue;

            if (!isPushable && (gameObject.type === 1 || gameObject.dmg)) {
                const isCactus = gameObject.type === 1 && gameObject.y >= desertTop;

                if ((isCactus || gameObject.dmg) &&
                    withinDist(simTrap, gameObject, gameObject.scale + 65) &&
                    (isCactus || !Client.isTeam(nearestEnemy, gameObject.ownerSID ?? -1))) {
                    isPushable = true;
                }
            }

            if (gameObject.ignoreCollision && !(gameObject.boostSpeed || gameObject.teleport)) continue;
            if (!withinDist(playerPos, gameObject, maxRange)) continue;
            const tmpScale = gameObject.getScale(.6);
            if (lineInRect(
                gameObject.x - tmpScale,
                gameObject.y - tmpScale,
                gameObject.x + tmpScale,
                gameObject.y + tmpScale,
                playerPos.x,
                playerPos.y,
                simTrap.x,
                simTrap.y
            )) {
                return false;
            }
        }

        return isPushable;
    }

    protected execute() {
        const player = Client.player;

        const weapons = player.weapons;
        if (weapons.length !== 2 || !items.weapons[weapons[1]]) return;

        const nearestEnemy = ModManager.enemyData.nearest;
        if (!nearestEnemy) return;
        if (nearestEnemy.trap && !AttackManager.autoInstaToggle) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        const secondary = PlayerCombatManager.fetch(player, 1);

        if (primary.reload !== 1 || secondary.reload !== 1 || player.getReload(2) !== 1) return;
        if (primary.id === WEAPON_ID_MAP.TOOL_HAMMER) return;

        const secondaryWeapon = items.weapons[secondary.id];
        if (!secondaryWeapon) return;

        const hasGreatHammer = secondary.id === WEAPON_ID_MAP.GREAT_HAMMER;
        const hasProjectile = secondaryWeapon.projectile !== undefined;
        if (!hasGreatHammer && !hasProjectile) return;

        const rangeWeapon = hasGreatHammer ? secondaryWeapon : items.weapons[primary.id];
        if (!rangeWeapon) return;
        if (!CombatUtils.getCombatDistance(player, nearestEnemy, rangeWeapon.range - 1)) return;

        const hasSpikeGear = nearestEnemy.skinIndex === STORE_HAT_MAP.SPIKE_GEAR;
        const shouldReverseInsta = hasGreatHammer || hasSpikeGear;

        const ticks = this.modifySimulationActions(player, nearestEnemy, shouldReverseInsta, hasProjectile, primary, secondary);

        const options = AttackManager.autoInstaToggle ? SimulationOptions.get().toggleGatherRawDamage() : undefined;
        const simResult = MovementPhysicsSimulator.simulate(nearestEnemy.getSimulationState(), this.simulationActions, ticks, options);
        const requiredSpikeHits = primary.dmg <= 25 ? 1 : 0;
        const isATOSOn = simResult.totalDamage > 100 && AttackManager.autoInstaToggle;
        const normalInsta = isATOSOn || simResult.spikesHit > requiredSpikeHits || simResult.oneTicked || simResult.pitTrapped;
        const validPushInsta = !normalInsta && hasGreatHammer && this.isTrapPush(player, nearestEnemy, simResult);
        if (!normalInsta && !validPushInsta) return;

        const attackAction = shouldReverseInsta ? this.reverseAttackAction : this.normalAttackAction;
        const reason = AttackManager.autoInstaToggle
            ? "ATOS"
            : validPushInsta ? "pushInstaKill" : "autoInstaKill";

        const sequence = attackAction.sequence;
        sequence[0].reason = sequence[1].reason = reason;
        sequence[0].wpnId = shouldReverseInsta ? secondary.id : primary.id;
        sequence[1].wpnId = shouldReverseInsta ? primary.id : secondary.id;
        attackAction.grade = 0;

        AttackManager.gradeAttackQueue(attackAction, simResult);
        AttackManager.addAttackQueue(attackAction);
    }

    update() { }
}