// P4 live-test bug (15 Nov 2026, sandbox.moomodding.io, Falcon pasted into the console): after the guard closed the
// vanilla game's socket, the game's close handler set its socket to null and its 2.5 s ping threw
// "Cannot read properties of null (reading 'send')" forever; and its late-loading action bar icons threw on the
// #actionBarItem<i> elements Falcon's page swap removed.
// Own file: it replaces WebSocket.prototype.send with a stand-in for the browser's native send.
import { encode } from "@msgpack/msgpack";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const realSend = WebSocket.prototype.send;
const nativeSend = vi.fn();

beforeAll(() => {
    WebSocket.prototype.send = nativeSend as unknown as WebSocket["send"];
});

afterAll(() => {
    WebSocket.prototype.send = realSend;
});

const packet = (type: string, ...data: unknown[]) => encode([type, data]);

/** A socket like the browser's: close() fires onclose (synchronously here). */
function fakeSocket() {
    const socket = {
        readyState: 1,
        onclose: null as null | (() => void),
        onerror: null as null | (() => void),
        close: vi.fn(() => {
            socket.readyState = 3;
            socket.onclose?.();
        }),
        send(data: unknown) {
            return WebSocket.prototype.send.call(socket as unknown as WebSocket, data as ArrayBuffer);
        }
    };
    return socket;
}

/** The site's bundle.js client: `send` calls `this.socket.send`, and the close handler drops the socket. */
function fakeVanillaClient() {
    const client = {
        socket: fakeSocket() as ReturnType<typeof fakeSocket> | null,
        // Object.send at bundle.js:13189, called by pingSocket every 2.5 s.
        send(type: string) {
            client.socket!.send(packet(type));
        }
    };
    client.socket!.onclose = () => {
        client.socket = null;
    };
    client.socket!.onerror = () => {
        client.socket = null;
    };
    return client;
}

async function guard(isOwnSocket?: (socket: unknown) => boolean) {
    vi.resetModules();
    vi.spyOn(console, "info").mockImplementation(() => {});
    const module = await import("@core/utils/VanillaGameGuard");
    module.stopVanillaGame({ isOwnSocket });
    return module;
}

describe("the vanilla game's ping after the guard closed its socket", () => {
    it("keeps running without errors, and nothing more is sent", async () => {
        const vanilla = fakeVanillaClient();
        const socket = vanilla.socket!;
        await guard();
        nativeSend.mockClear();

        // First ping: the guard closes the socket and drops the packet.
        vanilla.send("0");
        expect(socket.close).toHaveBeenCalledTimes(1);
        expect(vanilla.socket).toBe(socket);

        // The next pings (one every 2.5 s, forever) must not throw.
        for (let i = 0; i < 5; i++) expect(() => vanilla.send("0")).not.toThrow();
        expect(nativeSend).not.toHaveBeenCalled();
        expect(socket.close).toHaveBeenCalledTimes(1);
    });

    it("drops anything else that closed socket sends too, not only game packets", async () => {
        const vanilla = fakeVanillaClient();
        const socket = vanilla.socket!;
        await guard();
        vanilla.send("0");
        nativeSend.mockClear();

        socket.send("not a game packet");
        expect(nativeSend).not.toHaveBeenCalled();
    });

    it("a vanilla socket found in a hackfix.js slot keeps its object too", async () => {
        const socket = fakeSocket();
        let gameSocket: typeof socket | null = socket;
        socket.onclose = () => {
            gameSocket = null;
        };
        (window as unknown as Record<string, unknown>).activeMooSocket = socket;
        await guard();
        nativeSend.mockClear();

        expect(socket.close).toHaveBeenCalledTimes(1);
        expect(gameSocket).toBe(socket);
        expect(() => gameSocket!.send(packet("0"))).not.toThrow();
        expect(nativeSend).not.toHaveBeenCalled();
        delete (window as unknown as Record<string, unknown>).activeMooSocket;
    });

    it("leaves Falcon's own socket and its handlers alone", async () => {
        const own = fakeSocket();
        const onclose = vi.fn();
        own.onclose = onclose;
        await guard((socket) => socket === own);
        nativeSend.mockClear();

        own.send(packet("F", 1, 0.5));
        own.send(packet("0"));
        expect(nativeSend).toHaveBeenCalledTimes(2);
        expect(own.close).not.toHaveBeenCalled();
        expect(own.onclose).toBe(onclose);
    });
});

describe("hidden stand-ins for the vanilla action bar", () => {
    afterEach(() => {
        document.getElementById("falcon-vanilla-action-bar")?.remove();
    });

    it("late icon loads find an #actionBarItem<i> element, hidden from view", async () => {
        const { addVanillaActionBarStandIns } = await guard();
        addVanillaActionBarStandIns(3);

        for (let i = 0; i < 3; i++) {
            const item = document.getElementById(`actionBarItem${i}`);
            expect(item).not.toBeNull();
            // What bundle.js:9126 / 9130 do once an icon has loaded.
            item!.style.backgroundImage = "url(x)";
            item!.onmouseover = () => {};
        }
        expect(document.getElementById("falcon-vanilla-action-bar")!.style.display).toBe("none");
    });

    it("adds each id once, and only ids no element on the page has", async () => {
        const existing = document.createElement("div");
        existing.id = "actionBarItem1";
        document.body.appendChild(existing);

        const { addVanillaActionBarStandIns } = await guard();
        addVanillaActionBarStandIns(3);
        addVanillaActionBarStandIns(3);

        expect(document.querySelectorAll("#actionBarItem0")).toHaveLength(1);
        expect(document.querySelectorAll("#actionBarItem1")).toHaveLength(1);
        expect(document.getElementById("actionBarItem1")).toBe(existing);
        existing.remove();
    });
});
