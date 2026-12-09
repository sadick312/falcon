import cors from "cors";
import express from "express";
import path from "path";

const app = express();

app.use(cors({
    // moomodding.io and any of its subdomains (anchored: "evilmoomodding.io" must not match)
    origin: ["https://moomodding.io", /^https:\/\/([a-z0-9-]+\.)+moomodding\.io$/],
    allowedHeaders: ["authorization", "hardware_fingerprint", "content-type"]
}));

app.get("/versions.json", (_, res) => {
    res.json({ versions: { dev: "deployments/dev" }, latest: "dev" });
});

app.get("/deployments/dev/index.html", (_, res) => {
    res.sendFile(path.join(__dirname, "..", "public", "index.html"));
});

app.get("/deployments/dev/style.css", (_, res) => {
    res.sendFile(path.join(__dirname, "..", "public", "style.css"));
});

app.get("/deployments/dev/bundle.js", (_, res) => {
    res.sendFile(path.join(__dirname, "..", "mod-source", "dist", "bundle.js"));
});

// Loopback only: the launcher uses http://localhost:8080; nothing else on the network should reach this dev server.
// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback instead of throwing.
app.listen(8080, "127.0.0.1", (error?: Error) => {
    if (error) throw error;
    console.log("Listening on http://127.0.0.1:8080");
});