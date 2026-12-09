import { ListItem } from "@constants/items";

/** A player's collision radius (v1.8.2 `config.playerScale`). */
export const PLAYER_RADIUS = 35;

/** Distance from a player's center to the center of an item it places. */
export default function placeDistance(item: Pick<ListItem, "scale" | "placeOffset">) {
    return PLAYER_RADIUS + item.scale + (item.placeOffset ?? 0);
}
