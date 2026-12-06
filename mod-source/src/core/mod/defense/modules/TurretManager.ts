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

    private static updatePlayer(player: Player, turret: GameObject) {
        if (getDistSq(player.real_position, turret) > this.TURRET_RANGE_SQ) return;

        if (player.sid === Client.mySID) {
            if (!Client.isFriendly(turret.ownerSID ?? -1)) {
                player.turretThreats++;
            }

            return;
        }

        let closestAI: (typeof ais.all)[number] | undefined;
        let closestAiDistance = Infinity;
        for (let i = 0, len = ais.all.length; i < len; i++) {
            const ai = ais.all[i];
            const dSq = getDistSq(ai.real_position, turret);
            if (dSq < closestAiDistance) {
                closestAiDistance = dSq;
                closestAI = ai;
            }
        }

        let closestEnemy: Player | undefined;
        let closestEnemyDistance = Infinity;
        const visiblePlayers = PlayerManager.players.visible.all;
        const ownerSID = turret.ownerSID ?? -1;
        for (let i = 0, len = visiblePlayers.length; i < len; i++) {
            const e = visiblePlayers[i];
            if (Client.isTeam(e, ownerSID) || e.skinIndex === STORE_HAT_MAP.EMP_HELMET) continue;
            const dSq = getDistSq(e.real_position, turret);
            if (dSq < closestEnemyDistance) {
                closestEnemyDistance = dSq;
                closestEnemy = e;
            }
        }

        const closest = !isFinite(closestAiDistance) ? closestEnemy : closestEnemyDistance <= closestAiDistance ? closestEnemy : closestAI;

        if (!isFinite(closestEnemyDistance) && !isFinite(closestAiDistance)) return;
        if (!closest) return;
        if (closest !== player) return;

        const range = 1.5 * ScriptConfig.SERVER_UPDATE_SPEED;
        const rangeSq = range * range;

        if (getDistSq(player.real_position, turret) > rangeSq) return;
        player.turretThreats++;
    }

    static updateReloads() {
        const allTurrets = ObjectManager.allTurrets.all;
        const nearby = ModManager.enemyData.nearby;
        const player = Client.player;

        for (let i = 0, len = allTurrets.length; i < len; i++) {
            const gameObject = allTurrets[i];
            if (!gameObject) continue;

            gameObject.reload++;
            if (gameObject.reload < 20) continue;
            gameObject.reload = 0;

            this.updatePlayer(player, gameObject);
            for (let j = 0; j < nearby.length; j++) {
                this.updatePlayer(nearby[j], gameObject);
            }
        }
    }
}