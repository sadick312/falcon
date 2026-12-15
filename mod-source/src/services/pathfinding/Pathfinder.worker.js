class MinHeap {
    constructor() {
        this.heap = [];
        this.nodes = [];
        this.used = 0;
        this.recycled = [];
    }

    reset() {
        this.heap.length = this.used = this.recycled.length = 0;
    }

    enqueue(idx, g, f) {
        const node = this.recycled.pop() ?? (this.nodes[this.used++] ??= { idx, g, f });
        node.idx = idx;
        node.g = g;
        node.f = f;
        this.push(node);
    }

    push(node) {
        this.heap.push(node);
        let i = this.heap.length - 1;

        while (i > 0) {
            const p = (i - 1) >> 1;

            if (node.f >= this.heap[p].f) break;
            this.heap[i] = this.heap[p];
            i = p;
        }
        this.heap[i] = node;
    }

    pop() {
        if (this.heap.length === 0) return null;

        const top = this.heap[0];
        const bottom = this.heap.pop();

        if (this.heap.length > 0) {
            let i = 0;
            const length = this.heap.length;
            while (true) {
                let child = (i << 1) + 1;
                if (child >= length) break;
                const right = child + 1;
                if (right < length && this.heap[right].f < this.heap[child].f) child = right;
                if (this.heap[child].f >= bottom.f) break;
                this.heap[i] = this.heap[child];
                i = child;
            }
            this.heap[i] = bottom;
        }

        return top;
    }

    isEmpty() {
        return this.heap.length === 0;
    }
}

const openSet = new MinHeap();
let cachedGScore = new Float64Array(0);
let cachedParentIdx = new Int32Array(0);

function getBuffers(requiredSize) {
    if (requiredSize > cachedGScore.length) {
        cachedGScore = new Float64Array(requiredSize);
        cachedParentIdx = new Int32Array(requiredSize);
    }

    cachedGScore.fill(Infinity, 0, requiredSize);
}

const NEIGHBORS = [
    { x: 0, y: -1, cost: 1 }, { x: 0, y: 1, cost: 1 },
    { x: -1, y: 0, cost: 1 }, { x: 1, y: 0, cost: 1 },
    { x: -1, y: -1, cost: 1.414 }, { x: 1, y: -1, cost: 1.414 },
    { x: -1, y: 1, cost: 1.414 }, { x: 1, y: 1, cost: 1.414 }
];

function heuristic(ax, ay, bx, by) {
    const dx = Math.abs(ax - bx);
    const dy = Math.abs(ay - by);
    return (dx + dy) + (1.414 - 2) * Math.min(dx, dy);
}

function reconstructPath(parentIdx, endIdx, xCells) {
    let count = 0;
    let curr = endIdx;
    while (curr !== -1) {
        count++;
        curr = parentIdx[curr];
    }

    const flat = new Int32Array(count * 2);
    curr = endIdx;
    for (let i = (count - 1) * 2; i >= 0; i -= 2) {
        flat[i] = curr % xCells;
        flat[i + 1] = (curr / xCells) | 0;
        curr = parentIdx[curr];
    }

    return flat;
}

const EMPTY_PATH = new Int32Array(0);

function findPathJs(grid, xCells, yCells, start, goal) {
    if (!grid || !start || !goal) return EMPTY_PATH;
    if (!Number.isInteger(xCells) || !Number.isInteger(yCells) ||
        xCells <= 0 || yCells <= 0) return EMPTY_PATH;

    const totalCells = xCells * yCells;
    if (totalCells !== grid.length) return EMPTY_PATH;

    if (!Number.isInteger(start.x) || !Number.isInteger(start.y) ||
        !Number.isInteger(goal.x) || !Number.isInteger(goal.y)) return EMPTY_PATH;
    if (start.x < 0 || start.x >= xCells || start.y < 0 || start.y >= yCells ||
        goal.x < 0 || goal.x >= xCells || goal.y < 0 || goal.y >= yCells) return EMPTY_PATH;

    if (start.x < 0 || start.x >= xCells || start.y < 0 || start.y >= yCells ||
        goal.x < 0 || goal.x >= xCells || goal.y < 0 || goal.y >= yCells) return EMPTY_PATH;

    getBuffers(totalCells);
    const gScore = cachedGScore, parentIdx = cachedParentIdx;
    openSet.reset();

    const startIdx = (start.y * xCells) + start.x;
    const goalIdx = (goal.y * xCells) + goal.x;
    const goalX = goal.x;
    const goalY = goal.y;

    gScore[startIdx] = 0;
    parentIdx[startIdx] = -1;
    openSet.enqueue(startIdx, 0, heuristic(start.x, start.y, goalX, goalY));

    while (!openSet.isEmpty()) {
        const top = openSet.pop();
        const curIdx = top.idx;
        const currentG = gScore[curIdx];
        const stale = top.g > currentG;

        openSet.recycled.push(top);
        if (stale) continue;

        if (curIdx === goalIdx) return reconstructPath(parentIdx, goalIdx, xCells);

        const curX = curIdx % xCells;
        const curY = (curIdx / xCells) | 0;

        for (let i = 0, len = NEIGHBORS.length; i < len; i++) {
            const move = NEIGHBORS[i];
            const nx = curX + move.x;
            const ny = curY + move.y;

            if (nx < 0 || nx >= xCells || ny < 0 || ny >= yCells) continue;

            const nIdx = (ny * xCells) + nx;
            const cell = grid[nIdx];
            if (cell === 1) continue;

            const costMlt = cell === 2 ? 4 : 1;
            const tentativeG = currentG + move.cost * costMlt;

            if (tentativeG < gScore[nIdx]) {
                parentIdx[nIdx] = curIdx;
                gScore[nIdx] = tentativeG;

                const f = tentativeG + heuristic(nx, ny, goalX, goalY);
                openSet.enqueue(nIdx, tentativeG, f);
            }
        }
    }

    return EMPTY_PATH;
}

