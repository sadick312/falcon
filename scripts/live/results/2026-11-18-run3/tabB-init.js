/* global window */
// Run 3, tab B (plain game, no Falcon): init script that keeps the game socket and tracks player positions from the
// server's packets so Playwright can aim tab B at tab A. Needs scenarios.js loaded first (falconLive.decode).
(() => {
    const W = window.WebSocket;
    const B = (window.tabB = { ws: null, me: null, players: {}, hp: {}, closes: [], raw: [] });
    window.WebSocket = function (u, p) {
        const s = p ? new W(u, p) : new W(u);
        B.ws = s;
        s.addEventListener("close", (e) => B.closes.push([e.code, e.reason]));
        s.addEventListener("message", (ev) => {
            try {
                const msg = window.falconLive.decode(new Uint8Array(ev.data));
                const [t, d] = msg;
                if (t === "C") B.me = d[0];
                else if (t === "D") {
                    const p0 = d[0];
                    B.players[p0[1]] = { name: p0[2], x: p0[3], y: p0[4] };
                    if (d[1]) B.me = p0[1];
                } else if (t === "a") {
                    const f = d[0];
                    if (B.raw.length < 3) B.raw.push(JSON.stringify(d).slice(0, 300));
                    // v1.8.2 flat: [sid, x, y, dir, ...attrs] (stride 13); detect stride from the first entry
                    const stride = window.tabB.stride || 13;
                    for (let i = 0; i + stride <= f.length; i += stride) {
                        const pl = (B.players[f[i]] ||= {});
                        pl.x = f[i + 1];
                        pl.y = f[i + 2];
                    }
                } else if (t === "O") B.hp[d[0]] = d[1];
            } catch {
                /* ignore */
            }
        });
        return s;
    };
    window.WebSocket.prototype = W.prototype;
    Object.assign(window.WebSocket, W);
})();
