// After an auto-pick the upgrade bar must be hidden, not left empty with a stale "SELECT ITEMS (n)".
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

let Menu: typeof import("@menu/Menu").default;
let Client: typeof import("@core/Client").default;
let updateUpgrades: typeof import("@core/events/updateUpgrades").default;
let sent: number[];

beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await import("@core/socket/SocketListener");
    const { default: items } = await import("@constants/items");
    Menu = (await import("@menu/Menu")).default;
    await Menu.init();
    Client = (await import("@core/Client")).default;
    updateUpgrades = (await import("@core/events/updateUpgrades")).default;
    const actionBar = document.getElementById("action-bar")!;
    for (let i = 0; i < items.weapons.length + items.list.length; i++) {
        const item = document.createElement("div");
        item.id = `action-bar-item-${i}`;
        actionBar.appendChild(item);
    }
    Client.mode = "replay";
    await import("@core/Connection");
    await Client.connect();
}, 30_000);

beforeEach(() => {
    Menu.itemMap.autoUpgrade!.status = true as never;
    sent = [];
    vi.spyOn(Client.socket, "sendMsg").mockImplementation(((type: string, id: number) => {
        if (type === "H") sent.push(id);
    }) as never);
});
afterEach(() => vi.restoreAllMocks());

it("auto-pick sent: bar and counter hidden, pick unchanged", () => {
    const holder = document.getElementById("upgrade-holder")!;
    const counter = document.getElementById("upgrade-counter")!;
    holder.style.display = "flex";
    counter.style.display = "block";
    counter.innerHTML = "SELECT ITEMS (1)";
    Client.player = { items: [0, 3, 6, 10], weapons: [0], upgradePoints: 1, upgrAge: 3 } as never;
    Client.socket.isPrivateServer = false;
    updateUpgrades(1, 3); // age 3: cookie is taken automatically
    expect(sent).toEqual([17]);
    expect(holder.style.display).toBe("none");
    expect(counter.style.display).toBe("none");
});
