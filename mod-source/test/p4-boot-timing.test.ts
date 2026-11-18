// P4 (F-10): the built Quick Inject file started at each moment a loader can run it, offline in jsdom, in the style of
// quick-inject-boot.test.ts: at document-start, after DOMContentLoaded, on a page that is already Falcon's, run twice,
// and in a page missing a browser feature. Plus the boot decision itself (core/platform/Environment.ts).
// The built-file tests are skipped until `npm run inject:build` has made dist/falcon-quick-inject.js.
import { existsSync, readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { detectEnvironment, planBoot, type FalconEnvironment } from "@core/platform/Environment";

const here = dirname(fileURLToPath(import.meta.url));
const injectFile = resolve(here, "../dist/falcon-quick-inject.js");
const falconHtml = resolve(here, "../../public/index.html");
const built = existsSync(injectFile);

type Page = Record<string, unknown>;
const page = (globalThis as unknown as { jsdom: { window: Page } }).jsdom.window;

const VANILLA_PAGE = `<head><title>MooMoo.io</title></head><body><div id="mainMenu"><button id="enterGame">Play</button></div></body>`;

function setReadyState(state: DocumentReadyState | null) {
    if (state === null) delete (document as unknown as Record<string, unknown>).readyState;
    else Object.defineProperty(document, "readyState", { configurable: true, get: () => state });
}

function falconCount() {
    return document.querySelectorAll("#scriptMenu").length;
}

describe.skipIf(!built)("Quick Inject boot timing (built file)", () => {
    const code = built ? readFileSync(injectFile, "utf8") : "";
    let saved: Record<string, unknown>;
    let pageErrors: unknown[];
    let errors: MockInstance;
    let infos: MockInstance;
    const onError = (event: ErrorEvent) => pageErrors.push(event.error ?? event.message);

    const run = () => (page.eval as (src: string) => void)(code);
    const settle = () => new Promise((r) => setTimeout(r, 50));
    const falconErrors = () => errors.mock.calls.filter((c) => String(c[0]).includes("[Falcon]"));

    beforeEach(() => {
        // Same stubs as quick-inject-boot.test.ts: nothing leaves the test.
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
        errors = vi.spyOn(page.console as Console, "error").mockImplementation(() => {});
        infos = vi.spyOn(page.console as Console, "info").mockImplementation(() => {});
        pageErrors = [];
        window.addEventListener("error", onError);

        // A fresh vanilla page each time.
        delete page.__falconLoaded;
        delete page.initFalconClient;
        delete page.oldHTML;
        document.documentElement.innerHTML = VANILLA_PAGE;
    });

    afterEach(() => {
        setReadyState(null);
        window.removeEventListener("error", onError);
        Object.assign(page, saved);
        vi.restoreAllMocks();
    });

    it("at document-start (readyState loading): waits for DOMContentLoaded, then starts once", async () => {
        setReadyState("loading");
        run();
        await settle();

        // Nothing replaced yet: the DOM isn't parsed at document-start.
        expect(falconCount()).toBe(0);
        expect(document.getElementById("enterGame")).not.toBeNull();
        expect(page.__falconLoaded).toBe(true);

        setReadyState("interactive");
        document.dispatchEvent(new (page.Event as typeof Event)("DOMContentLoaded"));
        await settle();
        expect(falconCount()).toBe(1);

        // A second DOMContentLoaded (it doesn't happen in browsers, but the listener is once-only anyway).
        document.dispatchEvent(new (page.Event as typeof Event)("DOMContentLoaded"));
        await settle();
        expect(falconCount()).toBe(1);
        expect(pageErrors).toEqual([]);
        expect(falconErrors()).toEqual([]);
    });

    it("after DOMContentLoaded (readyState complete): replaces the page and starts straight away", async () => {
        setReadyState("complete");
        run();
        await settle();

        expect(falconCount()).toBe(1);
        expect(document.getElementById("enterGame")).toBeNull();
        expect(page.oldHTML).toContain("enterGame");
        expect(pageErrors).toEqual([]);
        expect(falconErrors()).toEqual([]);
    });

    it("on a page that is already Falcon's: starts without replacing it a second time", async () => {
        // Like the extension's prepareGamePage having run: Falcon's HTML is in place, the client isn't started.
        document.documentElement.innerHTML = readFileSync(falconHtml, "utf8");
        page.oldHTML = "the original page";
        const marker = document.createElement("div");
        marker.id = "kept-by-first-swap";
        document.body.appendChild(marker);

        run();
        await settle();

        expect(falconCount()).toBe(1);
        expect(page.oldHTML).toBe("the original page");
        expect(document.getElementById("kept-by-first-swap")).not.toBeNull();
        expect(pageErrors).toEqual([]);
        expect(falconErrors()).toEqual([]);
    });

    it("on a page where Falcon already runs (extension + pasted copy): does nothing and says so", async () => {
        run();
        await settle();
        expect(falconCount()).toBe(1);

        // The extension doesn't set __falconLoaded; Falcon's menu on the page is what tells.
        delete page.__falconLoaded;
        const add = vi.spyOn((page.EventTarget as typeof EventTarget).prototype, "addEventListener");
        run();
        await settle();

        expect(falconCount()).toBe(1);
        expect(add).not.toHaveBeenCalled();
        expect(infos.mock.calls.filter((c) => String(c[0]).includes("already running"))).toHaveLength(1);
    });

    it("run twice: exactly one Falcon and no listeners added by the second run", async () => {
        run();
        await settle();
        const menu = document.getElementById("scriptMenu");

        const add = vi.spyOn((page.EventTarget as typeof EventTarget).prototype, "addEventListener");
        const created = vi.spyOn(document, "createElement");
        run();
        await settle();

        expect(falconCount()).toBe(1);
        expect(document.getElementById("scriptMenu")).toBe(menu);
        expect(add).not.toHaveBeenCalled();
        expect(created).not.toHaveBeenCalled();
        expect(pageErrors).toEqual([]);
        expect(falconErrors()).toEqual([]);
    });

    it("in a page without WebSocket: logs one clear [Falcon] error and leaves the page alone", async () => {
        page.WebSocket = undefined;
        run();
        await settle();

        expect(falconCount()).toBe(0);
        expect(document.getElementById("enterGame")).not.toBeNull();
        expect(page.__falconLoaded).toBeUndefined();
        const messages = falconErrors();
        expect(messages).toHaveLength(1);
        expect(String(messages[0]?.[0])).toContain("missing WebSocket");
        expect(pageErrors).toEqual([]);
    });
});

describe("planBoot", () => {
    const base: FalconEnvironment = {
        onMooModding: true,
        domReady: true,
        vanillaDrawLoop: false,
        vanillaSocket: false,
        falconPage: false,
        falconRunning: false,
        alreadyLoaded: false,
        bundleLoaded: false,
        missing: []
    };

    it.each<[Partial<FalconEnvironment>, string]>([
        [{}, "start"],
        [{ domReady: false }, "wait-dom"],
        [{ falconPage: true }, "start-no-swap"],
        [{ falconRunning: true, falconPage: true }, "skip-running"],
        [{ alreadyLoaded: true, falconRunning: true }, "skip-loaded"],
        [{ alreadyLoaded: true, domReady: false }, "skip-loaded"],
        [{ missing: ["WebSocket"] }, "unsupported"],
        [{ missing: ["WebSocket"], domReady: false }, "unsupported"],
        // Detection only informs; it doesn't change the plan.
        [{ onMooModding: false, vanillaDrawLoop: true, vanillaSocket: true }, "start"]
    ])("%o -> %s", (overrides, plan) => {
        expect(planBoot({ ...base, ...overrides })).toBe(plan);
    });
});

describe("detectEnvironment", () => {
    // The module under test runs in the test's own window (globalThis), not in jsdom's page window.
    const win = globalThis as unknown as Record<string, unknown>;

    afterEach(() => {
        setReadyState(null);
        delete win.requestAnimFrame;
        delete win.activeMooSocket;
        delete win.__falconLoaded;
        delete win.initFalconClient;
        document.documentElement.innerHTML = "<head></head><body></body>";
    });

    it("reads readyState, the vanilla game's traces and Falcon's own markers from the page", () => {
        setReadyState("loading");
        win.requestAnimFrame = () => 0;
        win.activeMooSocket = { readyState: 1 };
        win.__falconLoaded = true;
        win.initFalconClient = () => {};
        document.body.innerHTML = `<button id="singleplayer-btn"></button><button id="packet-replayer-btn"></button><div id="scriptMenu"></div>`;

        const env = detectEnvironment();
        expect(env).toMatchObject({
            domReady: false,
            vanillaDrawLoop: true,
            vanillaSocket: true,
            falconPage: true,
            falconRunning: true,
            alreadyLoaded: true,
            bundleLoaded: true
        });
        // jsdom runs on localhost.
        expect(env.onMooModding).toBe(false);
    });

    it("a plain vanilla page: none of Falcon's markers", () => {
        document.body.innerHTML = VANILLA_PAGE;
        expect(detectEnvironment()).toMatchObject({
            domReady: true,
            vanillaDrawLoop: false,
            vanillaSocket: false,
            falconPage: false,
            falconRunning: false,
            alreadyLoaded: false,
            bundleLoaded: false
        });
    });
});
