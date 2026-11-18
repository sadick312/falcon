// Dynamic One Tick "Any Melee Primary" (dynamicOneTick:anyMelee, off by default): any primary but the tool hammer, at
// any upgrade, one ticks with its own damage (variant included), reach and knockback from the weapon table. The
// polearm-tuned distances move by the reach difference. Off: only a diamond+ polearm / ruby+ katana, as before.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

const TURRET_GEAR = 53;
const BULL_HELMET = 7;
const POLEARM = 5;
const HAND_AXE = 1;
const MUSKET = 15;
const SPIKES = 6;

interface Scenario {
    weapon: number;
    variant: number;
    anyMelee: boolean;
    /** A spike right behind the enemy, where the hit knocks it (+35). */
    spike?: boolean;
    secondary?: number;
    settings?: Record<string, unknown>;
    enable?: string[];
    /** Runs before every tick (reload tweaks). */
    beforeTick?: (g: Game) => void;
    /** Ticks after the last approach step. */
    extraTicks?: number;
    /** Changes for the extra ticks (target change). */
    extra?: (tick: number) => Parameters<Game["update"]>[0];
}

/**
 * We walk toward a still enemy (20 units per tick) and end at the polearm's 230 units minus the reach difference,
 * then take more steps. Returns the turret gear / bull helmet picks and the weapon packets, with their ticks.
 */
async function play(s: Scenario) {
    const { default: items } = await import("@constants/items");
    game = await startGame({ enable: s.enable ?? ["dynamicOneTick"], settings: { "dynamicOneTick:anyMelee": s.anyMelee, ...s.settings } });
    const g = game;
    const range = items.weapons[s.weapon]!.range;
    const startX = 1230 - (230 - (items.weapons[POLEARM]!.range - range)) - 120;
    const me = (x: number) => ({ sid: ME, x, y: 1000, weaponIndex: g.Client.weaponIndex, weaponVariant: s.variant });
    g.spawn({ ...me(startX), weaponIndex: s.weapon });
    g.spawn({ sid: 2, x: 1230, y: 1000 });
    if (s.spike) g.addObjects([{ sid: 700, x: 1330, y: 1000, itemId: SPIKES, owner: ME }]);
    g.setLoadout(s.secondary === undefined ? [s.weapon] : [s.weapon, s.secondary], [0, 3, 6, 10]);
    g.Client.weaponIndex = s.weapon;
    let x = startX;
    for (let i = 1; i <= 6 + (s.extraTicks ?? 1); i++) {
        s.beforeTick?.(g);
        if (i <= 6) x += 20;
        g.update([me(x), ...(i > 6 ? (s.extra?.(i) ?? []) : [])]);
    }
    return {
        hats: g.sent
            .filter((p) => p.type === "c" && (p.args[1] === TURRET_GEAR || p.args[1] === BULL_HELMET))
            .map((p) => [p.tick, p.args[1]]),
        weapons: g.sent.filter((p) => p.type === "z" && p.args[1] === true).map((p) => [p.tick, p.args[0]]),
        hits: g.sent.filter((p) => p.type === "K" && p.args[0] === 1).map((p) => p.tick)
    };
}

const ONE_TICK = [
    [6, TURRET_GEAR],
    [7, BULL_HELMET]
];

/** The one tick's damage from the data alone: bull hit with the variant, the turret bullet, a spike. */
async function kills(weapon: number, variant: number, spike: boolean) {
    const { default: items } = await import("@constants/items");
    const { default: ScriptConfig } = await import("@utils/config/ScriptConfig");
    const { BULL_DAMAGE_MULT } = await import("@constants/world");
    const { TURRET_BULLET_DAMAGE } = await import("@constants/hatNumbers");
    const w = items.weapons[weapon]!;
    return w.dmg * ScriptConfig.WEAPON_VARIANTS[variant]!.val * BULL_DAMAGE_MULT + TURRET_BULLET_DAMAGE + (spike ? 35 : 0) >= 100;
}

