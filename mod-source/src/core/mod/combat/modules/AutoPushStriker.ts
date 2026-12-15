import items, { WEAPON_ID_MAP } from "@constants/items";
import Client from "@core/Client";
import PlayerCombatManager from "@core/logic/players/core/PlayerCombatManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import AutoBreaker from "@core/mod/defense/modules/AutoBreaker";
import BullspamMethod from "@core/mod/combat/modules/push-strikes/modules/BullspamMethod";
import PredictiveMethod from "@core/mod/combat/modules/push-strikes/modules/PredictiveMethod";
import ShameStrikeMethod from "@core/mod/combat/modules/push-strikes/modules/ShameStrikeMethod";
import { PushStrikeContext } from "@core/mod/combat/modules/push-strikes/utils/PushStrikeMethod";
import CombatModule from "@core/mod/combat/utils/CombatModule";
import CombatUtils from "@core/mod/combat/utils/CombatUtils";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";

type AutoPushStrikeTypes = "7shame" | "bullspam" | "predictive" | "disabled";

export default class AutoPusherStriker extends CombatModule {
    protected initialize() {
        this.bullspamMethod.initialize();
        this.sevenShameMethod.initialize();
        this.predictiveMethod.initialize();
    }

    protected canExecute() {
        if (!AutoPusher.theSpike?.active || AutoPusher.theSpike.isGhost) return false;
        if (!(AutoPusher.targetEnemy ?? ModManager.enemyData.nearest)) return false;
        if (AttackManager.isAttacking()) return false;
        if (!HatSystem.allowHatSwitch()) return false;
        if (Client.player.trap && AutoBreaker.allSpikesBuffer.length) return false;
        return true;
    }

    private static readonly DAGGER_METHODS: readonly AutoPushStrikeTypes[] = ["7shame", "bullspam", "disabled"];
    private static readonly HIGH_DMG_METHODS: readonly AutoPushStrikeTypes[] = ["predictive", "bullspam", "disabled"];
    private static readonly GENERIC_METHODS: readonly AutoPushStrikeTypes[] = ["bullspam", "disabled"];

    private bullspamMethod = new BullspamMethod();
    private sevenShameMethod = new ShameStrikeMethod();
    private predictiveMethod = new PredictiveMethod();
    private ctx: Partial<PushStrikeContext> = {};

    protected execute() {
        const player = Client.player;
        if (!player || !Menu.getValue("attackInPush")) return;

        const primaryId = player.weapons[0];
        const weapon = items.weapons[primaryId];
        if (typeof primaryId !== "number" || !weapon || primaryId === WEAPON_ID_MAP.STICK) return;

        const nearestEnemy = AutoPusher.targetEnemy ?? ModManager.enemyData.nearest;
        const spike = AutoPusher.theSpike;
        if (!nearestEnemy || !spike?.active || spike.isGhost) return;

        let attackMethod: AutoPushStrikeTypes;

        if (primaryId === WEAPON_ID_MAP.DAGGERS) {
            const method = parseInt(Menu.getValue("attackInPush:dagger_method"));
            attackMethod = AutoPusherStriker.DAGGER_METHODS[method] ?? "disabled";
        } else if (primaryId === WEAPON_ID_MAP.POLEARM || primaryId === WEAPON_ID_MAP.KATANA) {
            const method = parseInt(Menu.getValue("attackInPush:polearm_katana_method"));
            attackMethod = AutoPusherStriker.HIGH_DMG_METHODS[method] ?? "disabled";
        } else {
            const method = parseInt(Menu.getValue("attackInPush:generic_method"));
            attackMethod = AutoPusherStriker.GENERIC_METHODS[method] ?? "disabled";
        }

        if (attackMethod === "disabled") return;
        if (!CombatUtils.getCombatDistance(nearestEnemy, player, weapon.range)) return;

        const primary = PlayerCombatManager.fetch(player, 0);
        const tick = ModManager.tick;
        const ctx = this.ctx;

        ctx.primary = primary;
        ctx.tick = tick;
        ctx.player = player;
        ctx.nearestEnemy = nearestEnemy;
        ctx.spike = spike;
        ctx.scale = spike.scale + 35.8;

        switch (attackMethod) {
            case "7shame":
                this.sevenShameMethod.execute(ctx as PushStrikeContext);
                break;
            case "bullspam":
                this.bullspamMethod.execute(ctx as PushStrikeContext);
                break;
            case "predictive":
                this.predictiveMethod.execute(ctx as PushStrikeContext);
                break;
        }
    }

    update() {
        this.predictiveMethod.update();
    }
}