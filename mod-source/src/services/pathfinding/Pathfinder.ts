import Client from "@core/Client.js";
import ObjectManager from "@core/logic/ObjectManager.js";
import PlayerManager from "@core/logic/players/PlayerManager.js";
import { Point } from "@mod-types/index";
import { PLAYER_RADIUS } from "@utils/geometry/placeDistance";
import hurtsMe from "@core/mod/defense/utils/hurtsMe";
import { getFalconWasmModule } from "../../wasm/falconWasmBytes";
import PathfindWorker from "./Pathfinder.worker.js";

export default class Pathfinder {
    private static readonly CELL_SIZE = 15;
    private static readonly DOUBLE_CELL_SIZE = this.CELL_SIZE * 2;

    private static readonly PADDING = 10;
    private static readonly HAZARD_MARGIN = 5;
    private static GRID_BOUNDS_BUFFER = [0, 0, 0, 0];

    private static worker: Worker | undefined;
    private static readonly spareGrids: Uint8Array[] = [];
    private static readonly MAX_SPARE_GRIDS = 4;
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
        const doubleSize = this.DOUBLE_CELL_SIZE;

        const localStart = this.MAP_POINTS_BUFFER[0];
        const localGoal = this.MAP_POINTS_BUFFER[1];

        localStart.x = Math.floor((start.x - minX) / doubleSize);
        localStart.y = Math.floor((start.y - minY) / doubleSize);
        localGoal.x = Math.floor((goal.x - minX) / doubleSize);
        localGoal.y = Math.floor((goal.y - minY) / doubleSize);

