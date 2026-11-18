// At most one weapon switch a tick from Falcon's own logic, like the Hat System's "one store packet a tick" rule.
// Every sample recording is replayed (with "Resync Predicted Speed" off and on) and each tick's SELECT_TO_BUILD
// packets with the weapon flag are counted. Hook.ts's digit keys are manual and never replayed, so they can't count.
// Not counted: the re-select of the weapon right after using an item (item select, SEND_HIT, weapon), which every item use
// sends, but only when it re-selects the weapon held before the item use, and at most one per item use in that tick. Known: Auto Heal eating 2-3 foods in a tick re-selects the same weapon after each one (3 identical packets);
// the second check pins that those are never a switch to a different weapon.
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import PacketMap from "@root/utils/socket/PacketMap";
import { readRecording, recordingsDir, replay, type ModApi } from "../../bench/replay";

const { SELECT_TO_BUILD, SEND_HIT } = PacketMap.CLIENT_TO_SERVER;

const recordings = fs
    .readdirSync(recordingsDir)
    .filter((f) => f.endsWith(".fpl"))
    .sort();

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
                        const item = (mod.Menu as unknown as { itemMap: Record<string, { status: unknown }> }).itemMap[
                            "resyncPredictedSpeed"
                        ];
                        expect(item).toBeDefined();
                        item!.status = resync;
                    },
                    onSend: (tick, type, args) => sent.push({ tick, type, args })
                });

                const switches = new Map<number, number>();
                const weapons = new Map<number, Set<unknown>>();
                const itemUses = new Map<number, number>();
                const exempt = new Map<number, number>();
                const isItemSelect = (q: (typeof sent)[number] | undefined) => q?.type === SELECT_TO_BUILD && q.args[1] === false;
                /** The weapon last selected before this packet; item selects (flag false) don't change it. */
                let held: unknown;
                sent.forEach((p, i) => {
                    if (p.type === SEND_HIT && isItemSelect(sent[i - 1])) itemUses.set(p.tick, (itemUses.get(p.tick) ?? 0) + 1);
                    if (p.type !== SELECT_TO_BUILD || p.args[1] !== true) return;
                    const ids = weapons.get(p.tick) ?? new Set();
                    weapons.set(p.tick, ids.add(p.args[0]));
                    const afterItemUse = sent[i - 1]?.type === SEND_HIT && isItemSelect(sent[i - 2]);
                    const tickExempt = exempt.get(p.tick) ?? 0;
                    if (afterItemUse && p.args[0] === held && tickExempt < (itemUses.get(p.tick) ?? 0)) {
                        exempt.set(p.tick, tickExempt + 1);
                    } else {
                        switches.set(p.tick, (switches.get(p.tick) ?? 0) + 1);
                    }
                    held = p.args[0];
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
