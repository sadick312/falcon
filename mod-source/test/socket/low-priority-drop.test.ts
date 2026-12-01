// Phase 5 options in Socket.sendMsg, both off by default: "Packet Rate Guard" (the last second holds the Packet Budget
// Limit's worth: hold back aim) and "Drop On Backlog" (over 512 bytes still waiting in the browser: same).
// Only aim ("D") is ever held back: it is sent again on the next tick. Move ("9") always goes out: MovementManager
// sends a direction once and would never send it again (bug found 1 Dec in the review of this round).
import { decode, encode } from "@msgpack/msgpack";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const original = globalThis.WebSocket;
const sent: Uint8Array[] = [];

class FakeNativeWebSocket {
    static readonly OPEN = 1;
    readyState = 1;
    binaryType = "blob";
    constructor(public url: string) {}
    send(data: Uint8Array) {
        sent.push(data.slice());
    }
    close() {}
}

beforeEach(() => {
    sent.length = 0;
    globalThis.WebSocket = FakeNativeWebSocket as unknown as typeof WebSocket;
    localStorage.setItem("falcon-host-mode", "moomodding");
    vi.resetModules();
});

afterEach(() => {
    globalThis.WebSocket = original;
    vi.restoreAllMocks();
});

interface Setup {
    options?: string[];
    packetsInLastSecond?: number;
    bufferedBytes?: number;
}

/** Sends aim, move and a placement; returns the packet types that went out. */
async function send(s: Setup) {
    await import("@core/socket/SocketListener");
    const { default: Socket } = await import("@core/socket/Socket");
    const { default: Menu } = await import("@menu/Menu");
    const { default: PacketTracker } = await import("@core/utils/PacketTracker");
    const items = Menu.itemMap as Record<string, { status: unknown }>;
    for (const id of ["packetRateGuard", "dropOnBacklog"]) items[id] = { status: s.options?.includes(id) === true };
    vi.spyOn(PacketTracker, "getCurrent").mockReturnValue(s.packetsInLastSecond ?? 0);

    const socket = new Socket("wss://s1.moomodding.io/?token=x", null);
    Object.defineProperty(socket, "bufferedAmount", { value: s.bufferedBytes ?? 0 });
    socket.onmessage!({ data: encode(["io-init", ["id"]]).slice().buffer } as MessageEvent);

    socket.sendMsg("D", 1.25);
    socket.sendMsg("9", 0.5);
    socket.sendMsg("z", 3, false);
    const types = () => sent.map((b) => (decode(b) as [string])[0]);
    return { types, socket };
}

describe("Packet Rate Guard", () => {
    it("off (default): aim and move go out even at the limit", async () => {
        const { types } = await send({ packetsInLastSecond: 110 });
        expect(types()).toEqual(["D", "9", "z"]);
    });

    it("on, at the limit (110 in the last second): holds back aim, never the move or the placement", async () => {
        const { types } = await send({ options: ["packetRateGuard"], packetsInLastSecond: 110 });
        expect(types()).toEqual(["9", "z"]);
    });

    it("on, under the limit: sends everything", async () => {
        const { types } = await send({ options: ["packetRateGuard"], packetsInLastSecond: 109 });
        expect(types()).toEqual(["D", "9", "z"]);
    });

    it("a held-back aim is sent on the next try (it wasn't remembered as sent)", async () => {
        const { types, socket } = await send({ options: ["packetRateGuard"], packetsInLastSecond: 110 });
        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        vi.mocked(PacketTracker.getCurrent).mockReturnValue(50);
        socket.sendMsg("D", 1.25);
        expect(types()).toEqual(["9", "z", "D"]);
    });
});

describe("Drop On Backlog", () => {
    it("off (default): queues aim and move behind a backlog", async () => {
        const { types } = await send({ bufferedBytes: 4096 });
        expect(types()).toEqual(["D", "9", "z"]);
    });

    it("on, over 512 bytes waiting: holds back aim, never the move or the placement", async () => {
        const { types } = await send({ options: ["dropOnBacklog"], bufferedBytes: 513 });
        expect(types()).toEqual(["9", "z"]);
    });

    it("on, 512 bytes or less waiting: sends everything", async () => {
        const { types } = await send({ options: ["dropOnBacklog"], bufferedBytes: 512 });
        expect(types()).toEqual(["D", "9", "z"]);
    });
});
