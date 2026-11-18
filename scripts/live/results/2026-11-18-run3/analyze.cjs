// Run 3: summarises a dump written from tab A ({mark, res, log, act}). Usage: node analyze.cjs <dump.json>
// log rows: [tick, ms, type, ...args]; act rows: [tick, ms, activity text].
const fs = require("fs"); // eslint-disable-line @typescript-eslint/no-require-imports -- plain node script
let raw = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (typeof raw === "string") raw = JSON.parse(raw);
const { res, log, act } = raw;
const per = new Map();
for (const r of log) {
    if (!per.has(r[0])) per.set(r[0], []);
    per.get(r[0]).push(r);
}
const isWeapon = (r) => r[2] === "z" && r[4] === true;
const isHat = (r) => r[2] === "c" && !r[3] && !r[5]; // c [buy=false, id, tail=false]
const fmt = (r) =>
    r[2] === "z" ? `z${r[3]}${r[4] ? "w" : ""}` : r[2] === "F" ? `F${r[3]}` : r[2] === "c" ? `c${r[3]}/${r[4]}/${r[5]}` : `9`;
const ticks = [...per.keys()];
const multiW = ticks.filter((t) => per.get(t).filter(isWeapon).length > 1);
const multiHat = ticks.filter(
    (t) =>
        new Set(
            per
                .get(t)
                .filter(isHat)
                .map((r) => r[4])
        ).size > 1
);
const types = {};
for (const r of log) types[r[2]] = (types[r[2]] || 0) + 1;
const hats = {};
for (const r of log.filter(isHat)) hats[r[4]] = (hats[r[4]] || 0) + 1;
console.log(
    "result:",
    res && JSON.stringify({ pass: res.pass, actual: res.actual, errors: res.evidence?.errors, dupTicks: res.evidence?.dupTicks })
);
console.log("ticks", ticks.length, "types", JSON.stringify(types), "hats sent", JSON.stringify(hats));
console.log(
    "ticks with >1 weapon packet:",
    multiW.length,
    multiW
        .slice(0, 8)
        .map((t) => t + ":" + per.get(t).map(fmt).join(","))
        .join(" | ")
);
console.log(
    "ticks with >1 distinct hat:",
    multiHat.length,
    multiHat
        .slice(0, 8)
        .map((t) => t + ":" + per.get(t).map(fmt).join(","))
        .join(" | ")
);
const defence = act.filter((a) => /defence:/.test(a[2]));
console.log("defence transitions:", defence.length);
for (const a of defence.slice(0, 15)) console.log("  ", a[0], (a[2].match(/defence:[^|]*/g) || []).join(" ; "));
// Food sequences: ticks where a food item (z without weapon flag, id 0..2 in items) was selected
const foodTicks = ticks.filter((t) => per.get(t).some((r) => r[2] === "z" && !r[4]));
console.log("ticks with item select:", foodTicks.length);
for (const t of foodTicks.slice(0, Number(process.argv[3] || 12)))
    console.log("  tick", t, per.get(t).map(fmt).join(","), "| next:", (per.get(t + 1) || []).map(fmt).join(","));
const acts = {};
for (const a of act)
    for (const s of a[2].split(" | ")) {
        const k = s.replace(/x\d+$/, "").replace(/\(.*$/, "").trim().slice(0, 40);
        acts[k] = (acts[k] || 0) + 1;
    }
console.log(
    "activity kinds:",
    JSON.stringify(
        Object.entries(acts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 25)
    )
);
