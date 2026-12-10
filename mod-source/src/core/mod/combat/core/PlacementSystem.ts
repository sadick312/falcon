import GameObject from "@constants/GameObject";
import items, { LIST_ID_MAP } from "@constants/items";
import Client, { Marker } from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import CombatController from "@core/mod/combat/core/CombatController";
import ModManager from "@core/ModManager";
import SocketListener from "@core/socket/SocketListener";
import PacketTracker from "@core/utils/PacketTracker";
import Menu from "@menu/Menu";
import Angle from "@placing/Angle";
import AutoMiller from "@placing/modules/AutoMiller";
import AutoPlacer, { Preplacement } from "@placing/modules/AutoPlacer";
import AutoReplacer, { Replacement } from "@placing/modules/AutoReplacer";
import { PlacementType, PlacementTypes } from "@placing/utils/Placer";
import PlacerUtils from "@placing/utils/PlacerUtils";
import PacketMap from "@root/utils/socket/PacketMap";
import { Input } from "@ui/Hook";
import getDistSq from "@utils/geometry/getDistSq";
import placeDistance from "@utils/geometry/placeDistance";

export class Placement {
    tick: number = -1000000;
    angle: number = -1000000;

    redefine(angle: number, tick: number) {
        this.angle = angle;
        this.tick = tick;
    }
}

export default class PlacementSystem {
    static AutoPlacer = new AutoPlacer();
    static AutoReplacer = new AutoReplacer();

    private static placementBlock = { x: -111000, y: -111000, scale: 0, untilTick: -1 };

    static getTrapPlacementBlock(): Readonly<typeof PlacementSystem.placementBlock> {
        return this.placementBlock;
    }

    private static macro() {
        const player = Client.player;
        const angle = Input.getAttackDir();
        const keys = Input.keys;

        const activityList = ModManager.activityList;

        if (keys["KeyK"] && player.items.includes(20)) {
            const totalAllowedActions = PacketTracker.request("PLACE", 4);
            const len = Math.min(4, totalAllowedActions);
            let placedK = false;

            for (let i = 0; i < len; i++) {
                if (this.checkPlace(20, angle + (Math.PI / 2) * i)) {
                    this.totalPlacements++;
                    placedK = true;
                }
            }

            if (placedK) activityList.push("macroKeyK");
        }

        const sevenSlotId = PlacerUtils.placeSevenSlot(player);
        const foodId = player.items[0];
        const trapId = player.items[4];
        const spikeId = player.items[2];

        const useH = keys["KeyH"] && typeof sevenSlotId === "number";
        const useQ = keys["KeyQ"] && typeof foodId === "number";
        const useF = keys["KeyF"] && typeof trapId === "number";
        const useV = keys["KeyV"] && typeof spikeId === "number";

        const requested = (useH ? 1 : 0) + (useQ ? 1 : 0) + (useF ? 1 : 0) + (useV ? 1 : 0);
        if (requested === 0) return;

        let remaining = PacketTracker.request("PLACE", requested);
        if (remaining <= 0) return;

        if (useH && remaining > 0 && this.checkPlace(sevenSlotId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyH");
        }

        if (useQ && remaining > 0) {
            this.place(foodId, ModManager.getAttackDir());
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyQ");
        }

        if (useF && remaining > 0 && this.checkPlace(trapId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyF");
        }

        if (useV && remaining > 0 && this.checkPlace(spikeId, angle)) {
            this.totalPlacements++;
            remaining--;
            activityList.push("macroKeyV");
        }
    }

    static blockTrapPlacement(gameObject: GameObject, ticks: number = 2) {
        this.placementBlock.x = gameObject.x;
        this.placementBlock.y = gameObject.y;
        this.placementBlock.scale = gameObject.scale;
        this.placementBlock.untilTick = Math.max(this.placementBlock.untilTick, ModManager.tick + ticks);
    }

    private static bufferAngle = new Angle(0, 0, 0, 0, 0);

    /** We hold enough of every resource in the item's cost (`req` pairs, e.g. ["wood", 4]); the server ignores a place we can't pay for.
     *  Sandbox (unlimitedBuilds) servers ignore build caps and may not charge, so never block there. */
    static canAfford(id: number) {
        if (Client.unlimitedBuilds) return true;

        const req = items.list[id].req;
        const player = Client.player as unknown as Record<string, number>;
        for (let i = 0; i < req.length; i += 2) {
            if (player[req[i] as string] < (req[i + 1] as number)) return false;
        }
        return true;
    }

    static checkPlace(id: number, angle: number = Input.getAttackDir()): boolean {
        const player = Client.player;

        if (!player.items.includes(id)) return false;
        if (!this.canAfford(id)) return false;

        const item = items.list[id];
        const realPos = player.real_position;

        const tmpScale = placeDistance(item);
        const tmpX = realPos.x + Math.cos(angle) * tmpScale;
        const tmpY = realPos.y + Math.sin(angle) * tmpScale;

        if (!ObjectManager.checkItem(tmpX, tmpY, item.scale, id)) return false;
        if ((player.itemCounts[item.group.id] ?? 0) >= Client.getItemLimit(item.group)) return false;
        this.bufferAngle.redefine(tmpX, tmpY, item.scale, angle, id);

        this.place(id, angle);
        this.sendMarker(this.bufferAngle, PlacementTypes.NORMAL);
        return true;
    }

    static place(id: number, angle: number = Input.getAttackDir(), itemCount?: number) {
        const player = Client.player;
        if (!player.items.includes(id)) return 0;

        const item = items.list[id];
        let count = 0;

        const limit = Client.getItemLimit(item.group);
        if (limit !== Infinity) {
            count = itemCount ?? player.itemCounts[item.group.id] ?? 0;
            const isFull = count + 1 > limit;

            if (isFull) return limit;
        }

        // can't pay for it: don't spend 3 packets on a place the server ignores (count stays as it was)
        if (!this.canAfford(id)) return count;
        if (limit !== Infinity) count++;

        // Selecting the item still held after a failed use puts it away (the hit would swing the weapon): re-select the weapon first
        if (this.weaponReselectPending && this.lastPlacedId === id) this.flushWeaponReselect();

        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD, id, false);
        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_HIT, 1, angle);
        this.lastPlacedId = id;

        if (!this.weaponReselectPending) {
            this.weaponReselectPending = true;
            // runs when the current tick's code finishes, before any other network or timer task
            queueMicrotask(this.flushWeaponReselect);
        }
        return count;
    }

