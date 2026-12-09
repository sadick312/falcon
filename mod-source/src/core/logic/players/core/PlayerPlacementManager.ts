import items, { WEAPON_ID_MAP } from "@constants/items";
import Player from "@constants/Player";
import Client from "@core/Client";
import PotentialObjectManager from "@core/logic/PotentialObjectManager";
import AngleFinder, { FinderOptions } from "@placing/AngleFinder";
import getDistSq from "@utils/geometry/getDistSq";
import withinDist from "@utils/geometry/withinDist";
import placeDistance, { PLAYER_RADIUS } from "@utils/geometry/placeDistance";

type PlacementArrs = "onMe" | "all";
type PlacementBuffers = `${PlacementArrs}BufferIndex`;

export default class PlayerPlacementManager {
    private static finderOptions: FinderOptions = { spike: true, preplace: true };
    private static readonly MAX_TRACK_DIST_SQ = 900 * 900;
    private static readonly MAX_ON_ME_DIST_SQ = 250 * 250;

    private static computeFor(player: Player, arrType: PlacementArrs, bufType: PlacementBuffers): boolean {
        const myPlayer = Client.player;
        const myPos = myPlayer.real_position;

        const count = AngleFinder.compute(player, this.finderOptions);
        const buffer = AngleFinder.angleBuffer;

        if (count === 0) return false;

        const spikeItem = items.list[9];
        const spikeScale = spikeItem.scale;
        const placeScale = placeDistance(spikeItem);
        const placePotential = player.placePotential;
        const arr = placePotential[arrType];

        placePotential.range = placeScale;
        placePotential.objectScale = spikeScale;

        let hasPreplaceSamples = false;
        for (let i = 0; i < count; i++) {
            const item = buffer[i];
            if (item.preplace) hasPreplaceSamples = true;

            if (arrType === "onMe") {
                if (withinDist(myPos, item, PLAYER_RADIUS + item.scale))
                    arr[placePotential[bufType]++].redefine(item.x, item.y, item.scale, item.angle, item.id);

                continue;
            }

            arr[placePotential[bufType]++].redefine(item.x, item.y, item.scale, item.angle, item.id);

            if (player.weaponData.primary !== WEAPON_ID_MAP.TOOL_HAMMER && !item.preplace) {
                PotentialObjectManager.add(item.x, item.y, player.sid);
            }
        }

        return hasPreplaceSamples;
    }

    static update(player: Player) {
        const myPos = Client.player.real_position;
        const distSq = getDistSq(myPos, player.real_position);
        player.placePotential.onMeBufferIndex = 0;
        player.placePotential.allBufferIndex = 0;

        if (distSq > this.MAX_TRACK_DIST_SQ) return;

        const hasPreplaceSamples = this.computeFor(player, "all", "allBufferIndex");
        if (distSq > this.MAX_ON_ME_DIST_SQ) return;

        // When no willBreak preplace intervals split the sample budget, "all" already holds
        // the exact non-preplace valid samples, so filter directly instead of re-running AngleFinder.
        if (!hasPreplaceSamples) {
            const placePotential = player.placePotential;
            const all = placePotential.all;
            const onMe = placePotential.onMe;
            for (let i = 0, len = placePotential.allBufferIndex; i < len; i++) {
                const item = all[i];
                if (withinDist(myPos, item, PLAYER_RADIUS + item.scale)) {
                    onMe[placePotential.onMeBufferIndex++].redefine(item.x, item.y, item.scale, item.angle, item.id);
                }
            }
            return;
        }

        this.finderOptions.preplace = false;
        this.computeFor(player, "onMe", "onMeBufferIndex");
        this.finderOptions.preplace = true;
    }
}