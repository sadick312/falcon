/* global window, document, tabB */
// Run 3: waits for the next arena "FIGHT STARTED", spends both players' upgrade points (A: polearm, hunting bow,
// musket via Falcon's bar; B: short sword -> katana, pit trap via the vanilla bar). Returns the picks.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- Playwright evaluates this file as one expression
async (page) => {
    const b = page.context().pages()[1];
    const started = () => b.evaluate(() => tabB.chat.filter((c) => c.includes("FIGHT STARTED")).length);
    const n0 = await started();
    for (let i = 0; i < 40 && (await started()) === n0; i++) await page.waitForTimeout(500);
    await page.waitForTimeout(600);
    const logA = [],
        logB = [];
    for (let i = 0; i < 4; i++) {
        const ids = await page.evaluate(() => [...document.querySelectorAll("[id^=upgrade-item-]")].map((e) => +e.id.slice(13)));
        if (!ids.length) break;
        const pick = ids.find((x) => [5, 9, 15].includes(x)) ?? ids.find((x) => x >= 16) ?? ids[0];
        logA.push(ids.join(",") + "->" + pick);
        await page.evaluate((id) => document.getElementById("upgrade-item-" + id).click(), pick);
        await page.waitForTimeout(450);
    }
    await b.bringToFront();
    for (let i = 0; i < 10; i++) {
        const ids = await b.evaluate(() =>
            [...document.querySelectorAll("#upgradeHolder [id^=upgradeItem]")].filter((e) => e.offsetParent).map((e) => +e.id.slice(11))
        );
        if (!ids.length) break;
        const pick = ids.find((x) => [3, 4].includes(x)) ?? ids.find((x) => x === 31) ?? ids.find((x) => x >= 16) ?? ids[0];
        logB.push(ids.join(",") + "->" + pick);
        await b
            .locator("#upgradeItem" + pick)
            .click({ timeout: 3000 })
            .catch(() => logB.push("err"));
        await b.waitForTimeout(350);
    }
    await page.bringToFront();
    const bWeapon = logB.some((l) => l.endsWith("->4")) ? 4 : 3;
    await b.evaluate((w) => {
        tabB.weapon = w;
        tabB.send("z", [w, true]);
    }, bWeapon);
    return { logA, logB, aw: await page.evaluate(() => window.__falconDebug.serverWeapon), bWeapon };
};
