import EntityHandler from "@constants/EntityHandler";
import GameObject from "@constants/GameObject";
import { LIST_ID_MAP } from "@constants/items";
import Client from "@core/Client";
import ObjectPool from "@core/logic/ObjectPool";
import PlayerManager from "@core/logic/players/PlayerManager";
import PotentialObjectManager from "@core/logic/PotentialObjectManager";
import AutoPusher from "@core/mod/combat/core/AutoPusher";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import DefenseSystem from "@core/mod/defense/DefenseSystem";
import ModManager from "@core/ModManager";
import Menu from "@menu/Menu";
import ScriptConfig from "@utils/config/ScriptConfig";
import withinDist from "@utils/geometry/withinDist";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";

export const gameObjects = new EntityHandler<GameObject>();

const riverWidth = 724;

export default class ObjectManager {
    private static readonly riverMinY = (ScriptConfig.MAP_SIZE / 2) - (riverWidth / 2);
    private static readonly riverMaxY = (ScriptConfig.MAP_SIZE / 2) + (riverWidth / 2);

    static pool = new ObjectPool();
    static allTurrets = new EntityHandler<GameObject>(1);

    private static gridMap: Map<number, GameObject[]> = new Map();
    private static chunkSize = 1440;
    private static spatialVersion = 0;
    private static cachedPlaceRangeRaw: unknown = undefined;
    private static cachedPlaceRangeVal = 0;

    // Only persistent renderer-owned arrays should be registered here.
    private static readonly renderQueries = new Map<GameObject[], {
        version: number;
        minChunkX: number;
        minChunkY: number;
        maxChunkX: number;
        maxChunkY: number;
        layers: GameObject[][] | undefined;
    }>();

    static refreshRenderCandidates(
        target: GameObject[],
        minX: number,
        minY: number,
        maxX: number,
        maxY: number,
        layers?: GameObject[][]
    ): void {
        const size = this.chunkSize;
        const minChunkX = (minX / size) | 0;
        const minChunkY = (minY / size) | 0;
        const maxChunkX = (maxX / size) | 0;
        const maxChunkY = (maxY / size) | 0;
        const version = this.spatialVersion;

        let query = this.renderQueries.get(target);

        if (query) {
            query.layers = layers;
            if (
                query.version === version &&
                query.minChunkX === minChunkX &&
                query.minChunkY === minChunkY &&
                query.maxChunkX === maxChunkX &&
                query.maxChunkY === maxChunkY
            ) return;

            query.version = -1;
        } else {
            query = {
                version: -1,
                minChunkX,
                minChunkY,
                maxChunkX,
                maxChunkY,
                layers
            };
            this.renderQueries.set(target, query);
        }

        target.length = 0;
        this.appendChunkBounds(
            minChunkX,
            minChunkY,
            maxChunkX,
            maxChunkY,
            target
        );

        query.minChunkX = minChunkX;
        query.minChunkY = minChunkY;
        query.maxChunkX = maxChunkX;
        query.maxChunkY = maxChunkY;
        query.version = version;
    }

    static add(sid: number, x: number, y: number, dir: number, scale: number, type: number, id: number, setSID: boolean, owner?: number) {
        // game client re-inits an existing sid in place; drop the old copy everywhere, else gridMap keeps a ghost
        const existing = setSID ? gameObjects.get(sid) : undefined;
        if (existing) {
            existing.deactivate();
            this.removeObjectFromChunks(existing);
            gameObjects.remove(sid);
            if (existing.id === LIST_ID_MAP.TURRET) this.allTurrets.remove(sid);
        }

        const gameObject = new GameObject(x, y, dir, scale, type, id, owner);
        if (setSID) gameObject.sid = sid;

        gameObjects.add(gameObject);
        if (owner !== undefined && owner === Client.mySID) PlacementSystem.confirmPlacement(gameObject);
        if (gameObject.id === LIST_ID_MAP.TURRET) this.allTurrets.add(gameObject);
        PotentialObjectManager.update(x, y, scale);

        if (owner !== undefined && gameObject.dmg > 0) {
            const player = PlayerManager.get(owner);
            if (player) player.spikeId = id;
        }

        if (AutoPusher.currentPath.length && !gameObject.ignoreCollision) {
            const path = AutoPusher.currentPath;

            for (let i = 0, len = path.length; i < len; i++) {
                const node = path[i];

                if (withinDist(node, gameObject, PLAYER_RADIUS + gameObject.scale)) {
                    path.length = 0;
                    break;
                }
            }
        }

        const key = this.getKey(x, y);
        const chunk = this.gridMap.get(key);
        if (chunk) chunk.push(gameObject);
        else this.gridMap.set(key, [gameObject]);
        this.spatialVersion++;
        this.pool.onAdd(gameObject, key);
    }

    static getObject(sid: number) {
        return gameObjects.get(sid);
    }

    static getKey(x: number, y: number) {
        const cx = (x / this.chunkSize) | 0;
        const cy = (y / this.chunkSize) | 0;

        return (cx << 16) | (cy & 0xFFFF);
    }

    private static appendChunkBounds(
        minChunkX: number,
        minChunkY: number,
        maxChunkX: number,
        maxChunkY: number,
        targetArray: GameObject[]
    ): GameObject[] {
        for (let cx = minChunkX; cx <= maxChunkX; cx++) {
            for (let cy = minChunkY; cy <= maxChunkY; cy++) {
                const searchKey = (cx << 16) | (cy & 0xFFFF);
                const objects = this.gridMap.get(searchKey);

                if (objects && objects.length) {
                    for (let i = 0, len = objects.length; i < len; i++) {
                        targetArray.push(objects[i]);
                    }
                }
            }
        }

        return targetArray;
    }

