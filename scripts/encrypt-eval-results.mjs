import { createHash, randomBytes, webcrypto } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const { subtle } = webcrypto;
const encoder = new TextEncoder();

export const HKDF_INFO = encoder.encode("olabench-eval-v1");
export const SUMMARY_FILE_PATTERN = /^olabench_eval_summary_[A-Za-z0-9._-]+\.json$/;
export const PAYLOAD_VERSION = 1;

export function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function base64UrlEncode(value) {
  return Buffer.from(value).toString("base64url");
}

export function normalizeSummaryFile(value, jobId) {
  const raw = String(value || "").trim();
  if (SUMMARY_FILE_PATTERN.test(raw)) {
    return raw;
  }
  return `olabench_eval_summary_${jobId}.json`;
}

export function normalizeBundle(bundle) {
  const items = Array.isArray(bundle?.jobs) ? bundle.jobs : [];
  const jobs = items.map((job, index) => {
    const jobId = String(job?.job_id || job?.id || `job-${index + 1}`).trim();
    if (!jobId) {
      throw new Error(`Job at index ${index} is missing job_id`);
    }
    if (!job?.summary || typeof job.summary !== "object" || Array.isArray(job.summary)) {
      throw new Error(`Job ${jobId} is missing a summary object`);
    }
    return {
      job_id: jobId,
      summary_file: normalizeSummaryFile(job.summary_file, jobId),
      submitted_at: job.submitted_at || null,
      finished_at: job.finished_at || null,
      summary: job.summary,
    };
  });

  return { jobs };
}

export async function readBundleFromFile(bundleFile) {
  return normalizeBundle(JSON.parse(await readFile(bundleFile, "utf8")));
}

async function derivePayloadKey(token, salt, keyUsages) {
  const keyMaterial = await subtle.importKey(
    "raw",
    encoder.encode(token),
    "HKDF",
    false,
    ["deriveKey"],
  );

  return subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: HKDF_INFO,
    },
    keyMaterial,
    {
      name: "AES-GCM",
      length: 256,
    },
    false,
    keyUsages,
  );
}

export async function encryptBundle(bundle, token) {
  const plaintext = encoder.encode(JSON.stringify(normalizeBundle(bundle)));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await derivePayloadKey(token, salt, ["encrypt"]);
  const ciphertext = await subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    plaintext,
  );

  return {
    v: PAYLOAD_VERSION,
    alg: "AES-256-GCM",
    kdf: "HKDF-SHA-256",
    salt: base64UrlEncode(salt),
    iv: base64UrlEncode(iv),
    ciphertext: base64UrlEncode(new Uint8Array(ciphertext)),
  };
}

export async function writeEncryptedPayload(outputDir, payload) {
  await mkdir(outputDir, { recursive: true });
  const payloadFile = path.join(outputDir, "payload.json");
  await writeFile(payloadFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return payloadFile;
}
