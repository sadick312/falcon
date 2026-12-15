import CombatUtils from "@combat-utils/CombatUtils";
import items, { LIST_ID_MAP, WEAPON_ID_MAP } from "@constants/items";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import BreakerUtils from "@core/mod/defense/utils/BreakerUtils";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import PlacerUtils from "@placing/utils/PlacerUtils";
import { Input } from "@ui/Hook";
import getAngleDist from "@utils/angle/getAngleDist";
import getDir from "@utils/angle/getDir";
import ScriptConfig from "@utils/config/ScriptConfig";

const HALF_PI = Math.PI / 2;

export default class AutoGrinder {
    static weaponIndex = 0;
    static aimDir = 0;

    static main(): boolean {
        const player = Client.player;
        if (!Menu.getValue("autoGrind")) {
            this.weaponIndex = Client.weaponIndex;
            return false;
        }

        const tpId = PlacerUtils.placeSevenSlot(player);
        if (typeof tpId !== "number") return false;
        const offset = Math.PI * .45;

        const primaryId = player.weapons[0];
        const secondaryId = player.weapons[1];

        if (!items.weapons[primaryId]) return false;

        const primaryLimit = parseInt(Menu.getValue("grindPrimaryLimit"));
        const hasPrimaryReached = player.weaponData.primaryVariant >= primaryLimit;

        const secondary = items.weapons[secondaryId];
        const haveSecondary = !!secondary;
        const hasSecondaryReached = !secondary || secondary.projectile !== undefined ||
            player.weaponData.secondaryVariant >= parseInt(Menu.getValue("grindSecondaryLimit"));

        if (hasPrimaryReached && hasSecondaryReached) {
            Menu.setValue("autoGrind", false);
            return false;
        }

        let targetId = this.weaponIndex;

        if (targetId < 9 && targetId !== primaryId) {
            this.weaponIndex = targetId = primaryId;
        } else if (haveSecondary && targetId >= 9 && targetId !== secondaryId) {
            this.weaponIndex = targetId = secondaryId;
        }

        if (this.weaponIndex < 9) {
            if (hasPrimaryReached && !hasSecondaryReached) {
                this.weaponIndex = secondaryId;
                targetId = secondaryId;
            }
        } else {
            if (hasSecondaryReached && !hasPrimaryReached) {
                this.weaponIndex = primaryId;
                targetId = primaryId;
            }
        }

        const rawAimDir = Input.getAttackDir();
        const aimDir = Math.round(rawAimDir / HALF_PI) * HALF_PI;
        const shouldUseSecondaryAssist = tpId === LIST_ID_MAP.TURRET && CombatUtils.isAttackPrimary(primaryId) && targetId === primaryId && secondaryId === WEAPON_ID_MAP.GREAT_HAMMER;
        this.aimDir = aimDir;

        if (shouldUseSecondaryAssist) targetId = secondaryId;
        let hasTurrets = false;

        if (tpId === LIST_ID_MAP.TURRET) {
            const closeObjects = ObjectManager.pool.closeObjects;
            const wpnRange = items.weapons[primaryId].range - 1;
            let secondaryHitDamage: number | undefined = haveSecondary ? undefined : 0;

            for (let i = 0, len = closeObjects.length; i < len; i++) {
                const gameObject = closeObjects[i];
                if (!gameObject?.active || gameObject.isGhost || gameObject.id !== LIST_ID_MAP.TURRET) continue;

                if (secondaryHitDamage === undefined)
                    secondaryHitDamage = BreakerUtils.getObjectDamage(player, 1, !player.skins[STORE_HAT_MAP.TANK_GEAR]);

                if (gameObject.health > secondaryHitDamage) continue;
                if (!BreakerUtils.getObjectAttackDistance(player, gameObject, wpnRange)) continue;
                const tmpDir = getDir(gameObject, player.real_position);
                if (getAngleDist(aimDir, tmpDir) > ScriptConfig.GATHER_ANGLE) continue;

                if (shouldUseSecondaryAssist) targetId = primaryId;
                hasTurrets = true;
                break;
            }
        }

        if (tpId === LIST_ID_MAP.TURRET) {
            if (!hasTurrets) {
                const allowed = PacketTracker.request("PLACE", 3);
                if (allowed >= 1) PlacementSystem.checkPlace(tpId, aimDir);
                if (allowed >= 2) PlacementSystem.checkPlace(tpId, aimDir + offset);
                if (allowed >= 3) PlacementSystem.checkPlace(tpId, aimDir - offset);
            }
        } else {
            const Q_PI = Math.PI * .25;
            const allowed = PacketTracker.request("PLACE", 2);
            if (allowed >= 1) PlacementSystem.checkPlace(tpId, aimDir + Q_PI);
            if (allowed >= 2) PlacementSystem.checkPlace(tpId, aimDir - Q_PI);
        }

        CombatController.selectWeapon(targetId, true);
        if (player.getReload(targetId < 9 ? 0 : 1) === 1) {
            if (player.skins[STORE_HAT_MAP.TANK_GEAR]) {
                CombatController.requestHat(STORE_HAT_MAP.TANK_GEAR, "grind");
            }
            CombatController.hitOnce();
        }
        return true;
    }
}