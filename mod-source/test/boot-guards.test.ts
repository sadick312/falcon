// Boot guards: a failed Quick Inject boot can be retried, and a second boot (Quick Inject + extension, either order)
// is skipped. Built-file tests are skipped until `npm run inject:build` has made dist/falcon-quick-inject.js.
import fs, { existsSync, readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareGamePage, startFalconClient } from "../../falcon-launcher/src/gameLoader";

const here = dirname(fileURLToPath(import.meta.url));
const injectFile = resolve(here, "../dist/falcon-quick-inject.js");
const gamePage = fs.readFileSync(resolve(here, "../../public/index.html"), "utf8");
type Page = Record<string, unknown>;
const page = (globalThis as unknown as { jsdom: { window: Page } }).jsdom.window;

describe.skipIf(!existsSync(injectFile))("Quick Inject: failed boot", () => {
    const run = () => (page.eval as (src: string) => void)(readFileSync(injectFile, "utf8"));
    let saved: Record<string, unknown>;

    beforeEach(() => {
        saved = {
            fetch: page.fetch,
            WebSocket: page.WebSocket,
            MessageChannel: page.MessageChannel,
            CanvasRenderingContext2D: page.CanvasRenderingContext2D
        };
        page.MessageChannel = MessageChannel;
        page.CanvasRenderingContext2D = (globalThis as Record<string, unknown>).CanvasRenderingContext2D;
        page.fetch = () => new Promise(() => {});
        page.WebSocket = class {
            close() {}
            send() {}
            addEventListener() {}
        };
        delete page.__falconLoaded;
        delete page.initFalconClient;
        document.documentElement.innerHTML = `<head></head><body><div id="mainMenu"></div></body>`;
        vi.spyOn(page.console as Console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        Object.assign(page, saved);
        vi.restoreAllMocks();
    });

    it("resets __falconLoaded when boot throws, so pasting again works", async () => {
        const create = vi.spyOn(page.document as Document, "createElement").mockImplementation(() => {
            throw new Error("boom");
        });
        expect(run).toThrow("boom");
        expect(page.__falconLoaded).toBe(false);
        expect((page.console as Console).error).toHaveBeenCalledTimes(1);

        create.mockRestore();
        run();
        await new Promise((r) => setTimeout(r, 50));
        expect(document.querySelectorAll("#scriptMenu")).toHaveLength(1);
    });

    it("resets __falconLoaded when the client fails to start", () => {
        page.initFalconClient = () => {
            throw new Error("init failed");
        };
        run();
        expect(page.__falconLoaded).toBe(false);
    });
});

describe("second boot is skipped", () => {
    beforeEach(() => {
        document.documentElement.innerHTML = '<head></head><body><div id="scriptMenu"></div></body>';
        // An earlier test's prepareGamePage may have saved a page; these tests check nothing new is saved.
        delete (window as unknown as Page).oldHTML;
        vi.spyOn(console, "info").mockImplementation(() => {});
    });
    afterEach(() => {
        delete (window as unknown as Page).initFalconClient;
        vi.restoreAllMocks();
    });

    it("extension steps do nothing when Falcon already runs (Quick Inject first)", async () => {
        const init = vi.fn();
        (window as unknown as Page).initFalconClient = init;
        await prepareGamePage("<body>other</body>", "", false);
        expect(startFalconClient()).toBeNull();
        expect(init).not.toHaveBeenCalled();
        expect(document.getElementById("scriptMenu")).not.toBeNull();
        expect((window as unknown as Page).oldHTML).toBeUndefined();
        expect(console.info).toHaveBeenCalledTimes(1);
    });

    it("Loader.main returns early when #scriptMenu exists (extension first)", async () => {
        vi.resetModules();
        document.documentElement.innerHTML = gamePage;
        localStorage.setItem("falcon-host-mode", "moomodding");
        await import("@core/socket/SocketListener");
        const { default: Loader } = await import("@ui/Loader");
        const marker = document.createElement("div");
        marker.id = "scriptMenu";
        document.body.appendChild(marker);

        await Loader.main();

        expect(document.querySelectorAll("#scriptMenu")).toHaveLength(1);
        expect(marker.childElementCount).toBe(0);
        expect(
            (console.info as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes("already running"))
        ).toHaveLength(1);
    });
});
