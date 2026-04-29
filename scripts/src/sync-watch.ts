import { syncToGithub } from "./sync-to-github.js";

const POLL_MS = Number(process.env.SYNC_POLL_MS ?? 15000);

let running = false;
let pending = false;
let stopping = false;

async function runSync(reason: string) {
  if (running) {
    pending = true;
    return;
  }
  running = true;
  console.log(`\n[watcher] sync triggered: ${reason}`);
  try {
    const result = await syncToGithub();
    if (result && result.uploaded === 0) {
      // quiet message already printed by syncToGithub
    }
  } catch (err) {
    console.error("[watcher] sync failed:", (err as Error).message);
  } finally {
    running = false;
    if (pending && !stopping) {
      pending = false;
      void runSync("queued");
    }
  }
}

console.log(`[watcher] polling sync every ${POLL_MS}ms (only changed files are uploaded).`);
await runSync("initial");

const interval = setInterval(() => {
  if (!stopping) void runSync("poll");
}, POLL_MS);

function shutdown() {
  if (stopping) return;
  stopping = true;
  clearInterval(interval);
  console.log("\n[watcher] stopping.");
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
