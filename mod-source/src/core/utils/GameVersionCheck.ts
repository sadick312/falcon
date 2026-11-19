import Endpoints, { HostMode } from "@constants/Endpoints";
import { GAME_V182, SUPPORTED_GAME_VERSION } from "@constants/gameVersion";

/** `<script src="/assets/bundle.js?v=...">`: the site's current page (see GAME_V182.pageScript). */
const CURRENT_PAGE_SCRIPT = new RegExp(
    `<script[^>]+src=["']${GAME_V182.pageScript.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(\\?[^"']*)?["']`,
    "i"
);

/**
 * The game version the original page was built for, from its `<base href="/x.y.z/">` or `app_version = 'x.y.z'`.
 * The site's current page has neither; it loads /assets/bundle.js, which was checked to be 1.8.2.
 */
export function readGameVersion(pageHtml: string): string | null {
    const fromBase = pageHtml.match(/<base\s+href=["']\/(\d+\.\d+\.\d+)\/["']/i);
    if (fromBase?.[1]) return fromBase[1];

    const fromScript = pageHtml.match(/app_version\s*=\s*["'](\d+\.\d+\.\d+)["']/);
    if (fromScript?.[1]) return fromScript[1];

    return CURRENT_PAGE_SCRIPT.test(pageHtml) ? GAME_V182.version : null;
}

/** The src attributes remove.js recorded on <html> (extension and userscript), or none. */
function readRemovedScripts(): string[] {
    try {
        const list: unknown = JSON.parse(document.documentElement.getAttribute("data-falcon-removed-scripts") ?? "[]");
        return Array.isArray(list) ? list.filter((src): src is string => typeof src === "string") : [];
    } catch {
        return [];
    }
}

/**
 * Logs whether the game page Falcon replaced runs the version it supports. Only on sandbox.moomodding.io, the site
 * that serves a specific old version; the loaders save the page in window.oldHTML before replacing it. The extension
 * and the userscript remove the game's scripts first (remove.js), so the src of each removed script is checked too.
 * Returns the version found, or null.
 */
export function checkGameVersion(
    pageHtml: string | undefined = window.oldHTML,
    mode: HostMode = Endpoints.mode,
    removedScripts: readonly string[] = readRemovedScripts()
): string | null {
    if (mode !== "moomodding") return null;

    const fromPage = typeof pageHtml === "string" ? readGameVersion(pageHtml) : null;
    // Each removed src on its own: only the exact page script path counts (no markup is built from page data).
    // Case-insensitive, like the page check's regex.
    const pageScript = GAME_V182.pageScript.toLowerCase();
    const fromRemoved = removedScripts.some((src) => src.split("?")[0]?.toLowerCase() === pageScript) ? GAME_V182.version : null;
    const version = fromPage ?? fromRemoved;

    if (version === null) {
        console.warn(
            `[Falcon] Could not read the game version from the page (expected ${GAME_V182.pageBasePath}). Falcon supports MooMoo.io v${SUPPORTED_GAME_VERSION}.`
        );
    } else if (version !== SUPPORTED_GAME_VERSION) {
        console.warn(
            `[Falcon] This page runs MooMoo.io v${version}, but Falcon supports v${SUPPORTED_GAME_VERSION}. Packets or items may have changed, so expect errors. Version-specific values are in mod-source/src/utils/constants/gameVersion.ts.`
        );
    } else {
        console.info(`[Falcon] Game version v${version} (supported).`);
    }

    return version;
}
