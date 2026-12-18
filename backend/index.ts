import cors from "cors";
import express, { Request, Response } from "express";
import fs from "fs/promises";
import path from "path";
import { promisify } from "util";
import { gzip } from "zlib";

const gzipAsync = promisify(gzip);

const app = express();

app.use(cors({
    // moomodding.io and any of its subdomains (anchored: "evilmoomodding.io" must not match)
    origin: ["https://moomodding.io", /^https:\/\/([a-z0-9-]+\.)+moomodding\.io$/],
    allowedHeaders: ["authorization", "hardware_fingerprint", "content-type"]
}));

const ROOT_DIR = path.join(__dirname, "..");
const INDEX_HTML_PATH = path.join(ROOT_DIR, "public", "index.html");
const STYLE_CSS_PATH = path.join(ROOT_DIR, "public", "style.css");
const BUNDLE_JS_PATH = path.join(ROOT_DIR, "mod-source", "dist", "bundle.js");
const VERSIONS_PAYLOAD = { versions: { dev: "deployments/dev" }, latest: "dev" };

interface CachedAsset {
    mtimeMs: number;
    etag: string;
    raw: Buffer;
    gzip?: Promise<Buffer>;
}

const assetCache = new Map<string, CachedAsset>();
const pendingAssets = new Map<string, Promise<CachedAsset>>();

async function loadAsset(filePath: string): Promise<CachedAsset> {
    const pending = pendingAssets.get(filePath);
    if (pending) return pending;

    const task = (async (): Promise<CachedAsset> => {
        const stat = await fs.stat(filePath);
        const cached = assetCache.get(filePath);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.raw.length === stat.size) {
            return cached;
        }
        const raw = await fs.readFile(filePath);
        const entry: CachedAsset = {
            mtimeMs: stat.mtimeMs,
            etag: `W/"${raw.length.toString(16)}-${stat.mtimeMs.toString(16)}"`,
            raw
        };
        assetCache.set(filePath, entry);
        return entry;
    })();

    pendingAssets.set(filePath, task);
    try {
        return await task;
    } finally {
        pendingAssets.delete(filePath);
    }
}

async function serveCachedAsset(req: Request, res: Response, filePath: string, contentType: string) {
    try {
        res.vary("Accept-Encoding");
        const encoding = req.headers["accept-encoding"]
            ? req.acceptsEncodings("gzip", "identity")
            : "identity";
        if (!encoding) {
            res.status(406).end();
            return;
        }
        const entry = await loadAsset(filePath);

        res.setHeader("Content-Type", contentType);
        res.setHeader("ETag", entry.etag);
        res.setHeader("Cache-Control", req.headers.authorization ? "private, no-store" : "no-cache");
        // Validate the selected representation before skipping its body.
        if (req.fresh) {
            res.status(304).end();
            return;
        }
        if (encoding === "gzip") {
            // Only compress on demand. Concurrent requests share the same job.
            entry.gzip ??= gzipAsync(entry.raw, { level: 6 }).catch(error => {
                delete entry.gzip;
                throw error;
            });
            const compressed = await entry.gzip;
            res.setHeader("Content-Encoding", "gzip");
            res.send(compressed);
        } else {
            res.send(entry.raw);
        }
    } catch (error) {
        if (res.headersSent) return;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ENOTDIR") {
            res.status(404).end();
            return;
        }
        res.removeHeader("ETag");
        console.error("[Falcon] Asset loading failed", error);
        res.status(500).end();
    }
}

app.get("/versions.json", (_, res) => {
    res.json(VERSIONS_PAYLOAD);
});

app.get("/deployments/dev/index.html", (req, res) => {
    void serveCachedAsset(req, res, INDEX_HTML_PATH, "text/html; charset=utf-8");
});

app.get("/deployments/dev/style.css", (req, res) => {
    void serveCachedAsset(req, res, STYLE_CSS_PATH, "text/css; charset=utf-8");
});

app.get("/deployments/dev/bundle.js", (req, res) => {
    void serveCachedAsset(req, res, BUNDLE_JS_PATH, "application/javascript; charset=utf-8");
});

// Loopback only: the launcher uses http://localhost:8080; nothing else on the network should reach this dev server.
// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback instead of throwing.
app.listen(8080, "127.0.0.1", (error?: Error) => {
    if (error) throw error;
    console.log("Listening on http://127.0.0.1:8080");
});