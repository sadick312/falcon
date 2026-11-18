// Actions: the one gateway for gameplay packets. It records who sent each packet and why, keeps exclusive kinds
// (move, aim, hat, accessory) to one value per tick by priority, and never reorders or delays a packet.
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

async function setup() {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 0 });
    const { default: Actions, ActionPriority } = await import("@core/actions/Actions");
    const { tickState } = await import("@core/TickState");
    const { default: PacketMap } = await import("@root/utils/socket/PacketMap");
    Actions.reset();
    tickState.tick = 1000;
    return { g: game, Actions, ActionPriority, tickState, C2S: PacketMap.CLIENT_TO_SERVER };
}

describe("Actions gateway", () => {
    it("forwards the packet unchanged and records owner, priority and reason", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        expect(Actions.send("placement", ActionPriority.placement, "auto place", C2S.SEND_HIT, 1, 0.5)).toBe(true);
        expect(g.sent.slice(start).map((p) => [p.type, p.args])).toEqual([[C2S.SEND_HIT, [1, 0.5]]]);
        const last = Actions.recent()[0]!;
        expect(last).toMatchObject({
            tick: 1000,
            owner: "placement",
            priority: ActionPriority.placement,
            reason: "auto place",
            type: C2S.SEND_HIT
        });
        expect(Actions.stats.sent).toBe(1);
    });

    it("blocks a lower-priority different value for an exclusive kind in the same tick", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        expect(Actions.send("movement", ActionPriority.escape, "escape", C2S.MOVE, 1)).toBe(true);
        expect(Actions.send("movement", ActionPriority.combat, "push", C2S.MOVE, 2)).toBe(false);
        expect(g.sent.slice(start).map((p) => p.args[0])).toEqual([1]);
        expect(Actions.stats.blocked).toBe(1);
        expect(Actions.stats.lastBlocked).toBe("movement: push");
    });

    it("lets a higher priority override a lower one in the same tick and counts the inversion", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        Actions.send("hat", ActionPriority.placement, "everyday", C2S.STORE, false, 6, false);
        expect(Actions.send("hat", ActionPriority.emergency, "soldier", C2S.STORE, false, 7, false)).toBe(true);
        expect(g.sent.slice(start).map((p) => p.args[1])).toEqual([6, 7]);
        expect(Actions.stats.inversions).toBe(1);
    });

    it("drops an identical exclusive packet in the same tick and reports it as done", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        Actions.send("aim", ActionPriority.combat, "aim", C2S.SEND_AIM, 0.25);
        expect(Actions.send("aim", ActionPriority.combat, "aim", C2S.SEND_AIM, 0.25)).toBe(true);
        expect(g.sent.length - start).toBe(1);
        expect(Actions.stats.deduplicated).toBe(1);
    });

    it("keeps hat and accessory apart, and buying is never exclusive", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        Actions.send("hat", ActionPriority.defence, "hat", C2S.STORE, false, 6, false);
        expect(Actions.send("hat", ActionPriority.placement, "acc", C2S.STORE, false, 11, true)).toBe(true);
        expect(Actions.send("hat", ActionPriority.background, "buy", C2S.STORE, true, 7, false)).toBe(true);
        expect(g.sent.length - start).toBe(3);
    });

    it("starts every tick fresh", async () => {
        const { Actions, ActionPriority, tickState, C2S } = await setup();
        Actions.send("movement", ActionPriority.emergency, "a", C2S.MOVE, 1);
        tickState.tick++;
        expect(Actions.send("movement", ActionPriority.background, "b", C2S.MOVE, 2)).toBe(true);
    });

    it("never blocks sequence kinds such as item select then hit then weapon re-select", async () => {
        const { g, Actions, ActionPriority, C2S } = await setup();
        const start = g.sent.length;
        Actions.send("placement", ActionPriority.placement, "place", C2S.SELECT_TO_BUILD, 6, false);
        Actions.send("placement", ActionPriority.placement, "place", C2S.SEND_HIT, 1, 0);
        Actions.send("weapon", ActionPriority.background, "placement", C2S.SELECT_TO_BUILD, 0, true);
        Actions.send("placement", ActionPriority.placement, "place", C2S.SELECT_TO_BUILD, 6, false);
        expect(g.sent.length - start).toBe(4);
    });
});

describe("gameplay packets only leave through Actions", () => {
    // Files allowed to call socket.sendMsg directly: the gateway itself, the socket layer, and user-only UI actions
    // (chat, clan, join requests, upgrades, joining a game) that are not part of the mod tick.
    const ALLOWED = new Set([
        "core/actions/Actions.ts",
        "core/socket/SocketListener.ts",
        "core/socket/FakeSocket.ts",
        "core/socket/events/utils/MessageHandler.ts",
        "core/events/updateClanMenu.ts",
        "core/events/updateNotifications.ts",
        "core/events/updateUpgrades.ts",
        "ui/Hook.ts"
    ]);
    const GAMEPLAY_IN_HOOK = /sendMsg\(PacketMap\.CLIENT_TO_SERVER\.(SELECT_TO_BUILD|AUTO_GATHER|MOVE|SEND_AIM|SEND_HIT|STORE)\b/;

    it("no other file calls socket.sendMsg, and Hook sends no gameplay packet directly", () => {
        const root = path.resolve(__dirname, "../../src");
        const offenders: string[] = [];
        const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.name.endsWith(".ts")) {
                    const rel = path.relative(root, full).replace(/\\/g, "/");
                    const text = fs.readFileSync(full, "utf8");
                    if (!/socket\.sendMsg\(/.test(text)) continue;
                    if (!ALLOWED.has(rel)) offenders.push(rel);
                    else if (rel === "ui/Hook.ts" && GAMEPLAY_IN_HOOK.test(text)) offenders.push(`${rel} (gameplay packet)`);
                }
            }
        };
        walk(root);
        expect(offenders).toEqual([]);
    });
});
