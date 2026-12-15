import { accessoryMap, hatMap, STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
import PacketTracker from "@core/utils/PacketTracker";
import Client from "@core/Client";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import Menu from "@menu/Menu";

interface ShopItem {
    id: number;
    isAccessory: boolean;
}

export default class AutoBuyer {
    private static shopList: ShopItem[] = [{
        id: STORE_ACCESSORY_MAP.MONKEY_TAIL,
        isAccessory: true
    }, {
        id: STORE_HAT_MAP.WINTER_CAP,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.SOLDIER_HELMET,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.BULL_HELMET,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.TANK_GEAR,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.TURRET_GEAR,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.FLIPPER_HAT,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.BOOSTER_HAT,
        isAccessory: false
    }, {
        id: STORE_HAT_MAP.EMP_HELMET,
        isAccessory: false
    }, {
        id: STORE_ACCESSORY_MAP.SHADOW_WINGS,
        isAccessory: true
    }, {
        id: STORE_ACCESSORY_MAP.BLOOD_WINGS,
        isAccessory: true
    }, {
        id: STORE_HAT_MAP.SPIKE_GEAR,
        isAccessory: false
    }, {
        id: STORE_ACCESSORY_MAP.CORRUPT_X_WINGS,
        isAccessory: true
    }, {
        id: STORE_HAT_MAP.BARBARIAN_ARMOR,
        isAccessory: false
    }];

    private static pending?: ShopItem;
    private static expires = 0;
    private static balance = 0;

    private static queuedPoints = 0;

    static queue(points: number) {
        this.queuedPoints = Number.isFinite(points) ? points : 0;
    }

    static reset() {
        this.queuedPoints = 0;
        this.pending = undefined;
    }

    static main() {
        let points = this.queuedPoints;
        if (!Number.isFinite(points) || points <= 0) return;
        this.queuedPoints = 0;
        if (!Menu.getValue("autoBuy")) return;

        const player = Client.player;
        if (!player || !Client.alive || !Number.isFinite(player.points)) return;

        // Ownership and points can arrive in either order. Wait for both
        // before spending again, with a bounded retry for a lost request.
        points = Math.min(points, player.points);
        const pending = this.pending;
        if (pending) {
            const owned = (pending.isAccessory ? player.tails : player.skins)[pending.id];
            if ((!owned || points >= this.balance) && performance.now() < this.expires) {
                this.queuedPoints = points;
                return;
            }
            this.pending = undefined;
        }

        for (let i = 0; i < this.shopList.length; i++) {
            const entry = this.shopList[i];
            const group = entry.isAccessory ? player.tails : player.skins;
            if (group[entry.id]) continue;

            const item = (entry.isAccessory ? accessoryMap : hatMap).get(entry.id);
            if (!item || !Number.isFinite(item.price) || item.price < 0) continue;
            if (item.price <= points) {
                if (PacketTracker.request("HAT_SWITCH", 1) < 1) {
                    this.queuedPoints = points;
                    return;
                }
                this.pending = entry;
                this.balance = points;
                this.expires = performance.now() + 2000;
                HatSystem.storeBuy(item.id, entry.isAccessory);
            }
            return;
        }
    }
}