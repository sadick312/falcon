// Makes a Packet Recorder log (.fpl) safe to keep in the repo: replaces every player name, clan name and chat text
// with a neutral one ("player5", "clan1", "chat") and leaves every other byte as it was, so replays behave the same.
// It then checks that none of the original names is left anywhere in the output.
// Usage: node scripts/anonymize-recording.mjs <in.fpl> <out.fpl>
import fs from "fs";
import { Decoder, encode } from "@msgpack/msgpack";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
    console.error("Usage: node scripts/anonymize-recording.mjs <in.fpl> <out.fpl>");
    process.exit(1);
}

const bytes = fs.readFileSync(input);
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const decoder = new Decoder();

// Layout (PacketRecorder.compileBinaryLog): f64 time, i32 length, msgpack [type, data], i32 length + brain state.
const frames = [];
for (let offset = 0; offset + 12 <= bytes.length;) {
    const head = bytes.subarray(offset, offset + 8);
    const length = view.getInt32(offset + 8, true);
    const packet = decoder.decode(bytes.subarray(offset + 12, offset + 12 + length));
    offset += 12 + length;
    const tailLength = view.getInt32(offset, true);
    const tail = bytes.subarray(offset, offset + 4 + tailLength);
    offset += 4 + tailLength;
    frames.push({ head, packet, tail });
}

// Pass 1: collect names. Player names by sid, clan names in order of appearance.
const players = new Map(); // name -> alias
const clans = new Map();
const addPlayer = (name, sid) => {
    if (typeof name === "string" && name !== "" && !players.has(name)) players.set(name, `player${sid}`);
};
const addClan = (name) => {
    if (typeof name === "string" && name !== "" && !clans.has(name)) clans.set(name, `clan${clans.size + 1}`);
};
for (const { packet } of frames) {
    const [type, data] = Array.isArray(packet) ? packet : [];
    if (!Array.isArray(data)) continue;
    if (type === "D" && Array.isArray(data[0])) addPlayer(data[0][2], data[0][1]);
    if (type === "G" && Array.isArray(data[0])) for (let i = 0; i + 1 < data[0].length; i += 3) addPlayer(data[0][i + 1], data[0][i]);
    if (type === "2") addPlayer(data[1], data[0]);
    if (type === "4" && Array.isArray(data[0])) for (let i = 0; i + 1 < data[0].length; i += 2) addPlayer(data[0][i + 1], data[0][i]);
    if (type === "A" && Array.isArray(data[0]?.teams)) for (const team of data[0].teams) addClan(team?.sid);
    if (type === "g") addClan(data[0]?.sid);
    if (type === "1" || type === "3") addClan(data[0]);
}

// Pass 2: replace those strings anywhere in the packet data, and every chat message.
const replace = (value) => {
    if (typeof value === "string") return players.get(value) ?? clans.get(value) ?? value;
    if (Array.isArray(value)) return value.map(replace);
    if (value && typeof value === "object" && !(value instanceof Uint8Array)) {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replace(v)]));
    }
    return value;
};
const parts = [];
for (const { head, packet, tail } of frames) {
    const [type, raw] = packet;
    const data = type === "6" && Array.isArray(raw) ? [raw[0], "chat"] : replace(raw);
    const body = encode([type, data]);
    const length = Buffer.alloc(4);
    length.writeInt32LE(body.length);
    parts.push(head, length, body, tail);
}
const out = Buffer.concat(parts);

// Check: no original name left anywhere, brain-state blobs included. Only names with at least 3 letters or digits:
// shorter ones (and the sandbox's zero-padded placeholder clan ids) also match random bytes in timestamps.
const visible = (name) => name.replace(/[^\p{L}\p{N}]/gu, "").length >= 3;
const leftovers = [...players.keys(), ...clans.keys()].filter((name) => visible(name) && out.includes(Buffer.from(name)));
if (leftovers.length) {
    console.error(`Not written: ${leftovers.length} name(s) still in the output (e.g. in a brain-state blob).`);
    process.exit(1);
}
fs.writeFileSync(output, out);
console.log(`Wrote ${output}: ${frames.length} packets, ${players.size} player names and ${clans.size} clan names replaced.`);
