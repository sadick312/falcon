// Development launcher. The release extension packages the client locally.
const baseURL = "http://localhost:8080";

function dashboard(error?: string) {
    const url = new URL(chrome.runtime.getURL("index.html"));
    if (error) url.searchParams.set("error", error);
    return chrome.tabs.create({ url: url.href });
}

chrome.runtime.onInstalled.addListener(details => {
    if (details.reason === "install") void dashboard();
});
chrome.action.onClicked.addListener(() => { void dashboard(); });

// Share only overlapping public reads. Never reuse a token-bearing response.
const pendingPublic = new Map<string, Promise<string>>();
function fetchText(path: string, token: string) {
    if (token) return readText(path, token);
    let pending = pendingPublic.get(path);
    if (!pending) {
        pending = readText(path, "").finally(() => pendingPublic.delete(path));
        pendingPublic.set(path, pending);
    }
    return pending;
}

async function readText(path: string, token: string) {
    const response = await fetch(`${baseURL}/${path}`, {
        cache: path === "versions.json" || token ? "no-store" : "default",
        signal: AbortSignal.timeout(8000),
        headers: token ? { authorization: `Bearer ${token}` } : {}
    });
    if (!response.ok) throw new Error(`Falcon backend returned HTTP ${response.status}`);
    return response.text();
}

chrome.webNavigation.onCommitted.addListener(async details => {
    if (details.frameId !== 0) return;
    const url = new URL(details.url);
    if (url.origin !== "https://sandbox.moomodding.io" || url.pathname !== "/") return;

    let files: [string, string, string];
    try {
        const settings = await chrome.storage.local.get(["accessToken", "versionSelection"]);
        let version = settings.versionSelection;
        if (!version || version === "latest") {
            const data = JSON.parse(await fetchText("versions.json", ""));
            version = data.versions[data.latest];
        }
        if (typeof version !== "string" || !version) throw new Error("Unknown Falcon version");
        const token = typeof settings.accessToken === "string" ? settings.accessToken : "";
        const asset = (name: string) => fetchText(`${version}/${name}`, token);
        files = await Promise.all([asset("index.html"), asset("style.css"), asset("bundle.js")]);
        if (files.some(file => !file.trim())) throw new Error("Empty development asset");
    } catch (error) {
        console.error("[Falcon] Local build unavailable", error);
        await dashboard("backend_offline");
        return;
    }

    try {
        // A slow backend must never replace a later page in this tab.
        const [injection] = await chrome.scripting.executeScript({
            target: { tabId: details.tabId, documentIds: [details.documentId] },
            injectImmediately: true,
            world: "MAIN",
            func: injectDynamicLoader,
            args: files
        });
        if (!injection?.result) console.error("[Falcon] Unable to initialize the development bundle");
    } catch (error) {
        console.warn("[Falcon] Development injection cancelled", error);
    }
}, { url: [{ hostEquals: "sandbox.moomodding.io", pathEquals: "/" }] });

function injectDynamicLoader(html: string, css: string, js: string) {
    if (document.getElementById("falcon-shell")) return true;
    document.open();
    document.write(html);
    document.close();
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    const script = document.createElement("script");
    script.textContent = js;
    document.head.appendChild(script);
    script.remove();
    const init = (window as Window & { initFalconClient?: () => void }).initFalconClient;
    if (typeof init !== "function") return false;
    init();
    document.documentElement.id = "falcon-shell";
    return true;
}
