import items, { WEAPON_ID_MAP } from "@constants/items";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BullspamMethod from "@core/mod/combat/modules/push-strikes/modules/BullspamMethod";
import PredictiveMethod from "@core/mod/combat/modules/push-strikes/modules/PredictiveMethod";
import ShameStrikeMethod from "@core/mod/combat/modules/push-strikes/modules/ShameStrikeMethod";
import { PushStrikeContext } from "@core/mod/combat/modules/push-strikes/utils/PushStrikeMethod";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";

export default class AutoPusherStriker extends CombatModule {
    protected initialize() {
        this.bullspamMethod.initialize();
        this.sevenShameMethod.initialize();
        this.predictiveMethod.initialize();
    }

    protected canExecute() {
        const spike = AutoPusher.theSpike;
        if (!spike?.active || spike.isGhost) return false;
        if (!(AutoPusher.targetEnemy ?? ModManager.enemyData.nearest)) return false;
        if (AttackManager.isAttacking()) return false;
        if (AutoBreaker.yieldsToBreaker()) return false;
        if (AutoBreaker.katanaEscape()) return false;
        return true;
    }

    private bullspamMethod = new BullspamMethod();
    private sevenShameMethod = new ShameStrikeMethod();
    private predictiveMethod = new PredictiveMethod();
    private ctx: Partial<PushStrikeContext> = {};

    private getMethod(primaryId: number) {
        if (primaryId === WEAPON_ID_MAP.DAGGERS) {
            const index = parseInt(Menu.getValue("attackInPush:dagger_method"));
            return index === 0 ? this.sevenShameMethod : index === 1 ? this.bullspamMethod : undefined;
        }
        if (primaryId === WEAPON_ID_MAP.POLEARM || primaryId === WEAPON_ID_MAP.KATANA) {
            const index = parseInt(Menu.getValue("attackInPush:polearm_katana_method"));
            return index === 0 ? this.predictiveMethod : index === 1 ? this.bullspamMethod : undefined;
        }
        return parseInt(Menu.getValue("attackInPush:generic_method")) === 0 ? this.bullspamMethod : undefined;
    }

    protected execute() {
        const player = Client.player;
        if (!player || !Menu.getValue("attackInPush")) return;

        const primaryId = player.weapons[0];
        const weapon = items.weapons[primaryId];
        if (typeof primaryId !== "number" || !weapon || primaryId === WEAPON_ID_MAP.STICK) return;

        const nearestEnemy = AutoPusher.targetEnemy ?? ModManager.enemyData.nearest;
        const spike = AutoPusher.theSpike;
        if (!nearestEnemy || !spike?.active || spike.isGhost) return;

        const method = this.getMethod(primaryId);
        if (!method || !CombatUtils.getCombatDistance(nearestEnemy, player, weapon.range)) return;

        const ctx = this.ctx;
        ctx.primary = PlayerCombatManager.fetch(player, 0);
        ctx.tick = ModManager.tick;
        ctx.player = player;
        ctx.nearestEnemy = nearestEnemy;
        ctx.spike = spike;
        ctx.scale = spike.scale + 35.8;

        method.execute(ctx as PushStrikeContext);
    }

    update() {
        this.predictiveMethod.update();
    }
}