    static getObjects(x: number, y: number, targetArray: GameObject[] = [], chunkStart: number = -1, chunkEnd: number = 1, overwrite = false) {
        let count = overwrite ? 0 : targetArray.length;
        const chunkX = (x / this.chunkSize) | 0;
        const chunkY = (y / this.chunkSize) | 0;

        for (let dx = chunkStart; dx <= chunkEnd; dx++) {
            for (let dy = chunkStart; dy <= chunkEnd; dy++) {
                const searchKey = ((chunkX + dx) << 16) | ((chunkY + dy) & 0xFFFF);
                const objects = this.gridMap.get(searchKey);

                if (objects && objects.length) {
                    for (let i = 0, len = objects.length; i < len; i++) {
                        targetArray[count++] = objects[i];
                    }
                }
            }
        }

        if (targetArray.length !== count) targetArray.length = count;
        return targetArray;
    }

    private static removeObjectFromChunks(gameObject: GameObject | undefined) {
        if (!gameObject) return;

        const key = this.getKey(gameObject.x, gameObject.y);
        const objects = this.gridMap.get(key);

        if (objects) {
            const index = objects.indexOf(gameObject);

            if (index >= 0) {
                objects[index] = objects[objects.length - 1];
                objects.pop();
                if (objects.length === 0) this.gridMap.delete(key);
                this.spatialVersion++;
                this.pool.onRemove(gameObject, key);
            }
        }
    }

    private static checkPosBuf = { x: 0, y: 0 };

    static checkItem(x: number, y: number, scale: number, id: number) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(scale) || scale < 0 || !Number.isInteger(id)) {
            return false;
        }
        if (id != 18 && y >= this.riverMinY && y <= this.riverMaxY) {
            return false;
        }

        const pos = this.checkPosBuf;
        pos.x = x;
        pos.y = y;
        const gameObjects = this.pool.placementCandidates(pos, scale);

        for (let i = 0, len = gameObjects.length; i < len; i++) {
            const gameObject = gameObjects[i];
            if (!gameObject || !gameObject.active) continue;

            const combinedScale = scale + gameObject.placementScale;

            if (withinDist(pos, gameObject, combinedScale)) {
                return false;
            }
        }

        return true;
    }

    static remove(sid: number) {
        const gameObject = gameObjects.get(sid);

        if (gameObject) {
            const playerTrap = Client.player?.trap;
            gameObject.deactivate();
            this.removeObjectFromChunks(gameObject);
            gameObjects.remove(sid);

            if (gameObject.id === LIST_ID_MAP.TURRET)
                this.allTurrets.remove(sid);

            if (playerTrap && gameObject.dmg && !Client.isFriendly(gameObject.ownerSID ?? -1) && withinDist(gameObject, playerTrap, 75 + gameObject.scale)) {
                DefenseSystem.trapHitState = 0;
                DefenseSystem.preHitChances = 0;
            }

            if (gameObject === playerTrap) {
                const nearby = ModManager.enemyData.nearby;
                DefenseSystem.trapHitState = 0;
                DefenseSystem.preHitChances = 0;

                for (let i = 0, len = nearby.length; i < len; i++) {
                    const enemy = nearby[i];
                    enemy.profilingData.randomHitAttacks = 0;
                }
            }

            // Same rule as PlacementSystem.main: no combat placing while AutoGrinder owns the held item and the
            // spots around us (it breaks its own buildings on purpose; the replacer would fill those spots).
            if (Client.alive && Client.player && Menu.getValue("autoPlacing") && Menu.getValue("replacer") && ModManager.enemyData.nearest &&
                CombatController.currentMode !== "autogrind") {
                const rawRange = Menu.getValue("autoPlaceRange");
                if (rawRange !== this.cachedPlaceRangeRaw) {
                    this.cachedPlaceRangeRaw = rawRange;
                    this.cachedPlaceRangeVal = parseInt(rawRange);
                }
                const placementRange = this.cachedPlaceRangeVal;
                const nearestEnemy = ModManager.enemyData.nearest;
                const player = Client.player;

                const playerPos = player.real_position;
                const enemyPos = nearestEnemy.real_position;

                if (withinDist(gameObject, playerPos, 200) && withinDist(enemyPos, playerPos, placementRange) && player.items[4] === LIST_ID_MAP.PIT_TRAP) {
                    PlacementSystem.AutoReplacer.onRemoval(player, gameObject);
                }
            }
        }
    }

    static removeAll(ownerSID?: number) {
        if (typeof ownerSID !== "number") {
            this.pool.clear();
            this.gridMap.clear();
            this.spatialVersion++;

            // Release cached world references even if rendering is disabled.
            for (const [objects, query] of this.renderQueries) {
                objects.length = 0;

                const layers = query.layers;
                if (layers) {
                    for (let i = 0, len = layers.length; i < len; i++) {
                        if (layers[i]) layers[i].length = 0;
                    }
                }
            }

            this.renderQueries.clear();
            this.allTurrets.removeAll();
            gameObjects.removeAll();
            return;
        }

        const allObjects = gameObjects.all;
        const allTurrets = this.allTurrets;

        for (let i = allObjects.length - 1; i >= 0; i--) {
            const obj = allObjects[i];

            if (obj && obj.ownerSID === ownerSID) {
                obj.deactivate();
                this.removeObjectFromChunks(obj);
                gameObjects.remove(obj.sid);

                if (obj.id === LIST_ID_MAP.TURRET)
                    allTurrets.remove(obj.sid);
            }
        }
    }
}
