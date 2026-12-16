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
    // positions are a tick old: on a near tie keep assuming the turret shoots us
    private static readonly CLOSER_MARGIN = 30;

    private static updateTurretTargets(player: Player, turret: GameObject) {
        const ownerSID = turret.ownerSID ?? -1;
        const myDistSq = getDistSq(player.real_position, turret);
        const inMyRange = myDistSq <= this.TURRET_RANGE_SQ && !Client.isFriendly(ownerSID);
        const checkEnemies = ModManager.enemyData.nearby.length > 0;
        if (!inMyRange && !checkEnemies) return;

        // Inside the margin nobody can be strictly far enough ahead to divert our threat.
        const certainThreat = inMyRange && myDistSq <= this.CLOSER_MARGIN * this.CLOSER_MARGIN;
        if (certainThreat) {
            player.turretThreats++;
            if (!checkEnemies) return;
        }

        const visiblePlayers = PlayerManager.players.visible.all;
        const relevantSq = checkEnemies
            ? (inMyRange ? Math.max(myDistSq, this.ENEMY_HIT_RANGE_SQ) : this.ENEMY_HIT_RANGE_SQ)
            : myDistSq;
        // A single nearest-player scan serves both predictions. Ignore our
        // own EMP for defensive threat tracking to avoid alternating hats.
        let closest: Player | undefined;
        let closestSq = Infinity;
        // Our own distance cannot divert a shot from an enemy closer than that distance.
        const skipSelf = !checkEnemies || myDistSq > this.ENEMY_HIT_RANGE_SQ;
        for (let i = 0, len = visiblePlayers.length; i < len; i++) {
            const other = visiblePlayers[i];
            if (!other || (other === player && skipSelf)) continue;
            if (other.skinIndex === STORE_HAT_MAP.EMP_HELMET) continue;
            const distance = other === player ? myDistSq : getDistSq(other.real_position, turret);
            if (distance > relevantSq || distance >= closestSq || Client.isTeam(other, ownerSID)) continue;
            closest = other;
            closestSq = distance;
            if (closestSq === 0) break;
        }

        if (inMyRange && !certainThreat) {
            const margin = closestSq < myDistSq ? Math.sqrt(myDistSq) - this.CLOSER_MARGIN : 0;
            if (margin <= 0 || closestSq >= margin * margin) player.turretThreats++;
        }

        if (!checkEnemies || !closest || closest.sid === Client.mySID || closestSq > this.ENEMY_HIT_RANGE_SQ) return;
        // Only a strictly closer visible animal can divert this shot.
        if (closestSq !== 0) {
            const animals = ais.all;

            for (let i = 0, len = animals.length; i < len; i++) {
                const ai = animals[i];
                if (ai.visible && getDistSq(ai.real_position, turret) < closestSq) return;
            }
        }

        closest.turretThreats++;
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