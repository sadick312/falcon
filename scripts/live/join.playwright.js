// Playwright MCP snippet (browser_run_code_unsafe, `filename`): fresh sandbox page, socket tap, inject the DEV
// Falcon bundle, join the first server in Falcon's Multiplayer list as a guest. Edit the two paths first.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions -- Playwright evaluates this file as one expression
async (page) => {
    const SERVER = "Frankfurt";
    const HELPER = "C:/Users/sarip/falcon-new/falcon-v4/scripts/live/scenarios.js";
    const BUNDLE = "C:/Users/sarip/falcon-new/falcon-v4/mod-source/dist/falcon-quick-inject.js"; // DEV build
    // Leave any previous game page first (browser_navigate about:blank + accept the "leave page?" dialog).
    await page.goto("https://sandbox.moomodding.io/");
    await page.addScriptTag({ path: HELPER });
    await page.evaluate(() => window.falconLive.tap());
    await page.addScriptTag({ path: BUNDLE });
    await page.waitForTimeout(3000);
    await page.locator("#multiplayer-btn").click();
    await page.waitForTimeout(1500);
    await page.getByText(SERVER).first().click(); // pick a server with few players
    await page.waitForTimeout(500);
    const joinBtn = page.locator("#connection-server-btn");
    if (await joinBtn.isVisible()) await joinBtn.click(); // some list states join on the server click itself
    await page.waitForTimeout(2500);
    const name = page.locator("input[placeholder=\"Enter Username\"]");
    if (await name.isVisible()) await name.fill("livetest");
    const join = page.getByText("Join", { exact: true });
    if (await join.isVisible()) await join.click();
    await page.waitForTimeout(3000);
    return await page.evaluate(() => ({ debug: !!window.__falconDebug, snap: window.falconLive.snap() }));
}
