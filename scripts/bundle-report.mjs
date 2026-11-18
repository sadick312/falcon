// Bundle size report: raw, gzip and brotli size of mod-source/dist/bundle.js, then the largest source groups and
// files, from esbuild's metafile (mod-source/dist/meta.json). Run "npm run mod:build" first.
// Usage: npm run size:report
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundlePath = path.join(root, "mod-source", "dist", "bundle.js");
const metaPath = path.join(root, "mod-source", "dist", "meta.json");

for (const file of [bundlePath, metaPath]) {
    if (!fs.existsSync(file)) {
        console.error(`Missing ${path.relative(root, file)}. Run "npm run mod:build" first.`);
        process.exit(1);
    }
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1).padStart(7)} KB`;
const bundle = fs.readFileSync(bundlePath);
console.log(
    `bundle.js  raw ${kb(bundle.length)}   gzip ${kb(zlib.gzipSync(bundle, { level: 9 }).length)}   brotli ${kb(zlib.brotliCompressSync(bundle).length)}`
);

const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
const output = Object.entries(meta.outputs).find(([name]) => name.endsWith("bundle.js"))?.[1];
if (!output) {
    console.error("meta.json has no bundle.js output.");
    process.exit(1);
}

const inputs = Object.entries(output.inputs).map(([file, info]) => [file.replace(/\\/g, "/"), info.bytesInOutput]);
/** node_modules/<package>, or the first three folders under src/ (e.g. src/core/menu). */
const group = (file) => {
    const nm = file.split("node_modules/")[1];
    if (nm)
        return `node_modules/${nm
            .split("/")
            .slice(0, nm.startsWith("@") ? 2 : 1)
            .join("/")}`;
    return file
        .replace(/^.*?src\//, "src/")
        .split("/")
        .slice(0, 3)
        .join("/");
};
const groups = new Map();
for (const [file, bytes] of inputs) groups.set(group(file), (groups.get(group(file)) ?? 0) + bytes);

const top = (entries, n) => [...entries].sort((a, b) => b[1] - a[1]).slice(0, n);
console.log("\nLargest groups:");
for (const [name, bytes] of top(groups, 12)) console.log(`${kb(bytes)}  ${name}`);
console.log("\nLargest files:");
for (const [file, bytes] of top(inputs, 12)) console.log(`${kb(bytes)}  ${file.replace(/^.*?((src|node_modules)\/)/, "$1")}`);
