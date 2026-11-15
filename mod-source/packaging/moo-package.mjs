// Makes mod-source/dist/moo-package/ (ignored by git, like all of dist): what the MooModding CLI's `moo push` uploads, run from inside that folder.
// `moo push` uploads every file in the folder it runs in and skips any "dist" folder, so the repository root can't be
// pushed as it is (it would upload the sources, and not the built file). The folder gets mod.json and the built
// Quick Inject file, which mod.json's "entry" names. Run "npm run inject:build" first (npm run moo:package does).
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = path.join(repo, "mod-source", "dist", "moo-package");
const built = path.join(repo, "mod-source", "dist", "falcon-quick-inject.js");

const mod = JSON.parse(await fs.readFile(path.join(repo, "mod.json"), "utf8"));
for (const field of ["name", "slug", "type", "version", "entry"]) {
    if (typeof mod[field] !== "string" || !mod[field]) throw new Error(`mod.json: "${field}" is missing.`);
}
if (!["hook", "bundle_replacement", "html_replacement"].includes(mod.type)) throw new Error(`mod.json: unknown type "${mod.type}".`);

try {
    await fs.access(built);
} catch {
    console.error(`Missing ${path.relative(repo, built)}. Run "npm run inject:build" first.`);
    process.exit(1);
}

// Start clean so a file left from an older package isn't uploaded too.
await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(outDir);
await fs.copyFile(path.join(repo, "mod.json"), path.join(outDir, "mod.json"));
await fs.copyFile(built, path.join(outDir, mod.entry));

const kb = (await fs.stat(path.join(outDir, mod.entry))).size / 1024;
console.log(`Made ${path.relative(repo, outDir)} (mod.json + ${mod.entry}, ${kb.toFixed(0)} KB). Next: cd into it, then moo push.`);
