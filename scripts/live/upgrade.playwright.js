// Playwright MCP snippet (browser_run_code_unsafe, `filename`): spends the sandbox's free upgrade points by clicking
// Falcon's upgrade bar. WANT = weapon ids to take when offered (5 polearm, 9 hunting bow, 12 crossbow,
// 13 repeater crossbow, 15 musket); otherwise the first building offered. Edit WANT per scenario.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- Playwright evaluates this file as one expression
async (page) => {
    const WANT = [5, 9, 12, 15];
    const log = [];
    for (let i = 0; i < 10; i++) {
        const ids = await page.evaluate(() => [...document.querySelectorAll("[id^=upgrade-item-]")].map((e) => +e.id.slice(13)));
        if (!ids.length) break;
        const pick = ids.find((x) => WANT.includes(x)) ?? ids.find((x) => x >= 16) ?? ids[0];
        log.push(ids.join(",") + " -> " + pick);
        await page.evaluate((id) => document.getElementById("upgrade-item-" + id).click(), pick);
        await page.waitForTimeout(700);
    }
    return { log, weapon: await page.evaluate(() => window.__falconDebug?.serverWeapon) };
};
