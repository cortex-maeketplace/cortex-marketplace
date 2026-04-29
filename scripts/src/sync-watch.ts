import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";
import { syncToGithub } from "./sync-to-github.js";

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const DEBOUNCE_MS = Number(process.env.SYNC_DEBOUNCE_MS ?? 5000);

function buildIgnore(): ReturnType<typeof ignore> {
  const ig = ignore();
  const giPath = path.join(ROOT, ".gitignore");
  if (fs.existsSync(giPath)) ig.add(fs.readFileSync(giPath, "utf8"));
  ig.add([
    ".git",
    ".local",
    ".cache",
    ".upm",
    ".pythonlibs",
    ".config",
    ".npm",
    ".pnpm-store",
    "node_modules",
    "*.tsbuildinfo",
    "dist",
    "tmp",
    "attached_assets",
    ".replit-artifact/build",
  ]);
  return ig;
}

const ig = buildIgnore();

function shouldIgnore(rel: string): boolean {
  if (!rel) return true;
  return ig.ignores(rel) || ig.ignores(`${rel}/`);
}

let timer: NodeJS.Timeout | null = null;
let running = false;
let pendingAfterRun = false;

async function runSync(reason: string) {
  if (running) {
    pendingAfterRun = true;
    return;
  }
  running = true;
  console.log(`\n[watcher] sync triggered: ${reason}`);
  try {
    await syncToGithub();
  } catch (err) {
    console.error("[watcher] sync failed:", (err as Error).message);
  } finally {
    running = false;
    if (pendingAfterRun) {
      pendingAfterRun = false;
      schedule("queued changes");
    }
  }
}

function schedule(reason: string) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runSync(reason);
  }, DEBOUNCE_MS);
}

console.log(`[watcher] watching ${ROOT}`);
console.log(`[watcher] debounce ${DEBOUNCE_MS}ms — initial sync first...`);

await runSync("initial");

try {
  fs.watch(ROOT, { recursive: true, persistent: true }, (_event, filename) => {
    if (!filename) return;
    const rel = filename.toString().replace(/\\/g, "/");
    if (shouldIgnore(rel)) return;
    schedule(`change: ${rel}`);
  });
  console.log("[watcher] ready. Edits will sync automatically.");
} catch (err) {
  console.error("[watcher] failed to start file watcher:", (err as Error).message);
  process.exit(1);
}

process.on("SIGINT", () => {
  console.log("\n[watcher] stopping.");
  process.exit(0);
});
process.on("SIGTERM", () => {
  console.log("\n[watcher] stopping.");
  process.exit(0);
});
