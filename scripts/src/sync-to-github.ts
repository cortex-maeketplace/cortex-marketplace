import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import ignore from "ignore";

const TOKEN = process.env.GITHUB_TOKEN;
const OWNER = process.env.GITHUB_OWNER ?? "cortex-maeketplace";
const REPO = process.env.GITHUB_REPO ?? "cortex-marketplace";
const BRANCH = process.env.GITHUB_BRANCH ?? "main";
const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const API = "https://api.github.com";
const baseHeaders: Record<string, string> = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "replit-sync-script",
};

async function gh<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url.startsWith("http") ? url : `${API}${url}`, {
    method,
    headers: { ...baseHeaders, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${method} ${url} -> ${res.status}: ${text.slice(0, 500)}`);
  }
  return res.json() as Promise<T>;
}

function buildIgnore(): ReturnType<typeof ignore> {
  const ig = ignore();
  const giPath = path.join(ROOT, ".gitignore");
  if (fs.existsSync(giPath)) {
    ig.add(fs.readFileSync(giPath, "utf8"));
  }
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

type LocalFile = { rel: string; full: string; size: number };

function walk(dir: string, ig: ReturnType<typeof ignore>, rel = ""): LocalFile[] {
  const out: LocalFile[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (ig.ignores(r) || ig.ignores(`${r}/`)) continue;
    if (entry.isDirectory()) {
      out.push(...walk(full, ig, r));
    } else if (entry.isFile()) {
      const size = fs.statSync(full).size;
      if (size > 25 * 1024 * 1024) {
        console.log(`Skip large file (${size} bytes): ${r}`);
        continue;
      }
      out.push({ rel: r, full, size });
    }
  }
  return out;
}

function gitBlobSha(buf: Buffer): string {
  const header = `blob ${buf.length}\0`;
  const hash = crypto.createHash("sha1");
  hash.update(header);
  hash.update(buf);
  return hash.digest("hex");
}

type RemoteTreeEntry = { path: string; mode: string; type: string; sha: string };

async function getRemoteTree(): Promise<{
  commitSha: string | null;
  treeMap: Map<string, string>;
}> {
  try {
    const ref = await gh<{ object: { sha: string } }>(
      "GET",
      `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`,
    );
    const commit = await gh<{ tree: { sha: string } }>(
      "GET",
      `/repos/${OWNER}/${REPO}/git/commits/${ref.object.sha}`,
    );
    const tree = await gh<{ tree: RemoteTreeEntry[]; truncated: boolean }>(
      "GET",
      `/repos/${OWNER}/${REPO}/git/trees/${commit.tree.sha}?recursive=1`,
    );
    if (tree.truncated) {
      console.warn("Remote tree was truncated; sync may push extra files.");
    }
    const map = new Map<string, string>();
    for (const t of tree.tree) {
      if (t.type === "blob") map.set(t.path, t.sha);
    }
    return { commitSha: ref.object.sha, treeMap: map };
  } catch (err) {
    const msg = (err as Error).message;
    if (msg.includes("404")) return { commitSha: null, treeMap: new Map() };
    throw err;
  }
}

export async function syncToGithub(): Promise<{ commitSha: string | null; uploaded: number; unchanged: number } | null> {
  console.log(`Syncing workspace -> github.com/${OWNER}/${REPO}@${BRANCH}`);
  const ig = buildIgnore();
  const local = walk(ROOT, ig);
  console.log(`Local files: ${local.length}`);

  const { commitSha: parentSha, treeMap: remote } = await getRemoteTree();
  console.log(`Remote files: ${remote.size}${parentSha ? ` (parent ${parentSha.slice(0, 7)})` : " (empty repo)"}`);

  const tree: { path: string; mode: "100644"; type: "blob"; sha: string }[] = [];
  const toUpload: { rel: string; full: string }[] = [];

  for (const f of local) {
    const buf = fs.readFileSync(f.full);
    const sha = gitBlobSha(buf);
    const remoteSha = remote.get(f.rel);
    if (remoteSha === sha) {
      tree.push({ path: f.rel, mode: "100644", type: "blob", sha });
    } else {
      toUpload.push({ rel: f.rel, full: f.full });
    }
  }

  console.log(`Unchanged: ${tree.length}, to upload: ${toUpload.length}`);

  if (toUpload.length === 0 && parentSha) {
    console.log("Nothing to sync.");
    return { commitSha: null, uploaded: 0, unchanged: tree.length };
  }

  // Upload changed blobs (concurrent)
  let done = 0;
  const concurrency = 8;
  const queue = [...toUpload];
  async function worker() {
    while (queue.length) {
      const f = queue.shift();
      if (!f) return;
      const buf = fs.readFileSync(f.full);
      const blob = await gh<{ sha: string }>("POST", `/repos/${OWNER}/${REPO}/git/blobs`, {
        content: buf.toString("base64"),
        encoding: "base64",
      });
      tree.push({ path: f.rel, mode: "100644", type: "blob", sha: blob.sha });
      done++;
      if (done % 25 === 0 || done === toUpload.length) {
        console.log(`  uploaded ${done}/${toUpload.length}`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  console.log("Creating tree...");
  const newTree = await gh<{ sha: string }>("POST", `/repos/${OWNER}/${REPO}/git/trees`, { tree });

  console.log("Creating commit...");
  const message = `chore: sync from Replit @ ${new Date().toISOString()}`;
  const commit = await gh<{ sha: string }>("POST", `/repos/${OWNER}/${REPO}/git/commits`, {
    message,
    tree: newTree.sha,
    parents: parentSha ? [parentSha] : [],
  });

  console.log("Updating ref...");
  if (parentSha) {
    await gh("PATCH", `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, {
      sha: commit.sha,
      force: false,
    });
  } else {
    await gh("POST", `/repos/${OWNER}/${REPO}/git/refs`, {
      ref: `refs/heads/${BRANCH}`,
      sha: commit.sha,
    });
  }

  console.log(`\nDone! Commit ${commit.sha.slice(0, 7)} pushed.`);
  console.log(`View: https://github.com/${OWNER}/${REPO}/commit/${commit.sha}`);
  return { commitSha: commit.sha, uploaded: toUpload.length, unchanged: tree.length - toUpload.length };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  syncToGithub().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
