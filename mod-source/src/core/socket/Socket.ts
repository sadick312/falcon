import { deathText } from "@core/Client";
import GameEventTracker from "@core/mod/utils/GameEventTracker";
import CustomEncoder from "@core/socket/CustomEncoder";
import MooModdingTranslator from "@core/socket/MooModdingTranslator";
import PlayerUpdateEvent from "@core/socket/events/core/PlayerUpdateEvent";
import SocketListener from "@core/socket/SocketListener";
import PacketBatcher from "@core/utils/PacketBatcher";
import PacketManager from "@core/utils/PacketManager";
import PacketTracker from "@core/utils/PacketTracker";
import TickProfiler from "@core/utils/TickProfiler";
import Menu from "@menu/Menu";
import { Decoder, encode } from "@msgpack/msgpack";
import PacketMap, { MOOMOO_CLIENT_TO_SERVER_MAP, MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import TaskScheduler from "@services/event-timer/TaskScheduler";
import PacketRecorder from "@services/packet-recorder/PacketRecorder";
import { enterGameBtn } from "@ui/Hook";
import { gameUI, loadingCirclePage, respawnPage } from "@ui/Loader";
import getElem from "@utils/dom/getElem";

type EventKey = keyof MOOMOO_SERVER_TO_CLIENT_MAP;
type EventCallback<K extends EventKey> = (...args: MOOMOO_SERVER_TO_CLIENT_MAP[K]) => void;

export type SendMsgSignature = <K extends keyof MOOMOO_CLIENT_TO_SERVER_MAP>(
    type: K,
    ...args: MOOMOO_CLIENT_TO_SERVER_MAP[K]
) => void;

const disconnectedPage = getElem("disconnected-page");
const disconnectedReason = getElem("disconnected-reason");
export const respawnMainCard = getElem("respawn-page-main-card");

// moomodding's page sets window.MOOMODDING_TICKET in <head>, but Falcon replaces the page before that script runs,
// so fall back to re-reading it from the page's own HTML (same origin, same session cookie)
let ticketPromise: Promise<string | null> | null = null;
function isTicketExpired(ticket: string): boolean {
    try {
        const parts = ticket.split(".");
        if (parts.length !== 2) return false;
        const b64 = parts[0].replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(atob(padded));
        if (typeof payload?.exp === "number") {
            const expMs = payload.exp < 1e12 ? payload.exp * 1000 : payload.exp;
            return Date.now() >= expMs - 5000;
        }
    } catch { /* non-JSON payload, let server decide */ }
    return false;
}
function clearGameTicket() {
    try { delete (window as any).INITIAL_GAME_TICKET; } catch { (window as any).INITIAL_GAME_TICKET = undefined; }
    try { delete (window as any).MOOMODDING_TICKET; } catch { (window as any).MOOMODDING_TICKET = undefined; }
    try { sessionStorage.removeItem("moo_game_ticket"); } catch { /* ignore */ }
}
function getGameTicket(forceRefresh = false): Promise<string | null> {
    if (forceRefresh) {
        clearGameTicket();
        ticketPromise = null;
    }
    let known: string | null = null;
    try {
        known = (window as any).INITIAL_GAME_TICKET || (window as any).MOOMODDING_TICKET || sessionStorage.getItem("moo_game_ticket");
    } catch { /* storage disabled */ }
    if (known && !isTicketExpired(known)) return Promise.resolve(known);
    if (known) clearGameTicket();
    if (!location.hostname.endsWith("moomodding.io")) return Promise.resolve(null);
    ticketPromise ??= (async () => {
        let ticket: string | null = null;
        try {
            const apiRes = await fetch("/api/auth/ticket", {
                method: "POST",
                credentials: "include",
                cache: "no-store",
                headers: { Accept: "application/json" }
            });
            if (apiRes.ok) {
                const data = await apiRes.json() as { ticket?: unknown };
                if (typeof data?.ticket === "string" && data.ticket) ticket = data.ticket;
            }
        } catch { /* fall back to page HTML */ }
        if (!ticket) {
            try {
                const html = await fetch(location.href, { credentials: "include", cache: "no-store" }).then(res => res.text());
                ticket = /MOOMODDING_TICKET\s*=\s*["']([^"']+)["']/.exec(html)?.[1]
                    ?? /INITIAL_GAME_TICKET\s*=\s*["']([^"']+)["']/.exec(html)?.[1]
                    ?? null;
            } catch (err) {
                console.warn("[Falcon] Could not load moomodding game ticket:", err);
            }
        }
        if (ticket) {
            try { sessionStorage.setItem("moo_game_ticket", ticket); } catch { /* use in memory */ }
        }
        ticketPromise = null;
        return ticket;
    })();
    return ticketPromise;
}
// prefetch so the auth_challenge answer is not delayed by a page fetch
if (typeof window !== "undefined") void getGameTicket();

// moomodding.io (MooMoo v1.8.2): plain msgpack both ways, no encryption, captcha; auth_challenge needs the game ticket
export default class Socket extends WebSocket {
    private handlers: {
        [K in EventKey]?: EventCallback<K>
    } = {};

    private manager = new PacketManager();
    private life = 0;
    private readonly decoder = new Decoder();
    private pingSetting?: string;
    private halfPing = 10;

    private getDelay() {
        if (!Menu.getValue("artificialPing")) return 0;
        const setting = Menu.getValue("artificialPingAmt");
        if (setting !== this.pingSetting) {
            const parsed = parseInt(setting);
            this.halfPing = Number.isFinite(parsed) ? Math.max(0, parsed / 2) : 10;
            this.pingSetting = setting;
        }
        return this.halfPing;
    }

    resetInputs() {
        this.life++;
        this.manager.reset();
    }

    private serverDisconnectReason = "";
    private authPending = false;
    private authRetried = false;
    private authFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    private connectTimer: ReturnType<typeof setTimeout> | null = null;
    private pendingJoinArgs: [any, any, any] | null = null;

    private finishAuth() {
        if (this.authFallbackTimer !== null) {
            clearTimeout(this.authFallbackTimer);
            this.authFallbackTimer = null;
        }
        this.authPending = false;
        const queued = this.pendingJoinArgs;
        this.pendingJoinArgs = null;
        if (queued && this.readyState === WebSocket.OPEN) {
            this.sendMsg(PacketMap.CLIENT_TO_SERVER.JOIN_GAME, queued[0]);
        }
    }

    constructor(url: string) {
        super(url);

        this.binaryType = "arraybuffer";
        MooModdingTranslator.reset();

        this.onopen = (ev) => this.onOpen(ev);
        this.onmessage = (ev) => TickProfiler.enabled ? this.profileMessage(ev) : this.onMessage(ev, this);
        this.onclose = (ev) => this.onClose(ev);
        this.connectTimer = setTimeout(() => {
            if (this.readyState === WebSocket.CONNECTING) {
                this.serverDisconnectReason = "Connection timed out";
                this.close();
            }
        }, 10000);
    }

    disposeConnectionTimers() {
        if (this.connectTimer !== null) {
            clearTimeout(this.connectTimer);
            this.connectTimer = null;
        }
        if (this.authFallbackTimer !== null) {
            clearTimeout(this.authFallbackTimer);
            this.authFallbackTimer = null;
        }
        this.authPending = false;
        this.pendingJoinArgs = null;
    }

    private onClose(ev: CloseEvent) {
        this.disposeConnectionTimers();
        SocketListener.unhook();

        enterGameBtn?.classList?.add("disabled");
        if (enterGameBtn) enterGameBtn.textContent = "Join";
        if (loadingCirclePage?.style) loadingCirclePage.style.display = "none";
        respawnPage.style.display = "flex";
        disconnectedPage.style.display = "flex";
        respawnMainCard.style.display = "none";
        deathText.style.display = "none";
        gameUI.style.display = "none";

        // 4001 = "Invalid Connection" in moomodding's own client
        disconnectedReason.innerText = ev.reason || this.serverDisconnectReason ||
            (ev.code === 4001 ? "Invalid Connection" : "No reason provided");
        console.warn(`[Falcon] Disconnected (code=${ev.code}): '${disconnectedReason.innerText}'`);
        // nothing left to lose once disconnected: don't block the reload with "Are you sure?"
        window.onbeforeunload = null;
    }

    private onOpen(_ev: Event) {
        if (this.connectTimer !== null) {
            clearTimeout(this.connectTimer);
            this.connectTimer = null;
        }
        disconnectedPage.style.display = "none";
        respawnMainCard.style.display = "flex";
        PacketRecorder.init();
        PacketBatcher.init(this);
        SocketListener.pingSocket();
        enterGameBtn.classList.remove("disabled");
        enterGameBtn.textContent = "Join";
        console.log(`Connected to '${this.url}'`);

        // Wait briefly for auth_challenge -> auth_success on moomodding servers before sending JOIN_GAME
        if (this.url.includes("moomodding.io") || this.url.includes("moomodding-io")) {
            this.authPending = true;
            this.authRetried = false;
            this.authFallbackTimer = setTimeout(() => this.finishAuth(), 1500);
        }

        if (!this.url.includes("localhost")) {
            window.onbeforeunload = () => {
                return "Are you sure?";
            };
        }
    }

    processPacket(type: any, data: any[]) {
        const delay = this.getDelay();

        if (!delay) {
            this.dispatch(type, data);
            return;
        }

        this.scheduleDispatch(type, data, delay);
    }

    private scheduleDispatch(type: EventKey, data: any[], delay: number) {
        TaskScheduler.setTimeout(() => {
            this.dispatch(type, data);
        }, delay);
    }

    private handleHandshake(type: string): boolean {
        // v1.8.2 sends only [socketId]; nothing to set up
        if (type === "io-init") return true;

        // moomodding auth handshake (their accountSystem.js): answer the challenge with the page's game ticket,
        // or the server kicks us with "Access denied: Please enter through moomodding.io"
        if (type === "auth_challenge") {
            this.authPending = true;
            if (this.authFallbackTimer !== null) {
                clearTimeout(this.authFallbackTimer);
            }
            this.authFallbackTimer = setTimeout(() => this.finishAuth(), 3000);
            void getGameTicket().then(ticket => {
                if (ticket && this.readyState === WebSocket.OPEN) {
                    this.send(encode(["auth_ticket", [ticket]]));
                } else {
                    if (!ticket) console.warn("[Falcon] No moomodding game ticket: log in on moomodding.io and press Enter Game");
                    this.finishAuth();
                }
            });
            return true;
        }
        if (type === "auth_success") {
            this.finishAuth();
            return true;
        }
        if (type === "auth_failed") {
            console.warn("[Falcon] moomodding auth failed");
            if (!this.authRetried && this.readyState === WebSocket.OPEN) {
                this.authRetried = true;
                void getGameTicket(true).then(ticket => {
                    if (ticket && this.readyState === WebSocket.OPEN) {
                        this.send(encode(["auth_ticket", [ticket]]));
                    } else {
                        this.finishAuth();
                    }
                });
            } else {
                clearGameTicket();
                this.finishAuth();
            }
            return true;
        }
        return false;
    }

    private profileMessage(ev: MessageEvent) {
        // Include batch enqueue but stop before synchronous UI dispatch, which has its own timer.
        let dispatchStart: number | undefined;
        const ui: Pick<Socket, "processPacket"> = {
            processPacket: (type, data) => {
                dispatchStart = performance.now();
                this.processPacket(type, data);
            }
        };
        const start = performance.now();
        this.onMessage(ev, ui);
        TickProfiler.record("packet decode+translate", (dispatchStart ?? performance.now()) - start);
    }

    private onMessage(ev: MessageEvent, ui: Pick<Socket, "processPacket">) {
        let parsed: any[];
        try {
            parsed = this.decoder.decode(ev.data) as any[];
        } catch (err) {
            console.error("[Falcon] Failed to decode packet:", err);
            return;
        }
        if (!Array.isArray(parsed) || typeof parsed[0] !== "string") return;

        const type: any = parsed[0];
        if (type.length !== 1 && this.handleHandshake(type)) return;

        let data: any[] | null;
        try {
            data = MooModdingTranslator.translate(type, Array.isArray(parsed[1]) ? parsed[1] : []);
        } catch (err) {
            console.error(`[Falcon] Failed to translate packet "${type}":`, err);
            return;
        }
        if (data === null) return;

        // Kick/disconnect: ["B", [reason]]. moomodding's own client runs disconnect(reason) and closes.
        // Handled before batching: PacketBatcher.stop() in onClose drops buffered packets, and the reason with them.
        if (type === PacketMap.SERVER_TO_CLIENT.DISCONNECT) {
            this.serverDisconnectReason = String(data[0] ?? "");
            console.warn(`[Falcon] Server disconnected us: '${this.serverDisconnectReason}'`);
            this.close();
            return;
        }

        if (PacketBatcher.UI_PACKETS.has(type)) {
            ui.processPacket(type, data);
            return;
        }

        if (type === PacketMap.SERVER_TO_CLIENT.UPDATE_PLAYERS) {
            PlayerUpdateEvent.lastReceive = performance.now();
        } else if (type === PacketMap.SERVER_TO_CLIENT.GATHER_ANIMATION) {
            GameEventTracker.updateTracker(data[0], type);
        }

        PacketBatcher.add(type, data);
    }

    // per packet type: log the first error and every 100th, so one broken handler can't flood the console
    private handlerErrorCounts: Record<string, number> = {};

    // every handler call passes here (direct, batched, artificial-ping delayed, UI packets)
    private dispatch<K extends keyof MOOMOO_SERVER_TO_CLIENT_MAP>(
        type: K,
        data: unknown
    ) {
        const callback = this.handlers[type];
        if (callback) {
            const typedData = data as MOOMOO_SERVER_TO_CLIENT_MAP[K];
            const t0 = TickProfiler.enabled ? performance.now() : 0;
            // a throwing handler must not stop the packet pipeline; the packet is still recorded below for replay
            try {
                callback(...typedData);
                if (TickProfiler.enabled) TickProfiler.record(`packet ${String(type)}`, performance.now() - t0);
            } catch (error) {
                const count = (this.handlerErrorCounts[type] ?? 0) + 1;
                this.handlerErrorCounts[type] = count;
                if (count === 1 || count % 100 === 0)
                    console.error(`[Falcon] packet "${String(type)}" handler threw (x${count}):`, error);
            }
        }

        SocketListener.logPacket(type, data as any[]);
    }

    on<K extends EventKey>(event: K, callback: EventCallback<K>) {
        (this.handlers as any)[event] = callback;
    }

    // Keep each argument array at its wire length as packet types alternate.
    private readonly sendBuffers: any[][] = [[], [null], [null, null], [null, null, null]];

    private populateBuffer(arg1?: any, arg2?: any, arg3?: any) {
        const len = arg3 !== undefined ? 3 : arg2 !== undefined ? 2 : arg1 !== undefined ? 1 : 0;
        const buf = this.sendBuffers[len];
        if (len > 0) buf[0] = arg1;
        if (len > 1) buf[1] = arg2;
        if (len > 2) buf[2] = arg3;
        return buf;
    }

    private sendActualMsg(type: keyof MOOMOO_CLIENT_TO_SERVER_MAP, data: any[]) {
        this.send(CustomEncoder.encode(type, data));
        PacketTracker.add();
    }

    sendMsg: SendMsgSignature = (type: any, arg1?: any, arg2?: any, arg3?: any) => {
        if (type === PacketMap.CLIENT_TO_SERVER.JOIN_GAME && this.authPending) {
            this.pendingJoinArgs = [arg1, arg2, arg3];
            return;
        }

        if (this.readyState !== WebSocket.OPEN) return;
        const data = this.populateBuffer(arg1, arg2, arg3);
        if (!this.manager.manage(type, data)) return;

        const delay = this.getDelay();
        if (!delay) {
            this.sendActualMsg(type, data);
            return;
        }

        this.scheduleSend(type, delay, arg1, arg2, arg3);
    }

    private scheduleSend(type: keyof MOOMOO_CLIENT_TO_SERVER_MAP, delay: number, arg1: any, arg2: any, arg3: any) {
        const life = this.life;

        PacketTracker.queue();

        TaskScheduler.setTimeout(() => {
            PacketTracker.dequeue();
            if (life !== this.life && type !== PacketMap.CLIENT_TO_SERVER.PING_SOCKET) return;
            if (this.readyState !== WebSocket.OPEN) return;
            this.sendActualMsg(type, this.populateBuffer(arg1, arg2, arg3));
        }, delay, PacketTracker.dequeue);
    }

}
