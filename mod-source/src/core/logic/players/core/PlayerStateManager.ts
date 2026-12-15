import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import withinDist from "@utils/geometry/withinDist";

export default class PlayerStateManager {
    static placementMap = new Map<number, number>();

    /** Gold-index order: true only when both players were in the last update and `a` is updated first. */
    static updatesBefore(a: number | undefined, b: number | undefined): boolean {
        return a !== undefined && b !== undefined && a < b;
    }

    static trackPlacement(sid: number, place: number) {
        this.placementMap.set(sid, place);
    }

    private static checkPlayer(player: Player, allTraps: GameObject[]) {
        const lastTrapSID = player.trap?.sid;

        player.wasTrapped = !!player.trap;
        player.trap = undefined;
        player.potentialTrap = undefined;
        player.turretThreats = 0;

        const isMe = player.sid === Client.mySID;
        const radius = isMe ? 50.5 : 50;
        const position = player.real_position;
        const nextPosition = player.next_position;

        for (let i = 0, len = allTraps.length; i < len; i++) {
            const gameObject = allTraps[i];
            if (!gameObject) continue;

            const trapped = withinDist(position, gameObject, radius);
            if (!trapped && (player.potentialTrap || !withinDist(nextPosition, gameObject, 50))) continue;
            if (Client.isTeam(player, gameObject.ownerSID ?? -1)) continue;

            // Keep searching for a trap already touching the player.
            if (!trapped) {
                player.potentialTrap = gameObject;
                continue;
            }

            player.trap = gameObject;
            player.potentialTrap = undefined;
            gameObject.hideFromEnemy = false;

            if (isMe) {
                ModManager.brainState.trapData.x = gameObject.x;
                ModManager.brainState.trapData.y = gameObject.y;
            }

            break;
        }

        if (isMe && (!player.trap || lastTrapSID !== player.trap.sid)) {
            const nearby = ModManager.enemyData.nearby;
            DefenseSystem.trapHitState = 0;
            DefenseSystem.preHitChances = 0;

            for (let i = 0, len = nearby.length; i < len; i++) {
                const enemy = nearby[i];
                enemy.profilingData.randomHitAttacks = 0;
            }
        }
    }

    static updateState() {
        const allTraps = ObjectManager.pool.allTraps;
        const enemies = ModManager.enemyData.all;

        this.checkPlayer(Client.player, allTraps);
        for (let i = 0, len = enemies.length; i < len; i++) {
            this.checkPlayer(enemies[i], allTraps);
        }
    }
}