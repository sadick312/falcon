/* global window */
// Falcon live-test helper. Paste into the DevTools console of a sandbox.moomodding.io page that runs the
// DEV build of Falcon (window.__falconDebug must exist). No dependencies. See scripts/live/README.md.
//
// Read-only except the test helpers named "seedSettings" (writes localStorage, takes effect after reload +
// re-inject) and "setSkin" (passes through to __falconDebug.setSkin: local drawing only, nothing is sent).
//
//   falconLive.tap()                       start counting outgoing weapon-select packets (idempotent)
//   falconLive.snap()                      one sample of __falconDebug + packet counters
//   await falconLive.observe(opts)         sample for opts.ms, then print a JSON result (see SCENARIOS below)
//   await falconLive.run("a_manualOverride", { ms: 6000 })   run a predefined scenario
//   falconLive.results                     every result printed so far (copy with copy(falconLive.results))
(() => {
    "use strict";
    if (window.falconLive) {
        console.log("[falconLive] already installed");
        return;
    }

    // ---- tiny msgpack decoder (only what MooMoo packets use) ----
    function decode(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let o = 0;
        const str = (n) => {
            const s = new TextDecoder().decode(bytes.subarray(o, o + n));
            o += n;
            return s;
        };
        const arr = (n) => {
            const a = [];
            for (let i = 0; i < n; i++) a.push(read());
            return a;
        };
        const map = (n) => {
            const m = {};
            for (let i = 0; i < n; i++) {
                const k = read();
                m[k] = read();
            }
            return m;
        };
        function read() {
            if (o >= bytes.length) throw new Error("eof");
            const b = bytes[o++];
            if (b <= 0x7f) return b;
            if (b >= 0xe0) return b - 0x100;
            if ((b & 0xf0) === 0x90) return arr(b & 0x0f);
            if ((b & 0xf0) === 0x80) return map(b & 0x0f);
            if ((b & 0xe0) === 0xa0) return str(b & 0x1f);
            let v;
            switch (b) {
                case 0xc0:
                    return null;
                case 0xc2:
                    return false;
                case 0xc3:
                    return true;
                case 0xc4:
                    v = bytes[o++];
                    o += v;
                    return null; // bin8: skipped
                case 0xca:
                    v = view.getFloat32(o);
                    o += 4;
                    return v;
                case 0xcb:
                    v = view.getFloat64(o);
                    o += 8;
                    return v;
                case 0xcc:
                    return bytes[o++];
                case 0xcd:
                    v = view.getUint16(o);
                    o += 2;
                    return v;
                case 0xce:
                    v = view.getUint32(o);
                    o += 4;
                    return v;
                case 0xd0:
                    v = view.getInt8(o);
                    o += 1;
                    return v;
                case 0xd1:
                    v = view.getInt16(o);
                    o += 2;
                    return v;
                case 0xd2:
                    v = view.getInt32(o);
                    o += 4;
                    return v;
                case 0xd9:
                    v = bytes[o++];
                    return str(v);
                case 0xda:
                    v = view.getUint16(o);
                    o += 2;
                    return str(v);
                case 0xdc:
                    v = view.getUint16(o);
                    o += 2;
                    return arr(v);
                case 0xdd:
                    v = view.getUint32(o);
                    o += 4;
                    return arr(v);
                case 0xde:
                    v = view.getUint16(o);
                    o += 2;
                    return map(v);
                default:
                    throw new Error("unsupported msgpack byte 0x" + b.toString(16));
            }
        }
        return read();
    }
    const toBytes = (d) =>
        d instanceof Uint8Array
            ? d
            : d instanceof ArrayBuffer
              ? new Uint8Array(d)
              : ArrayBuffer.isView(d)
                ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength)
                : null;

    // A weapon select is the only client packet whose data is exactly [int, true] (SELECT_TO_BUILD, weapon flag),
    // whatever the wire name. Ticks are counted by the server's player-update packet ("a" in 1.8.2).
    const TICK_TYPE = "a";
    const stats = {
        tapped: false,
        tick: 0,
        weaponPackets: 0,
        perTick: new Map(), // tick -> [ids]
        maxPerTick: 0,
        ticksWithDuplicates: 0,
        lastWeaponSent: null,
        decodeErrors: 0,
        callers: {}
    };
    function onOut(data) {
        const b = toBytes(data);
        if (!b) return;
        let p;
        try {
            p = decode(b);
        } catch {
            stats.decodeErrors++;
            return;
        }
        if (!Array.isArray(p) || !Array.isArray(p[1])) return;
        const d = p[1];
        if (d.length === 2 && Number.isInteger(d[0]) && d[1] === true) {
            stats.weaponPackets++;
            stats.lastWeaponSent = d[0];
            const list = stats.perTick.get(stats.tick) ?? [];
            list.push(d[0]);
            stats.perTick.set(stats.tick, list);
            if (list.length === 2) stats.ticksWithDuplicates++;
            stats.maxPerTick = Math.max(stats.maxPerTick, list.length);
            if (stats.perTick.size > 2000) stats.perTick.delete(stats.perTick.keys().next().value);
            // Who sent it: function names of the nearest frames (dev builds are not minified).
            const key = (new Error().stack || "")
                .split("\n")
                .slice(3, 9)
                .map((l) => (l.trim().match(/^at (?:async )?([^\s(]+)/) || [])[1] || "?")
                .join(" < ");
            stats.callers[key] = (stats.callers[key] || 0) + 1;
        }
    }
    function onIn(ev) {
        const b = toBytes(ev.data);
        if (!b || b.length < 2) return;
        // Only the type is needed: fixarray header then fixstr type.
        if ((b[0] & 0xf0) === 0x90 && (b[1] & 0xe0) === 0xa0) {
            const n = b[1] & 0x1f;
            if (n === TICK_TYPE.length && new TextDecoder().decode(b.subarray(2, 2 + n)) === TICK_TYPE) stats.tick++;
        }
    }
    function tap() {
        if (stats.tapped) return "already tapped";
        stats.tapped = true;
        const send = WebSocket.prototype.send,
            seen = new WeakSet();
        WebSocket.prototype.send = function (data) {
            if (!seen.has(this)) {
                seen.add(this);
                this.addEventListener("message", onIn);
            }
            try {
                onOut(data);
            } catch {
                /* never break the game */
            }
            return send.call(this, data);
        };
        return "tapped: counts start with the next packet the game sends";
    }

    const dbg = () => {
        const d = window.__falconDebug;
        if (!d) throw new Error("window.__falconDebug missing: inject the DEV build (npm run mod:build:dev + build:inject)");
        return d;
    };
    function snap() {
        const d = dbg();
        return {
            t: Math.round(performance.now()),
            tick: stats.tick,
            weapon: d.weapon,
            serverWeapon: d.serverWeapon,
            actionWeapon: d.actionWeapon,
            lastSwitchReason: d.lastSwitchReason,
            lastSwitchTick: d.lastSwitchTick,
            manualOverride: d.manualOverride,
            loopSuppressed: d.loopSuppressed,
            droppedActions: d.droppedActions,
            blockedSwitches: d.blockedSwitches,
            lastBlockedReason: d.lastBlockedReason,
            priorityInversions: d.priorityInversions,
            lastTickMs: d.lastTickMs,
            weaponPackets: stats.weaponPackets,
            maxPerTick: stats.maxPerTick,
            ticksWithDuplicates: stats.ticksWithDuplicates
        };
    }

    // Console errors raised while observing (window errors + console.error), as evidence.
    const errors = [];
    const origError = console.error;
    console.error = function (...a) {
        errors.push(a.map(String).join(" ").slice(0, 300));
        return origError.apply(this, a);
    };
    window.addEventListener("error", (e) => errors.push("window.error: " + String(e.message).slice(0, 300)));
    window.addEventListener("unhandledrejection", (e) => errors.push("unhandledrejection: " + String(e.reason).slice(0, 300)));

    const results = [];
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    /**
     * Samples every `every` ms for `ms` ms; `check(samples, ctx)` returns { pass, actual }. pass: true/false/null
     * (null = not decided from data, needs a human look, never counted as PASS).
     */
    async function observe(opts) {
        if (!opts || typeof opts.name !== "string" || !opts.name) throw new TypeError("observe: opts.name (string) required");
        const ms = Number(opts.ms ?? 5000),
            every = Number(opts.every ?? 50);
        if (!(ms >= 100 && ms <= 120000)) throw new RangeError("observe: ms must be 100..120000");
        if (!(every >= 10 && every <= 1000)) throw new RangeError("observe: every must be 10..1000");
        if (opts.check !== undefined && typeof opts.check !== "function") throw new TypeError("observe: check must be a function");
        tap();
        const errStart = errors.length,
            samples = [snap()];
        const startPerTick = new Set(stats.perTick.keys());
        const end = performance.now() + ms;
        while (performance.now() < end) {
            await sleep(every);
            samples.push(snap());
        }
        const ctx = {
            errors: errors.slice(errStart),
            dupTicks: [...stats.perTick].filter(([t, l]) => !startPerTick.has(t) && l.length > 1).slice(-10)
        };
        let verdict = { pass: null, actual: "no check" };
        try {
            if (opts.check) verdict = opts.check(samples, ctx);
        } catch (e) {
            verdict = { pass: false, actual: "check threw: " + e.message };
        }
        const first = samples[0],
            last = samples[samples.length - 1];
        const result = {
            name: opts.name,
            setup: opts.setup ?? "",
            expected: opts.expected ?? "",
            actual: verdict.actual,
            pass: ctx.errors.length && opts.failOnErrors !== false ? false : verdict.pass,
            evidence: {
                durationMs: last.t - first.t,
                ticks: last.tick - first.tick,
                samples: samples.length,
                weaponTimeline: timeline(samples),
                first,
                last,
                weaponPacketsInWindow: last.weaponPackets - first.weaponPackets,
                duplicateTicks: ctx.dupTicks,
                consoleErrors: ctx.errors
            }
        };
        results.push(result);
        console.log("[falconLive] " + JSON.stringify(result));
        return result;
    }
    // Compressed list of changes of (weapon, reason, override): [ms since start, weapon, reason, overrideActive]
    function timeline(samples) {
        const out = [];
        let prev = "";
        for (const s of samples) {
            const key = s.weapon + "|" + s.lastSwitchReason + "|" + s.manualOverride.active + "|" + s.serverWeapon;
            if (key !== prev) {
                out.push([s.t - samples[0].t, s.weapon, s.serverWeapon, s.lastSwitchReason, s.manualOverride.active]);
                prev = key;
            }
        }
        return out.slice(0, 60);
    }

    // ---- predefined scenarios: the human (or Playwright) does the key presses during the window ----
    const SCENARIOS = {
        a_manualOverride: {
            setup: "Always Pick Best Weapon on, Resume = reenable. During the window: press 2 (secondary), wait ~2 s near a resource/enemy, press 1.",
            expected:
                "After pressing 2: override active, weapon stays the secondary, no automatic switch reason. After 1: override clears, automatic switches allowed again.",
            check(s) {
                const on = s.filter((x) => x.manualOverride.active);
                if (!on.length) return { pass: false, actual: "manual override never became active" };
                const held = on[0].manualOverride.weapon;
                // Documented exemptions (CombatController.manualOverride): Auto Break, Tank attacking, Bull Spam, Auto Grind.
                const exempt = new Set(["manual", "autoBreak", "tank", "bull", "grind"]);
                const autoDuring = on.filter((x) => x.weapon !== held && !exempt.has(x.lastSwitchReason));
                const cleared = s.slice(s.indexOf(on[0])).some((x) => !x.manualOverride.active);
                return {
                    pass: autoDuring.length === 0 && cleared,
                    actual: `override weapon ${held}, ${on.length} samples active, ${autoDuring.length} samples with another weapon by automation, cleared afterwards: ${cleared}`
                };
            }
        },
        c_defenceFight: {
            setup: "Advanced Defence (defenceSystem) + Threat Detection on, short fight with the sandbox bot.",
            expected: "No console errors; mod tick time stays reported.",
            check(s, ctx) {
                const ms = s.map((x) => x.lastTickMs).filter((x) => x != null);
                return {
                    pass: ctx.errors.length === 0 && ms.length > 0,
                    actual: `${ctx.errors.length} console errors, max tick ${Math.max(0, ...ms).toFixed(2)} ms over ${ms.length} samples`
                };
            }
        },
        d_switchBack: {
            setup: "Always Pick Best Weapon OFF, musket as secondary, switchBack set as noted. During the window: shoot the musket once (auto aim/insta or right click), then idle.",
            expected:
                "After the shot the held weapon returns to the switchBack target (or stays, if Always Pick Best is off and no switch-back applies).",
            check(s) {
                const tl = timeline(s);
                return { pass: null, actual: "weapon timeline [ms, weapon, serverWeapon, reason, override]: " + JSON.stringify(tl) };
            }
        },
        f_duplicateWeaponPackets: {
            setup: "Socket tap installed before the fight. Fight the bot for the window.",
            expected: "At most 1 weapon-select packet per server tick.",
            check(s, ctx) {
                const f = s[0],
                    l = s[s.length - 1];
                const n = l.weaponPackets - f.weaponPackets,
                    dups = ctx.dupTicks.length;
                return {
                    pass: n > 0 ? dups === 0 : null,
                    actual: `${n} weapon packets in ${l.tick - f.tick} ticks, ${dups} ticks with >1 (examples ${JSON.stringify(ctx.dupTicks)}), blockedSwitches +${l.blockedSwitches - f.blockedSwitches}, priorityInversions +${l.priorityInversions - f.priorityInversions}`
                };
            }
        },
        g_bullSpamOverride: {
            setup: "Press 2 (manual override on secondary), then hold Bull Spam (Space) ~1.5 s, release, wait 1 s.",
            expected: "After release the held weapon is the manually picked one (known suspected bug: stays on primary).",
            check(s) {
                const on = s.find((x) => x.manualOverride.active);
                if (!on) return { pass: false, actual: "manual override never became active" };
                const last = s[s.length - 1];
                return {
                    pass: last.weapon === on.manualOverride.weapon,
                    actual: `override weapon ${on.manualOverride.weapon}; held at end ${last.weapon} (server ${last.serverWeapon}); override active at end ${last.manualOverride.active}; timeline ${JSON.stringify(timeline(s))}`
                };
            }
        }
    };

    async function run(name, opts = {}) {
        const sc = SCENARIOS[name];
        if (!sc) throw new Error("unknown scenario " + JSON.stringify(name) + "; known: " + Object.keys(SCENARIOS).join(", "));
        if (typeof opts !== "object" || opts === null) throw new TypeError("run: opts must be an object");
        return observe({ name, setup: opts.setup ?? sc.setup, expected: sc.expected, ms: opts.ms ?? 6000, check: sc.check });
    }

    /** Test helper: writes Falcon's saved settings (merged), turns on Auto Save so they load. Reload + re-inject after. */
    function seedSettings(values) {
        if (!values || typeof values !== "object" || Array.isArray(values))
            throw new TypeError("seedSettings: object of {settingId: value}");
        for (const [k, v] of Object.entries(values)) {
            if (!/^[\w:.-]{1,64}$/.test(k)) throw new TypeError("seedSettings: bad id " + k);
            if (!["boolean", "number", "string"].includes(typeof v)) throw new TypeError("seedSettings: bad value for " + k);
        }
        // "falcon-settings-always" (Advanced Defence ids, keybinds) loads after "falcon-settings" and wins, so seed both.
        // Falcon reads only its own ids from the always-store, so the other values there are ignored.
        for (const [key, extra] of [
            ["falcon-settings", { autoSaveSettings: true }],
            ["falcon-settings-always", {}]
        ]) {
            let cur;
            try {
                cur = JSON.parse(localStorage.getItem(key) || "{}") || {};
            } catch {
                cur = {};
            }
            localStorage.setItem(key, JSON.stringify({ ...cur, __version: 3, ...extra, ...values }));
        }
        return "saved; reload the page and inject Falcon again for it to load";
    }
    function setSkin(id) {
        if (!Number.isInteger(id) || id < 0 || id > 100) throw new RangeError("setSkin: integer hat id 0..100");
        dbg().setSkin(id);
        return dbg().weapon !== undefined ? "drawn locally (next server update overwrites it)" : "";
    }

    window.falconLive = Object.freeze({ tap, snap, observe, run, seedSettings, setSkin, SCENARIOS, results, stats, errors, decode });
    console.log("[falconLive] installed. Scenarios: " + Object.keys(SCENARIOS).join(", "));
})();