        return this.MAP_POINTS_BUFFER;
    }

    private static OBJECT_BOUNDS_BUFFER = [0, 0, 0, 0];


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

    private static acquireGrid(size: number): Uint8Array {
        const grids = this.spareGrids;

        for (let i = grids.length - 1; i >= 0; i--) {
            const grid = grids[i];

            if (grid.length !== size) continue;

            const last = grids.length - 1;
            if (i !== last) grids[i] = grids[last];

            grids.pop();
            return grid.fill(0);
        }

        return new Uint8Array(size);
    }

    private static releaseGrid(grid: Uint8Array): void {
        const grids = this.spareGrids;

        if (grid.buffer.byteLength > 1024 * 1024) return;

        if (grids.length >= this.MAX_SPARE_GRIDS) {
            grids.shift();
        }

        grids.push(grid);
    }

    private static initWorker() {
        const worker = this.worker = new PathfindWorker();
        this.worker.addEventListener("message", (ev) => {
            const pathData = ev.data as { requestId: number, flatPath?: Int32Array, path?: Point[], grid: Uint8Array };
            if (worker !== this.worker || !pathData) return;
            const pending = this.pendingRequests.get(pathData.requestId);
            if (!pending) return;
            clearTimeout(pending.timer);
            this.pendingRequests.delete(pathData.requestId);

            if (pathData.grid instanceof Uint8Array) {
                this.releaseGrid(pathData.grid);
            }
            const flat = pathData.flatPath;
            if (flat instanceof Int32Array) {
                const count = flat.length >> 1;
                if (count === 0) return pending.resolve([]);
                const out = new Array<Point>(count);
                const minX = pending.minX;
                const minY = pending.minY;
                const doubleSize = pending.doubleSize;
                for (let i = 0; i < count; i++) {
                    out[i] = {
                        x: minX + flat[i * 2] * doubleSize,
                        y: minY + flat[i * 2 + 1] * doubleSize
                    };
                }
                return pending.resolve(out);
            }
            // Fallback for legacy Point[] worker responses.
            const path = pathData.path;
            if (!Array.isArray(path)) return pending.resolve([]);
            for (let i = 0; i < path.length; i++) {
                const p = path[i];
                if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return pending.resolve([]);
                p.x = pending.minX + p.x * pending.doubleSize;
                p.y = pending.minY + p.y * pending.doubleSize;
            }
            pending.resolve(path);
        });

        const fail = () => {
            if (worker !== this.worker) return;
            this.worker = undefined;
            worker.terminate?.();
            for (const pending of this.pendingRequests.values()) {
                clearTimeout(pending.timer);
                pending.resolve([]);
            }
            this.pendingRequests.clear();
        };
        worker.addEventListener("error", fail);
        worker.addEventListener("messageerror", fail);
        try {
            void getFalconWasmModule()
                .then((wasmModule) => {
                    if (worker === this.worker) {
                        worker.postMessage({ type: "init-wasm", wasmModule });
                    }
                })
                .catch(() => {
                    // Worker will automatically fall back to JS A* if WASM init is unavailable.
                });
        } catch {
            // Worker will automatically fall back to JS A* if WASM init is unavailable.
        }
    }

    private static PARSED_START_BUFFER = { x: 0, y: 0 };
    private static PARSED_END_BUFFER = { x: 0, y: 0 };

    private static markGrid(grid: Uint8Array, bounds: number[], pos: Point, radius: number, cost: number) {
        const px = pos.x;
        const py = pos.y;
        const buf = this.getObjectBounds(px, py, radius, bounds);
        const startX = buf[0], startY = buf[1];
        const endX = buf[2], endY = buf[3];

        if (startX > endX || startY > endY) return;

        const minX = bounds[0], minY = bounds[1], width = bounds[2];
        const step = this.DOUBLE_CELL_SIZE;
        const radiusSq = radius * radius;

        for (let y = startY; y <= endY; y++) {
            const dy = minY + y * step - py;
            const dySq = dy * dy;
            if (dySq >= radiusSq) continue;

            const offset = y * width;
            for (let x = startX; x <= endX; x++) {
                const dx = minX + x * step - px;
                if (dx * dx + dySq < radiusSq && (cost === 1 || grid[offset + x] !== 1)) grid[offset + x] = cost;
            }
        }
    }

    static async find(start: Point, goal: Point): Promise<Point[]> {
        if (!start || !goal || !Number.isFinite(start.x) || !Number.isFinite(start.y) ||
            !Number.isFinite(goal.x) || !Number.isFinite(goal.y)) return [];
        if (!this.worker) {
            try { this.initWorker(); }
            catch { return []; }
        }

        // parse the start/end so that pathfinding becomes consistent regardless of start/end positions
        // basically it acts like the entire map is already "grided"
        const parsedStart = this.PARSED_START_BUFFER;
        const parsedEnd = this.PARSED_END_BUFFER;

        const step = this.DOUBLE_CELL_SIZE;
        parsedStart.x = step * Math.trunc(start.x / step);
        parsedStart.y = step * Math.trunc(start.y / step);
        parsedEnd.x = step * Math.trunc(goal.x / step);
        parsedEnd.y = step * Math.trunc(goal.y / step);

        const doubleSize = this.DOUBLE_CELL_SIZE;
        const gridBounds = this.calculateGridBounds(parsedStart, parsedEnd);
        const minX = gridBounds[0], minY = gridBounds[1], xCells = gridBounds[2], yCells = gridBounds[3];
        const size = xCells * yCells;
        if (!Number.isSafeInteger(size) || size <= 0 || size > 1024 * 1024) return []; // larger than the entire game world
        const grid = this.acquireGrid(size);

        const mapBuf = this.mapPoints(parsedStart, parsedEnd, gridBounds);
        const localStart = mapBuf[0], localGoal = mapBuf[1];
        const closeObjects = ObjectManager.pool.closeObjects;

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const obj = closeObjects[i];
            if (!obj || obj.ignoreCollision) continue;

            this.markGrid(grid, gridBounds, obj, obj.getScale() + this.CELL_SIZE, 1);
            // Cells where our body would touch a spike that hurts us cost extra (never block), so routes keep clear when they can.
            if (hurtsMe(obj)) this.markGrid(grid, gridBounds, obj, obj.getScale() + PLAYER_RADIUS + this.HAZARD_MARGIN, 2);
        }

        const players = PlayerManager.players.visible.all;
        for (let i = 0, len = players.length; i < len; i++) {
            const player = players[i];
            if (!player || player.sid === Client.mySID) continue;

            this.markGrid(grid, gridBounds, player.real_position, PLAYER_RADIUS + this.CELL_SIZE, 2);
        }

        const startCellIdx = localStart.y * xCells + localStart.x;
        const goalCellIdx = localGoal.y * xCells + localGoal.x;
        if (startCellIdx >= 0 && startCellIdx < grid.length) grid[startCellIdx] = 0;
        if (goalCellIdx >= 0 && goalCellIdx < grid.length) grid[goalCellIdx] = 0;

        return new Promise((res) => {
            const requestId = this.nextRequestId++;
            const timer = setTimeout(() => {
                if (!this.pendingRequests.delete(requestId)) return;
                if (!this.pendingRequests.size) {
                    this.worker?.terminate?.();
                    this.worker = undefined;
                }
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

            try {
                this.worker!.postMessage({ requestId, grid, xCells, yCells, start: localStart, goal: localGoal }, [grid.buffer]);
            } catch {
                clearTimeout(timer);
                this.pendingRequests.delete(requestId);
                if (!this.pendingRequests.size) {
                    this.worker?.terminate?.();
                    this.worker = undefined;
                }
                res([]);
            }
        });
    }
}