import ClientStorage from "@utils/config/ClientStorage";
import { decode } from "@msgpack/msgpack";
import Client from "@core/Client";
import CustomEncoder from "@core/socket/CustomEncoder";
import { mainMenu } from "@ui/Loader";
import getElem from "@utils/dom/getElem";
import PacketMap from "@root/utils/socket/PacketMap";

let cachedPingPacket: ReturnType<typeof CustomEncoder.encode> | null = null;

export const serverBrowserPage = getElem<"div">("server-browser-page");
const connectToServerBtn = getElem<"button">("connection-server-btn");
const refreshServersBtn = getElem<"button">("refresh-server-browser-btn");
const serverBrowser = getElem<"div">("server-browser");
const serverBrowserLoadingText = getElem<"div">("server-browser-loading-text");
const cancelServerBrowser = getElem<"button">("cancel-server-browser-btn");

interface MooMooPublicServer {
    key: string; // server host, e.g. "s1.moomodding.io"
    name: string;
    playerCount: number;
    regionName: string;
    region: string;
    url: string; // full websocket url
    ping?: number; // best measured round trip in ms; Infinity = no reply
}

// Shape returned by /serverData on moomodding.io or sandbox.moomodding.io
interface MooModdingServer {
    ip: string;
    port?: number;
    scheme?: string;
    name: string;
    playerCount: number;
}

export const MOOMODDING_REGION = "mm";

export function buildServerUrl(ip: string, port?: number, scheme = "wss") {
    // same rule as moomodding's own client
    return `${scheme}://${ip}${port ? ":" + port : (scheme === "wss" ? "" : ":3000")}`;
}

const regionDescriptions: Record<string, string[]> = {
    mm: ["moomodding.io server"]
};

// Connects, sends PING_SOCKET `count` times, closes. No join packet, so we never spawn.
// Best of N: the first reply can still carry the connection setup delay.
export function probePing(url: string, count = 3, timeoutMs = 3e3): Promise<number> {
    return new Promise(resolve => {
        let best = Infinity;
        let left = count;
        let sentAt = 0;
        let ws: WebSocket;

        const finish = () => {
            clearTimeout(timer);
            ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
            ws.close();
            resolve(best);
        };
        const timer = setTimeout(() => finish(), timeoutMs);

        try {
            ws = new WebSocket(url);
        } catch (err) {
            clearTimeout(timer);
            console.warn(`[Falcon] Ping probe could not open '${url}':`, err);
            resolve(Infinity);
            return;
        }

        // slice(): encode() returns a view of its shared buffer, which every later game packet overwrites
const pingPayload = cachedPingPacket ??= CustomEncoder.encode(PacketMap.CLIENT_TO_SERVER.PING_SOCKET, []).slice();
        const ping = () => {
            sentAt = performance.now();
            ws.send(pingPayload);
        };

        ws.binaryType = "arraybuffer";
        ws.onopen = ping;
        ws.onerror = ws.onclose = () => finish();
        ws.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
            let msg: unknown;
            try {
                msg = decode(new Uint8Array(ev.data));
            } catch {
                return; // not msgpack; ignore it, only ping replies matter here
            }
            if (!Array.isArray(msg) || msg[0] !== PacketMap.SERVER_TO_CLIENT.PING_RESPONSE) return;

            best = Math.min(best, performance.now() - sentAt);
            if (--left > 0) ping();
            else finish();
        };
    });
}

// Lowest ping wins; if no server answered, the fullest one (the old quick-join rule)
export function pickBestServer<T extends { ping?: number, playerCount: number }>(servers: T[]): T | undefined {
    let best: T | undefined;
    for (const s of servers) {
        if (!best) {
            best = s;
            continue;
        }
        const ping = s.ping ?? Infinity;
        const bestPing = best.ping ?? Infinity;
        if (ping < bestPing || (ping === bestPing && s.playerCount > best.playerCount)) best = s;
    }
    return best;
}

