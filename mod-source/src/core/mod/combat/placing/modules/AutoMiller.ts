import items from "@constants/items";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import PacketTracker from "@core/utils/PacketTracker";
import getDistSq from "@utils/geometry/getDistSq";

export default class AutoMiller {
    private static readonly DISTANCE_TO_MAINTAIN = 99 * 99;

    static data = {
        status: false,
        x: 0,
        y: 0
    };

    static main() {
        const player = Client.player;
        const millId = player.items[3];
        if (typeof millId !== "number") return;

        const item = items.list[millId];
        if (!item) return;

        // Pause milling during active combat, pushing, combat placement, or incoming damage so PLACE packets go to AutoPlacer/AutoHealer
        if (
            AttackManager.hasCurrentAttack() ||
            AttackManager.hasPendingAttack() ||
            CombatController.attackState.confirm ||
            CombatController.manualAutoGather ||
            AutoPusher.autoPushing ||
            PlacementSystem.totalPlacements > 0 ||
            DefenseSystem.alreadyHealed ||
            DefenseSystem.state.totalDamage > 0
        ) return;

        const playerPos = player.real_position;
        const data = this.data;

        if (getDistSq(data, playerPos) > this.DISTANCE_TO_MAINTAIN) {
            const group = item.group;
            const belowCap = (player.itemCounts[group.id] ?? 0) < Client.getItemLimit(group);
            const moveDir = data.status && belowCap ? MovementManager.getMoveDir(true) : null;
            if (typeof moveDir === "number") {
                const allowed = PacketTracker.request("PLACE", 3);
                if (allowed <= 0) return;

                // checkPlace also skips spots the world shows as taken (a mill behind us, a wall), so a blocked
                // spot no longer costs 3 packets for a place the server rejects, and one blocked side
                // doesn't stop the other two.
                const direction = moveDir + Math.PI;
                let placed = 0;
                if (PlacementSystem.checkPlace(millId, direction)) placed++;
                if (allowed >= 2 && PlacementSystem.checkPlace(millId, direction - 1.20427718)) placed++;
                if (allowed >= 3 && PlacementSystem.checkPlace(millId, direction + 1.20427718)) placed++;
                if (!placed) return;
                ModManager.activityList.push("autoMills");
            } else if (!belowCap) {
                data.status = false;
            }

            data.x = playerPos.x;
            data.y = playerPos.y;
        }
    }
}