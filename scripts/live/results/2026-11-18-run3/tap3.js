/* global window, document, MutationObserver */
// Run 3 helper (load after scenarios.js and falconLive.tap(), before Falcon): logs every outgoing select (z), hit/use (F), store/hat (c)
// and move (9) packet with falconLive's server tick, and every Falcon activity-list line (defence state changes,
// hat decisions). window.run3.log rows: [tick, ms, type, ...data]; window.run3.act rows: [tick, ms, text].
(() => {
    if (window.run3) return;
    const run3 = (window.run3 = { log: [], act: [] });
    const KEEP = new Set(["z", "F", "c", "9"]);
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
        try {
            const b =
                data instanceof ArrayBuffer
                    ? new Uint8Array(data)
                    : ArrayBuffer.isView(data)
                      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
                      : null;
            // msgpack [type, [args]]: 0x92, fixstr type
            if (b && b[0] === 0x92 && (b[1] & 0xe0) === 0xa0) {
                const n = b[1] & 0x1f;
                const type = new TextDecoder().decode(b.subarray(2, 2 + n));
                if (KEEP.has(type)) {
                    const args = window.falconLive.decode(b)[1];
                    run3.log.push([window.falconLive.stats.tick, Math.round(performance.now()), type, ...args]);
                    if (run3.log.length > 30000) run3.log.splice(0, 5000);
                }
            }
        } catch {
            /* never break the game */
        }
        return send.call(this, data);
    };
    // Positions seen by A (v1.8.2 flat "a" packet, stride 13), from the game socket found on the next send.
    run3.players = {};
    run3.hookIn = () => {
        const s0 = WebSocket.prototype.send;
        WebSocket.prototype.send = function (data) {
            if (!this.__run3) {
                this.__run3 = true;
                this.addEventListener("message", (ev) => {
                    try {
                        const [t, d] = window.falconLive.decode(new Uint8Array(ev.data));
                        if (t === "a")
                            for (let i = 0; i + 13 <= d[0].length; i += 13)
                                run3.players[d[0][i]] = { x: d[0][i + 1], y: d[0][i + 2], t: Math.round(performance.now()) };
                        else if (t === "C") run3.me = d[0];
                        else if (t === "O" && d[0] === run3.me) run3.hp = d[1];
                    } catch {
                        /* ignore */
                    }
                });
            }
            return s0.call(this, data);
        };
    };
    run3.watchActivity = () => {
        const el = document.getElementById("activity-list-display");
        if (!el) return "no activity-list-display";
        let last = "";
        new MutationObserver(() => {
            const t = el.textContent;
            if (t === last) return;
            last = t;
            run3.act.push([
                window.falconLive?.stats.tick ?? -1,
                Math.round(performance.now()),
                [...el.children].map((s) => s.textContent).join(" | ")
            ]);
            if (run3.act.length > 20000) run3.act.splice(0, 5000);
        }).observe(el, { childList: true, subtree: true, characterData: true });
        return "watching";
    };
})();