let wasmExports = null;

function initWasm(wasmModule, wasmBytes) {
    if (wasmExports || (!wasmModule && !wasmBytes)) return;
    try {
        if (typeof WebAssembly === "undefined") return;
        const mod = wasmModule instanceof WebAssembly.Module
            ? wasmModule
            : new WebAssembly.Module(wasmBytes);
        const inst = new WebAssembly.Instance(mod, {});
        const exp = inst.exports;
        if (
            exp &&
            exp.memory instanceof WebAssembly.Memory &&
            typeof exp.pf_grid_ptr === "function" &&
            typeof exp.pf_out_ptr === "function" &&
            typeof exp.pf_find_path === "function"
        ) {
            wasmExports = exp;
        }
    } catch {
        wasmExports = null;
    }
}

function findPathFlat(grid, xCells, yCells, start, goal) {
    const exp = wasmExports;
    if (!exp) return findPathJs(grid, xCells, yCells, start, goal);

    if (!grid || !start || !goal) return EMPTY_PATH;
    if (!Number.isInteger(xCells) || !Number.isInteger(yCells) ||
        xCells <= 0 || yCells <= 0) return EMPTY_PATH;
    const totalCells = xCells * yCells;
    if (totalCells !== grid.length) return EMPTY_PATH;
    if (!Number.isInteger(start.x) || !Number.isInteger(start.y) ||
        !Number.isInteger(goal.x) || !Number.isInteger(goal.y)) return EMPTY_PATH;
    if (start.x < 0 || start.x >= xCells || start.y < 0 || start.y >= yCells ||
        goal.x < 0 || goal.x >= xCells || goal.y < 0 || goal.y >= yCells) return EMPTY_PATH;

    const gridPtr = exp.pf_grid_ptr(totalCells);
    if (!gridPtr) return EMPTY_PATH;

    new Uint8Array(exp.memory.buffer, gridPtr, totalCells).set(grid);

    const flatLen = exp.pf_find_path(xCells, yCells, start.x, start.y, goal.x, goal.y);
    if (flatLen === 0) return EMPTY_PATH;

    const outPtr = exp.pf_out_ptr();
    // Copy out of WASM linear memory into an owned transferable Int32Array (never detach WASM memory).
    return new Int32Array(exp.memory.buffer, outPtr, flatLen).slice();
}

function findPath(grid, xCells, yCells, start, goal) {
    const flat = findPathFlat(grid, xCells, yCells, start, goal);
    const count = flat.length >> 1;
    const path = new Array(count);
    for (let i = 0; i < count; i++) {
        path[i] = { x: flat[i * 2], y: flat[i * 2 + 1] };
    }
    return path;
}

self.onmessage = (ev) => {
    const data = ev.data;
    if (data && data.type === "init-wasm") {
        initWasm(data.wasmModule, data.wasmBytes);
        return;
    }
    const { requestId, grid, xCells, yCells, start, goal } = data;
    let flatPath;
    try {
        flatPath = findPathFlat(grid, xCells, yCells, start, goal);
    } catch (error) {
        if (!wasmExports) throw error;
        wasmExports = null;
        flatPath = findPathJs(grid, xCells, yCells, start, goal);
    }
    const transfers = flatPath.byteLength > 0 ? [grid.buffer, flatPath.buffer] : [grid.buffer];
    self.postMessage({ requestId, grid, flatPath }, transfers);
};
