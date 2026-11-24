/**
 * Fight report: replays !plog recordings (.fpl) and lists every attack today's code picks, with the target's health
 * from the real game around it. Use it on recordings of failed insta kills to see which combo fired, when, and how much
 * health the enemy had left.
 *
 * Read it carefully: the decisions are today's code, but every health number comes from the recorded server, so the
 * game reacted to what Falcon did back then, not to these decisions. A "survived" row where the code picks an insta
 * shows a moment worth a closer look, not proof of a bug.
 *
 * Run: npm run fight:report
 *   FIGHT_LOGS   folder or single .fpl (default mod-source/bench/fight-logs; falls back to bench/recordings)
 *   FIGHT_ALL=1  list every attack step, not only kill attempts
 */
import fs from "fs";
import path from "path";
import { describe, it } from "vitest";
import { benchDir, readRecording, recordingsDir, replay, type ModApi } from "./replay";

/** Attack reasons that try to kill (HatSystem.STRIKE_KILL_REASONS plus One Tick, musket and knockback combos). */
const KILL_REASONS = new Set(["autoInstaKill", "ATOS", "pushInstaKill", "appleInsta", "oneTick", "musketInsta", "turretKB", "barbKB"]);
/** Ticks after the attack in which the target's health is watched. */
const WATCH_TICKS = 3;

export interface Attempt {
    tick: number;
    reason: string;
    targetSid: number | null;
    targetName: string | null;
    distance: number | null;
    hpBefore: number | null;
    /** Lowest health seen in the next WATCH_TICKS ticks. */
    hpLowest: number | null;
    outcome: "killed" | "survived" | "no target";
}

type Player = { sid: number; name?: string; health: number; real_position: { x: number; y: number } };

function nearestEnemy(mod: ModApi): Player | null {
    const me = mod.Client.player as unknown as Player | undefined;
    if (!me) return null;
    const all = (mod.PlayerManager.players.visible as unknown as { all: Player[] }).all;
    let best: Player | null = null;
    let bestD = Infinity;
    for (const p of all) {
        if (p.sid === me.sid || mod.Client.isFriendly(p.sid)) continue;
        const d = Math.hypot(p.real_position.x - me.real_position.x, p.real_position.y - me.real_position.y);
        if (d < bestD) {
            bestD = d;
            best = p;
        }
    }
    return best;
}

export async function fightReport(file: string, all = false) {
    const attempts: Attempt[] = [];
    const watching: { attempt: Attempt; until: number }[] = [];
    let lastReasonTick = -1;

    const result = await replay(readRecording(file), {
        onTick: (tick: number, mod: ModApi) => {
            for (let i = watching.length - 1; i >= 0; i--) {
                const w = watching[i]!;
                const target =
                    w.attempt.targetSid === null ? null : (mod.PlayerManager.get(w.attempt.targetSid) as unknown as Player | null);
                const hp = target ? target.health : 0; // gone from the list: died (or left)
                if (w.attempt.hpLowest === null || hp < w.attempt.hpLowest) w.attempt.hpLowest = hp;
                if (tick >= w.until) {
                    w.attempt.outcome = (w.attempt.hpLowest ?? 1) <= 0 ? "killed" : "survived";
                    watching.splice(i, 1);
                }
            }

            const action = mod.AttackManager.currentAttackAction;
            const reason = action?.reason;
            if (!reason || (!all && !KILL_REASONS.has(reason))) return;
            if (lastReasonTick === tick - 1 && attempts.at(-1)?.reason === reason) {
                lastReasonTick = tick; // second step of the same combo
                return;
            }
            lastReasonTick = tick;

            const me = mod.Client.player as unknown as Player | undefined;
            const target = nearestEnemy(mod);
            const attempt: Attempt = {
                tick,
                reason,
                targetSid: target?.sid ?? null,
                targetName: target?.name ?? null,
                distance:
                    target && me
                        ? Math.round(Math.hypot(target.real_position.x - me.real_position.x, target.real_position.y - me.real_position.y))
                        : null,
                hpBefore: target?.health ?? null,
                hpLowest: null,
                outcome: target ? "survived" : "no target"
            };
            attempts.push(attempt);
            if (target) watching.push({ attempt, until: tick + WATCH_TICKS });
        }
    });

    const kills = attempts.filter((a) => a.outcome === "killed").length;
    const survived = attempts.filter((a) => a.outcome === "survived").length;
    return { ticks: result.ticks, attempts: attempts.length, kills, survived, errors: result.errors, list: attempts };
}

function pickSource() {
    if (process.env.FIGHT_LOGS) return process.env.FIGHT_LOGS;
    const logs = path.join(benchDir, "fight-logs");
    const hasLogs = fs.existsSync(logs) && fs.readdirSync(logs).some((f) => f.endsWith(".fpl"));
    return hasLogs ? logs : recordingsDir;
}

const source = pickSource();
const files = fs.statSync(source).isDirectory()
    ? fs
          .readdirSync(source)
          .filter((f) => f.endsWith(".fpl"))
          .sort()
          .map((f) => path.join(source, f))
    : [source];

describe("fight report", () => {
    for (const file of files) {
        it(
            path.basename(file),
            async () => {
                const r = await fightReport(file, process.env.FIGHT_ALL === "1");
                // replay() silences console.log, so write straight to stdout.
                const lines = r.list.map(
                    (a) =>
                        `  tick ${a.tick}  ${a.reason.padEnd(14)} target ${a.targetName ?? "-"} {${a.targetSid ?? "-"}} ` +
                        `dist ${a.distance ?? "-"}  hp ${a.hpBefore ?? "-"} -> ${a.hpLowest ?? "-"}  ${a.outcome}`
                );
                process.stdout.write(
                    `[fight report] ${path.basename(file)}: ${r.ticks} ticks, ${r.attempts} attempts, ${r.kills} killed, ` +
                        `${r.survived} survived${r.errors.length ? `, ${r.errors.length} errors` : ""}\n${lines.join("\n")}\n`
                );
            },
            120_000
        );
    }
});
