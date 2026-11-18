import Actions from "@core/actions/Actions";
import Client from "@core/Client";
import AttackManager from "@core/mod/combat/core/AttackManager";
import CombatController from "@core/mod/combat/core/CombatController";
import MusketInstakiller from "@core/mod/combat/modules/MusketInstakiller";
import { tickState } from "@core/TickState";

/**
 * `window.__falconDebug`, in development builds only (`npm run mod:build:dev` or `npm run mod:watch`): read-only weapon
 * diagnostics for the console. The caller guards installFalconDebug with `__DEV__`, which production builds define as
 * false, so esbuild drops the call and this module. Keep the top level free of side effects so that stays true.
 */
export function installFalconDebug() {
    const api = {
        /** The weapon we last selected (Client.weaponIndex). */
        get weapon() {
            return Client.weaponIndex;
        },
        /** The weapon the server says we hold. */
        get serverWeapon() {
            return Client.player?.weaponIndex ?? null;
        },
        /** The weapon the current attack action wants, null without one. */
        get actionWeapon() {
            return AttackManager.currentAttackAction?.wpnId ?? null;
        },
        get lastSwitchReason() {
            return CombatController.switchStats.lastReason;
        },
        get lastSwitchTick() {
            return CombatController.switchStats.lastTick;
        },
        get manualOverride() {
            return { ...CombatController.manualOverride };
        },
        get loopSuppressed() {
            return CombatController.switchStats.loopSuppressed;
        },
        /** Attack actions stopped before they ran (manual override, hat switch not allowed, failed one tick). */
        get droppedActions() {
            return CombatController.switchStats.droppedActions;
        },
        /** Switches blocked because a higher-priority one already went out this tick. */
        get blockedSwitches() {
            return CombatController.switchStats.blockedSwitches;
        },
        get lastBlockedReason() {
            return CombatController.switchStats.lastBlockedReason;
        },
        /** Higher-priority switches sent after a lower one in the same tick. */
        get priorityInversions() {
            return CombatController.switchStats.priorityInversions;
        },
        /** Weapon packets not sent: the same weapon already went out this tick with no item select since. */
        get duplicatesSuppressed() {
            return CombatController.switchStats.duplicatesSuppressed;
        },
        /** The Actions gateway counters (sent, blocked, deduplicated, inversions, lastBlocked). */
        get actions() {
            return structuredClone(Actions.stats);
        },
        /** Why actions did not happen ("musketInsta: enemy would survive"), newest first, with the tick last seen. */
        get recentSkips() {
            return Actions.recentSkips();
        },
        /** The last gameplay packets with owner, priority and reason, newest first. */
        get recentActions() {
            return Actions.recent();
        },
        /** Whether the current loadout can run Musket Insta with today's sub-toggles (null before spawning). */
        get musketInstaPair() {
            const weapons = Client.player?.weapons;
            if (!weapons) return null;
            const [primary = -1, secondary = -1] = weapons;
            return {
                primary,
                secondary,
                primaryAllowed: MusketInstakiller.meleeAllowed(primary),
                secondaryAllowed: MusketInstakiller.secondaryAllowed(secondary)
            };
        },
        /** The mod's last tick decision time in ms (ModManager), null before the first one. */
        get lastTickMs() {
            const ms = tickState.brainState.modBrainRuntime;
            return ms >= 0 ? ms : null;
        },
        /** Test only: draws our hat locally (nothing is sent; the next server update overwrites it). */
        setSkin(id: number) {
            if (Client.player) Client.player.skinIndex = id;
        },
        /** Test only: draws our accessory locally (nothing is sent; the next server update overwrites it). */
        setTail(id: number) {
            if (Client.player) Client.player.tailIndex = id;
        }
    };
    Object.defineProperty(window, "__falconDebug", { value: Object.freeze(api), configurable: true });
}
