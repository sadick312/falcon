import Client from "@core/Client.js";
import ObjectManager from "@core/logic/ObjectManager.js";
import PlayerManager from "@core/logic/players/PlayerManager.js";
import { Point } from "@mod-types/index";
import withinDist from "@utils/geometry/withinDist";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import PathfindWorker from "./Pathfinder.worker.js";

export default class Pathfinder {
    private static readonly CELL_SIZE = 15;
    private static readonly DOUBLE_CELL_SIZE = this.CELL_SIZE * 2;

    private static readonly PADDING = 10;
    private static GRID_BOUNDS_BUFFER = [0, 0, 0, 0];

    private static worker: Worker;
    private static nextRequestId = 1;
    private static pendingRequests = new Map<number, {
        resolve: (path: Point[]) => void;
        minX: number;
        minY: number;
        doubleSize: number;
        timer: ReturnType<typeof setTimeout>;
    }>();
    // AutoPusher waits for one request at a time: a worker that never answers must not block it forever
    private static readonly REQUEST_TIMEOUT_MS = 2000;

    private static calculateGridBounds(start: Point, goal: Point) {
        const cellPadding = this.PADDING * this.DOUBLE_CELL_SIZE;

        const minX = Math.min(start.x, goal.x) - cellPadding;
        const minY = Math.min(start.y, goal.y) - cellPadding;

        const maxX = Math.max(start.x, goal.x) + cellPadding;
        const maxY = Math.max(start.y, goal.y) + cellPadding;

        const xCells = Math.ceil((maxX - minX) / this.DOUBLE_CELL_SIZE);
        const yCells = Math.ceil((maxY - minY) / this.DOUBLE_CELL_SIZE);

        this.GRID_BOUNDS_BUFFER[0] = minX;
        this.GRID_BOUNDS_BUFFER[1] = minY;
        this.GRID_BOUNDS_BUFFER[2] = xCells;
        this.GRID_BOUNDS_BUFFER[3] = yCells;
        return this.GRID_BOUNDS_BUFFER;
    }

