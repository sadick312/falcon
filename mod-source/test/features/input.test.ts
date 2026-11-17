// Feature #64, Input (Hook): WASD / arrow keys set our movement direction, number keys select a weapon or item, chat
// opens with Enter (history with the arrow keys, Tab completes commands; normal chat is capped at 30 characters), Z
// toggles Auto Mill, T One Tick's tap mode, R auto insta, E auto gather; the mouse wheel zooms.
import { afterEach, describe, expect, it } from "vitest";
import { type Game, ME, startGame } from "../helpers/game";

let game: Game | undefined;
afterEach(() => game?.done());

function key(type: "keydown" | "keyup", code: string, keyCode: number, repeat = false) {
    const event = new KeyboardEvent(type, { code, key: code, repeat });
    Object.defineProperty(event, "keyCode", { value: keyCode });
    document.dispatchEvent(event);
}

async function setUp() {
    game = await startGame();
    game.spawn({ sid: ME, x: 1000, y: 1000, weaponIndex: 5 });
    game.setLoadout([5, 10], [0, 3, 6, 10, 15]);
    await import("@ui/Hook");
}

describe("Input", () => {
    it("moves with WASD and stops when the keys are released", async () => {
        await setUp();
        key("keydown", "KeyD", 68);
        expect(game!.Client.lastMoveDir).toBe(0);
        key("keydown", "KeyS", 83);
        expect(game!.Client.lastMoveDir).toBeCloseTo(Math.PI / 4, 2);
        key("keyup", "KeyD", 68);
        key("keyup", "KeyS", 83);
        expect(game!.Client.lastMoveDir).toBeNull();
    });

    it("stops moving when the window loses focus", async () => {
        // The keyup never arrives after alt-tabbing out; the direction used to stay, so we kept walking.
        await setUp();
        key("keydown", "KeyW", 87);
        expect(game!.Client.lastMoveDir).not.toBeNull();
        window.dispatchEvent(new Event("blur"));
        expect(game!.Client.lastMoveDir).toBeNull();
    });

    it("still stops moving on blur after the page replaces window.onblur", async () => {
        await setUp();
        window.onblur = null;
        key("keydown", "KeyW", 87);
        window.dispatchEvent(new Event("blur"));
        expect(game!.Client.lastMoveDir).toBeNull();
    });

    it("R toggles auto insta by default; rebound to Y (Keybinds tab), only Y does", async () => {
        await setUp();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { default: Menu } = await import("@menu/Menu");
        const start = AttackManager.autoInstaToggle;
        key("keydown", "KeyR", 82);
        key("keyup", "KeyR", 82);
        expect(AttackManager.autoInstaToggle).toBe(!start);

        Menu.itemMap["keybind:autoInsta"]!.status = "KeyY";
        try {
            key("keydown", "KeyR", 82);
            key("keyup", "KeyR", 82);
            expect(AttackManager.autoInstaToggle).toBe(!start);
            key("keydown", "KeyY", 89);
            key("keyup", "KeyY", 89);
            expect(AttackManager.autoInstaToggle).toBe(start);
        } finally {
            Menu.itemMap["keybind:autoInsta"]!.status = "KeyR";
        }
    });

    it("one-press actions ignore key auto-repeat, but the held key still counts as down", async () => {
        await setUp();
        const { default: AttackManager } = await import("@core/mod/combat/core/AttackManager");
        const { Input } = await import("@ui/Input");
        const start = AttackManager.autoInstaToggle;
        key("keydown", "KeyR", 82);
        key("keydown", "KeyR", 82, true);
        expect(AttackManager.autoInstaToggle).toBe(!start);
        expect(Input.keys["KeyR"]).toBe(true);
        key("keyup", "KeyR", 82);
        expect(Input.keys["KeyR"]).toBe(false);

        const before = game!.sent.length;
        key("keydown", "Digit2", 50);
        key("keydown", "Digit2", 50, true);
        key("keyup", "Digit2", 50);
        expect(game!.sent.slice(before).filter(p => p.type === "z")).toHaveLength(1);
    });

    it("moving still follows a held key's auto-repeat", async () => {
        await setUp();
        key("keydown", "KeyD", 68, true);
        expect(game!.Client.lastMoveDir).toBe(0);
        key("keyup", "KeyD", 68);
    });

    it("selects the weapon on a number key", async () => {
        await setUp();
        const before = game!.sent.length;
        key("keydown", "Digit2", 50);
        expect(game!.sent.slice(before).filter(p => p.type === "z").map(p => p.args)).toEqual([[10, true]]);
    });
});

describe("Toggle Attacking and Override keybinds", () => {
    const mouse = (type: "mousedown" | "mouseup", button: number) =>
        document.getElementById("game-canvas")!.dispatchEvent(new MouseEvent(type, { button, bubbles: true }));

    it("defaults: left click release toggles Tank attacking, Left Shift (only) is Override", async () => {
        await setUp();
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        const { default: Keybinds } = await import("@menu/Keybinds");
        expect(Keybinds.get("tankSpam")).toBe("Mouse0");
        expect(Keybinds.get("override")).toBe("ShiftLeft");

        const start = CombatController.tankSpam;
        mouse("mousedown", 0);
        expect(Keybinds.isDown("tankSpam")).toBe(true);
        mouse("mouseup", 0);
        expect(Keybinds.isDown("tankSpam")).toBe(false);
        expect(CombatController.tankSpam).toBe(!start);
        mouse("mouseup", 2);
        expect(CombatController.tankSpam).toBe(!start);
        CombatController.tankSpam = start;

        key("keydown", "ShiftRight", 16);
        expect(Keybinds.isDown("override")).toBe(false);
        key("keyup", "ShiftRight", 16);
        key("keydown", "ShiftLeft", 16);
        expect(Keybinds.isDown("override")).toBe(true);
        key("keyup", "ShiftLeft", 16);
        expect(Keybinds.isDown("override")).toBe(false);
    });

    it("rebound: Override to X, Toggle Attacking to right click", async () => {
        await setUp();
        const { default: CombatController } = await import("@core/mod/combat/core/CombatController");
        const { default: Keybinds } = await import("@menu/Keybinds");
        const { default: Menu } = await import("@menu/Menu");
        Menu.itemMap["keybind:override"]!.status = "KeyX";
        Menu.itemMap["keybind:tankSpam"]!.status = "Mouse2";
        try {
            key("keydown", "ShiftLeft", 16);
            expect(Keybinds.isDown("override")).toBe(false);
            key("keyup", "ShiftLeft", 16);
            key("keydown", "KeyX", 88);
            expect(Keybinds.isDown("override")).toBe(true);
            key("keyup", "KeyX", 88);

            const start = CombatController.tankSpam;
            mouse("mousedown", 0);
            mouse("mouseup", 0);
            expect(CombatController.tankSpam).toBe(start);
            mouse("mousedown", 2);
            mouse("mouseup", 2);
            expect(CombatController.tankSpam).toBe(!start);
            CombatController.tankSpam = start;
        } finally {
            Menu.itemMap["keybind:override"]!.status = "ShiftLeft";
            Menu.itemMap["keybind:tankSpam"]!.status = "Mouse0";
        }
    });
});
