import * as esbuild from "esbuild";
import fs from "node:fs/promises";
import inlineWorkerPlugin from "esbuild-plugin-inline-worker";

const minifiedInlineCssPlugin = {
    name: "minified-inline-css",
    setup(build) {
        build.onLoad({ filter: /\.css$/ }, async (args) => {
            const raw = await fs.readFile(args.path, "utf8");
            const { code } = await esbuild.transform(raw, { loader: "css", minify: true });
            return {
                contents: `(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(code.trim())}; document.head.appendChild(s); })();`,
                loader: "js"
            };
        });
    }
};

async function run() {
    await esbuild.build({
        entryPoints: ["src/index.ts"],
        bundle: true,
        minify: true,
        legalComments: "none",
        platform: "browser",
        define: { __FALCON_ADAPTIVE_ACCESSORIES__: String(process.env.FALCON_ADAPTIVE_ACCESSORIES === "1") },
        plugins: [minifiedInlineCssPlugin, inlineWorkerPlugin({
            format: "iife"
        })],
        outfile: "dist/bundle.js",
    });

    console.log("Built source files and bundled code.");
}

run();
