// Builds dist/falcon.user.js: a Tampermonkey/Violentmonkey userscript with the same Quick Inject build inside.
// Run after build-inject.mjs (it packages dist/falcon-quick-inject.js).
//
// At document-start it first runs the extension's script remover (falcon-launcher/src/remove.js), so the original game
// scripts never start, then the Quick Inject code, which replaces the page with Falcon's own client.
// Only sandbox.moomodding.io is matched: Quick Inject has no Cloudflare Turnstile step, which sandbox.moomoo.io needs.
// shortcut: not live-tested in Tampermonkey yet; keep the extension and Quick Inject as the supported paths until it is.
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const injectPath = path.join(root, "dist", "falcon-quick-inject.js");
const removePath = path.join(root, "..", "falcon-launcher", "src", "remove.js");
const outPath = path.join(root, "dist", "falcon.user.js");

export const USERSCRIPT_MATCHES = ["https://sandbox.moomodding.io/*"];

export function makeUserscript(version, removeJs, injectJs) {
    const header = [
        "// ==UserScript==",
        "// @name         Falcon",
        "// @namespace    falcon",
        `// @version      ${version}`,
        "// @description  Falcon client for MooMoo.io on sandbox.moomodding.io",
        ...USERSCRIPT_MATCHES.map((m) => `// @match        ${m}`),
        "// @run-at       document-start",
        "// @grant        none",
        "// @noframes",
        "// ==/UserScript==",
        ""
    ].join("\n");
    return `${header}\n// Stops the original game scripts (same as the extension's remove.js).\n(function () {\n${removeJs}\n})();\n\n${injectJs}`;
}

async function run() {
    const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
    let injectJs;
    try {
        injectJs = await fs.readFile(injectPath, "utf8");
    } catch {
        throw new Error(`Missing ${injectPath}. Run "npm run build:inject" first.`);
    }
    const removeJs = await fs.readFile(removePath, "utf8");
    const output = makeUserscript(pkg.version, removeJs, injectJs);
    await fs.writeFile(outPath, output);
    console.log(`Built ${path.relative(process.cwd(), outPath)} (${(output.length / 1024).toFixed(0)} KB).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    run().catch((err) => {
        console.error(err.message);
        process.exit(1);
    });
}
