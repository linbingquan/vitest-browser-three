#!/usr/bin/env node
/**
 * Run the browser test suite against several three.js versions.
 *
 * Local usage:
 *   node scripts/test-three-versions.mjs
 *   node scripts/test-three-versions.mjs --versions 0.184.0,0.188.0
 *   node scripts/test-three-versions.mjs --latest
 *
 * CI usage (one version per job):
 *   node scripts/test-three-versions.mjs --matrix            # prints JSON array
 *   node scripts/test-three-versions.mjs --version 0.184.0   # installs + tests
 *
 * The script installs `three` into node_modules with `--no-save
 * --no-package-lock`, so package.json and package-lock.json are never touched.
 * When run locally it restores the previously installed version afterwards.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const isCI = Boolean(process.env.CI);

// Keep this list in sync with the supported range (peerDependencies.three
// lower bound -> the version in devDependencies). `--latest` appends whatever
// npm currently publishes as `latest`. All listed versions pass on WebGL2:
// the library passes an explicit element count to every storage() node, which
// avoids three r0.184-r0.187 registering duplicate transform-feedback varyings.
const DEFAULT_VERSIONS = ["0.184.0", "0.185.1", "0.186.1", "0.187.0", "0.188.0"];

function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function runNpm(args, { capture = false } = {}) {
  return spawnSync(npmCommand, args, {
    cwd: root,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    env: process.env,
  });
}

function installedThreeVersion() {
  const manifest = path.join(root, "node_modules/three/package.json");
  if (!existsSync(manifest)) return null;
  return JSON.parse(readFileSync(manifest, "utf8")).version;
}

function latestThreeVersion() {
  const result = runNpm(["view", "three", "version"], { capture: true });
  if (result.status !== 0) {
    throw new Error(`npm view three version failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function installThree(version) {
  return runNpm([
    "install",
    "--no-save",
    "--no-package-lock",
    "--no-audit",
    "--no-fund",
    `three@${version}`,
  ]);
}

function printHelp() {
  console.log(`Usage: node scripts/test-three-versions.mjs [options]

Options:
  --versions <list>   Comma-separated three.js versions (default: ${DEFAULT_VERSIONS.join(", ")})
  --version <version> Test a single version (same as --versions <version>)
  --latest            Also include the version npm currently tags as latest
  --matrix            Print the version list as a JSON array (for GitHub Actions)
  --no-install        Test the version already in node_modules (no npm install)
  --no-restore        Do not restore the originally installed version afterwards
  -h, --help          Show this help
`);
}

function parseArgs(argv) {
  const options = {
    versions: [...DEFAULT_VERSIONS],
    includeLatest: false,
    matrix: false,
    install: true,
    restore: true,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      printHelp();
      process.exit(0);
    } else if (arg === "--versions" || arg === "--version") {
      const value = argv[++i];
      if (!value) throw new Error(`${arg} requires a value`);
      options.versions = value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    } else if (arg.startsWith("--versions=")) {
      options.versions = arg
        .slice("--versions=".length)
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    } else if (arg === "--latest") {
      options.includeLatest = true;
    } else if (arg === "--matrix") {
      options.matrix = true;
    } else if (arg === "--no-install") {
      options.install = false;
    } else if (arg === "--no-restore") {
      options.restore = false;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (options.includeLatest) {
    const latest = latestThreeVersion();
    if (!options.versions.includes(latest)) options.versions.push(latest);
  }

  options.versions = [...new Set(options.versions)].sort(compareVersions);
  if (options.versions.length === 0) {
    throw new Error("No three.js versions to test");
  }
  return options;
}

function writeSummary(rows) {
  const passed = rows.filter((row) => row.ok).length;
  const lines = [
    "## three.js compatibility",
    "",
    `Tested ${rows.length} version${rows.length === 1 ? "" : "s"}: **${passed} passed**, **${rows.length - passed} failed**.`,
    "",
    "| three.js | Result | Duration |",
    "| --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${row.version} | ${row.ok ? "✅ passed" : `❌ ${row.status}`} | ${row.duration.toFixed(1)}s |`,
    ),
    "",
  ];
  const markdown = lines.join("\n");
  console.log(`\n${markdown}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.matrix) {
    console.log(JSON.stringify(options.versions));
    return;
  }

  const originalVersion = installedThreeVersion();
  if (!originalVersion) {
    throw new Error("three is not installed. Run `npm install` first.");
  }

  console.log(`three.js versions to test: ${options.versions.join(", ")}`);
  if (options.versions.length > 1) {
    console.log(`Currently installed: three@${originalVersion}`);
  }

  const rows = [];
  try {
    for (const version of options.versions) {
      if (options.install) {
        console.log(`\n=== three@${version}: installing ===`);
        const install = installThree(version);
        if (install.status !== 0) {
          rows.push({ version, ok: false, status: "install failed", duration: 0 });
          continue;
        }
      }

      const actualVersion = installedThreeVersion();
      if (options.install && actualVersion !== version) {
        console.error(
          `Expected three@${version} after install, but found three@${actualVersion} in node_modules.`,
        );
        rows.push({ version, ok: false, status: "version mismatch", duration: 0 });
        continue;
      }

      console.log(`\n=== three@${actualVersion ?? version}: running tests ===`);
      const startedAt = performance.now();
      const result = runNpm(["test"]);
      const duration = (performance.now() - startedAt) / 1000;
      const ok = result.status === 0;
      rows.push({
        version: actualVersion ?? version,
        ok,
        status: ok ? "passed" : `tests failed (exit ${result.status})`,
        duration,
      });
    }
  } finally {
    if (options.restore && !isCI && options.install) {
      const current = installedThreeVersion();
      if (current !== originalVersion) {
        console.log(`\nRestoring three@${originalVersion}...`);
        const restored = installThree(originalVersion);
        if (restored.status !== 0) {
          console.error(`Failed to restore three@${originalVersion}.`);
          process.exitCode = 1;
        }
      }
    }
  }

  writeSummary(rows);
  if (rows.some((row) => !row.ok)) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
