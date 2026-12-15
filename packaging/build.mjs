import * as esbuild from "esbuild";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function minifyHtml(raw) {
    return raw
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/>\s+</g, "><")
        .replace(/\s{2,}/g, " ")
        .trim();
}

async function copyFrontendFiles() {
    const clientDir = path.join(__dirname, "..", "deployment");
    await fs.mkdir(clientDir, { recursive: true });

    const [rawHtml, rawCss] = await Promise.all([
        fs.readFile(path.join(__dirname, "..", "public", "index.html"), "utf8"),
        fs.readFile(path.join(__dirname, "..", "public", "style.css"), "utf8")
    ]);
    const minHtml = minifyHtml(rawHtml);
    const { code: minCss } = await esbuild.transform(rawCss, { loader: "css", minify: true });

    await Promise.all([
        fs.writeFile(path.join(clientDir, "index.html"), minHtml, "utf8"),
        fs.writeFile(path.join(clientDir, "style.css"), minCss.trim(), "utf8")
    ]);
}

async function build() {
    const deploymentDir = path.join(__dirname, "..", "deployment");
    await fs.mkdir(deploymentDir, { recursive: true });

    await copyFrontendFiles();
    await fs.copyFile(path.join(__dirname, "..", "mod-source", "dist", "bundle.js"), path.join(deploymentDir, "bundle.js"));

    const [html, css, bundle] = await Promise.all(["index.html", "style.css", "bundle.js"].map(
        file => fs.readFile(path.join(deploymentDir, file), "utf8")
    ));
    // The bundle looks up DOM nodes during module evaluation, before initFalconClient().
    const quick = `(() => {
    if (window !== window.top || location.protocol !== "https:" ||
        (location.hostname !== "moomodding.io" && location.hostname !== "sandbox.moomodding.io") ||
        location.pathname !== "/" ||
        document.getElementById("falcon-shell")) return;
    document.open();
    document.write(${JSON.stringify(html)});
    document.close();
    document.documentElement.id = "falcon-shell";
    const style = document.createElement("style");
    style.textContent = ${JSON.stringify(css)};
    document.head.appendChild(style);
    ${bundle}
    window.initFalconClient();
})();\n`;
    const header = `// ==UserScript==
// @name         Falcon MooModding
// @namespace    https://github.com/sadick312/falcon
// @version      1.0.0
// @match        https://moomodding.io/*
// @match        https://sandbox.moomodding.io/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==
`;
    await fs.writeFile(path.join(deploymentDir, "falcon.inject.js"), quick);
    await fs.writeFile(path.join(deploymentDir, "falcon.user.js"), header + quick);
    const extension = path.join(deploymentDir, "extension");
    await fs.mkdir(extension, { recursive: true });
    const manifest = {
        manifest_version: 3,
        name: "Falcon MooModding",
        version: "1.0.0",
        content_scripts: [{
            matches: ["https://moomodding.io/*", "https://sandbox.moomodding.io/*"],
            js: ["falcon.inject.js"],
            run_at: "document_start",
            world: "MAIN"
        }]
    };
    await fs.writeFile(path.join(extension, "manifest.json"), JSON.stringify(manifest, null, 2));
    await fs.writeFile(path.join(extension, "falcon.inject.js"), quick);

    // Remove legacy duplicate extension/userscript artifacts so deployment/extension is the single extension.
    await fs.rm(path.join(deploymentDir, "extension-moomodding"), { recursive: true, force: true });
    await fs.rm(path.join(deploymentDir, "falcon-moomodding.user.js"), { force: true });

    console.log("Build complete (bundles + assets copied)");
}

build().catch((err) => {
    console.error(err);
    process.exit(1);
});
