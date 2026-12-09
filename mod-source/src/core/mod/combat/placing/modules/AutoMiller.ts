import items from "@constants/items";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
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

        // Pause milling during active combat or incoming damage so PLACE packets go to AutoPlacer/AutoHealer
        if (AttackManager.isAttacking() || DefenseSystem.state.totalDamage > 0) return;

        const playerPos = player.real_position;

        if (getDistSq(this.data, playerPos) > this.DISTANCE_TO_MAINTAIN) {
            const belowCap = (player.itemCounts[item.group.id] ?? 0) < Client.getItemLimit(item.group);
            if (typeof Client.lastMoveDir == "number" && this.data.status && belowCap) {
                const allowed = PacketTracker.request("PLACE", 3);
                if (allowed <= 0) return;

                const direction = Client.lastMoveDir + Math.PI;
                let count = player.itemCounts[item.group.id];

                if (allowed >= 1) count = PlacementSystem.place(millId, direction, count);
                if (allowed >= 2) count = PlacementSystem.place(millId, direction - 1.20427718, count);
                if (allowed >= 3) PlacementSystem.place(millId, direction + 1.20427718, count);

                ModManager.activityList.push("autoMills");
            } else if (!belowCap) {
                this.data.status = false;
            }

            this.data.x = player.real_position.x;
            this.data.y = player.real_position.y;
        }
    }
}