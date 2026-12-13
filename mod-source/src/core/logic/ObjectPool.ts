import GameObject from "@constants/GameObject";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import { Point } from "@mod-types/index";
import { GameObjectSimulationState } from "@simulation/SimulationStates";
import ScriptConfig from "@utils/config/ScriptConfig";
import withinDist from "@utils/geometry/withinDist";

const sortBySid = (a: GameObject, b: GameObject) => a.sid - b.sid;
const DESERT_TOP = ScriptConfig.MAP_SIZE - ScriptConfig.SNOW_BIOME_TOP;
const PLACEMENT_RADIUS = 300;

export default class ObjectPool {
    closeObjects: GameObject[] = [];
    simObjects: Readonly<GameObjectSimulationState>[] = [];

    allTraps: GameObject[] = [];
    allSpikes: GameObject[] = [];

    private centerKey?: number;
    private placementCenter = { x: 0, y: 0 };
    private blockableObjects: GameObject[] = [];

    // Use the smaller SID-sorted list only when both placement circles fit.
    // Far enemies and large predicted moves require the full neighborhood.
    placementCandidates(origin: Point, reach: number, next?: Point) {
        const margin = PLACEMENT_RADIUS - reach;
        return margin > 0 && withinDist(origin, this.placementCenter, margin)
            && (!next || withinDist(next, this.placementCenter, margin))
            ? this.blockableObjects : this.closeObjects;
    }

    invalidate() {
        this.centerKey = undefined;
    }

    clear() {
        this.invalidate();
        this.closeObjects.length = 0;
        this.blockableObjects.length = 0;
        this.simObjects.length = 0;
        this.allTraps.length = 0;
        this.allSpikes.length = 0;
    }

    populate() {
        const player = Client.player;
        const closeObjects = this.closeObjects;
        const simObjects = this.simObjects;

        // Reuse only the SID-ordered membership of the 3x3 chunk window.
        // Ghost flags, health and other simulation fields still change every tick.
        const pos = player.real_position;
        const centerKey = ObjectManager.getKey(pos.x, pos.y);
        if (this.centerKey !== centerKey) {
            closeObjects.length = 0;
            ObjectManager.getObjects(pos.x, pos.y, closeObjects);
            closeObjects.sort(sortBySid);
            this.centerKey = centerKey;
        }

        const allSpikes = this.allSpikes;
        const allTraps = this.allTraps;
        const blockableObjects = this.blockableObjects;

        this.placementCenter.x = pos.x;
        this.placementCenter.y = pos.y;
        blockableObjects.length = 0;
        allSpikes.length = 0;
        allTraps.length = 0;
        simObjects.length = 0;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (!gameObject) continue;

            const isCactus = gameObject.type === 1 && gameObject.y >= DESERT_TOP;
            if (gameObject.trap) allTraps.push(gameObject);
            if (gameObject.dmg || isCactus) allSpikes.push(gameObject);
            const radius = gameObject.blocker || gameObject.scale;
            if (withinDist(gameObject, pos, PLACEMENT_RADIUS + radius)) blockableObjects.push(gameObject);

            simObjects.push(gameObject.getSimulationState());
        }
    }
}
