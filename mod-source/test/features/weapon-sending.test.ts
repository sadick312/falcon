// At most one weapon switch a tick from Falcon's own logic, like the Hat System's "one store packet a tick" rule.
// Every sample recording is replayed (with "Resync Predicted Speed" off and on) and each tick's SELECT_TO_BUILD
// packets with the weapon flag are counted. Hook.ts's digit keys are manual and never replayed, so they can't count.
// Not counted: the re-select of the weapon right after using an item (item select, SEND_HIT, weapon), which every item use
// sends. Known: Auto Heal eating 2-3 foods in a tick re-selects the same weapon after each one (3 identical packets);
// the second check pins that those are never a switch to a different weapon.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { readRecording, recordingsDir, replay, type ModApi } from "../../bench/replay";

const SELECT_TO_BUILD = "z"; // PacketMap.CLIENT_TO_SERVER.SELECT_TO_BUILD

const recordings = fs.readdirSync(recordingsDir).filter(f => f.endsWith(".fpl")).sort();

describe("weapon switch sending", () => {
    for (const file of recordings) {
        for (const resync of [false, true]) {
            it(`${path.basename(file, ".fpl")} (resync ${resync ? "on" : "off"}): at most one weapon-switch packet a tick`, async () => {
                const sent: { tick: number; type: unknown; args: unknown[] }[] = [];
                let applied = false;

                await replay(readRecording(path.join(recordingsDir, file)), {
                    onTick: (_t: number, mod: ModApi) => {
                        if (applied) return;
                        applied = true;
                        const item = (mod.Menu as unknown as { itemMap: Record<string, { status: unknown }> }).itemMap["resyncPredictedSpeed"];
                        if (item) item.status = resync;
                    },
                    onSend: (tick, type, args) => sent.push({ tick, type, args })
                });

                const switches = new Map<number, number>();
                const weapons = new Map<number, Set<unknown>>();
                sent.forEach((p, i) => {
                    if (p.type !== SELECT_TO_BUILD || p.args[1] !== true) return;
                    const ids = weapons.get(p.tick) ?? new Set();
                    weapons.set(p.tick, ids.add(p.args[0]));
                    const before = sent[i - 2];
                    const afterItemUse = sent[i - 1]?.type === "F" && before?.type === SELECT_TO_BUILD && before.args[1] === false;
                    if (!afterItemUse) switches.set(p.tick, (switches.get(p.tick) ?? 0) + 1);
                });

                expect([...switches].filter(([, count]) => count > 1)).toEqual([]);
                expect([...weapons].filter(([, ids]) => ids.size > 1).map(([tick, ids]) => [tick, [...ids]])).toEqual([]);
            }, 120_000);
        }
    }

    it("the recordings do switch weapons, so the check above isn't empty", async () => {
        let switches = 0;
        await replay(readRecording(path.join(recordingsDir, "sample-busy.fpl")), {
            onSend: (_tick, type, args) => {
                if (type === SELECT_TO_BUILD && args[1] === true) switches++;
            }
        });
        expect(switches).toBeGreaterThan(0);
    }, 120_000);
});
