import GameObject from "@constants/GameObject";
import Player from "@constants/Player";
import type { ItemGroup } from "@constants/items";
import PlayerManager from "@core/logic/players/PlayerManager";
import { PlayerSimulationState } from "@core/mod/simulation/SimulationStates";
import FakeSocket from "@core/socket/FakeSocket";
import Socket from "@core/socket/Socket";
import SocketListener from "@core/socket/SocketListener";
import PacketTracker from "@core/utils/PacketTracker";
import { AllianceDataType, AllianceNotifi, Point } from "@mod-types/index";
import { PlacementType } from "@placing/utils/Placer";
import TaskScheduler from "@services/event-timer/TaskScheduler";
import { enterGameBtn, resetScreenSize } from "@ui/Hook";
import { loadingCirclePage, mainMenu, respawnPage } from "@ui/Loader";
import ServerBrowser, { buildServerUrl, serverBrowserPage } from "@ui/ServerBrowser";
import ScriptConfig from "@utils/config/ScriptConfig";
import getElem from "@utils/dom/getElem";

export class Marker {
    active = true;
    life = ScriptConfig.SERVER_UPDATE_SPEED;

    constructor(
        public x: number,
        public y: number,
        public dir: number,
        public id: number,
        public type: PlacementType
    ) {
    }

    redefine(x: number, y: number, dir: number, id: number, type: PlacementType) {
        this.active = true;
        this.x = x;
        this.y = y;
        this.dir = dir;
        this.id = id;
        this.type = type;
        this.life = ScriptConfig.SERVER_UPDATE_SPEED;
    }
}

const gameInformationMetadata = getElem("game-information-metadata");

export const pingDisplay = getElem<"div">("ping-display");
export const deathText = getElem("death-text");

export default class Client {
    static socket: Socket | FakeSocket;
    private static sessionPlayer?: Player;
    // Existing in-game callers read player after the ADD_PLAYER spawn barrier.
    static get player(): Player { return this.sessionPlayer!; }
    static set player(value: Player | undefined) { this.sessionPlayer = value; }

    static mySID: number = -1;
    /** True from our spawn (ADD_PLAYER isYou) until KILL_PLAYER or reconnect. */
    static alive = false;

    static lastDeath: Point;
    static lastMoveDir: number | null;

    static alliancePlayers: (string | number)[] = [];
    static alliances: AllianceDataType[] = [];
    static allianceNotifications: AllianceNotifi[] = [];
    static markers: Marker[] = [];
    static buildingsHit: GameObject[] = [];

    static weaponIndex = 0;

    static allianceMap = new Map<string, Set<number>>();
    static mode: "replay" | "normal" = "normal";
    /** Upgrade ages submitted this life. Only UPDATE_ITEMS confirms inventory. */
    static upgradesObtained = new Set<number>();

    // moomodding "mm_exp" sandbox servers ignore building caps (server canBuild() returns true)
    static unlimitedBuilds = false;

    /** moomodding.io building cap for a group (moo.umd.js `groups`), Infinity if uncapped. */
    static getItemLimit(group: ItemGroup) {
        return typeof group.limit === "number" && Number.isFinite(group.limit) && !this.unlimitedBuilds ? group.limit : Infinity;
    }

    static async connect(key?: string, region?: string, name?: string) {
        if (this.socket instanceof Socket) {
            this.socket.disposeConnectionTimers?.();
            this.socket.onopen = null;
            this.socket.onclose = null;
            // the closing socket can still deliver packets from the old server
            this.socket.onmessage = null;
            if (this.socket.readyState < WebSocket.CLOSING) this.socket.close();
        }
        SocketListener.unhook();
        SocketListener.resetWorld();
        this.player = undefined;
        this.weaponIndex = 0;
        this.lastMoveDir = null;
        this.pingTime = 0;
        this.minimapData.length = 0;
        this.allianceMap.clear();
        this.alliances.length = 0;
        this.allianceNotifications.length = 0;
        this.alliancePlayers.length = 0;
        this.upgradesObtained.clear();
        this.unlimitedBuilds = typeof window !== "undefined" && window.location.hostname === "sandbox.moomodding.io";
        this.mySID = -1;
        this.alive = false;

        loadingCirclePage.style.display = "none";
        serverBrowserPage.style.display = "none";
        respawnPage.style.display = "flex";
        mainMenu.style.display = "none";
        enterGameBtn?.classList?.add("disabled");
        if (enterGameBtn) enterGameBtn.textContent = "Connecting...";

        if (this.mode === "replay") {
            this.socket = new FakeSocket();
            resetScreenSize();
            SocketListener.hookEvents(this.socket);
            return;
        }

        const selected = ServerBrowser.selectedOption;
        const selection = key && selected?.key !== key ? undefined : selected;
        // reuse the list-built url so the server's port/scheme survive
        const wsAddress = key ?
            (selection?.key === key ? selection.url : buildServerUrl(key)) :
            typeof selection === "undefined" ?
                "ws://localhost:1234" :
                selection.url;

        if (selection?.region) {
            ServerBrowser.saveRecent(selection.key, selection.region, selection.name);
        }

        gameInformationMetadata.innerText = `region: ${region ?? selection?.region ?? "local"} | NAME: ${name ?? selection?.name ?? "n/a"}`;
        PacketTracker.init();
        TaskScheduler.init();

        // moomodding.io: plain websocket, no captcha or join ticket
        console.log(`[Falcon] Connecting to '${wsAddress}'`);
        try {
            this.socket = new Socket(wsAddress);
        } catch (err) {
            console.error(`[Falcon] Failed to open socket '${wsAddress}':`, err);
            respawnPage.style.display = "none";
            mainMenu.style.display = "flex";
            serverBrowserPage.style.display = "flex";
            enterGameBtn?.classList?.remove("disabled");
            if (enterGameBtn) enterGameBtn.textContent = "Join";
            return;
        }
        SocketListener.hookEvents(this.socket);
    }

    static isFriendly(sid: number) {
        if (this.mySID === sid) return true;
        const team = this.player?.team;
        if (!team) return false;
        return this.allianceMap.get(team)?.has(sid) ?? false;
    }

    static isTeam(player: Player | PlayerSimulationState, sid: number) {
        if (player.sid === sid) return true;
        if (!player.team) return false;

        if (this.allianceMap.get(player.team)?.has(sid)) return true;

        const owner = PlayerManager.get(sid);
        return !!owner && owner.team === player.team;
    }

    static pingTime: number = 0;
    static minimapData: number[] = [];
    static placementTime = ["0", "0", "0", "0", "0"];
    static placementTimeHead = 0;
}
