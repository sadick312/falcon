import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { FALCON_VERSION, FALCON_VERSION_LABEL } from "../src/constants/version";

const root = path.join(import.meta.dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const jsonVersion = (file: string) => (JSON.parse(read(file)) as { version: string }).version;

describe("Falcon version", () => {
    it("is the same in every file that states it", () => {
        expect(FALCON_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
        expect(FALCON_VERSION_LABEL).toBe(`v${FALCON_VERSION}-pub`);
        for (const file of ["package.json", "mod-source/package.json", "falcon-launcher/manifest.json", "mod.json"]) {
            expect(jsonVersion(file), file).toBe(FALCON_VERSION);
        }
        expect(read("public/index.html")).toContain(`>V${FALCON_VERSION}-PUB<`);
    });
});