export default class ServerBrowser {
    private static cachedServers: MooMooPublicServer[] = [];
    private static cachedAt = 0;
    private static fetchGeneration = 0;
    private static readonly pendingPings = new WeakMap<MooMooPublicServer, Promise<number>>();
    private static readonly CACHE_TTL_MS = 5e3;

    private static async getData(forceRefresh = false) {
        const now = performance.now();
        if (!forceRefresh && this.cachedServers.length > 0 && now - this.cachedAt < this.CACHE_TTL_MS) {
            return this.cachedServers;
        }

        const generation = ++this.fetchGeneration;
        try {
            const host = window.location.hostname;
            const serverDataBase = (host === "moomodding.io" || host.endsWith(".moomodding.io"))
                ? window.location.origin
                : "https://moomodding.io";
            const res = await fetch(`${serverDataBase}/serverData`, { signal: AbortSignal.timeout(8e3) });
            if (!res.ok) return [];

            const data = await res.json() as { servers?: MooModdingServer[] };
            const servers = (data.servers ?? []).map((srv): MooMooPublicServer => ({
                key: srv.ip,
                name: srv.name,
                playerCount: srv.playerCount ?? 0,
                regionName: "",
                region: MOOMODDING_REGION,
                url: buildServerUrl(srv.ip, srv.port, srv.scheme)
            }));
            if (generation === this.fetchGeneration) {
                this.cachedServers = servers;
                this.cachedAt = performance.now();
            }
            return servers;
        } catch (err) {
            console.error("[Falcon] Failed to load moomodding server list:", err);
            return this.cachedServers;
        }
    }

    // Pings stay on the cached server objects, so the list and quick join share one probe per refresh
    private static async measurePings(servers: MooMooPublicServer[]) {
        await Promise.all(servers.map(async s => {
            if (s.ping !== undefined) return;
            let pending = this.pendingPings.get(s);
            if (!pending) {
                pending = probePing(s.url);
                this.pendingPings.set(s, pending);
            }
            try {
                s.ping = await pending;
            } finally {
                this.pendingPings.delete(s);
            }
        }));
    }

    static selectedOption: MooMooPublicServer | undefined;
    static selectionIndex = -1;

    private static appendOption(serverData: MooMooPublicServer, index: number, isBest: boolean, parent: Node = serverBrowser) {
        const button = document.createElement("button");
        button.id = `server-option-button-${index}`;
        button.classList.add("server-browser-option");

        const icon = document.createElement("div");
        icon.innerHTML = `<i class="material-symbols-outlined" style="color: var(--generic-white); font-size: 64px;">globe</i>`;

        const labelHolder = document.createElement("div");
        labelHolder.classList.add("server-browser-option-label-holder");

        const regionName = document.createElement("div");
        regionName.style.cssText = `color: var(--generic-white); font-size: 19px;`;
        regionName.textContent = `${serverData.regionName} ${serverData.name}`.trim();

        const regionDescription = document.createElement("div");
        const descriptions = regionDescriptions[serverData.region] ?? regionDescriptions.mm;
        regionDescription.style.cssText = `text-align: left; max-width: 500px; color: var(--generic-white-2); font-size: 12px;`;
        const ping = serverData.ping;
        regionDescription.textContent = ping === undefined
            ? descriptions[Math.floor(descriptions.length * Math.random())]
            : Number.isFinite(ping) ? `Ping: ${Math.round(ping)} ms${isBest ? " (lowest)" : ""}` : "Ping: no reply";
        if (isBest && Number.isFinite(ping)) regionDescription.style.color = "#8ecc51";

        const playerCountLabel = document.createElement("div");
        playerCountLabel.classList.add("server-browser-option-player-count");
        const countSpan = document.createElement("span");
        countSpan.textContent = String(serverData.playerCount);
        playerCountLabel.appendChild(countSpan);

        labelHolder.append(regionName, regionDescription);
        button.append(icon, labelHolder, playerCountLabel);

        button.onclick = () => {
            if (this.selectionIndex >= 0 && this.selectionIndex === index) {
                this.selectionIndex = index;
                this.selectedOption = serverData;
                connectToServerBtn.click();
                return;
            }

            if (this.selectionIndex >= 0) {
                getElem(`server-option-button-${this.selectionIndex}`).classList.remove("active");
            }

            this.selectionIndex = index;
            this.selectedOption = serverData;
            connectToServerBtn.classList.remove("disabled");
            getElem(`server-option-button-${index}`).classList.add("active");
        };

        parent.appendChild(button);
        return regionDescription;
    }

