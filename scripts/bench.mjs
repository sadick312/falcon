// npm run bench [filter...]: with no filter, every bench except defence, then the defence speed bench on its own (its
// 20 us budget fails from CPU contention when the other benches run beside it). With a filter, only that run, once.
import { spawnSync } from "child_process";
import { resolve } from "path";

const root = resolve(import.meta.dirname, "..");
const vitest = resolve(root, "node_modules/vitest/vitest.mjs");
const DEFENCE = "mod-source/bench/defence.bench-run.ts";
const args = process.argv.slice(2);

const run = (extra) =>
    spawnSync(process.execPath, [vitest, "run", "--config", "vitest.bench.config.mts", ...extra], { cwd: root, stdio: "inherit" }).status ??
    1;

if (args.length > 0) process.exit(run(args));

const rest = run(["--exclude", "**/defence.bench-run.ts"]);
const defence = run([DEFENCE]);
process.exit(rest || defence);
