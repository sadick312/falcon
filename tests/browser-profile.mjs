import { readFileSync } from "node:fs";
import { encode } from "@msgpack/msgpack";
import { resolve } from "node:path";

// Pass a Playwright page to this function. All HTTP and WebSocket requests
// from the test page are fulfilled locally, even though its origin matches.
export async function smoke(page, script, packets) {
    const context = await page.context().browser().newContext({viewport:{width:1366,height:768}});
    try {
        const p = await context.newPage();
        const errors = [], upgrades = [];
        p.setDefaultTimeout(6000);
        p.on("pageerror", e => errors.push(e.message));
        p.on("console", msg => { if (msg.type() === "error") errors.push(msg.text().slice(0,180)); });
        await p.route("**/*", route => route.fulfill({
            contentType: route.request().isNavigationRequest() ? "text/html" : "text/plain",
            body: route.request().isNavigationRequest() ? "<!doctype html><html></html>" : ""
        }));
        let socket;
        await p.routeWebSocket("**/*", ws => {
            socket = ws;
            ws.onMessage(bytes => {
                if (bytes[2] === 72) upgrades.push(Array.from(bytes));
            });
        });
        await p.addInitScript(() => {
            if (location.hostname === "sandbox.moomodding.io" && !localStorage.getItem("falcon-settings"))
                localStorage.setItem("falcon-settings", JSON.stringify({__version:-1e30}));
        });
        // Expose the existing profiler only in this in-memory test copy.
        const src = readFileSync(script,"utf8");
        const patched = src.replace(/([\w$]+)\.enabled&&\1\.record\("render frame"/, '(window.qaProfiler=$1).enabled&&$1.record("render frame"');
        if (patched === src) throw Error("Profiler hook not found");
        await p.addInitScript({content:patched});
        await p.goto("https://sandbox.moomodding.io/", {waitUntil:"commit"});
        const click = id => p.locator("#"+id).evaluate(e => e.click());
        await click("disclaimer-btn");
        await p.evaluate(()=>window.initFalconClient());
        await p.keyboard.press("Escape");
        const setting = p.locator(".menuToggle[data-setting]").first();
        const key = await setting.getAttribute("data-setting");
        const before = await setting.evaluate(e=>e.classList.contains("activeMenuItem"));
        await setting.locator(".menuItemToggleHolder").evaluate(e=>e.click());
        if (await p.evaluate(k=>JSON.parse(localStorage.getItem("falcon-settings"))[k],key) !== !before)
            throw Error("Setting did not persist: "+key);
        await p.reload({waitUntil:"commit"});
        await p.keyboard.press("Escape");
        if (await setting.evaluate(e=>e.classList.contains("activeMenuItem")) === before)
            throw Error("Reload lost setting "+key);
        await p.keyboard.press("Escape");
        await click("singleplayer-btn");
        await p.waitForSelector("#enter-game-btn:not(.disabled)");
        await click("enter-game-btn");
        const send = i => socket.send(Buffer.from(packets[i]));
        const choices = () => p.locator("#upgrade-holder>*").evaluateAll(es=>es.map(e=>e.title));
        send(0); send(1); send(2); send(3); send(8);
        await p.waitForSelector("#upgrade-item-12");
        const age8 = await choices();
        await click("upgrade-item-12");
        send(5); send(4);
        await p.waitForSelector("#upgrade-item-15");
        const age9 = await choices();
        await click("upgrade-item-15");
        send(6); send(7);
        await p.waitForSelector("#action-bar-item-15");
        await p.keyboard.press("Escape");
        await p.waitForTimeout(300);
        const result = {age8,age9,upgrades,errors,slots:await p.locator("#action-bar>*").count()};
        if (result.slots!==39 || errors.length || !age8.includes("katana") || !age9.includes("repeater crossbow") ||
            JSON.stringify(upgrades)!=="[[146,161,72,145,12],[146,161,72,145,15]]")
            throw Error(JSON.stringify(result));
        await p.waitForFunction(()=>!!window.qaProfiler);
        await p.evaluate(()=>window.qaProfiler.toggle());
        for (let i=0;i<40;i++) {
            send(8);
            await p.waitForTimeout(100);
        }
        const report = await p.evaluate(()=>window.qaProfiler.toggle());
        const required = ["frame interval", "render frame", "heap MB", "HatSystem.main", "DefenseSystem.start"];
        if (src.includes("render terrain")) required.push("render terrain", "render entities", "render overlays");
        if (errors.length || required.some(key => !report.some(s => s.startsWith(key))) ||
            !report.some(s => s.startsWith("tick total:") && s.includes(", 40,")))
            throw Error(JSON.stringify({errors,report}));
        return report.join(String.fromCharCode(10));
    } finally { await context.close(); }
}

const frames = [
    ["C",[7]], ["D",[["qa",7,"Falcon QA",4000,4000,0,100,100,35,0],true]],
    ["V",[[3,9],true]], ["U",[2,8]], ["V",[[3,12],true]], ["U",[1,9]],
    ["V",[[3,15],true]], ["U",[0,10]], ["a",[[7,4000,4000,0,-1,3,0,null,0,0,0,0,0]]]
];
const packets = frames.map(p=>Array.from(encode(p)));
const script = resolve(process.argv[2] || "deployment/falcon.inject.js");
if (process.argv.includes("--print")) {
    // Standalone function for the Playwright MCP browser_run_code tool.
    console.log(`async page => (${smoke})(page,${JSON.stringify(script)},${JSON.stringify(packets)})`);
} else {
    const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
    const browser = await chromium.launch({channel:"chrome",headless:true,args:["--enable-precise-memory-info"]});
    try { console.log(await smoke(await browser.newPage(),script,packets)); }
    finally { await browser.close(); }
}

