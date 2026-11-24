/**
 * Falcon's version, shown in the menu header and recorded in packet logs. Keep it equal to "version" in package.json,
 * mod-source/package.json, falcon-launcher/manifest.json, mod.json and the title screen in public/index.html
 * (test/version-consistency.test.ts checks this).
 */
export const FALCON_VERSION = "1.1.0";

/** The label the menu and packet logs show, e.g. "v1.1.0" (classic Falcon style, no "-pub"). */
export const FALCON_VERSION_LABEL = `v${FALCON_VERSION}`;
