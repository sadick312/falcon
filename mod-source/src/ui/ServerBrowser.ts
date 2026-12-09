import Client from "@core/Client";
import { mainMenu } from "@ui/Loader";
import getElem from "@utils/dom/getElem";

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

export default class ServerBrowser {
    private static cachedServers: MooMooPublicServer[] = [];
    private static cachedAt = 0;
    private static readonly CACHE_TTL_MS = 5e3;

    private static async getData(forceRefresh = false) {
        const now = performance.now();
        if (!forceRefresh && this.cachedServers.length > 0 && now - this.cachedAt < this.CACHE_TTL_MS) {
            return this.cachedServers;
        }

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
            this.cachedServers = servers;
            this.cachedAt = performance.now();
            return servers;
        } catch (err) {
            console.error("[Falcon] Failed to load moomodding server list:", err);
            return this.cachedServers;
        }
    }

    static selectedOption: MooMooPublicServer | undefined;
    static selectionIndex = -1;

    private static appendOption(serverData: MooMooPublicServer, index: number) {
        const button = document.createElement("button");
        button.id = `server-option-button-${index}`;
        button.classList.add("server-browser-option");

        const icon = document.createElement("div");
        icon.innerHTML = `<i class="material-symbols-outlined" style="color: var(--generic-white); font-size: 64px;">globe</i>`;

        const labelHolder = document.createElement("div");
        labelHolder.classList.add("server-browser-option-label-holder");

        const regionName = document.createElement("div");
        regionName.style = `color: var(--generic-white); font-size: 19px;`;
        regionName.innerText = `${serverData.regionName} ${serverData.name}`.trim();

        const regionDescription = document.createElement("div");
        const descriptions = regionDescriptions[serverData.region] ?? regionDescriptions.mm;
        regionDescription.style = `text-align: left; max-width: 500px; color: var(--generic-white-2); font-size: 12px;`;
        regionDescription.innerText = descriptions[Math.floor(descriptions.length * Math.random())];

        const playerCountLabel = document.createElement("div");
        playerCountLabel.classList.add("server-browser-option-player-count");
        playerCountLabel.innerHTML = `<span>${serverData.playerCount}</span>`;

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

        serverBrowser.appendChild(button);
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
            for (let i = 1; i < serverBrowser.children.length; i++) {
                serverBrowser.children[i].remove();
                i--;
            }

            const data = (await this.getData(forceRefresh)).slice();
            data.sort((a, b) => b.playerCount - a.playerCount);

            for (let i = 0; i < data.length; i++) {
                this.appendOption(data[i], i);
            }
        } finally {
            serverBrowserLoadingText.style.display = "none";
            refreshServersBtn.classList.remove("disabled");
            this.isRendering = false;
        }
    }

    static async getHighest(region: string) {
        const data = await this.getData();
        const filtered = data.filter(e => e.region === region);
        return filtered.sort((a, b) => b.playerCount - a.playerCount)[0];
    }

    static async find(key: string, region: string) {
        const data = await this.getData();
        return data.find(e => e.key === key && e.region === region);
    }

    private static readonly RECENT_SERVER_KEY = "falcon-recent-server";

    // JSON, because a server name (or a host with a port) can contain ':'
    static saveRecent(key: string, region: string, name: string) {
        localStorage.setItem(this.RECENT_SERVER_KEY, JSON.stringify({ key, region, name }));
    }

    static readRecent(): { key: string, region: string, name: string } | null {
        const raw = localStorage.getItem(this.RECENT_SERVER_KEY);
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