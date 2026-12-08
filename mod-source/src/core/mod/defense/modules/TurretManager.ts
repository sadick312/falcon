import { ais } from "@constants/Ai";
import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import ModManager from "@core/ModManager";
import ScriptConfig from "@utils/config/ScriptConfig";
import getDistSq from "@utils/geometry/getDistSq";

export default class TurretManager {
    private static readonly TURRET_RANGE_SQ = 700 * 700;
    private static readonly ENEMY_HIT_RANGE_SQ = Math.pow(1.5 * ScriptConfig.SERVER_UPDATE_SPEED, 2);

    private static updateTurretTargets(player: Player, turret: GameObject) {
        const ownerSID = turret.ownerSID ?? -1;

        if (getDistSq(player.real_position, turret) <= this.TURRET_RANGE_SQ && !Client.isFriendly(ownerSID)) {
            player.turretThreats++;
        }

        if (ModManager.enemyData.nearby.length === 0) return;

        let closestAiDistance = Infinity;
        for (let i = 0, len = ais.all.length; i < len; i++) {
            // out-of-view animals keep their last position: they are not turret targets
            if (!ais.all[i].visible) continue;
            const dSq = getDistSq(ais.all[i].real_position, turret);
            if (dSq < closestAiDistance) {
                closestAiDistance = dSq;
            }
        }

        let closestEnemy: Player | undefined;
        let closestEnemyDistance = Infinity;
        const visiblePlayers = PlayerManager.players.visible.all;
        for (let i = 0, len = visiblePlayers.length; i < len; i++) {
            const e = visiblePlayers[i];
            if (Client.isTeam(e, ownerSID) || e.skinIndex === STORE_HAT_MAP.EMP_HELMET) continue;
            const dSq = getDistSq(e.real_position, turret);
            if (dSq < closestEnemyDistance) {
                closestEnemyDistance = dSq;
                closestEnemy = e;
            }
        }

        if (
            closestEnemy &&
            closestEnemy.sid !== Client.mySID &&
            closestEnemyDistance <= closestAiDistance &&
            closestEnemyDistance <= this.ENEMY_HIT_RANGE_SQ
        ) {
            closestEnemy.turretThreats++;
        }
    }

    static updateReloads() {
        const allTurrets = ObjectManager.allTurrets.all;
        const player = Client.player;

        for (let i = 0, len = allTurrets.length; i < len; i++) {
            const gameObject = allTurrets[i];
            if (!gameObject || !gameObject.active) continue;

            gameObject.reload++;
            if (gameObject.reload < 20) continue;
            gameObject.reload = 0;

            this.updateTurretTargets(player, gameObject);
        }
    }
}