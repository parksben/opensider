// Shared scaffolding for the verification scripts that need a real Chromium with the
// extension loaded, the native host registered, and an agent to talk to.
//
// Everything lives in a throwaway sandbox: a temp home for the host (its `~/.opensider`
// state never touches the user's), a temp Chromium profile, and a fake ACP agent posing as
// the `copilot` CLI. Chromium's own build reads native messaging manifests from inside the
// profile directory (a sandboxed HOME is ignored), which keeps the user's browser setup
// untouched.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function loadPlaywright() {
  try {
    return createRequire(import.meta.url)("playwright");
  } catch {
    // A global install, or whatever `npx playwright` left in its cache.
    const candidates = [];
    try {
      const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
      candidates.push(join(globalRoot, "playwright"));
    } catch {
      // npm unavailable — keep probing the cache
    }
    const npxRoot = join(homedir(), ".npm", "_npx");
    if (existsSync(npxRoot)) {
      for (const dir of readdirSync(npxRoot)) candidates.push(join(npxRoot, dir, "node_modules", "playwright"));
    }
    for (const candidate of candidates) {
      const entry = join(candidate, "index.js");
      if (existsSync(entry)) return createRequire(pathToFileURL(entry))("playwright");
    }
    throw new Error("playwright not found: install it globally, or run `npx playwright --version` once");
  }
}

/** Playwright's already-cached Chromium build, if there is one. */
export function cachedChromium() {
  // 排障用：直接指定一个浏览器可执行文件（见 opensider-development skill 的验证脚本说明）。
  if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
  const cache = join(homedir(), "Library", "Caches", "ms-playwright");
  if (!existsSync(cache)) return undefined;
  const dir = readdirSync(cache)
    .filter((name) => name.startsWith("chromium-"))
    .sort()
    .pop();
  if (!dir) return undefined;
  // Newer Playwright builds ship arm64 Chrome for Testing instead of Chromium under
  // chrome-mac; both layouts have to resolve or the harness silently falls back to a
  // browser that ignores --load-extension.
  const layouts = [
    ["chrome-mac-arm64", "Google Chrome for Testing.app", "Google Chrome for Testing"],
    ["chrome-mac", "Chromium.app", "Chromium"],
    ["chrome-mac-x64", "Google Chrome for Testing.app", "Google Chrome for Testing"],
  ];
  for (const [platform, bundle, binary] of layouts) {
    const bin = join(cache, dir, platform, bundle, "Contents", "MacOS", binary);
    if (existsSync(bin)) return bin;
  }
  return undefined;
}

/** The unpacked extension's id, derived from the key in its manifest. */
export function extensionIdFromDist(dist) {
  const key = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")).key;
  const digest = createHash("sha256").update(Buffer.from(key, "base64")).digest().subarray(0, 16);
  return [...digest].map((byte) => "abcdefghijklmnop"[byte >> 4] + "abcdefghijklmnop"[byte & 15]).join("");
}

/**
 * Sets up a sandbox: builds the host binary, installs the fake agent where detection looks
 * first, and writes the native messaging manifest into a fresh Chromium profile.
 *
 *   const sandbox = createSandbox({ root, prefix: "opensider-queue-" });
 *   const context = await chromium.launchPersistentContext(sandbox.profile, {
 *     args: [--disable-extensions-except=${dist}, --load-extension=${dist}], env: {...},
 *   });
 */
