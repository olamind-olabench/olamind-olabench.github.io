#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  encryptBundle,
  normalizeBundle,
  readBundleFromFile,
  tokenHash,
  writeEncryptedPayload,
} from "./encrypt-eval-results.mjs";

function printHelp() {
  console.log(`
Usage:
  node scripts/publish-private-bundle.mjs --token <token> [--bundle-file <file>] [--bundle-root <dir>] [--output-dir <dir>]

Options:
  --token        Plaintext OLABENCH_EVAL_ACCESS_TOKEN
  --bundle-file  Explicit path to one private bundle JSON
  --bundle-root  Directory that stores private bundles, default: ../olamind-olabench-private/bundles
  --output-dir   Explicit output directory for payload.json
  --help         Show this help message
`);
}

function parseArgs(argv) {
  const args = {
    token: "",
    bundleFile: "",
    bundleRoot: "",
    outputDir: "",
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];
    if (current === "--token") {
      args.token = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (current === "--bundle-file") {
      args.bundleFile = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (current === "--bundle-root") {
      args.bundleRoot = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (current === "--output-dir") {
      args.outputDir = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (current === "--help" || current === "-h") {
      args.help = true;
      continue;
    }
    throw new Error(`Unknown argument: ${current}`);
  }

  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (!args.token) {
    throw new Error("--token is required");
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.dirname(scriptDir);
  const repoRoot = path.dirname(projectRoot);
  const hash = tokenHash(args.token);
  const bundleRoot = args.bundleRoot
    ? path.resolve(process.cwd(), args.bundleRoot)
    : path.join(repoRoot, "olamind-olabench-private", "bundles");
  const bundleFile = args.bundleFile
    ? path.resolve(process.cwd(), args.bundleFile)
    : path.join(bundleRoot, `${hash}.json`);
  const outputDir = args.outputDir
    ? path.resolve(process.cwd(), args.outputDir)
    : path.join(projectRoot, "static", "eval-results", hash);

  const bundle = normalizeBundle(await readBundleFromFile(bundleFile));
  const encryptedPayload = await encryptBundle(bundle, args.token);
  const payloadFile = await writeEncryptedPayload(outputDir, encryptedPayload);

  console.log(JSON.stringify({
    action: "publish-private-bundle",
    token_hash: hash,
    bundle_file: bundleFile,
    output_dir: outputDir,
    payload_file: payloadFile,
    job_count: bundle.jobs.length,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
