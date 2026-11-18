/* global window */
// Run 3, tab B controller (plain game, no Falcon). Sends the same packets the vanilla client sends (aim D, move 9,
// hit F, select z) on tab B's own socket, toward tab A's player. tabB.ctl.mode: "chase" | "stop" | "flee";
// tabB.ctl.attack: hold attack; tabB.ctl.target: sid of A. tabB.place(itemId) places one item toward A.
(() => {
    const B = window.tabB;
    function enc(v, out) {
        if (v === null || v === undefined) out.push(0xc0);
        else if (v === true) out.push(0xc3);
        else if (v === false) out.push(0xc2);
        else if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 128) out.push(v);
        else if (typeof v === "number") {
            const dv = new DataView(new ArrayBuffer(8));
            dv.setFloat64(0, v);
            out.push(0xcb, ...new Uint8Array(dv.buffer));
        } else if (typeof v === "string") {
            const b = new TextEncoder().encode(v);
            out.push(0xa0 | b.length, ...b);
        } else if (Array.isArray(v)) {
            out.push(0x90 | v.length);
            for (const x of v) enc(x, out);
        }
        return out;
    }
    const send = (t, args) => B.ws.send(new Uint8Array(enc([t, args], [])));
    B.send = send;
    B.ctl = { mode: "stop", attack: false, target: 1, keep: 70, lastMove: undefined, hitting: false };
    B.angle = () => {
        const me = B.players[B.me],
            a = B.players[B.ctl.target];
        if (!me || !a) return null;
        return { ang: Math.atan2(a.y - me.y, a.x - me.x), dist: Math.hypot(a.x - me.x, a.y - me.y) };
    };
    B.place = (id) => {
        const g = B.angle();
        if (!g) return "no target";
        send("z", [id]);
        send("F", [1, g.ang]);
        send("F", [0, g.ang]);
        send("z", [B.weapon ?? 4, true]);
        return "placed " + id;
    };
    clearInterval(B.timer);
    B.timer = setInterval(() => {
        const g = B.angle();
        if (!g) return;
        send("D", [g.ang]);
        let move = null;
        if (B.ctl.mode === "chase" && g.dist > B.ctl.keep) move = g.ang;
        else if (B.ctl.mode === "flee") move = g.ang + Math.PI;
        if (move !== B.ctl.lastMove) {
            send("9", [move]);
            B.ctl.lastMove = move;
        }
        if (B.ctl.attack !== B.ctl.hitting) {
            send("F", [B.ctl.attack ? 1 : 0, g.ang]);
            B.ctl.hitting = B.ctl.attack;
        }
    }, 100);
    return "bot ready";
})();
