import { clearKeep } from "@utils/array/clearKeep";
import GameObject from "@constants/GameObject";
import Client from "@core/Client";
import ObjectManager from "@core/logic/ObjectManager";
import { GameObjectSimulationState } from "@simulation/SimulationStates";
import { isCactusObject } from "@constants/world";

export default class ObjectPool {
    closeObjects: GameObject[] = [];
    simObjects: Readonly<GameObjectSimulationState>[] = [];

    allTraps: GameObject[] = [];
    allSpikes: GameObject[] = [];

    // Scratch space for sortBySid, reused every tick.
    private sortBufferA: GameObject[] = [];
    private sortBufferB: GameObject[] = [];
    private runStarts = new Int32Array(64);

    populate() {
        const player = Client.player;
        const closeObjects = this.closeObjects;
        const simObjects = this.simObjects;

        clearKeep(closeObjects);
        clearKeep(simObjects);

        ObjectManager.getObjects(player.real_position.x, player.real_position.y, closeObjects);
        this.sortBySid(closeObjects);

        const allSpikes = this.allSpikes;
        const allTraps = this.allTraps;

        clearKeep(allSpikes);
        clearKeep(allTraps);

        for (let i = 0, len = closeObjects.length; i < len; i++) {
            const gameObject = closeObjects[i];
            if (!gameObject) continue;

            const isCactus = isCactusObject(gameObject);
            if (gameObject.trap) allTraps.push(gameObject);
            if (gameObject.dmg || isCactus) allSpikes.push(gameObject);

            simObjects.push(gameObject.getSimulationState());
        }
    }

    /**
     * Same order as `objects.sort((a, b) => a.sid - b.sid)` (a stable sort, so equal sids keep their order too).
     * The list is the 3×3 chunks around us one after another, so it is a few runs already in sid order (about 5 for
     * 160 objects in the replays): merging those runs, with the sids compared inline, takes about half the time of
     * the general sort with its comparator calls. Any sid that is not a plain number falls back to that sort.
     */
    sortBySid(objects: GameObject[]) {
        const n = objects.length;
        if (n < 2) return;

        let runStarts = this.runStarts;
        let runs = 1;
        runStarts[0] = 0;
        let prev = objects[0]!.sid;
        if (typeof prev !== "number" || prev !== prev) return void objects.sort((a, b) => a.sid - b.sid);

        for (let i = 1; i < n; i++) {
            const sid = objects[i]!.sid;
            if (typeof sid !== "number" || sid !== sid) return void objects.sort((a, b) => a.sid - b.sid);
            if (sid < prev) {
                if (runs + 1 >= runStarts.length) {
                    const grown = new Int32Array(runStarts.length * 2);
                    grown.set(runStarts);
                    runStarts = this.runStarts = grown;
                }
                runStarts[runs++] = i;
            }
            prev = sid;
        }
        if (runs === 1) return;
        runStarts[runs] = n;

        // Merge neighbouring runs pairwise until one is left, between the list and two scratch arrays.
        let src = objects;
        let dst = this.sortBufferA;
        while (runs > 1) {
            let written = 0;
            for (let k = 0; k < runs; k += 2) {
                const lo = runStarts[k]!;
                const mid = runStarts[k + 1]!;
                let out = lo;
                if (k + 1 === runs) {
                    // An odd run out: copied as it is.
                    for (let i = lo; i < mid; i++) dst[out++] = src[i]!;
                } else {
                    const hi = runStarts[k + 2]!;
                    let i = lo;
                    let j = mid;
                    // Take the right side only when strictly smaller: equal sids keep their order (stable).
                    while (i < mid && j < hi) dst[out++] = src[j]!.sid < src[i]!.sid ? src[j++]! : src[i++]!;
                    while (i < mid) dst[out++] = src[i++]!;
                    while (j < hi) dst[out++] = src[j++]!;
                }
                runStarts[written++] = lo;
            }
            runStarts[written] = n;
            runs = written;
            const done = src;
            src = dst;
            dst = done === objects ? this.sortBufferB : done;
        }

        if (src !== objects) for (let i = 0; i < n; i++) objects[i] = src[i]!;
    }
}
