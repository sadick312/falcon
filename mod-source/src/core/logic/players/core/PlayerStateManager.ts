import Player from "@entities/Player";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import { tickState } from "@core/TickState";
import withinDist from "@utils/geometry/withinDist";
import getDistSq from "@utils/geometry/getDistSq";
import Menu from "@menu/Menu";
import GameObject from "@constants/GameObject";

const EXACT_TRAP_DIST_SQ = 45 * 45;

export default class PlayerStateManager {
    static placementMap = new Map<number, number>();

    static trackPlacement(sid: number, place: number) {
        this.placementMap.set(sid, place);
    }

    /**
     * Whether player `a` updates before player `b` on the server this tick (see GOLD_TECH.md), or null when that's
     * unknown: fake ticks, which PacketBatcher emits when a real update is late, carry no positions, so the order is
     * empty. Callers must decide what unknown means for them instead of comparing missing values.
     */
    static updatesBefore(a: number, b: number): boolean | null {
        const spotA = this.placementMap.get(a);
        const spotB = this.placementMap.get(b);
        if (spotA === undefined || spotB === undefined) return null;
        return spotA < spotB;
    }

    // "Exact Trap Distance": 1.8.2 locks us at player scale 35 + trap collision size 10 (50 × colDiv 0.2), inclusive.
    private static isStuck(player: Player, trap: GameObject, exactTrap: boolean) {
        if (exactTrap && player.sid === Client.mySID) return getDistSq(player.real_position, trap) <= EXACT_TRAP_DIST_SQ;
        return withinDist(player.real_position, trap, player.sid === Client.mySID ? 50.5 : 50);
    }

    static updateState() {
        const allTraps = ObjectManager.pool.allTraps;
        const enemies = tickState.enemyData.all;
        const exactTrap = Menu.getValue("exactTrapDistance") === true;

        this.check(Client.player, allTraps, exactTrap);
        for (const e of enemies) this.check(e, allTraps, exactTrap);
    }

    // A method rather than a closure made inside updateState, so no new functions are made every tick.
    private static check(player: Player, allTraps: readonly GameObject[], exactTrap: boolean) {
        const lastTrapSID = player.trap?.sid;

        player.wasTrapped = !!player.trap;
        player.trap = undefined;
        player.potentialTrap = undefined;
        player.turretThreats = 0;

        for (let i = 0, len = allTraps.length; i < len; i++) {
            const gameObject = allTraps[i];
            if (gameObject === undefined) continue;

            if (!Client.isTeam(player, gameObject.ownerSID ?? -1)) {
                if (!player.trap && this.isStuck(player, gameObject, exactTrap)) {
                    player.trap = gameObject;
                    gameObject.hideFromEnemy = false;

                    if (player.sid === Client.mySID) {
                        tickState.brainState.trapData.x = gameObject.x;
                        tickState.brainState.trapData.y = gameObject.y;
                    }
                }

                if (!player.trap && !player.potentialTrap && withinDist(player.next_position, gameObject, 50)) {
                    player.potentialTrap = gameObject;
                }

                if (player.trap || player.potentialTrap)
                    break;
            }
        }

        if (player.sid === Client.mySID && (!player.trap || lastTrapSID !== player.trap.sid)) {
            const nearby = tickState.enemyData.nearby;
            DefenseSystem.trapHitState = 0;
            DefenseSystem.preHitChances = 0;

            for (let i = 0, len = nearby.length; i < len; i++) {
                const enemy = nearby[i];
                if (enemy === undefined) continue;
                enemy.profilingData.randomHitAttacks = 0;
            }
        }
    }
}