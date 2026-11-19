// Feature #48, Connection and client state (Client, CaptchaManager, ProtocolLoader, Endpoints): picks the site profile
// from the page's hostname (sandbox.moomodding.io → 1.8.2 with a fixed token and plain msgpack; sandbox.moomoo.io →
// captcha + join ticket + protocol module), builds the socket URL, and only accepts https overrides on the site's own
// domain. Local dev servers use ws:// and skip the captcha.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Game, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

describe("Connection", () => {
    it("treats only this machine as a local dev server", async () => {
        game = await startGame();
        const { default: Endpoints } = await import("@constants/Endpoints");
        expect(Endpoints.isLocalHost("localhost:1234")).toBe(true);
        expect(Endpoints.isLocalHost("127.0.0.1:8080")).toBe(true);
        expect(Endpoints.isLocalHost("localhost")).toBe(true);
        // Used to match anything containing "localhost", skipping TLS and the captcha.
        expect(Endpoints.isLocalHost("localhost.example.com")).toBe(false);
        expect(Endpoints.isLocalHost("s1.moomodding.io")).toBe(false);
    });

    it("uses ws:// only for local servers", async () => {
        game = await startGame();
        const { default: Endpoints } = await import("@constants/Endpoints");
        expect(Endpoints.socketUrl("localhost:1234").startsWith("ws://localhost:1234/?token=")).toBe(true);
        expect(Endpoints.socketUrl("s1.moomodding.io").startsWith("wss://s1.moomodding.io/?token=")).toBe(true);
        expect(Endpoints.socketUrl("localhost.example.com").startsWith("wss://")).toBe(true);
    });

    it("an overlapping connect() leaves only the newest one to create a socket", async () => {
        game = await startGame();
        const { default: Endpoints } = await import("@constants/Endpoints");
        if (Endpoints.handshake === "static") return; // this profile has no async steps to overlap
        const { default: CaptchaManager } = await import("@core/utils/CaptchaManager");
        const { default: ProtocolLoader } = await import("@core/utils/ProtocolLoader");
        const { default: SocketListener } = await import("@core/socket/SocketListener");

        const protocol = { BUILD_ID: "b", BUILD_SALT: 1, mixKey: () => 0 } as never;
        let releaseFirst!: () => void;
        const load = vi
            .spyOn(ProtocolLoader, "load")
            .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = () => resolve(protocol))))
            .mockResolvedValue(protocol);
        const stub = { join: async () => ({ ticket: "t", did: "d", name: "n" }) };
        Object.assign(CaptchaManager, stub);
        const hooked = vi.spyOn(SocketListener, "hookEvents").mockImplementation(() => {});

        const first = CaptchaManager.renderChallenge("localhost:1");
        await CaptchaManager.renderChallenge("localhost:1");
        releaseFirst();
        await first;

        expect(load).toHaveBeenCalledTimes(2);
        expect(hooked).toHaveBeenCalledTimes(1);
    });
});
