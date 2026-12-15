export interface GridPoint {
    x: number;
    y: number;
}

interface HeapNode {
    idx: number;
    g: number;
    f: number;
}

class MinHeap {
    private heap: HeapNode[] = [];
    private nodes: HeapNode[] = [];
    private used = 0;
    recycled: HeapNode[] = [];

    reset() {
        this.heap.length = this.used = this.recycled.length = 0;
    }

    enqueue(idx: number, g: number, f: number) {
        const node = this.recycled.pop() ?? (this.nodes[this.used++] ??= { idx, g, f });
        node.idx = idx;
        node.g = g;
        node.f = f;
        this.push(node);
    }

    private push(node: HeapNode) {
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

    pop(): HeapNode | null {
        if (this.heap.length === 0) return null;

        const top = this.heap[0];
        const bottom = this.heap.pop()!;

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

function getBuffers(requiredSize: number) {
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

function heuristic(ax: number, ay: number, bx: number, by: number): number {
    const dx = Math.abs(ax - bx);
    const dy = Math.abs(ay - by);
    return (dx + dy) + (1.414 - 2) * Math.min(dx, dy);
}

function reconstructPath(parentIdx: Int32Array, endIdx: number, xCells: number): number[] {
    let count = 0;
    for (let i = endIdx; i !== -1; i = parentIdx[i]) count++;

    const flat = new Array<number>(count * 2);
    let curr = endIdx;
    for (let i = flat.length - 2; i >= 0; i -= 2) {
        flat[i] = curr % xCells;
        flat[i + 1] = (curr / xCells) | 0;
        curr = parentIdx[curr];
    }
    return flat;
}

export function findPathFlat(
    grid: number[],
    xCells: number,
    yCells: number,
    startX: number,
    startY: number,
    goalX: number,
    goalY: number
): number[] {
    if (!grid) return [];
    if (!Number.isInteger(xCells) || !Number.isInteger(yCells) ||
        xCells <= 0 || yCells <= 0) return [];

    const totalCells = xCells * yCells;
    if (totalCells !== grid.length) return [];

    if (!Number.isInteger(startX) || !Number.isInteger(startY) ||
        !Number.isInteger(goalX) || !Number.isInteger(goalY)) return [];

    if (startX < 0 || startX >= xCells || startY < 0 || startY >= yCells ||
        goalX < 0 || goalX >= xCells || goalY < 0 || goalY >= yCells) return [];

    getBuffers(totalCells);
    const gScore = cachedGScore, parentIdx = cachedParentIdx;
    openSet.reset();

    const startIdx = (startY * xCells) + startX;
    const goalIdx = (goalY * xCells) + goalX;

    gScore[startIdx] = 0;
    parentIdx[startIdx] = -1;
    openSet.enqueue(startIdx, 0, heuristic(startX, startY, goalX, goalY));

    while (!openSet.isEmpty()) {
        const top = openSet.pop()!;
        const curIdx = top.idx;
        const currentG = gScore[curIdx];
        const stale = top.g > currentG;

        openSet.recycled.push(top);
        if (stale) continue;

        if (curIdx === goalIdx) {
            return reconstructPath(parentIdx, goalIdx, xCells);
        }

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

    return [];
}

export function findPath(
    grid: Uint8Array | number[],
    xCells: number,
    yCells: number,
    start: GridPoint,
    goal: GridPoint
): GridPoint[] {
    if (!grid || !start || !goal) return [];
    const flat = findPathFlat(grid as number[], xCells, yCells, start.x, start.y, goal.x, goal.y);
    const out: GridPoint[] = new Array(flat.length >> 1);
    for (let i = 0; i < out.length; i++) {
        out[i] = { x: flat[i * 2], y: flat[i * 2 + 1] };
    }
    return out;
}
