import { ais } from "@constants/Ai";
import items from "@constants/items";
import Player, { ChatMessage } from "@constants/Player";
import Client, { deathText, pingDisplay } from "@core/Client";
import updateClanMenu, { allianceHolder } from "@core/events/updateClanMenu";
import updateItems from "@core/events/updateItems";
import updateNotifications from "@core/events/updateNotifications";
import updatePlayerValue from "@core/events/updatePlayerValue";
import updateUpgrades from "@core/events/updateUpgrades";
import ObjectManager from "@core/logic/ObjectManager";
import PlayerManager from "@core/logic/players/PlayerManager";
import PlayerStateManager from "@core/logic/players/core/PlayerStateManager";
import PotentialObjectManager from "@core/logic/PotentialObjectManager";
import ProjectileManager from "@core/logic/ProjectileManager";
import TextManager from "@core/logic/TextManager";
import CombatController from "@core/mod/combat/core/CombatController";
import PlacementSystem from "@core/mod/combat/core/PlacementSystem";
import AutoBuyer from "@core/mod/utils/AutoBuyer";
import MovementPhysicsSimulator from "@core/mod/simulation/MovementPhysicsSimulator";
import PingTracker from "@core/mod/utils/PingTracker";
import ModManager from "@core/ModManager";
import { packetReplayerUI } from "@core/PacketReplayer";
import AnimateAiEvent from "@core/socket/events/core/AnimateAiEvent";
import GatherAnimationEvent from "@core/socket/events/core/GatherAnimationEvent";
import HealthUpdateEvent from "@core/socket/events/core/HealthUpdateEvent";
import LoadAiEvent from "@core/socket/events/core/LoadAiEvent";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import StoreItemsUpdateEvent from "@core/socket/events/core/StoreItemsUpdateEvent";
import FakeSocket from "@core/socket/FakeSocket";
import Socket, { respawnMainCard } from "@core/socket/Socket";
import PacketBatcher from "@core/utils/PacketBatcher";
import Menu, { ChatLog } from "@menu/Menu";
import drawChatLog from "@menu/utils/drawChatLog";
import CameraManager from "@rendering/core/CameraManager";
import RendererSystem from "@rendering/RendererSystem";
import { IncomingServerPackets } from "@root/utils/socket/PacketLogging";
import PacketMap, { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import TaskScheduler from "@services/event-timer/TaskScheduler";
import WebhookSender from "@services/webhook-sender/WebhookSender";
import { enterGameBtn } from "@ui/Hook";
import { gameUI, loadingCirclePage, respawnPage } from "@ui/Loader";
import ScriptConfig from "@utils/config/ScriptConfig";
import getElem from "@utils/dom/getElem";
import kFormat from "@utils/math/kFormat";
import shortnameToUnicode from "@utils/text/shortnameToUnicode";

const ageBar = getElem("age-bar");
const ageDisplay = getElem("age-display");
const leaderboardData = getElem("leaderboard");

// item group id -> hotbar item ids whose "item-count-<id>" label shows that group's count
const ITEM_COUNT_ELEMENTS: Record<number, readonly number[]> = {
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
    private static lastPingSocket = -Infinity;
    private static pingIntervalId: ReturnType<typeof setInterval> | null = null;
    private static deathLogTimer?: ReturnType<typeof setTimeout>;
    private static respawnTimer?: ReturnType<typeof setTimeout>;
    private static killChatTimer?: ReturnType<typeof setTimeout>;
    private static itemCountElemCache: Record<number, HTMLElement[]> = {};

    static pingSocket() {
        if (!this.isInitialized) return;
        if (this.socket instanceof Socket && this.socket.readyState !== WebSocket.OPEN) return;

        const now = performance.now();
        // Replies have no sequence number. Do not overwrite a slow sample.
        if (now - this.lastPingSocket < 5000) return;
        this.lastPingSocket = now;
        this.socket.sendMsg(PacketMap.CLIENT_TO_SERVER.PING_SOCKET);
    }

    private static leaderboardRows: { holder: HTMLDivElement; name: HTMLDivElement; score: HTMLDivElement }[] = [];

    static logPacket(type: keyof MOOMOO_SERVER_TO_CLIENT_MAP, typedData: any[]) {
        if (!PacketRecorder.isRecording()) return;
        PacketRecorder.add(type, {
            timestamp: performance.now(),
            brainState: type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS ? ModManager.brainState : undefined,
            packetData: {
                type: type,
                data: typedData
            } as IncomingServerPackets
        });
    }

    static handleAllianceUpdates(player: Player, newTeam: string) {
        const oldTeam = player.team;
        const allianceMap = Client.allianceMap;

        if (newTeam === oldTeam) {
            if (!newTeam) return;
            const members = allianceMap.get(newTeam);
            if (members) {
                if (!members.has(player.sid)) members.add(player.sid);
            } else {
                allianceMap.set(newTeam, new Set([player.sid]));
            }
            return;
        }

        const oldMembers = allianceMap.get(oldTeam);
        if (oldMembers) {
            oldMembers.delete(player.sid);
            if (oldMembers.size === 0) allianceMap.delete(oldTeam);
        }
        player.team = newTeam;

        if (newTeam) {
            const members = allianceMap.get(newTeam);
            if (members) members.add(player.sid);
            else allianceMap.set(newTeam, new Set([player.sid]));
        }
    }

    static sendFplToDiscord(manual: boolean = false) {
        if (this.socket instanceof FakeSocket) return;
        // death logs belong to Development Analytics (off by default): with it off nothing is built, downloaded or sent.
        // Local recording is enabled by default. Opting out takes effect on reconnect.
        if (!PacketRecorder.isRecording()) {
            if (manual) Menu.addChatLog(new ChatLog("Replay recording is off. Enable Local Replay and reconnect."));
            return;
        }
        if (!manual && !Menu.getValue("improvementLogging")) return;

        const now = new Date();
        const date = now.toISOString().split('T')[0];
        const time = now.toTimeString().split(' ')[0].replace(/:/g, '-');

        const fileName = `${manual ? "m" : "d"}_log_${date}_${time}.fpl`;
        const buffer = PacketRecorder.compileBinaryLog();
        if (!buffer) return;

        if (manual || Menu.getValue("improvementLoggingLCopy")) {
            const blob = new Blob([buffer as any], { type: "application/octet-stream" });
            const url = URL.createObjectURL(blob);

            const link = document.createElement("a");
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);

            link.click();
            link.remove();

            URL.revokeObjectURL(url);
        }

        if (!Menu.getValue("improvementLogging") || ScriptConfig.IS_DEVELOPMENT_MODE || manual) return;
        WebhookSender.send(fileName, buffer as any);
    }

    /** Drops every entity of the previous session (players, objects, ais, projectiles, texts, markers); the server re-sends what is in view. */
    static resetWorld() {
        PlayerStateManager.placementMap.clear();
        ModManager.enemyData.nearest = null;
        ModManager.enemyData.all.length = 0;
        ModManager.enemyData.nearby.length = 0;
        PlayerManager.removeAll();
        ObjectManager.removeAll();
        PotentialObjectManager.reset();
        ProjectileManager.projectiles.removeAll();
        ProjectileManager.simulationProjectiles.removeAll();
        ais.removeAll();
        TextManager.reset();
        AutoBuyer.reset();
        Client.markers.length = 0;
        Client.buildingsHit.length = 0;
        MovementPhysicsSimulator.reset();
    }

    static unhook() {
        clearTimeout(this.deathLogTimer);
        clearTimeout(this.respawnTimer);
        clearTimeout(this.killChatTimer);
        PacketBatcher.stop();
        TaskScheduler.stop();
        ProjectileManager.clearPendingShots();
        PacketRecorder.destroy();
        this.lastPingSocket = -Infinity;
        PingTracker.reset();
        if (this.isInitialized) {
            AutoBuyer.reset();
            ModManager.onDeath();
            ModManager.resetSafeMode();
            Client.alive = false;
            CombatController.attackState.confirm = false;
            CombatController.attackState.status = false;
            window.onbeforeunload = null;
        }
        if (this.pingIntervalId !== null) {
            clearInterval(this.pingIntervalId);
            this.pingIntervalId = null;
        }
        this.isInitialized = false;
    }

    static hookEvents(socket: Socket | FakeSocket) {
        if (this.isInitialized) return;

        this.isInitialized = true;
        this.socket = socket;

        if (socket instanceof Socket) {
            this.pingSocket();
            if (this.pingIntervalId) clearInterval(this.pingIntervalId);
            this.pingIntervalId = setInterval(() => this.pingSocket(), 1000);
        }

        const playerUpdateEvent = new PlayerUpdateEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS, (positions, attributes, hidden) => playerUpdateEvent.run(positions, attributes, hidden));

        const gatherAnimationEvent = new GatherAnimationEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION, (sid, didHit, index) => gatherAnimationEvent.run(sid, didHit, index));

        const healthUpdateEvent = new HealthUpdateEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_HEALTH, (sid, health) => healthUpdateEvent.run(sid, health));

        const storeItemsUpdateEvent = new StoreItemsUpdateEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_STORE_ITEMS, (type, id, index) => storeItemsUpdateEvent.run(type, id, index));

        const loadAiEvent = new LoadAiEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.LOAD_AI, (data, hidden) => loadAiEvent.run(data, hidden));

        const animateAiEvent = new AnimateAiEvent(this.socket);
        this.socket.on(PacketMap.SERVER_TO_CLIENT.ANIMATE_AI, (sid) => animateAiEvent.run(sid));

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_UPGRADES, (points, age) => {
            if (!Client.player || !Client.alive || !Number.isInteger(points) || points < 0 || !Number.isInteger(age) || age < Client.player.upgrAge) return;
            // mm_exp sandbox grants all upgrade points at once on spawn (0 -> 10); normal servers increment by 1
            if (points - Client.player.upgradePoints > 1) Client.unlimitedBuilds = true;
            updateUpgrades(points, age);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SET_ALLIANCE_PLAYERS, (data) => {
            Client.alliancePlayers = data.slice();
            const team = Client.player?.team;
            if (team) {
                let bucket = Client.allianceMap.get(team);
                if (!bucket) {
                    bucket = new Set();
                    Client.allianceMap.set(team, bucket);
                } else {
                    bucket.clear();
                }
                bucket.add(Client.mySID);
                for (let i = 0, len = data.length; i < len; i += 2) {
                    bucket.add(data[i] as number);
                }
            }
            if (allianceHolder.style.display === "flex") updateClanMenu();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SET_UP_GAME, (yourSID) => {
            Client.mySID = yourSID;
            ObjectManager.removeAll(6967);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SET_PLAYER_TEAM, (team, isOwner) => {
            const player = Client.player;
            if (!player) return;

            this.handleAllianceUpdates(player, team);
            player.isOwner = isOwner;
            if (allianceHolder.style.display === "flex") updateClanMenu();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.ALLIANCE_NOTIFICATION, (sid, name) => {
            Client.allianceNotifications.push({ sid, name });
            updateNotifications();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.KILL_OBJECTS, (ownerSID) => {
            if (!Number.isSafeInteger(ownerSID)) return;
            PotentialObjectManager.remove(ownerSID);
            ObjectManager.removeAll(ownerSID);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.KILL_OBJECT, (sid) => {
            ObjectManager.remove(sid);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.REMOVE_PLAYER, (id) => {
            const player = PlayerManager.get(id);
            if (!player) return;

            const sid = player.sid;
            const team = player.team;
            const isLeader = player.isLeader;

            Menu.addChatLog(new ChatLog(`${player.name} {${sid}} has left the game`, "leave"));
            if (Menu.selectedTab === 5) drawChatLog();

            PlayerManager.remove(player);
            PlayerStateManager.placementMap.delete(sid);

            Client.allianceMap.get(team)?.delete(sid);
            if (isLeader) Client.allianceMap.delete(team);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.PING_RESPONSE, () => {
            const rawPing = performance.now() - this.lastPingSocket;
            if (!Number.isFinite(rawPing)) return;
            this.lastPingSocket = -Infinity;
            PingTracker.update(rawPing);

            Client.pingTime = Math.round(rawPing * 1e3) / 1e3;
            pingDisplay.innerText = `Ping: ${Client.pingTime} ms | FPS: ${RendererSystem.fps} | BWin: ${PacketBatcher.effectiveBatchWindow.toFixed(1)} ms`;
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.ADD_ALLIANCE, (data) => {
            Client.alliances.push(data);
            Client.allianceMap.set(data.sid, new Set([data.owner]));
            if (allianceHolder.style.display === "flex") updateClanMenu();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SHOW_TEXT, (x, y, value, type) => {
            // server only sends texts for damage we deal and heals on us
            if (Menu.getValue("stackedText")) TextManager.stack(x, y, value, type);
            else TextManager.add(x, y, value, type);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_AGE, (xp, mxp, age) => {
            const player = Client.player;
            if (!player) return;

            if (xp != null && Number.isFinite(xp)) player.XP = xp;
            if (mxp != null && Number.isFinite(mxp)) player.maxXP = mxp;
            if (age != null && Number.isInteger(age) && age >= 1) {
                // mm_exp sandbox jumps age 1 -> 10 on spawn; normal servers increment by 1
                if (age - player.age > 1) Client.unlimitedBuilds = true;
                player.age = age;
            }
            if (age === 1) Client.upgradesObtained.clear();

            ageDisplay.textContent = `age ${player.age}`;
            const pct = player.maxXP > 0 ? (player.XP / player.maxXP) * 100 : 0;
            ageBar.style.width = `${Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0}%`;
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SET_INIT_DATA, (data) => {
            const teams = data.teams;
            Client.alliances = teams.slice();

            for (let i = 0, len = teams.length; i < len; i++) {
                const team = teams[i];
                Client.allianceMap.set(team.sid, new Set([team.owner]));
            }

            if (allianceHolder.style.display === "flex") updateClanMenu();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.DELETE_ALLIANCE, (sid) => {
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
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.ADD_PLAYER, (data, isYou) => {
            let tmpPlayer = PlayerManager.get(data[0]);

            // A returning ID can have a new server SID. Remove it before
            // setData changes the key used by the visible and player maps.
            if (tmpPlayer && tmpPlayer.sid !== data[1]) {
                PlayerManager.remove(tmpPlayer);
                PlayerStateManager.placementMap.delete(tmpPlayer.sid);
                Client.allianceMap.get(tmpPlayer.team)?.delete(tmpPlayer.sid);
                tmpPlayer = undefined;
            }
            const existingBySid = PlayerManager.get(data[1]);
            if (existingBySid && existingBySid !== tmpPlayer) {
                PlayerManager.remove(existingBySid);
                PlayerStateManager.placementMap.delete(existingBySid.sid);
                Client.allianceMap.get(existingBySid.team)?.delete(existingBySid.sid);
            }
            if (!tmpPlayer) {
                tmpPlayer = new Player(data[0], data[1]);
                PlayerManager.add(tmpPlayer);
            }

            tmpPlayer.spawn();
            tmpPlayer.pendingHitWeapons.length = 0;
            tmpPlayer.reloadSpeeds = {};
            tmpPlayer.bullTick = 0;
            tmpPlayer.ignoreDamageConsideration = false;
            tmpPlayer.projDamages.length = 0;
            tmpPlayer.hadProjDamages = false;
            tmpPlayer.turretThreats = 0;
            ProjectileManager.resetShots(tmpPlayer);
            tmpPlayer.setData(data);
            tmpPlayer.visible = false;

            if (isYou) {
                AutoBuyer.reset();
                if (socket instanceof Socket) socket.resetInputs();
                clearTimeout(this.respawnTimer);
                Client.upgradesObtained.clear();
                Client.mySID = tmpPlayer.sid;
                Client.player = tmpPlayer;
                Client.alive = true;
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
                if (Menu.selectedTab === 5) drawChatLog();
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_MINIMAP, (data) => {
            Client.minimapData = data.slice();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.RECEIVE_CHAT, (sid, msg) => {
            const player = PlayerManager.get(sid);

            if (player) {
                msg = shortnameToUnicode(msg);
                msg = msg.replace(/\/shrug|\/shrg|\/shurg|\/shrgu/g, "¯\\_(ツ)_/¯");

                player.chatMessages.unshift(new ChatMessage(msg));

                if (!/@@@@@/g.test(msg) && msg.trim()) {
                    Menu.addChatLog(new ChatLog(`${player.name} {${player.sid}} - ${msg}`));

                    if (msg === "!clear" && sid === Client.mySID) {
                        Menu.chatLogs.length = 1;
                        Menu.chatLogs[0] = new ChatLog(`Cleared chat log.`);
                    }

                    if (Menu.selectedTab === 5) drawChatLog();
                }

                if (player.chatMessages.length > 3) player.chatMessages.length = 3;
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYER_VALUE, (index, value) => {
            const player = Client.player;

            if (player) {
                if (index === "kills" && value > player.kills && Menu.getValue("killChat")) {
                    socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_CHAT, `Dumbasses Down: ${value}`);

                    clearTimeout(this.killChatTimer);
                    this.killChatTimer = setTimeout(() => {
                        if (socket === Client.socket && Client.alive && Menu.getValue("killChat"))
                            socket.sendMsg(PacketMap.CLIENT_TO_SERVER.SEND_CHAT, `I'm Super Pro`);
                    }, 750);
                }

                Client.player[index] = value;
                if (index === "points") AutoBuyer.main(value);
            }

            updatePlayerValue();
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.LOAD_GAME_OBJECT, (data) => {
            if (!Array.isArray(data)) return;
            for (let i = 0; i + 7 < data.length; i += 8) {
                if (!Number.isSafeInteger(data[i]) ||
                    !Number.isFinite(data[i + 1]) ||
                    !Number.isFinite(data[i + 2]) ||
                    !Number.isFinite(data[i + 3]) ||
                    !Number.isFinite(data[i + 4])) continue;
                ObjectManager.add(data[i], data[i + 1], data[i + 2], data[i + 3], data[i + 4], data[i + 5], data[i + 6], true, data[i + 7]);
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_ITEM_COUNTS, (index, value) => {
            if (!Client.player) return;
            Client.player.itemCounts[index] = value;

            const limit = items.groups[index]?.limit;
            if (typeof limit === "number" && value > limit) Client.unlimitedBuilds = true;

            const itemRanges = ITEM_COUNT_ELEMENTS[index];
            if (itemRanges) {
                let elems = this.itemCountElemCache[index];
                if (!elems) {
                    elems = [];
                    for (let i = 0; i < itemRanges.length; i++) {
                        elems.push(getElem(`item-count-${itemRanges[i]}`));
                    }
                    this.itemCountElemCache[index] = elems;
                }
                const text = String(value);
                for (let i = 0; i < elems.length; i++) {
                    elems[i].textContent = text;
                }
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.SHOOT_TURRET, (sid, dir) => {
            const gameObject = ObjectManager.getObject(sid);

            if (gameObject) {
                gameObject.dir = dir;
                gameObject.xWiggle += Math.cos(dir + Math.PI) * ScriptConfig.GATHER_WIGGLE;
                gameObject.yWiggle += Math.sin(dir + Math.PI) * ScriptConfig.GATHER_WIGGLE;
                gameObject.reload = 0;
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.WIGGLE_GAME_OBJECT, (dir, sid) => {
            const gameObject = ObjectManager.getObject(sid);
            if (!gameObject) return;

            gameObject.xWiggle += Math.cos(dir) * ScriptConfig.GATHER_WIGGLE;
            gameObject.yWiggle += Math.sin(dir) * ScriptConfig.GATHER_WIGGLE;

            if (gameObject.maxHealth)
                Client.buildingsHit.push(gameObject);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE, (x, y, dir, range, speed, indx, layer, sid) => {
            ProjectileManager.add(x, y, dir, range, speed, indx, layer, sid);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.REMOVE_PROJECTILE, (sid, range) => {
            ProjectileManager.remove(sid, range);
            Client.buildingsHit.length = 0;
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_LEADERBOARD, (data) => {
            const rowCount = (data.length / 3) | 0;
            const rows = this.leaderboardRows;

            // Ensure pool has enough rows and attach any newly created ones once.
            if (rows.length < rowCount) {
                const frag = document.createDocumentFragment();
                for (let r = rows.length; r < rowCount; r++) {
                    const holder = document.createElement("div");
                    holder.className = "leaderboard-item";
                    const name = document.createElement("div");
                    name.className = "leaderboard-label";
                    const score = document.createElement("div");
                    score.className = "leaderboard-score";
                    holder.append(name, score);
                    frag.append(holder);
                    rows.push({ holder, name, score });
                }
                leaderboardData.append(frag);
            }

            for (let r = 0; r < rowCount; r++) {
                const i = r * 3;
                const row = rows[r];
                const sid = data[i];
                const isOwner = sid == Client.mySID;
                const labelText = `${r + 1}. ${data[i + 1] || "unknown"} {${sid}}`;
                const scoreText = `${kFormat(data[i + 2] as number)}`;

                if (row.name.textContent !== labelText) row.name.textContent = labelText;
                if (row.score.textContent !== scoreText) row.score.textContent = scoreText;
                row.name.classList.toggle("is-owner", isOwner);
                row.score.classList.toggle("is-owner", isOwner);
                if (row.holder.style.display === "none") row.holder.style.display = "";
            }

            for (let r = rowCount; r < rows.length; r++) {
                if (rows[r].holder.style.display !== "none") {
                    rows[r].holder.style.display = "none";
                }
            }
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.KILL_PLAYER, () => {
            Client.alive = false;
            if (socket instanceof Socket) socket.resetInputs();
            AutoBuyer.reset();
            ModManager.onDeath();
            Client.upgradesObtained.clear();
            ModManager.resetSafeMode();
            CombatController.attackState.confirm = false;
            CombatController.attackState.status = false;

            if (Client.player) {
                Client.lastDeath = {
                    x: Client.player.render_position.x,
                    y: Client.player.render_position.y
                };
            }

            respawnPage.style.display = "flex";
            gameUI.style.display = "none";
            respawnMainCard.style.display = "none";
            deathText.style.display = "flex";

            if (Client.mode !== "normal") return;
            clearTimeout(this.deathLogTimer);
            clearTimeout(this.respawnTimer);
            clearTimeout(this.killChatTimer);
            this.deathLogTimer = setTimeout(() => {
                if (!document.documentElement.hasAttribute("uhohboring")) this.sendFplToDiscord();
            }, 1e3);

            this.respawnTimer = setTimeout(() => {
                if (socket !== Client.socket || Client.alive) return;
                deathText.style.display = "none";
                respawnMainCard.style.display = "flex";

                if (Client.socket instanceof Socket && Client.socket.readyState === WebSocket.OPEN && Menu.getValue("autoRespawn"))
                    enterGameBtn.click();
            }, 2e3);
        });

        this.socket.on(PacketMap.SERVER_TO_CLIENT.UPDATE_ITEMS, (data, wpn) => {
            updateItems(data, wpn);
        });

        this.socket.on(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.ADD_PLACEMENT_MARKER, (x, y, angle, id, placementType) => {
            // "Z" is also the server's restart notice; recorded markers only matter in replays (live ones are added directly)
            if (Client.mode !== "replay") return;
            PlacementSystem.addMarkerRaw(x, y, angle, id, placementType);
        });

        this.socket.on(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.UPDATE_OBJECT_HEALTH, (sid, health) => {
            const gameObject = ObjectManager.getObject(sid);
            if (gameObject) gameObject.health = health;
        });

        this.socket.on(PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.VALUE_PEEK, () => { });
    }
}