    private static isRendering = false;

    private static async render(forceRefresh = false) {
        if (this.isRendering) return;
        this.isRendering = true;

        try {
            this.selectionIndex = -1;
            this.selectedOption = undefined;
            connectToServerBtn.classList.add("disabled");

            serverBrowserLoadingText.style.display = "flex";
            for (let i = serverBrowser.children.length - 1; i >= 1; i--) {
                serverBrowser.children[i].remove();
            }

            const data = (await this.getData(forceRefresh)).slice();
            data.sort((a, b) => b.playerCount - a.playerCount);
            const frag = document.createDocumentFragment();
            const descEls: HTMLDivElement[] = new Array(data.length);
            const initialBest = pickBestServer(data);

            for (let i = 0; i < data.length; i++) {
                descEls[i] = this.appendOption(data[i], i, data[i] === initialBest, frag);
            }
            serverBrowser.appendChild(frag);
            serverBrowserLoadingText.style.display = "none";

            await this.measurePings(data);
            const best = pickBestServer(data);
            for (let i = 0; i < data.length; i++) {
                const ping = data[i].ping;
                const isBest = data[i] === best && Number.isFinite(ping);
                const desc = descEls[i];
                desc.textContent = Number.isFinite(ping)
                    ? `Ping: ${Math.round(ping!)} ms${isBest ? " (lowest)" : ""}`
                    : "Ping: no reply";
                desc.style.color = isBest ? "#8ecc51" : "var(--generic-white-2)";
            }
        } finally {
            serverBrowserLoadingText.style.display = "none";
            refreshServersBtn.classList.remove("disabled");
            this.isRendering = false;
        }
    }

    static async getBest(region: string) {
        const data = (await this.getData()).filter(e => e.region === region);
        await this.measurePings(data);
        return pickBestServer(data);
    }

    static async find(key: string, region: string) {
        const data = await this.getData();
        return data.find(e => e.key === key && e.region === region);
    }

    private static readonly RECENT_SERVER_KEY = "falcon-recent-server";

    // JSON, because a server name (or a host with a port) can contain ':'
    static saveRecent(key: string, region: string, name: string) {
        ClientStorage.setItem(this.RECENT_SERVER_KEY, JSON.stringify({ key, region, name }));
    }

    static readRecent(): { key: string, region: string, name: string } | null {
        const raw = ClientStorage.getItem(this.RECENT_SERVER_KEY);
        if (raw === null) return null;

        let parsed: unknown;
        try {
            parsed = JSON.parse(raw);
        } catch {
            // older saves: "key:region:name" (the name itself may contain ':')
            const [key, region, ...name] = raw.split(":");
            return region === undefined ? null : { key, region, name: name.join(":") };
        }

        const v = parsed as { key?: unknown, region?: unknown, name?: unknown } | null;
        if (!v || typeof v.key !== "string" || typeof v.region !== "string" || typeof v.name !== "string") return null;
        return { key: v.key, region: v.region, name: v.name };
    }

    static async start() {
        mainMenu.style.display = "none";
        serverBrowserPage.style.display = "flex";

        this.render();

        connectToServerBtn.onclick = () => {
            if (!this.selectedOption) return;
            Client.connect();
        };

        refreshServersBtn.onclick = () => {
            refreshServersBtn.classList.add("disabled");
            this.render(true);
        };

        cancelServerBrowser.onclick = () => {
            this.selectedOption = undefined;
            this.selectionIndex = -1;

            mainMenu.style.display = "flex";
            serverBrowserPage.style.display = "none";
        };
    }
}