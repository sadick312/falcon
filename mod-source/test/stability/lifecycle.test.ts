// State that must not leak or go stale: lists only the renderer cleans up, reused projectile ids, and what runs
// while we're dead.
import type { PlacementType } from "@placing/utils/Placer";
import { describe, expect, it, vi } from "vitest";

// A value import of Placer here would load it before the modules that complete its import cycle.
const NORMAL: PlacementType = 1;

describe("lists the renderer cleans up", () => {
    it("caps floating texts, dropping the oldest, so a hidden tab can't grow the map", async () => {
        const { default: TextManager } = await import("@core/logic/TextManager");
        TextManager.texts.clear();

        for (let i = 0; i < TextManager.MAX_TEXTS + 50; i++) TextManager.add(0, 0, i, 0);

        expect(TextManager.texts.size).toBeLessThanOrEqual(TextManager.MAX_TEXTS);
        // Random ids can collide, which replaces a text instead of adding one, so only check the newest survived.
        expect([...TextManager.texts.values()].some((text) => text.text === TextManager.MAX_TEXTS + 49)).toBe(true);
    });

    it("reuses the oldest placement marker once 256 are active", async () => {
        const { default: Client } = await import("@core/Client");
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        Client.markers.length = 0;

        // Nothing renders in this test, so no marker ever becomes inactive (like Render Placements being off).
        for (let i = 0; i < 1000; i++) PlacementSystem.addMarkerRaw(i, i, 0, 15, NORMAL);

        expect(Client.markers).toHaveLength(256);
        expect(Client.markers.some((marker) => marker.x === 999)).toBe(true);
    });

    it("still reuses an inactive marker before anything else", async () => {
        const { default: Client } = await import("@core/Client");
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        Client.markers.length = 0;

        PlacementSystem.addMarkerRaw(1, 1, 0, 15, NORMAL);
        PlacementSystem.addMarkerRaw(2, 2, 0, 15, NORMAL);
        Client.markers[0].active = false;
        PlacementSystem.addMarkerRaw(3, 3, 0, 15, NORMAL);

        expect(Client.markers.map((marker) => marker.x)).toEqual([3, 2]);
    });
});

describe("ProjectileManager", () => {
    it("tracks a new projectile that reuses the sid of one we still think is flying", async () => {
        const { default: ProjectileManager } = await import("@core/logic/ProjectileManager");

        ProjectileManager.add(1000, 1000, 0, 500, 1.6, 0, 1, 77);
        ProjectileManager.add(5000, 6000, Math.PI, 700, 2.5, 1, 1, 77);

        const simProj = ProjectileManager.simulationProjectiles.get(77)!;
        const proj = ProjectileManager.projectiles.get(77)!;
        expect([simProj.x, simProj.y, simProj.range, simProj.indx]).toEqual([5000, 6000, 700, 1]);
        expect([proj.x, proj.y, proj.range, proj.indx]).toEqual([5000, 6000, 700, 1]);
        expect(simProj.active && proj.active).toBe(true);
    });
});

describe("Menu.setValue", () => {
    it("warns instead of throwing for a setting that doesn't exist", async () => {
        const { default: Menu } = await import("@menu/Menu");
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        expect(() => Menu.setValue("noSuchSetting", true)).not.toThrow();
        expect(warn).toHaveBeenCalledOnce();
    });
});

describe("while we're dead", () => {
    async function spawnedPlayer() {
        const { default: Player } = await import("@entities/Player");
        const { default: Client } = await import("@core/Client");
        Client.player = new Player("me", 1);
        return Client;
    }

    it("skips the mod tick", async () => {
        const Client = await spawnedPlayer();
        const { default: ModManager } = await import("@core/ModManager");
        const { default: ObjectManager } = await import("@core/logic/ObjectManager");
        const populate = vi.spyOn(ObjectManager.pool, "populate").mockImplementation(() => {});

        Client.isAlive = false;
        ModManager.main();
        expect(populate).not.toHaveBeenCalled();
    });

    it("doesn't fake missing server ticks", async () => {
        const Client = await spawnedPlayer();
        const { default: PacketBatcher } = await import("@core/utils/PacketBatcher");
        const batcher = PacketBatcher as unknown as { armWatchdog(): void; watchdogTimer: number | null };

        vi.useFakeTimers();
        try {
            Client.isAlive = false;
            batcher.armWatchdog();
            expect(batcher.watchdogTimer).toBeNull();

            Client.isAlive = true;
            batcher.armWatchdog();
            expect(batcher.watchdogTimer).not.toBeNull();
        } finally {
            vi.clearAllTimers();
            vi.useRealTimers();
            batcher.watchdogTimer = null;
        }
    });
});

