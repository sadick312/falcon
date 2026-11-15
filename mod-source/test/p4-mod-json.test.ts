// P4 (F-09): mod.json has the fields the MooModding CLI writes (`moo init`) and reads (`moo push`), npm package
// `moomodding` 1.1.1: name, slug, type, version, entry, community, description, status.
import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const mod = JSON.parse(readFileSync(resolve(repo, "mod.json"), "utf8")) as Record<string, unknown>;

describe("mod.json", () => {
    it("has exactly the CLI's fields with the right types", () => {
        expect(Object.keys(mod).sort()).toEqual(["community", "description", "entry", "name", "slug", "status", "type", "version"]);
        for (const key of ["name", "slug", "type", "version", "entry", "description", "status"]) expect(typeof mod[key]).toBe("string");
        expect(typeof mod.community).toBe("boolean");
    });

    it("is a bundle replacement whose entry is the Quick Inject file, at the top of the upload folder", () => {
        expect(mod.type).toBe("bundle_replacement");
        expect(mod.entry).toBe("falcon-quick-inject.js");
        expect(mod.slug).toMatch(/^[a-z0-9_-]+$/);
        expect(mod.version).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it("has an npm script that builds the upload folder", () => {
        const pkg = JSON.parse(readFileSync(resolve(repo, "package.json"), "utf8")) as { scripts: Record<string, string> };
        expect(pkg.scripts["moo:package"]).toContain("inject:build");
        expect(pkg.scripts["moo:package"]).toContain("mod-source/packaging/moo-package.mjs");
    });
});
