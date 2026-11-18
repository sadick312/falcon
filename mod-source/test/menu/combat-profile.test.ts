// Combat Profile dropdown: a shortcut that sets a fixed list of existing settings, only when picked in the menu.
import Menu, { menuContent } from "@menu/Menu";
import { COMBAT_PROFILES } from "@menu/combatProfiles";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const MANAGED = Object.keys(COMBAT_PROFILES.classic);
let shipped: Record<string, unknown>;

/** Picks a profile the way a user does: through the drawn select in the combat tab. */
function pick(profile: string) {
    Menu.renderItems(menuContent.combat);
    const select = Menu.contentElement.querySelector<HTMLSelectElement>('select[aria-label="Combat Profile"]')!;
    select.value = profile;
    select.dispatchEvent(new Event("change"));
}

function others() {
    return Object.fromEntries(Object.entries(Menu.collectSettings()).filter(([id]) => !MANAGED.includes(id) && id !== "combatProfile"));
}

beforeAll(async () => {
    await Menu.init();
    shipped = Menu.collectSettings();
});

beforeEach(async () => {
    await Menu.applySettings(shipped);
});

describe("combat profile", () => {
    it("defaults to classic, whose values are the shipped defaults", () => {
        expect(shipped.combatProfile).toBe("classic");
        for (const id of MANAGED) expect(shipped[id], id).toBe(COMBAT_PROFILES.classic[id]);
    });

    it("sets exactly the table for balanced and aggressive, and touches nothing else", () => {
        const before = others();
        expect(COMBAT_PROFILES.balanced).toEqual({
            "musketInsta:anyRanged": true,
            "musketInsta:anyMelee": false,
            "selectBestWeapon:switchBack": "last",
            empAwareInstas: true,
            instaUsesEnemyHealth: false,
            syncHitsUseHealth: false
        });
        expect(COMBAT_PROFILES.aggressive).toEqual({
            "musketInsta:anyRanged": true,
            "musketInsta:anyMelee": true,
            "selectBestWeapon:switchBack": "last",
            empAwareInstas: true,
            instaUsesEnemyHealth: true,
            syncHitsUseHealth: true
        });
        for (const profile of ["balanced", "aggressive"] as const) {
            pick(profile);
            expect(Menu.getValue("combatProfile")).toBe(profile);
            for (const id of MANAGED) expect(Menu.getValue(id), `${profile} ${id}`).toBe(COMBAT_PROFILES[profile][id]);
            expect(others()).toEqual(before);
        }
    });

    it("classic restores the shipped defaults", () => {
        pick("aggressive");
        pick("classic");
        for (const id of MANAGED) expect(Menu.getValue(id), id).toBe(shipped[id]);
    });

    it("keeps a manual change after a profile; the dropdown keeps the profile picked last", () => {
        pick("aggressive");
        Menu.setValue("syncHitsUseHealth", false);
        expect(Menu.getValue("syncHitsUseHealth")).toBe(false);
        expect(Menu.getValue("combatProfile")).toBe("aggressive");
        Menu.renderItems(menuContent.combat);
        expect(Menu.contentElement.querySelector<HTMLSelectElement>('select[aria-label="Combat Profile"]')!.value).toBe("aggressive");
    });

    it("loading settings never re-applies a profile over individual values", async () => {
        await Menu.applySettings({ combatProfile: "aggressive", "musketInsta:anyMelee": false, empAwareInstas: false });
        expect(Menu.getValue("combatProfile")).toBe("aggressive");
        expect(Menu.getValue("musketInsta:anyMelee")).toBe(false);
        expect(Menu.getValue("empAwareInstas")).toBe(false);
        expect(Menu.getValue("syncHitsUseHealth")).toBe(false);
    });

    it("an old save without combatProfile loads as classic and keeps its own values", async () => {
        await Menu.applySettings({ combatProfile: "balanced" });
        await Menu.applySettings({ "musketInsta:anyMelee": true });
        expect(Menu.getValue("musketInsta:anyMelee")).toBe(true);
        expect(Menu.getValue("combatProfile")).toBe("balanced"); // untouched by a load without the key
        await Menu.applySettings(shipped);
        await Menu.applySettings({ "musketInsta:anyMelee": true, empAwareInstas: true });
        expect(Menu.getValue("combatProfile")).toBe("classic");
        expect(Menu.getValue("musketInsta:anyMelee")).toBe(true);
        expect(Menu.getValue("empAwareInstas")).toBe(true);
    });

    it("survives a config export/import round trip", async () => {
        pick("balanced");
        const exported = JSON.parse(JSON.stringify(Menu.collectSettings()));
        expect(exported.combatProfile).toBe("balanced");
        await Menu.applySettings(shipped);
        await Menu.applySettings(exported);
        expect(Menu.getValue("combatProfile")).toBe("balanced");
        for (const id of MANAGED) expect(Menu.getValue(id), id).toBe(COMBAT_PROFILES.balanced[id]);
    });
});
