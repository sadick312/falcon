import Player, { ChatMessage } from "@entities/Player";
import { at } from "@utils/array/at";
import { logPacket } from "@core/socket/packetLog";
import { handleAllianceUpdates } from "@core/logic/alliances";
import Client, { deathText, pingDisplay } from "@core/Client";
import updateClanMenu, { allianceHolder } from "@core/events/updateClanMenu";
import updateItems from "@core/events/updateItems";
import updateNotifications from "@core/events/updateNotifications";
import updatePlayerValue from "@core/events/updatePlayerValue";
import updateUpgrades, { resetUpgradeBar } from "@core/events/updateUpgrades";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import PotentialObjectManager from "@core/logic/PotentialObjectManager";
import ProjectileManager from "@core/logic/ProjectileManager";
import TextManager from "@core/logic/TextManager";
import AttackManager from "@core/mod/combat/core/AttackManager";
import HatSystem from "@core/mod/defense/defense-modules/HatSystem";
import PeacefulMode from "@core/mod/combat/core/PeacefulMode";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import MovementManager from "@core/mod/defense/defense-modules/MovementManager";
import AutoBuyer from "@core/mod/utils/AutoBuyer";
import PingTracker from "@core/mod/utils/PingTracker";
import { packetReplayerUI } from "@core/PacketReplayer";
import AnimateAiEvent from "@core/socket/events/core/AnimateAiEvent";
import GatherAnimationEvent from "@core/socket/events/core/GatherAnimationEvent";
import HealthUpdateEvent from "@core/socket/events/core/HealthUpdateEvent";
import LoadAiEvent from "@core/socket/events/core/LoadAiEvent";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import StoreItemsUpdateEvent from "@core/socket/events/core/StoreItemsUpdateEvent";
import FakeSocket from "@core/socket/FakeSocket";
import Socket, { respawnMainCard } from "@core/socket/Socket";
import { socketHooks } from "@core/socket/socketHooks";
import Menu, { ChatLog } from "@menu/Menu";
import CameraManager from "@rendering/core/CameraManager";
import PacketMap, { HandledServerPacket, PacketHandlers } from "@root/utils/socket/PacketMap";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import { showServerRestarting } from "@ui/ConnectionError";
import { enterGameBtn } from "@ui/enterGameBtn";
import { gameUI, loadingCirclePage, respawnPage } from "@ui/Loader";
import { pingDisplayText } from "@ui/pingDisplayText";
import ScriptConfig from "@utils/config/ScriptConfig";
import getElem from "@utils/dom/getElem";
import kFormat from "@utils/math/kFormat";
import shortnameToUnicode from "@utils/text/shortnameToUnicode";
import { NATURAL_OBJECT_OWNER } from "@constants/world";

const ageBar = getElem("age-bar");
const ageDisplay = getElem("age-display");
const leaderboardData = getElem("leaderboard");

/** Item group index (UPDATE_ITEM_COUNTS) -> the hotbar item ids whose count label shows it. */
const itemCountElements = {
    1: [19, 20, 21],
    2: [22, 23, 24, 25],
    3: [26, 27, 28],
    4: [29],
    5: [31],
    6: [32],
    7: [33],
    8: [34],
    9: [35],
    10: [36],
    11: [30],
    12: [37],
    13: [38]
};

export default class SocketListener {
    static isInitialized = false;

    private static socket: Socket | FakeSocket;
    private static lastPingSocket = 0;
    private static awaitingPong = false;
    /**
     * We gave up on a ping (no reply within 5 s) and sent a new one. Replies carry no id, so the next reply may be the
     * old ping's, late (after a stall): timing it against the new ping read far too low, e.g. 200 ms after a 5.2 s
     * stall. So that reply only ends the wait, without a sample. (Counting the replies still owed instead would stop
     * ping measurement for good if the server ever dropped one.)
     */
    private static replyUncertain = false;
    /** The tab was hidden while this ping was out: the browser holds timers and messages back, so the time is not the network's. */
    private static pingTainted = false;
    /** A round trip longer than this is a stall (tab frozen, debugger, lag spike), not a network ping; not used as a sample. */
    static readonly MAX_VALID_PING = 2e3;