    // Measured on moomodding (2026-12-10): a used item puts the weapon back in hand by itself, a failed one stays held,
    // selecting a different item switches to it, and selecting the held item again puts it away.
    // So the weapon re-select is skipped when a different item comes next, and sent once when the run ends.
    private static weaponReselectPending = false;
    private static lastPlacedId = -1;

    private static flushWeaponReselect = () => {
        if (!PlacementSystem.weaponReselectPending) return;
        PlacementSystem.weaponReselectPending = false;
        CombatController.selectWeapon();
    };

    static addMarkerRaw(x: number, y: number, angle: number, id: number, placementType: PlacementType) {
        for (let i = 0; i < Client.markers.length; i++) {
            const marker = Client.markers[i];

            if (marker && !marker.active) {
                marker.redefine(x, y, angle, id, placementType);
                return;
            }
        }

        Client.markers.push(new Marker(x, y, angle, id, placementType));
    }

    static addMarker(angleData: Angle | Replacement | Preplacement, placementType: PlacementType) {
        for (let i = 0; i < Client.markers.length; i++) {
            const marker = Client.markers[i];

            if (marker && !marker.active) {
                marker.redefine(angleData.x, angleData.y, angleData.angle, angleData.id, placementType);
                return;
            }
        }

        Client.markers.push(new Marker(angleData.x, angleData.y, angleData.angle, angleData.id, placementType));
    }

    static sendMarker(angleData: Angle | Replacement | Preplacement, placementType: PlacementType) {
        this.addMarker(angleData, placementType);

        // allows the packet replayer to show where our player wanted to place
        SocketListener.logPacket(
            PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.ADD_PLACEMENT_MARKER,
            [angleData.x, angleData.y, angleData.angle, angleData.id, placementType]
        );
    }

    static bestAngles: Angle[] = [];
    static bestAnglesSet = new Set<Angle>();
    static angleCandidates: Angle[] = [];

    static usedAngles: Placement[] = Array.from({ length: 64 }, () => new Placement());
    static usedAnglesCount = 0;
    static usedAnglesHead = 0;
    static totalPlacements = 0;

    static main() {
        const nearestEnemy = ModManager.enemyData.nearest;
        const player = Client.player;

        if (player.health <= 0) return;

        this.macro();

        AutoMiller.main();
        if (CombatController.currentMode === "autogrind") return;

        if (Menu.getValue("autoPlacing") && nearestEnemy && player.items[4] === LIST_ID_MAP.PIT_TRAP) {
            const placementRange = parseInt(Menu.getValue("autoPlaceRange"));
            const placementRangeSq = placementRange * placementRange;
            const distanceSq = getDistSq(nearestEnemy.real_position, player.real_position);

            if (distanceSq <= placementRangeSq) {
                this.AutoPlacer.execute(player);
            }
        }
    }
}