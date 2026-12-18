import Client from "@core/Client";
import { ModBrainState } from "@core/ModManager";
import Socket from "@core/socket/Socket";
import { decode } from "@msgpack/msgpack";
import RendererSystem from "@rendering/RendererSystem";
import { PacketLog } from "@root/utils/socket/PacketLogging";
import PacketMap, { MOOMOO_SERVER_TO_CLIENT_MAP } from "@root/utils/socket/PacketMap";
import { packetReplayerOptionsPage } from "@ui/Loader";
import getElem from "@utils/dom/getElem";

export const packetReplayerUI = getElem("packet-replayer-ui");
const brainStateDump = getElem("brain-state-dumper");
const durationSlider = getElem<"input">("duration-slider");

const durationNow = getElem("duration-now");
const durationTotal = getElem("duration-total");
const durationSliderPadding = getElem("duration-slider-padding");
export const pauseIcon = getElem("paused-icon");
const replaySpeed = getElem("replay-speed");

pauseIcon.onclick = () => {
    PacketReplayer.isPaused = !PacketReplayer.isPaused;

    const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
    if (pauseMaterialIcon)
        pauseMaterialIcon.innerHTML = PacketReplayer.isPaused ? "play_arrow" : "pause";

    pauseIcon.blur();
};

let displayedSecond = -1;

function setDurationNow(now: number) {
    const second = Math.ceil(now / 1e3);
    if (second !== displayedSecond) {
        displayedSecond = second;
        durationNow.textContent = `00:${second < 10 ? "0" : ""}${second}`;
    }
    durationSlider.value = String(now);
}

durationSlider.onfocus = () => {
    PacketReplayer.isPaused = true;

    const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
    if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";
};

durationSlider.oninput = (ev) => {
    if (!ev.isTrusted) return;
    const delta = parseInt(durationSlider.value);

    setDurationNow(delta);
    durationSliderPadding.style.width = `${PacketReplayer.totalDuration ? delta / PacketReplayer.totalDuration * 100 : 0}%`;
};

replaySpeed.onclick = (ev) => {
    if (!ev.isTrusted) return;

    PacketReplayer.isPaused = true;
    PacketReplayer.currentSpeedIndex = (PacketReplayer.currentSpeedIndex + 1) % PacketReplayer.speeds.length;
    replaySpeed.innerText = `x${PacketReplayer.speeds[PacketReplayer.currentSpeedIndex]}`;

    const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
    if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";
    replaySpeed.blur();
};

durationSlider.onchange = (ev) => {
    if (!ev.isTrusted) return;
    const delta = parseInt(durationSlider.value);

    setDurationNow(delta);
    PacketReplayer.isPaused = false;

    const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
    if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "pause";
    durationSliderPadding.style.width = `${PacketReplayer.totalDuration ? delta / PacketReplayer.totalDuration * 100 : 0}%`;
    durationSlider.blur();

    if (delta < PacketReplayer.currentDelta) {
        void Client.connect();

        PacketReplayer.currentDelta = 0;
        PacketReplayer.currentIndex = 0;
        PacketReplayer.slowTime = delta;
        return;
    }

    PacketReplayer.currentDelta = delta;
    PacketReplayer.quickTime = true;
};

document.addEventListener("keyup", (ev) => {
    if (Client.mode === "replay" && (ev.code === "ArrowLeft" || ev.code === "ArrowRight")) {
        PacketReplayer.isPaused = false;

        if (ev.code === "ArrowRight") {
            PacketReplayer.runForOneTick = true;
        } else {
            void Client.connect();
            const fps = RendererSystem.fps > 0 ? RendererSystem.fps : 60;
            PacketReplayer.slowTime = Math.max(0, PacketReplayer.currentDelta - (1e3 / fps));
            PacketReplayer.runForOneTick = true;
            PacketReplayer.currentDelta = 0;
            PacketReplayer.currentIndex = 0;
        }
    }
});

export default class PacketReplayer {
    private static readonly MAX_DURATION = 15e3;

    static allData: PacketLog[] = [];
    static currentIndex = 0;
    static currentDelta = 0;

    static currentSpeedIndex = 3;
    static speeds = [.125, .25, .5, 1];

    static totalDuration = 0;
    static runForOneTick = false;

    static isPaused = false;
    static quickTime = false;
    static slowTime = 0;