describe("attack modules", () => {
    it("forget per-life flags when we spawn", async () => {
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        AttackManager.oneTicker.tapMode = true;
        AttackManager.antiBuller.consider = true;
        AttackManager.spikeTicker.consider = true;

        AttackManager.resetModules();

        expect([AttackManager.oneTicker.tapMode, AttackManager.antiBuller.consider, AttackManager.spikeTicker.consider]).toEqual([
            false,
            false,
            false
        ]);
    });
});

describe("a module that throws during the mod tick", () => {
    it("doesn't skip later steps or the end-of-tick cleanup, and is logged only once", async () => {
        const { default: Player } = await import("@entities/Player");
        const { default: Client } = await import("@core/Client");
        const { default: ModManager } = await import("@core/ModManager");
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        const { default: GameEventTracker } = await import("@core/mod/utils/GameEventTracker");
        Client.player = new Player("me", 1);
        Client.isAlive = true;

        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const boom = vi.spyOn(AttackManager, "main").mockImplementation(() => {
            throw new Error("boom");
        });
        const combat = vi.spyOn(CombatController, "main");
        const postTick = vi.spyOn(ModManager as unknown as { postTick(): void }, "postTick");
        const allocate = vi.spyOn(PacketTracker, "allocate");
        const clean = vi.spyOn(GameEventTracker, "clean");
        try {
            ModManager.main();
            ModManager.main();

            expect(boom).toHaveBeenCalledTimes(2);
            expect(combat).toHaveBeenCalledTimes(2);
            expect(postTick).toHaveBeenCalledTimes(2);
            expect(allocate).toHaveBeenCalledTimes(2);
            expect(clean).toHaveBeenCalledTimes(2);
            const attackErrors = error.mock.calls.filter((call) => String(call[0]).includes("'AttackManager'"));
            expect(attackErrors).toHaveLength(1);
            expect(String(attackErrors[0][0])).toContain("[Falcon]");
        } finally {
            vi.restoreAllMocks();
            Client.isAlive = false;
        }
    });
});

describe("a failed prepare step or queued action", () => {
    it("skips the rest of the tick when prepare throws, but still runs the end-of-tick cleanup", async () => {
        const { default: Player } = await import("@entities/Player");
        const { default: Client } = await import("@core/Client");
        const { default: ModManager } = await import("@core/ModManager");
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: DefenseSystem } = await import("@core/mod/defense/DefenseSystem");
        const { default: PlacementSystem } = await import("@core/mod/combat/core/PlacementSystem");
        const { default: PacketTracker } = await import("@core/utils/PacketTracker");
        const { default: GameEventTracker } = await import("@core/mod/utils/GameEventTracker");
        Client.player = new Player("me", 1);
        Client.isAlive = true;

        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(ModManager as unknown as { updateStates(): void }, "updateStates").mockImplementation(() => {
            throw new Error("boom");
        });
        const attack = vi.spyOn(AttackManager, "main");
        const respond = vi.spyOn(DefenseSystem, "respond");
        const placement = vi.spyOn(PlacementSystem, "main");
        const allocate = vi.spyOn(PacketTracker, "allocate");
        const clean = vi.spyOn(GameEventTracker, "clean");
        try {
            ModManager.main();

            expect(attack).not.toHaveBeenCalled();
            expect(respond).not.toHaveBeenCalled();
            expect(placement).not.toHaveBeenCalled();
            expect(allocate).toHaveBeenCalledTimes(1);
            expect(clean).toHaveBeenCalledTimes(1);
        } finally {
            vi.restoreAllMocks();
            Client.isAlive = false;
        }
    });

    it("clears the queue when a queued action throws, so actions that ran don't run again next tick", async () => {
        const { default: Player } = await import("@entities/Player");
        const { default: Client } = await import("@core/Client");
        const { default: ModManager } = await import("@core/ModManager");
        Client.player = new Player("me", 1);
        Client.isAlive = true;

        vi.spyOn(console, "error").mockImplementation(() => {});
        const ran = vi.fn();
        const throws = vi.fn(() => {
            throw new Error("boom");
        });
        try {
            ModManager.nextTick(ran);
            ModManager.nextTick(throws);
            ModManager.main();
            ModManager.main();

            expect(ran).toHaveBeenCalledTimes(1);
            expect(throws).toHaveBeenCalledTimes(1);
        } finally {
            vi.restoreAllMocks();
            Client.isAlive = false;
        }
    });
});
