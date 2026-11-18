// visibleIf: the Manual Override Seconds slider shows only while Resume is "After N seconds".
import Menu, { menuContent } from "@menu/Menu";
import type { IMenuItem } from "@menu/Menu";
import { beforeAll, describe, expect, it } from "vitest";

const RESUME = "manualOverride:resume";
const SECONDS = "manualOverride:seconds";

const group = () => (menuContent.defense as IMenuItem[]).find((i) => i.settings?.some((s) => s.id === RESUME))!;
const secondsShown = () => {
    Menu.renderItems(group().settings!);
    return Menu.contentElement.textContent!.includes(Menu.itemMap[SECONDS]!.label);
};
const pick = (value: string) => {
    const select = [...Menu.contentElement.querySelectorAll("select")].find(
        (s) => s.getAttribute("aria-label") === Menu.itemMap[RESUME]!.label
    )!;
    select.value = value;
    select.dispatchEvent(new Event("change"));
};

beforeAll(async () => {
    await Menu.init();
});

describe("visibleIf errors", () => {
    it("treats a throwing visibleIf as visible and still draws the rest", () => {
        const item = Menu.itemMap[SECONDS]!;
        const orig = item.visibleIf;
        item.visibleIf = () => {
            throw new Error("boom");
        };
        try {
            expect(secondsShown()).toBe(true);
        } finally {
            item.visibleIf = orig;
        }
    });
});

describe("Manual Override Seconds visibility", () => {
    it("is hidden for reenable and attack, shown for seconds, and keeps its value", () => {
        Menu.itemMap[SECONDS]!.status = 12;
        for (const [mode, shown] of [
            ["reenable", false],
            ["attack", false],
            ["seconds", true],
            ["reenable", false]
        ] as const) {
            Menu.itemMap[RESUME]!.status = mode;
            expect(secondsShown(), mode).toBe(shown);
        }
        expect(Menu.getValue(SECONDS)).toBe(12);
    });

    it("updates right away when the dropdown changes", () => {
        Menu.itemMap[RESUME]!.status = "reenable";
        expect(secondsShown()).toBe(false);
        pick("seconds");
        expect(Menu.contentElement.textContent).toContain(Menu.itemMap[SECONDS]!.label);
        pick("attack");
        expect(Menu.contentElement.textContent).not.toContain(Menu.itemMap[SECONDS]!.label);
        expect(Menu.getValue(RESUME)).toBe("attack");
    });
});
