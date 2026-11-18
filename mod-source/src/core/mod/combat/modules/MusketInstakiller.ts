import Actions from "@core/actions/Actions";
import { getWeapon, WEAPON_ID_MAP } from "@constants/items";
import { isRanged, isToolHammer, meleeRange, projectileDamage, projectileSpeed, slot } from "@constants/weaponCaps";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AttackQueuePool, { AttackQueue } from "@core/mod/combat/core/AttackQueuePool";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import DefenseUtils from "@core/mod/defense/utils/DefenseUtils";
import { tickState } from "@core/TickState";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDist from "@utils/geometry/getDist";
import { BULL_DAMAGE_MULT } from "@constants/world";
import { SOLDIER_DAMAGE_TAKEN, TURRET_BULLET_DAMAGE } from "@constants/hatNumbers";

/** The musket's bullet. */
const MUSKET_DMG = projectileDamage(WEAPON_ID_MAP.MUSKET);

/**
 * Polearm + musket insta: bull helmet + polearm hit, then on the next tick turret gear + musket shot (the turret gear
 * fires its bullet too). Unlike Knockback Instakills, which waits for a knockback into spikes, this goes when the raw
 * damage kills the nearest enemy at its current health, assuming it has soldier helmet on for the second hit.
 * With the "Katana + musket" sub-toggle, katana works as the first hit too, with its own damage and reach.
 * With "Any Ranged Weapon", any projectile secondary (bow, crossbow, repeater) takes the musket's place, with its own
 * shot damage from the weapon table.
 */
export default class MusketInstakiller extends CombatModule {
    private attackAction!: AttackQueue;

    protected initialize() {
        const attackAction = (this.attackAction = AttackQueuePool.createAttackQueue());
        const [first, second] = attackAction.sequence;

        first.skinData[0] = STORE_HAT_MAP.BULL_HELMET;
        first.skinData[1] = false;
        first.wpnId = WEAPON_ID_MAP.POLEARM;
        first.aimType = "nearest";
        first.reason = second.reason = "musketInsta";

        second.skinData[0] = STORE_HAT_MAP.TURRET_GEAR;
        second.skinData[1] = false;
        second.wpnId = WEAPON_ID_MAP.MUSKET;
        second.aimType = "nearest";

        first.dontUse = second.dontUse = false;
        attackAction.cost = 3;
    }

    protected canExecute() {
        if (!Menu.getValue("musketInsta")) return false;
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.allowHatSwitch()) return false;
        return !!tickState.enemyData.nearest;
    }

    /** Whether `melee` may open the combo: polearm always, katana and other primaries (not the tool hammer) by sub-toggle. */
    static meleeAllowed(melee: number) {
        if (melee === WEAPON_ID_MAP.POLEARM) return true;
        if (melee === WEAPON_ID_MAP.KATANA) return !!Menu.getValue("musketInsta:katana") || !!Menu.getValue("musketInsta:anyMelee");
        return !isToolHammer(melee) && slot(melee) === 0 && !!Menu.getValue("musketInsta:anyMelee");
    }

    /** Whether `shot` may close the combo: the musket always, any other projectile weapon by sub-toggle. */
    static secondaryAllowed(shot: number) {
        if (shot === WEAPON_ID_MAP.MUSKET) return true;
        return isRanged(shot) && !!Menu.getValue("musketInsta:anyRanged");
    }

    /** The damage the combo deals to `enemy`: the bull melee hit plus the shot (musket by default) and turret bullet. */
    static comboDamage(meleeDmg: number, enemySkin: number, empAware = false, shotDmg = MUSKET_DMG) {
        const firstMult = enemySkin === STORE_HAT_MAP.SOLDIER_HELMET ? SOLDIER_DAMAGE_TAKEN : 1;
        const first = meleeDmg * BULL_DAMAGE_MULT * firstMult;
        // "EMP-Aware Instas": in an EMP Helmet the turret bullet does nothing (1.8.2 antiTurret). Worst case for the
        // second hit is then the musket shot alone (them keeping the EMP Helmet on) or with soldier, whichever is less.
        if (empAware && enemySkin === STORE_HAT_MAP.EMP_HELMET) {
            return first + Math.min(shotDmg, (shotDmg + TURRET_BULLET_DAMAGE) * SOLDIER_DAMAGE_TAKEN);
        }
        return first + (shotDmg + TURRET_BULLET_DAMAGE) * SOLDIER_DAMAGE_TAKEN;
    }

    protected execute() {
        const player = Client.player;
        const enemy = tickState.enemyData.nearest!;
        const melee = player.weapons[0];
        const shot = player.weapons[1];

        if (shot === undefined || !MusketInstakiller.secondaryAllowed(shot)) return;
        if (melee === undefined || !MusketInstakiller.meleeAllowed(melee)) return;
        if (!player.skins[STORE_HAT_MAP.BULL_HELMET] || !player.skins[STORE_HAT_MAP.TURRET_GEAR]) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        const secondary = PlayerCombatManager.fetch(player, 1);
        if (primary.reload !== 1 || secondary.reload !== 1 || player.getReload(2) !== 1) return;

        if (!CombatUtils.getCombatDistance(player, enemy, meleeRange(melee) - 1)) return;
        if (!DefenseUtils.isInLineOfSight(enemy, secondary)) return;
        // A slower shot than the musket's must still land within one tick, or the enemy gets a tick to heal between hits.
        // Every shot's range (1000+) is far past melee reach, so only its speed can rule it out here.
        if (
            shot !== WEAPON_ID_MAP.MUSKET &&
            getDist(player.real_position, enemy.real_position) > projectileSpeed(shot) * ScriptConfig.SERVER_UPDATE_SPEED
        )
            return;
        // The shot costs ammo (bow 4 wood, crossbow 5, repeater 10); the musket path is left as it was.
        if (shot !== WEAPON_ID_MAP.MUSKET) {
            const [resource, cost] = getWeapon(shot).req ?? ["wood", 0];
            if (((player as unknown as Record<string, number>)[resource] ?? 0) < cost) return;
        }
        const shotDmg = projectileDamage(shot);
        if (MusketInstakiller.comboDamage(primary.dmg, enemy.skinIndex, Menu.getValue("empAwareInstas") === true, shotDmg) < enemy.health) {
            if (__DEV__) Actions.skip("musketInsta: enemy would survive");
            return;
        }

        const attackAction = this.attackAction;
        attackAction.sequence[0].wpnId = melee;
        attackAction.sequence[1].wpnId = shot;
        attackAction.grade = 2;
        AttackManager.addAttackQueue(attackAction);
    }

    override update() {}
}