describe("Dynamic One Tick: Any Melee Primary", () => {
    it("every primary x variant x spike: fires exactly when the table's damage kills (tool hammer never)", async () => {
        const { default: items } = await import("@constants/items");
        const { isToolHammer } = await import("@constants/weaponCaps");
        const mismatches: string[] = [];
        for (const w of items.weapons) {
            if (w.type !== 0) continue;
            for (let variant = 0; variant < 4; variant++) {
                for (const spike of [false, true]) {
                    const expected = !isToolHammer(w.id) && (await kills(w.id, variant, spike));
                    const r = await play({ weapon: w.id, variant, anyMelee: true, spike });
                    game!.done();
                    game = undefined;
                    const fired = JSON.stringify(r.hats) === JSON.stringify(ONE_TICK);
                    if (fired !== expected || (r.hats.length && !fired))
                        mismatches.push(`${w.name} v${variant} spike=${spike}: ${JSON.stringify(r.hats)}`);
                    // The bull hit goes out with that primary.
                    if (fired && !r.weapons.some(([t, id]) => t === 7 && id === w.id) && !r.hits.includes(7))
                        mismatches.push(`${w.name}: no hit`);
                }
            }
        }
        expect(mismatches).toEqual([]);
    }, 300_000);

    it("off (default): only a diamond+ polearm, as before, even with a spike", async () => {
        const { default: items } = await import("@constants/items");
        const fired: string[] = [];
        for (const w of items.weapons) {
            if (w.type !== 0) continue;
            for (let variant = 0; variant < 4; variant++) {
                const r = await play({ weapon: w.id, variant, anyMelee: false, spike: true });
                game!.done();
                game = undefined;
                if (r.hats.length) fired.push(`${w.name} v${variant}`);
            }
        }
        expect(fired).toEqual(["polearm v2", "polearm v3"]);
    }, 300_000);

    it("sequence: turret gear without a swing, then bull helmet + the primary's hit on the next tick", async () => {
        const r = await play({ weapon: HAND_AXE, variant: 0, anyMelee: true, spike: true });
        expect(r.hats).toEqual(ONE_TICK);
        expect(r.hits).not.toContain(6);
        expect(r.hits).toContain(7);
    });

    it("waits for the primary's reload (hand axe 400 ms, polearm 700 ms)", async () => {
        const { default: items } = await import("@constants/items");
        for (const weapon of [HAND_AXE, POLEARM]) {
            // Swung 2 ticks before the one tick: not reloaded yet for either weapon.
            const notReady = await play({
                weapon,
                variant: 3,
                anyMelee: true,
                spike: true,
                beforeTick: (g) => {
                    if (g.tick === 4) g.Client.player.reloads[weapon] = 0;
                }
            });
            game!.done();
            expect(222 / items.weapons[weapon]!.speed).toBeLessThan(1);
            expect(notReady.hats).toEqual([]);
        }
    });

    it("waits for the turret gear reload", async () => {
        const r = await play({
            weapon: HAND_AXE,
            variant: 0,
            anyMelee: true,
            spike: true,
            beforeTick: (g) => {
                g.Client.player.reloads[TURRET_GEAR] = 0;
            }
        });
        expect(r.hats).toEqual([]);
    });

    it("a primary that isn't a melee weapon in the slot (tool hammer) never starts it", async () => {
        const r = await play({ weapon: 0, variant: 3, anyMelee: true, spike: true });
        expect(r.hats).toEqual([]);
    });

    it("target change mid-combo: the enemy leaves after the turret tick, nothing crashes and the combo ends", async () => {
        const r = await play({
            weapon: HAND_AXE,
            variant: 0,
            anyMelee: true,
            spike: true,
            extraTicks: 4,
            extra: () => [{ sid: 2, x: 1800, y: 1000 }]
        });
        expect(r.hats[0]).toEqual([6, TURRET_GEAR]);
        // No second one tick on the far enemy.
        expect(r.hats.filter(([, hat]) => hat === TURRET_GEAR).length).toBe(1);
    });

    it("switch-back: with Always Pick Best Weapon (switch back to secondary) the musket comes back after the combo", async () => {
        const r = await play({
            weapon: HAND_AXE,
            variant: 0,
            anyMelee: true,
            spike: true,
            secondary: MUSKET,
            extraTicks: 3,
            enable: ["dynamicOneTick", "selectBestWeapon"],
            settings: { "selectBestWeapon:switchBack": "secondary" },
            extra: (tick) => (tick > 7 ? [{ sid: 2, x: 1800, y: 1000 }] : [])
        });
        expect(r.hats).toEqual(ONE_TICK);
        const after = r.weapons.filter(([t]) => (t as number) > 7).map(([, id]) => id);
        expect(after[0]).toBe(MUSKET);
    });
});
