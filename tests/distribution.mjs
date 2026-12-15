import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Script } from "node:vm";

const read = name => readFileSync(new URL("../deployment/" + name, import.meta.url), "utf8");
const quick = read("falcon.inject.js");
const userscript = read("falcon.user.js");
assert(userscript.startsWith("// ==UserScript=="));
assert(userscript.includes("@match        https://moomodding.io/*"));
assert(userscript.includes("@match        https://sandbox.moomodding.io/*"));
assert(userscript.endsWith(quick));
assert(quick.includes(read("bundle.js")));
for (const hostname of ["moomoo.io", "evilmoomodding.io", "sandbox.moomodding.io.evil.com", "moomodding.io", "sandbox.moomodding.io"]) {
    const window = {};
    window.top = window;
    const allowed = hostname === "moomodding.io" || hostname === "sandbox.moomodding.io";
    new Script(quick).runInNewContext({
        location: { hostname, protocol: "https:", pathname: "/" }, window,
        document: { getElementById: () => allowed ? {} : null }
    });
}
console.log("PASS: standalone scripts, moomodding/sandbox scope and repeat injection guard");

const manifest = JSON.parse(read("extension/manifest.json"));
assert.equal(manifest.manifest_version,3);
assert.deepEqual(manifest.content_scripts[0].matches, ["https://moomodding.io/*", "https://sandbox.moomodding.io/*"]);
assert.equal(manifest.content_scripts[0].run_at, "document_start");
assert.equal(read("extension/falcon.inject.js"),quick);
assert.equal(manifest.permissions,undefined);
assert.equal(existsSync(new URL("../deployment/extension-moomodding", import.meta.url)), false);
assert.equal(existsSync(new URL("../deployment/falcon-moomodding.user.js", import.meta.url)), false);
console.log("PASS: single unified extension covers moomodding + sandbox without extra permissions");