    private static decompileBinaryFormat(bytes: ArrayBuffer) {
        let offset = 0;
        const logs: PacketLog[] = [];
        const viewer = new DataView(bytes);

        while (offset < bytes.byteLength) {
            if (offset + 8 > bytes.byteLength) break;
            const timestamp = viewer.getFloat64(offset, true);
            if (!Number.isFinite(timestamp) || timestamp < 0) break;
            offset += 8;

            if (offset + 4 > bytes.byteLength) break;
            const packetLength = viewer.getInt32(offset, true);
            offset += 4;

            if (packetLength < 0 || offset + packetLength > bytes.byteLength) break;
            const packetRawBytes = new Uint8Array(bytes, offset, packetLength);
            offset += packetLength;

            let packetData: any = null;
            try {
                const decoded = decode(packetRawBytes) as [string, any];
                if (!Array.isArray(decoded) || typeof decoded[0] !== "string" || !Array.isArray(decoded[1])) break;
                packetData = {
                    type: decoded[0],
                    data: decoded[1]
                };
            } catch {
                break;
            }

            if (offset + 4 > bytes.byteLength) break;
            const brainLength = viewer.getInt32(offset, true);
            offset += 4;

            let brainState: any = null;
            if (brainLength > 0) {
                if (offset + brainLength > bytes.byteLength) break;

                const brainRawBytes = new Uint8Array(bytes, offset, brainLength);
                try {
                    brainState = decode(brainRawBytes);
                } catch {
                    brainState = null;
                }
                offset += brainLength;
            } else if (brainLength < 0) {
                break;
            }

            logs.push({
                timestamp,
                packetData,
                brainState
            } as unknown as PacketLog);
        }
        return logs;
    }

    private static readonly IGNORE_PACKETS = new Set<string>([
        PacketMap.SERVER_TO_CLIENT.SHOW_TEXT,
        PacketMap.SERVER_TO_CLIENT.WIGGLE_GAME_OBJECT,
        PacketMap.SERVER_TO_CLIENT.SHOOT_TURRET,
        PacketMap.SERVER_TO_CLIENT.RECEIVE_CHAT,
        PacketMap.CUSTOM_PACKETS.SERVER_TO_CLIENT.ADD_PLACEMENT_MARKER,
        PacketMap.SERVER_TO_CLIENT.ADD_PROJECTILE,
        PacketMap.SERVER_TO_CLIENT.REMOVE_PROJECTILE
    ]);

    private static defaultVisualState: Readonly<ModBrainState> = {
        synthetic: false,
        preplaceDrops: 0,
        tick: -1000,
        damages: [676767],
        preHitChances: -1,
        modBrainRuntime: -1,
        sources: ["value is not defined"],
        healingResponse: "value not defined",
        activityList: ["value is undefined"],
        healingInternal: { currentHealth: -100, expectedDamage: -100, healthAfterDamage: -676767, willDieIfDoNothing: true, alreadyForcedHat: false, empDamage: 6967, healthAfterSoldier: Infinity },
        canPlaceOnMe: false,
        pingTime: -100,
        shameCount: 67,
        breakerInternal: {
            replaceSpike: false, replaceTrap: false, trapBreakFaster: false, isConsidering: false,
            targetSid: -1, targetHp: 0, decision: "none", reason: "", weapon: -1, tankRisk: 0, tankSafe: true, estBreakTicks: -1, planRuns: 0
        },
        packets: 1000000,
        healingUsed: 10000,
        totalDamage: 10000,
        trapHitState: -1,
        hatUsed: -1,
        accUsed: -1,
        effectiveBatchWindow: -.5,
        realBatchWindow: -.5,
        preHitStates: [],
        randomHitStates: [],
        latePreHitStates: [],
        trapData: { x: -1, y: -1 },
        isTrapped: false,
        wasTrapped: false,
        spikeTickPot: { amount: 0, resetTicks: -1, resolveOccurances: 0, hasOccuredBefore: false, currentMax: 0, max: 0, reset: false, lastOccured: 0 },
        modVersion: "unknown"
    };