    private static MAP_POINTS_BUFFER: Point[] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];

    private static mapPoints(start: Point, goal: Point, gridBounds: number[]) {
        const minX = gridBounds[0], minY = gridBounds[1];
        const doubleSize = this.CELL_SIZE * 2;

        const localStart = this.MAP_POINTS_BUFFER[0];
        const localGoal = this.MAP_POINTS_BUFFER[1];

        localStart.x = Math.floor((start.x - minX) / doubleSize);
        localStart.y = Math.floor((start.y - minY) / doubleSize);
        localGoal.x = Math.floor((goal.x - minX) / doubleSize);
        localGoal.y = Math.floor((goal.y - minY) / doubleSize);

        return this.MAP_POINTS_BUFFER;
    }

    private static OBJECT_BOUNDS_BUFFER = [0, 0, 0, 0];
    private static CELL_WORLD_POS_BUFFER = { x: 0, y: 0 };

    private static getObjectBounds(objX: number, objY: number, radius: number, gridBounds: number[]) {
        const doubleSize = this.DOUBLE_CELL_SIZE;
        const minX = gridBounds[0], minY = gridBounds[1], xCells = gridBounds[2], yCells = gridBounds[3];

        const startX = Math.max(0, Math.floor((objX - radius - minX) / doubleSize));
        const startY = Math.max(0, Math.floor((objY - radius - minY) / doubleSize));

        const endX = Math.min(xCells - 1, Math.ceil((objX + radius - minX) / doubleSize));
        const endY = Math.min(yCells - 1, Math.ceil((objY + radius - minY) / doubleSize));

        this.OBJECT_BOUNDS_BUFFER[0] = startX;
        this.OBJECT_BOUNDS_BUFFER[1] = startY;
        this.OBJECT_BOUNDS_BUFFER[2] = endX;
        this.OBJECT_BOUNDS_BUFFER[3] = endY;
        return this.OBJECT_BOUNDS_BUFFER;
    }

    private static initWorker() {
        this.worker = new PathfindWorker();
        this.worker.addEventListener("message", (ev) => {
            const pathData = ev.data as { requestId: number, path: Point[], grid: Uint8Array };
            const pending = this.pendingRequests.get(pathData.requestId);
            if (!pending) return;
            clearTimeout(pending.timer);
            this.pendingRequests.delete(pathData.requestId);

            const worldPath = pathData.path.map(p => ({
                x: pending.minX + (p.x * pending.doubleSize),
                y: pending.minY + (p.y * pending.doubleSize)
            }));
            pending.resolve(worldPath);
        });

        this.worker.addEventListener("error", () => {
            for (const pending of this.pendingRequests.values()) {
                clearTimeout(pending.timer);
                pending.resolve([]);
            }
            this.pendingRequests.clear();
        });
    }

    private static PARSED_START_BUFFER = { x: 0, y: 0 };
    private static PARSED_END_BUFFER = { x: 0, y: 0 };

    static async find(start: Point, goal: Point): Promise<Point[]> {
        if (!this.worker) this.initWorker();

        // parse the start/end so that pathfinding becomes consistent regardless of start/end positions
        // basically it acts like the entire map is already "grided"
        const parsedStart = this.PARSED_START_BUFFER;
        const parsedEnd = this.PARSED_END_BUFFER;

        parsedStart.x = this.DOUBLE_CELL_SIZE * ((start.x / this.DOUBLE_CELL_SIZE) | 0);
        parsedStart.y = this.DOUBLE_CELL_SIZE * ((start.y / this.DOUBLE_CELL_SIZE) | 0);
        parsedEnd.x = this.DOUBLE_CELL_SIZE * ((goal.x / this.DOUBLE_CELL_SIZE) | 0);
        parsedEnd.y = this.DOUBLE_CELL_SIZE * ((goal.y / this.DOUBLE_CELL_SIZE) | 0);

        const doubleSize = this.CELL_SIZE * 2;
        const gridBounds = this.calculateGridBounds(parsedStart, parsedEnd);
        const minX = gridBounds[0], minY = gridBounds[1], xCells = gridBounds[2], yCells = gridBounds[3];
        const grid = new Uint8Array(xCells * yCells);

        const mapBuf = this.mapPoints(parsedStart, parsedEnd, gridBounds);
        const localStart = mapBuf[0], localGoal = mapBuf[1];
        const closeObjects = ObjectManager.pool.closeObjects;
        const cellWorldPos = this.CELL_WORLD_POS_BUFFER;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const obj = closeObjects[i];
            if (!obj || obj.ignoreCollision) continue;

            const radius = obj.getScale() + this.CELL_SIZE;
            const buf = this.getObjectBounds(obj.x, obj.y, radius, gridBounds);
            const startX = buf[0], startY = buf[1], endX = buf[2], endY = buf[3];

            for (let y = startY; y <= endY; y++) {
                const yOffset = y * xCells;

                for (let x = startX; x <= endX; x++) {
                    cellWorldPos.x = minX + x * doubleSize;
                    cellWorldPos.y = minY + y * doubleSize;

                    if (withinDist(cellWorldPos, obj, radius)) {
                        grid[yOffset + x] = 1;
                    }
                }
            }
        }

        const players = PlayerManager.players.visible.all;
        for (let i = 0, len = players.length; i < len; i++) {
            const player = players[i];
            if (!player || player.sid === Client.mySID) continue;

            const radius = PLAYER_RADIUS + this.CELL_SIZE;
            const pos = player.real_position;
            const buf = this.getObjectBounds(pos.x, pos.y, radius, gridBounds);
            const startX = buf[0], startY = buf[1], endX = buf[2], endY = buf[3];

            for (let y = startY; y <= endY; y++) {
                const yOffset = y * xCells;

                for (let x = startX; x <= endX; x++) {
                    cellWorldPos.x = minX + x * doubleSize;
                    cellWorldPos.y = minY + y * doubleSize;

                    if (withinDist(cellWorldPos, pos, radius)) {
                        grid[yOffset + x] = 2;
                    }
                }
            }
        }

        const startCellIdx = localStart.y * xCells + localStart.x;
        const goalCellIdx = localGoal.y * xCells + localGoal.x;
        if (startCellIdx >= 0 && startCellIdx < grid.length) grid[startCellIdx] = 0;
        if (goalCellIdx >= 0 && goalCellIdx < grid.length) grid[goalCellIdx] = 0;

        return new Promise((res) => {
            const requestId = this.nextRequestId++;
            const timer = setTimeout(() => {
                if (!this.pendingRequests.delete(requestId)) return;
                console.warn(`[Falcon] pathfinder request ${requestId} got no answer in ${this.REQUEST_TIMEOUT_MS} ms; giving up`);
                res([]);
            }, this.REQUEST_TIMEOUT_MS);

            this.pendingRequests.set(requestId, {
                resolve: res,
                minX,
                minY,
                doubleSize,
                timer
            });

            this.worker.postMessage({
                requestId,
                grid,
                xCells,
                yCells,
                start: localStart,
                goal: localGoal
            }, [grid.buffer]);
        });
    }
}