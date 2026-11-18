// The userscript build (packaging/build-userscript.mjs): correct metadata, the script remover before the Quick Inject
// code, and the built file (when present) matches the Quick Inject file it wraps.
import { existsSync, readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs build script without type declarations
import { makeUserscript, USERSCRIPT_MATCHES } from "../packaging/build-userscript.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const userscriptFile = resolve(here, "../dist/falcon.user.js");
const injectFile = resolve(here, "../dist/falcon-quick-inject.js");

describe("userscript build", () => {
    it("writes the metadata block, then the remover, then the inject code", () => {
        const out: string = makeUserscript("9.9.9", "/*REMOVE*/", "/*INJECT*/");
        expect(out.startsWith("// ==UserScript==\n")).toBe(true);
        expect(out).toContain("// @version      9.9.9");
        expect(out).toContain("// @run-at       document-start");
        expect(out).toContain("// @grant        none");
        for (const m of USERSCRIPT_MATCHES) expect(out).toContain(`// @match        ${m}`);
        expect(out.indexOf("// ==/UserScript==")).toBeLessThan(out.indexOf("/*REMOVE*/"));
        expect(out.indexOf("/*REMOVE*/")).toBeLessThan(out.indexOf("/*INJECT*/"));
    });

    it.skipIf(!existsSync(userscriptFile) || !existsSync(injectFile))("built file wraps the current Quick Inject build", () => {
        const out = readFileSync(userscriptFile, "utf8");
        expect(out.endsWith(readFileSync(injectFile, "utf8"))).toBe(true);
    });
});