    static pingSocket() {
        if (!this.isInitialized) return;

        // A reply slower than the 1s interval would otherwise be timed against the newer ping and read far too low.
        const now = performance.now();
        if (this.awaitingPong && now - this.lastPingSocket < 5e3) return;
        this.replyUncertain = this.awaitingPong;

        this.awaitingPong = true;
        this.pingTainted = typeof document !== "undefined" && document.hidden;
        this.lastPingSocket = now;
        this.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.PING_SOCKET);
    }

    /** The tab went to the background: the ping that is out now won't give a clean sample. */
    static taintPendingPing() {
        if (this.awaitingPong) this.pingTainted = true;
    }

    /** The pong handler: times the reply against its own ping and passes clean samples to PingTracker. */
    static onPong() {
        if (!this.awaitingPong) return;
        this.awaitingPong = false;

        const rawPing = performance.now() - this.lastPingSocket;
        if (this.replyUncertain || this.pingTainted || rawPing > this.MAX_VALID_PING) {
            this.replyUncertain = false;
            return;
        }

        PingTracker.update(rawPing);
        Client.pingTime = Math.round(rawPing * 1e3) / 1e3;
        pingDisplay.innerText = pingDisplayText();
    }

    /** Downloads the last ~15s of packets as an .fpl file (always when manual; on death, depending on the logging toggles). */
    static exportPacketLog(manual: boolean = false) {
        if (this.socket instanceof FakeSocket) return;

        const now = new Date();
        const date = now.toISOString().split("T")[0];
        const time = (now.toTimeString().split(" ")[0] ?? "").replace(/:/g, "-");

        const fileName = `${manual ? "m" : "d"}_log_${date}_${time}.fpl`;
        const buffer = PacketRecorder.compileBinaryLog();
        if (!buffer) return;

        if (
            !Menu.getValue("improvementLogging") ||
            Menu.getValue("improvementLoggingLCopy") ||
            ScriptConfig.IS_DEVELOPMENT_MODE ||
            manual
        ) {
            const blob = new Blob([buffer], { type: "application/octet-stream" });
            const url = URL.createObjectURL(blob);

            const link = document.createElement("a");
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);

            link.click();
            link.remove();

            // Revoking in the same task can cancel the download in some browsers.
            setTimeout(() => URL.revokeObjectURL(url), 1e3);
        }
    }

    /** Pending timers; the value is set for a task that must still run (now) when the session ends. */
    private static readonly sessionTimers = new Map<number, (() => void) | null>();

    /**
     * setTimeout that endPreviousSession cancels, so a kill chat or respawn click never reaches the next connection.
     * `runOnEnd`: run it at once instead of dropping it (it reads this session's state, which is reset right after).
     */
    private static later(fn: () => void, ms: number, runOnEnd = false) {
        const id = window.setTimeout(() => {
            this.sessionTimers.delete(id);
            fn();
        }, ms);
        this.sessionTimers.set(id, runOnEnd ? fn : null);
    }

    static clearSessionTimers() {
        const flush = [...this.sessionTimers.values()];
        for (const id of this.sessionTimers.keys()) clearTimeout(id);
        this.sessionTimers.clear();
        // A failing export must not stop endPreviousSession from resetting the session.
        for (const fn of flush) {
            try {
                fn?.();
            } catch (err) {
                console.error("[Falcon] A session-end task failed.", err);
            }
        }
    }

    private static pingTimer: number | undefined;

    /** Stops the 1s ping loop. Called when the socket closes so the interval doesn't outlive it. */
    static stopPinging() {
        this.awaitingPong = false;
        this.replyUncertain = false;
        this.pingTainted = false;
        if (this.pingTimer === undefined) return;
        clearInterval(this.pingTimer);
        this.pingTimer = undefined;
    }

    /** Attaches every packet handler to `socket`. Again for a new socket after a reconnect; once per socket. */
    static hookEvents(socket: Socket | FakeSocket) {
        if (this.isInitialized && this.socket === socket) return;

        this.isInitialized = true;
        this.socket = socket;
        // A previous socket's ping loop must not keep running (also when the new one is a replay's FakeSocket).
        this.stopPinging();

        if (socket instanceof Socket) {
            // Stop first (above): stopPinging() clears awaitingPong, which would make us ignore the reply to this first ping.
            this.pingSocket();
            this.pingTimer = window.setInterval(() => this.pingSocket(), 1e3);
        }

        const playerUpdateEvent = new PlayerUpdateEvent(this.socket);
        const gatherAnimationEvent = new GatherAnimationEvent(this.socket);
        const healthUpdateEvent = new HealthUpdateEvent(this.socket);
        const storeItemsUpdateEvent = new StoreItemsUpdateEvent(this.socket);
        const loadAiEvent = new LoadAiEvent(this.socket);
        const animateAiEvent = new AnimateAiEvent(this.socket);

        const handlers: PacketHandlers = {
            [PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS]: (positions, attributes, hidden) =>
                playerUpdateEvent.run(positions, attributes, hidden),

            [PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION]: (sid, didHit, index) => gatherAnimationEvent.run(sid, didHit, index),

            [PacketMap.SERVER_TO_CLIENT.UPDATE_HEALTH]: (sid, health) => healthUpdateEvent.run(sid, health),

            [PacketMap.SERVER_TO_CLIENT.UPDATE_STORE_ITEMS]: (type, id, index) => storeItemsUpdateEvent.run(type, id, index),

            [PacketMap.SERVER_TO_CLIENT.LOAD_AI]: (data, hidden) => loadAiEvent.run(data, hidden),

            [PacketMap.SERVER_TO_CLIENT.ANIMATE_AI]: (sid) => animateAiEvent.run(sid),

            [PacketMap.SERVER_TO_CLIENT.UPDATE_UPGRADES]: (points, age) => {
                updateUpgrades(points, age);
            },

            [PacketMap.SERVER_TO_CLIENT.SET_ALLIANCE_PLAYERS]: (data) => {
                // Every tick reads and truncates this list; a non-array here would make each later tick throw.
                Client.alliancePlayers = Array.isArray(data) ? data : [];
                if (allianceHolder.style.display === "flex") updateClanMenu();
            },

            [PacketMap.SERVER_TO_CLIENT.SET_UP_GAME]: (yourSID) => {
                Client.mySID = yourSID;
                ObjectManager.removeAll(NATURAL_OBJECT_OWNER);
            },

            [PacketMap.SERVER_TO_CLIENT.SET_PLAYER_TEAM]: (team, isOwner) => {
                const player = Client.player;
                if (!player) return;

                handleAllianceUpdates(player, team);
                player.isOwner = isOwner;
                if (allianceHolder.style.display === "flex") updateClanMenu();
            },

            [PacketMap.SERVER_TO_CLIENT.ALLIANCE_NOTIFICATION]: (sid, name) => {
                Client.allianceNotifications.push({ sid, name });
                updateNotifications();
            },

            [PacketMap.SERVER_TO_CLIENT.KILL_OBJECTS]: (ownerSID) => {
                PotentialObjectManager.remove(ownerSID);
                ObjectManager.removeAll(ownerSID);
            },

            [PacketMap.SERVER_TO_CLIENT.KILL_OBJECT]: (sid) => {
                ObjectManager.remove(sid);
            },

            [PacketMap.SERVER_TO_CLIENT.REMOVE_PLAYER]: (id) => {
                const player = PlayerManager.get(id);

                if (player) {
                    Menu.addChatLog(new ChatLog(`${player.name} {${player.sid}} has left the game`, "leave"));
                    PlayerManager.remove(player);

                    const allySet = Client.allianceMap.get(player.team);
                    if (allySet) allySet.delete(player.sid);
                    if (player.isLeader || allySet?.size === 0) Client.allianceMap.delete(player.team);
                }
            },

            [PacketMap.SERVER_TO_CLIENT.PING_RESPONSE]: () => this.onPong(),

            [PacketMap.SERVER_TO_CLIENT.ADD_ALLIANCE]: (data) => {
                Client.alliances.push(data);
                Client.allianceMap.set(data.sid, new Set([data.owner]));
                if (allianceHolder.style.display === "flex") updateClanMenu();
            },

            [PacketMap.SERVER_TO_CLIENT.SHOW_TEXT]: (x, y, value, type) => {
                if (Menu.getValue("stackedText")) return;
                TextManager.add(x, y, value, type);
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_AGE]: (xp, mxp, age) => {
                const player = Client.player;
                if (!player) return;

                if (xp != undefined) player.XP = xp;
                if (mxp != undefined) player.maxXP = mxp;
                if (age != undefined) player.age = age;
                if (age === 1) Client.upgradesObtained.clear();

                ageDisplay.innerHTML = `age ${player.age}`;
                ageBar.style.width = (player.XP / player.maxXP) * 100 + "%";
            },

            [PacketMap.SERVER_TO_CLIENT.SET_INIT_DATA]: (data) => {
                const teams = data.teams;
                Client.alliances = teams;

                for (const team of teams) {
                    Client.allianceMap.set(team.sid, new Set([team.owner]));
                }

                if (allianceHolder.style.display === "flex") updateClanMenu();
            },

            [PacketMap.SERVER_TO_CLIENT.DELETE_ALLIANCE]: (sid) => {
                const alliances = Client.alliances;
                Client.allianceMap.delete(sid);

                for (let i = 0; i < alliances.length; i++) {
                    const team = alliances[i];

                    if (team && team.sid == sid) {
                        alliances.splice(i, 1);
                        break;
                    }
                }

                if (allianceHolder.style.display === "flex") updateClanMenu();
            },

            [PacketMap.SERVER_TO_CLIENT.ADD_PLAYER]: (data, isYou) => {
                let tmpPlayer = PlayerManager.get(data[0]);

                if (!tmpPlayer) {
                    tmpPlayer = new Player(data[0], data[1]);
                    PlayerManager.add(tmpPlayer);
                }

                // SET_UP_GAME normally set this already; spawn() needs it to tell us apart from enemies (resetReloads).
                if (isYou) Client.mySID = tmpPlayer.sid;
                tmpPlayer.spawn();
                tmpPlayer.setData(data);
                tmpPlayer.visible = false;

                if (isYou) {
                    MovementManager.onSpawn();
                    Client.isAlive = true;
                    AttackManager.resetModules();
                    HatSystem.reset();
                    PeacefulMode.reset();
                    Client.upgradesObtained.clear();
                    Client.lastAteTick = -Infinity;
                    Client.mySID = tmpPlayer.sid;
                    Client.player = tmpPlayer;
                    CombatController.resetLife(tmpPlayer.weapons[0] ?? 0);
                    CameraManager.camX = tmpPlayer.render_position.x;
                    CameraManager.camY = tmpPlayer.render_position.y;

                    if (Client.mode === "normal") {
                        gameUI.style.display = "block";
                        respawnPage.style.display = "none";
                        loadingCirclePage.style.display = "none";

                        ageBar.style.width = "0%";
                        ageDisplay.innerText = "age 1";
                    } else {
                        respawnPage.style.display = "none";
                        packetReplayerUI.style.display = "block";
                    }

                    updatePlayerValue();
                    updateItems(null, false);
                } else {
                    Menu.addChatLog(new ChatLog(`encountered ${tmpPlayer.name} {${tmpPlayer.sid}}`, "encounter"));
                }
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_MINIMAP]: (data) => {
                Client.minimapData = data;
            },

            [PacketMap.SERVER_TO_CLIENT.RECEIVE_CHAT]: (sid, msg) => {
                const player = PlayerManager.get(sid);

                if (player) {
                    msg = shortnameToUnicode(msg);
                    msg = msg.replace(/\/shrug|\/shrg|\/shurg|\/shrgu/g, "¯\\_(ツ)_/¯");

                    player.chatMessages.unshift(new ChatMessage(msg));

                    if (!/@@@@@/g.test(msg) && msg.trim()) {
                        Menu.addChatLog(new ChatLog(`${player.name} {${player.sid}} - ${msg}`));
                    }

                    if (player.chatMessages.length > 3) player.chatMessages.length = 3;
                }
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYER_VALUE]: (index, value) => {
                const player = Client.player;

                if (player) {
                    if (Menu.getValue("killChat") && index === "kills" && value > player.kills) {
                        Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_CHAT, `Dumbasses Down: ${value}`);

                        SocketListener.later(() => {
                            Client.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_CHAT, `I'm Super Pro`);
                        }, 750);
                    }

                    Client.player[index] = value;
                    if (index === "points") AutoBuyer.main(value);
                }

                updatePlayerValue();
            },

            [PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT]: (data) => {
                // Whole records only (8 numbers each).
                for (let i = 0; i + 8 <= data.length; i += 8) {
                    ObjectManager.add(
                        at(data, i),
                        at(data, i + 1),
                        at(data, i + 2),
                        at(data, i + 3),
                        at(data, i + 4),
                        at(data, i + 5),
                        at(data, i + 6),
                        true,
                        data[i + 7]
                    );
                }
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_ITEM_COUNTS]: (index, value) => {
                if (!Client.player) return;
                Client.player.itemCounts[index] = value;

                const itemRanges = itemCountElements[index as keyof typeof itemCountElements];
                if (itemRanges) {
                    for (const itemId of itemRanges) {
                        getElem(`item-count-${itemId}`).innerText = `${value}`;
                    }
                }
            },

            [PacketMap.SERVER_TO_CLIENT.SHOOT_TURRET]: (sid, dir) => {
                const gameObject = ObjectManager.getObject(sid);

                if (gameObject) {
                    gameObject.dir = dir;
                    gameObject.xWiggle += Math.cos(dir + Math.PI) * ScriptConfig.GATHER_WIGGLE;
                    gameObject.yWiggle += Math.sin(dir + Math.PI) * ScriptConfig.GATHER_WIGGLE;
                    gameObject.reload = 0;
                }
            },

            [PacketMap.SERVER_TO_CLIENT.WIGGLE_GAME_OBJECT]: (dir, sid) => {
                const gameObject = ObjectManager.getObject(sid);
                if (!gameObject) return;

                gameObject.xWiggle += Math.cos(dir) * ScriptConfig.GATHER_WIGGLE;
                gameObject.yWiggle += Math.sin(dir) * ScriptConfig.GATHER_WIGGLE;

                // Only buildings: trees, rocks and bushes have endless health (maxHealth Infinity), which counted as one.
                if (gameObject.hasHealth) Client.buildingsHit.push(gameObject);
            },

            [PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE]: (x, y, dir, range, speed, indx, layer, sid) => {
                ProjectileManager.add(x, y, dir, range, speed, indx, layer, sid);
            },

            [PacketMap.SERVER_TO_CLIENT.REMOVE_PROJECTILE]: (sid, range) => {
                ProjectileManager.remove(sid, range);
                Client.buildingsHit = [];
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_LEADERBOARD]: (data) => {
                // Rows are updated in place (one per entry): this packet comes often and used to rebuild every element.
                let placementCounter = 1;

                for (let i = 0; i < data.length; i += 3) {
                    let leaderHolder = leaderboardData.children[placementCounter - 1];
                    if (!leaderHolder) {
                        leaderHolder = document.createElement("div");
                        leaderHolder.classList.add("leaderboard-item");

                        const label = document.createElement("div");
                        label.classList.add("leaderboard-label");
                        const score = document.createElement("div");
                        score.classList.add("leaderboard-score");

                        leaderHolder.append(label, score);
                        leaderboardData.append(leaderHolder);
                    }

                    const nameDisplay = leaderHolder.children[0] as HTMLElement;
                    const leaderScore = leaderHolder.children[1] as HTMLElement;
                    nameDisplay.innerText = `${placementCounter}. ${data[i + 1] || "unknown"} {${data[i]}}`;
                    leaderScore.innerText = `${kFormat(data[i + 2] as number)}`;

                    const isOwner = data[i] == Client.mySID;
                    nameDisplay.classList.toggle("is-owner", isOwner);
                    leaderScore.classList.toggle("is-owner", isOwner);
                    placementCounter++;
                }

                while (leaderboardData.children.length >= placementCounter) leaderboardData.lastElementChild!.remove();
            },

            [PacketMap.SERVER_TO_CLIENT.KILL_PLAYER]: () => {
                Client.isAlive = false;
                Client.upgradesObtained.clear();
                resetUpgradeBar();
                CombatController.attackState.confirm = false;
                CombatController.attackState.status = false;
                CombatController.manualGather = false;
                CombatController.weaponBeforeShot = null;
                CombatController.weaponBeforeBreak = null;
                CombatController.clearManualOverride();

                if (Client.player)
                    Client.lastDeath = {
                        x: Client.player.render_position.x,
                        y: Client.player.render_position.y
                    };

                respawnPage.style.display = "flex";
                gameUI.style.display = "none";
                respawnMainCard.style.display = "none";
                deathText.style.display = "flex";

                SocketListener.later(
                    () => {
                        if (!document.documentElement.hasAttribute("uhohboring")) this.exportPacketLog();
                    },
                    1e3,
                    true
                );

                if (Client.mode === "normal")
                    SocketListener.later(() => {
                        deathText.style.display = "none";
                        respawnMainCard.style.display = "flex";

                        if (Menu.getValue("autoRespawn")) enterGameBtn.click();
                    }, 2e3);
            },

            [PacketMap.SERVER_TO_CLIENT.UPDATE_ITEMS]: (data, wpn) => {
                updateItems(data, wpn);
            },

            [PacketMap.SERVER_TO_CLIENT.SERVER_RESTARTING]: (secondsLeft) => {
                showServerRestarting(secondsLeft);
            },

            [PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.ADD_PLACEMENT_MARKER]: (x, y, angle, id, placementType) => {
                PlacementSystem.addMarkerRaw(x, y, angle, id, placementType);
            },

            [PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.UPDATE_OBJECT_HEALTH]: (sid, health) => {
                const gameObject = ObjectManager.getObject(sid);
                if (gameObject) gameObject.health = health;
            }
        };

        const socketRef = this.socket;
        const register = <K extends HandledServerPacket>(type: K) => socketRef.on(type, handlers[type]);
        for (const type of Object.keys(handlers) as HandledServerPacket[]) register(type);
    }
}

// Socket calls these instead of importing this module (see core/socket/socketHooks.ts).
socketHooks.onDispatch = (type, data) => logPacket(type, data);
socketHooks.onClose = () => SocketListener.stopPinging();

// A ping that is out while the tab goes to the background is timed by the browser's throttling, not the network.
document.addEventListener("visibilitychange", () => {
    if (document.hidden) SocketListener.taintPendingPing();
});
