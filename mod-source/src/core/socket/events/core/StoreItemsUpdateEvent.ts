import { STORE_HAT_MAP } from "@constants/store";
import Client from "@core/Client";
import AutoBuyer from "@core/mod/utils/AutoBuyer";
import MessageHandler from "@core/socket/events/utils/MessageHandler";
import PacketMap from "@root/utils/socket/PacketMap";

type StoreItemsUpdatePacket = typeof PacketMap.SERVER_TO_CLIENT.UPDATE_STORE_ITEMS;

export default class StoreItemsUpdateEvent extends MessageHandler<StoreItemsUpdatePacket> {
    run(type: boolean, id: number, index: number) {
        const player = Client.player;
        if (!player || !Number.isSafeInteger(id) || id < 0) return;

        if (index) {
            if (!type) {
                player.tails[id] = true;
            } else {
                player.tailIndex = id;
            }
        } else {
            if (!type) {
                player.skins[id] = true;
            } else {
                player.skinIndex = id;
                if (!player.clowned && id === STORE_HAT_MAP.SHAME) player.startShameTimer();
                player.clowned = id === STORE_HAT_MAP.SHAME;
            }
        }

        if (!type)
            AutoBuyer.queue(player.points);
    }
}