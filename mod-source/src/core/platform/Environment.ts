// What the page looks like when Falcon's loader runs, found by feature detection only (no user-agent checks).
// The Quick Inject build (mod-source/packaging/build-inject.mjs) embeds these functions' source, like it does with
// falcon-launcher/src/gameLoader.ts, so each function must not use anything outside its own body, and the file must
// only use TypeScript that Node can strip (no enums, no namespaces, no imports).

/** Everything the boot decision needs. */
export interface FalconEnvironment {
    /** The page is on moomodding.io or one of its subdomains (sandbox.moomodding.io). */
    onMooModding: boolean;
    /** document.readyState is past "loading", so the page's DOM can be replaced now. */
    domReady: boolean;
    /** The vanilla game's draw loop scheduler (window.requestAnimFrame) is defined: the game ran on this page. */
    vanillaDrawLoop: boolean;
    /** The 1.8.2 hackfix.js socket slot holds a socket: the vanilla game connected on this page. */
    vanillaSocket: boolean;
    /** The document is already Falcon's page (public/index.html), e.g. the extension replaced it. */
    falconPage: boolean;
    /** Falcon's client is already started on this page (its menu exists). */
    falconRunning: boolean;
    /** A Quick Inject copy already ran here (window.__falconLoaded). */
    alreadyLoaded: boolean;
    /** The bundle was already run and is waiting to be started (window.initFalconClient is defined). */
    bundleLoaded: boolean;
    /** Browser features Falcon can't start without. Empty when everything is there. */
    missing: string[];
}

/** What the loader should do; see planBoot. */
type BootPlan = "skip-loaded" | "skip-running" | "unsupported" | "wait-dom" | "start" | "start-no-swap";

export function detectEnvironment(): FalconEnvironment {
    const win = window as unknown as Record<string, unknown>;
    const doc = document;

    const missing: string[] = [];
    if (typeof win.WebSocket !== "function") missing.push("WebSocket");
    if (typeof win.requestAnimationFrame !== "function") missing.push("requestAnimationFrame");
    if (typeof win.MessageChannel !== "function") missing.push("MessageChannel");
    if (typeof win.CanvasRenderingContext2D !== "function") missing.push("canvas 2D");
    try {
        // Throws in sandboxed frames and with site data blocked; Falcon keeps its settings there.
        if (!window.localStorage) missing.push("localStorage");
    } catch {
        missing.push("localStorage");
    }

    const host = typeof location === "object" && location ? location.hostname : "";

    return {
        onMooModding: host === "moomodding.io" || host.endsWith(".moomodding.io"),
        domReady: doc.readyState !== "loading",
        vanillaDrawLoop: typeof win.requestAnimFrame === "function",
        vanillaSocket: typeof win.activeMooSocket === "object" && win.activeMooSocket !== null,
        // Ids only Falcon's public/index.html has; the vanilla page has neither.
        falconPage: doc.getElementById("singleplayer-btn") !== null && doc.getElementById("packet-replayer-btn") !== null,
        falconRunning: doc.getElementById("scriptMenu") !== null,
        alreadyLoaded: win.__falconLoaded === true,
        bundleLoaded: typeof win.initFalconClient === "function",
        missing
    };
}

/**
 * - skip-loaded: a Quick Inject copy already ran (running it twice must not start a second Falcon).
 * - skip-running: Falcon is already started, e.g. by the extension, and a copy was pasted on top.
 * - unsupported: a feature in `missing` is absent; the loader logs one message and stops.
 * - wait-dom: running at document-start; wait for DOMContentLoaded, then decide between start / start-no-swap.
 * - start-no-swap: the page is already Falcon's; run and start the client without replacing it again.
 * - start: replace the page, run the bundle, start the client.
 */
export function planBoot(env: FalconEnvironment): BootPlan {
    if (env.alreadyLoaded) return "skip-loaded";
    if (env.falconRunning) return "skip-running";
    if (env.missing.length > 0) return "unsupported";
    if (!env.domReady) return "wait-dom";
    return env.falconPage ? "start-no-swap" : "start";
}