    static update(dt: number) {
        try {
            if (Client.socket instanceof Socket) return;
            if (this.isPaused) return;
            if (!Number.isFinite(dt) || dt < 0) return;

            this.currentDelta += dt;
            if (this.currentDelta >= this.totalDuration) {
                const pauseMaterialIcon = pauseIcon.querySelector(".material-symbols-outlined");
                if (pauseMaterialIcon) pauseMaterialIcon.innerHTML = "play_arrow";

                this.currentDelta = this.totalDuration;
                this.isPaused = true;
            }

            setDurationNow(this.currentDelta);
            const pct = this.totalDuration > 0 ? (this.currentDelta / this.totalDuration) * 100 : 0;
            durationSliderPadding.style.width = `${pct}%`;

            let latestBrain: PacketLog["brainState"];
            for (let i = this.currentIndex; i < this.allData.length; i++) {
                const logData = this.allData[i];
                if (logData.timestamp > this.currentDelta) break;

                this.currentIndex = i + 1;

                const packet = logData.packetData;
                if (!packet || !Array.isArray(packet.data)) continue;
                if ((this.quickTime || this.slowTime) && this.IGNORE_PACKETS.has(packet.type)) continue;

                const type = packet.type as keyof MOOMOO_SERVER_TO_CLIENT_MAP;
                const callback = Client.socket.handlers[type];
                if (typeof callback !== "function") continue;

                const data = packet.data as never[];
                try {
                    callback(...data);
                } catch (error) {
                    console.warn(`[Falcon] Replay packet "${String(type)}" failed`, error);
                    continue;
                }

                if (logData.brainState) latestBrain = logData.brainState;
            }

            if (latestBrain) {
                const raw = latestBrain as Partial<ModBrainState>;
                const state = { ...this.defaultVisualState, ...raw };

                brainStateDump.style.whiteSpace = "pre-line";
                brainStateDump.textContent =
                    `activityList: [${state.activityList.join(",")}]\n` +
                    `canPlaceOnMe: ${state.canPlaceOnMe}\n` +
                    `damages: [${state.damages.join(",")}]\n` +
                    `packets: ${state.packets}\n` +
                    `healingResponse: ${state.healingResponse}\n` +
                    `healingUsed: ${state.healingUsed}\n` +
                    `sources: [${state.sources.join(",")}]\n` +
                    `tick: ${state.tick}\n` +
                    `storeData: { hat: ${state.hatUsed}, acc: ${state.accUsed} }\n` +
                    `trapHitState: ${state.trapHitState}\n` +
                    `preHitChances: ${state.preHitChances}\n` +
                    `preHitStates: ${JSON.stringify(state.preHitStates)}\n` +
                    `randomHitStates: ${JSON.stringify(state.randomHitStates)}\n` +
                    `latePreHitStates: ${JSON.stringify(state.latePreHitStates)}\n` +
                    `effectiveBatchWindow: ${state.effectiveBatchWindow}\n` +
                    `realBatchWindow: ${state.realBatchWindow}\n` +
                    `health: ${state.healingInternal.currentHealth}\n` +
                    `totalDamage: ${state.totalDamage.toFixed(2)}\n` +
                    `breakerInternal: { ${!state.breakerInternal.isConsidering ? `` : `rSpike: ${state.breakerInternal.replaceSpike}, rTrap: ${state.breakerInternal.replaceTrap}, tBreakFaster: ${state.breakerInternal.trapBreakFaster}`} }\n` +
                    // Older logs have no planner fields.
                    (state.breakerInternal.decision === undefined || state.breakerInternal.decision === "none" ? `` :
                        `breaker: { sid: ${state.breakerInternal.targetSid}, hp: ${state.breakerInternal.targetHp?.toFixed(1)}, ${state.breakerInternal.decision}` +
                        `${state.breakerInternal.reason ? `/${state.breakerInternal.reason}` : ``}, wpn: ${state.breakerInternal.weapon}, ` +
                        `tankRisk: ${state.breakerInternal.tankRisk?.toFixed(1)}${state.breakerInternal.tankSafe ? `` : ` UNSAFE`}, ` +
                        `est: ${state.breakerInternal.estBreakTicks}, runs: ${state.breakerInternal.planRuns} }\n`) +
                    `healingInternal: { pDmg: ${state.healingInternal.expectedDamage}, hpADmg: ${state.healingInternal.healthAfterDamage}, fHat: ${state.healingInternal.alreadyForcedHat}, empDmg: ${state.healingInternal.empDamage}, hpAS: ${state.healingInternal.healthAfterSoldier}, willDie: ${state.healingInternal.willDieIfDoNothing} }\n` +
                    `spikeTickPot: { amt: ${state.spikeTickPot.amount}, max: ${state.spikeTickPot.currentMax}, res: ${state.spikeTickPot.resolveOccurances}, occured: ${state.spikeTickPot.hasOccuredBefore}, reTicks: ${state.spikeTickPot.resetTicks} }\n` +
                    `trapState: { is: ${state.isTrapped}, was: ${state.wasTrapped} }\n` +
                    `trap: { x: ${state.trapData.x}, y: ${state.trapData.y} }\n` +
                    `pingTime: ${state.pingTime.toFixed(3)}\n` +
                    `synthetic: ${state.synthetic ?? false}, preplace drops: ${state.preplaceDrops ?? 0}\n` +
                    `modRunTime: ${state.modBrainRuntime}\n` +
                    `modVersion: ${state.modVersion}`;
            }
        } finally {
            this.quickTime = false;
        }
    }

    static start(bytes: ArrayBuffer) {
        const logs = this.decompileBinaryFormat(bytes);
        if (!logs.length) return false;
        this.allData = logs;
        Client.mode = "replay";
        this.runForOneTick = false;

        const firstTimed = this.allData.find(e => e.timestamp > 0);
        const startTimestamp = firstTimed ? firstTimed.timestamp : 0;
        const endTimestamp = this.allData[this.allData.length - 1].timestamp;
        const replayStart = Math.max(startTimestamp, endTimestamp - this.MAX_DURATION);

        this.currentIndex = 0;
        this.currentDelta = 0;
        this.slowTime = 0;
        this.quickTime = replayStart > startTimestamp;
        this.isPaused = false;

        for (let i = 0; i < this.allData.length; i++) {
            const current = this.allData[i];
            current.timestamp = current.timestamp === 0 ? 0 : current.timestamp - replayStart;
        }

        this.totalDuration = Math.min(this.MAX_DURATION, Math.max(0, this.allData[this.allData.length - 1].timestamp));
        durationSlider.max = this.totalDuration.toString();

        const parsed = Math.ceil(this.totalDuration / 1e3);
        durationTotal.innerText = `00:${parsed < 10 ? "0" : ""}${parsed}`;

        packetReplayerOptionsPage.style.display = "none";
        void Client.connect();
        return true;
    }
}