export function createSandbox({ root, prefix, dist, hostVersion }) {
  const sandbox = mkdtempSync(join(tmpdir(), prefix));
  const home = join(sandbox, "home");
  const hostBin = join(sandbox, "runtime", "opensider");
  const tracePath = join(sandbox, "agent-trace.jsonl");
  // The agent search order starts with the OpenSider-owned ACP bin dirs and only then walks
  // the version managers and PATH, so the stub has to live there to win over a real copilot.
  const stubDir = join(home, ".opensider", "runtime", "claude-acp", "node_modules", ".bin");
  mkdirSync(stubDir, { recursive: true });
  mkdirSync(home, { recursive: true });

  // hostVersion 让 Host 报一个旧版本号：用来验「扩展比 Host 新」时的提示（见
  // scripts/verify-host-skew.mjs）。不传就照常编成 dev。
  const buildArgs = ["build", "-o", hostBin];
  if (hostVersion) buildArgs.push("-ldflags", `-X github.com/parksben/opensider/internal/version.Version=v${hostVersion.replace(/^v/, "")}`);
  buildArgs.push("./cmd/opensider");
  execFileSync("go", buildArgs, { cwd: root, stdio: "inherit" });

  const stub = join(stubDir, "copilot");
  // Copy the fake agent into the sandbox home: Chrome-launched native hosts cannot read
  // files under a TCC-protected Desktop path without an OS prompt, which leaves Node's
  // module loader blocked on open(). Running from the sandbox keeps verification isolated.
  const fakeAgent = join(sandbox, "fake-acp-agent.mjs");
  copyFileSync(join(root, "scripts", "fake-acp-agent.mjs"), fakeAgent);
  writeFileSync(stub, `#!/bin/sh\nexec node "${fakeAgent}" "$@"\n`);
  chmodSync(stub, 0o755);

  // The host runs with the sandbox home so none of the user's OpenSider state is touched.
  const launcher = join(sandbox, "launch-host.sh");
  writeFileSync(launcher, `#!/bin/sh\nexport HOME="${home}"\nexport OPENSIDER_DISABLE_DAEMON_SERVICE=1\nexec "${hostBin}"\n`);
  chmodSync(launcher, 0o755);

  const extensionId = extensionIdFromDist(dist);
  const profile = mkdtempSync(join(tmpdir(), `${prefix}profile-`));
  const manifestDir = join(profile, "NativeMessagingHosts");
  mkdirSync(manifestDir, { recursive: true });
  writeFileSync(
    join(manifestDir, "com.opensider.host.json"),
    JSON.stringify(
      {
        name: "com.opensider.host",
        description: "OpenSider native host (verification)",
        path: launcher,
        type: "stdio",
        allowed_origins: [`chrome-extension://${extensionId}/`],
      },
      null,
      2,
    ),
  );

  return {
    dir: sandbox,
    home,
    hostBin,
    profile,
    tracePath,
    extensionId,
    workspace: join(home, ".opensider", "workspace"),
    uploads: join(home, ".opensider", "workspace", "browser", "uploads"),
  };
}

/**
 * Runs headed by default: "verify it the way a user would" needs a real UI (occlusion, focus
 * and visibility behave differently without one). Set `HEADLESS=1` to run without a window.
 */
export const HEADED = process.env.HEADLESS !== "1";

/** Launches the sandboxed browser with the extension loaded. */
export async function launchSandbox(chromium, { dist, sandbox, env = {} }) {
  return chromium.launchPersistentContext(sandbox.profile, {
    headless: !HEADED,
    executablePath: cachedChromium(),
    // Extension pages ship a strict CSP (`script-src 'self'`); Playwright's waitForFunction
    // evaluates through eval in the page world, which that CSP rejects.
    bypassCSP: true,
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
    // An endpoint-injected NODE_OPTIONS preload can stall the fake agent's node startup;
    // keep the sandbox processes clean.
    env: { ...process.env, NODE_OPTIONS: "", ...env },
  });
}

/** The service worker, waiting for it if this is the first launch. */
export async function waitForWorker(context, timeout = 30_000) {
  const existing = context.serviceWorkers();
  const worker = existing[0] ?? (await context.waitForEvent("serviceworker", { timeout }));
  // Playwright can attach to the worker before the extension APIs are injected; evaluating
  // `chrome.*` too early throws "chrome is not defined", so wait until the APIs are there.
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await worker.evaluate(() => typeof chrome !== "undefined" && typeof chrome.runtime?.id === "string")) return worker;
    } catch {
      // The worker may still be booting; keep polling until the deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the extension service worker never exposed the chrome APIs");
}

export function check(name, ok, detail = "", results = []) {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  return ok;
}
