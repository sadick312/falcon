import { accessoryMap, hatMap, STORE_ACCESSORY_MAP, STORE_HAT_MAP } from "@constants/store";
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
    }, {
        id: STORE_ACCESSORY_MAP.ANGEL_WINGS,
        isAccessory: true
    }];

    static main(points: number) {
        if (points <= 0) return;
        if (!Menu.getValue("autoBuy")) return;

        const player = Client.player;
        if (!player) return;

        for (let i = 0; i < this.shopList.length; i++) {
            const entry = this.shopList[i];
            const group = entry.isAccessory ? player.tails : player.skins;
            if (group[entry.id]) continue;

            const item = (entry.isAccessory ? accessoryMap : hatMap).get(entry.id);
            if (item && item.price <= points) {
                HatSystem.storeBuy(item.id, entry.isAccessory);
            }
            return;
        }
    }
}