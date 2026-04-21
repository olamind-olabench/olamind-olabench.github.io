const SUMMARY_ORDER = [
  "Dialogue Quality",
  "Policy Compliance",
  "Tool Calling",
  "Critical Business Risk Rate",
  "Hallucination Rate",
  "Response Length",
  "CoT Length",
  "Overall Score",
];
const SUMMARY_FILE_PATTERN = /^olabench_eval_summary_[A-Za-z0-9._-]+\.json$/;
const RESULT_ROOT = "static/eval-results";
const PAYLOAD_FILE_NAME = "payload.json";
const PAYLOAD_VERSION = 1;
const HKDF_INFO = new TextEncoder().encode("olabench-eval-v1");
const JOBS_PER_PAGE = 4;

let currentJobId = null;
let currentJobPage = 1;
let currentTokenHash = "";
let loadedAccessToken = "";
let jobsCache = [];
let selectedSummary = null;
let selectedSummaryFile = "";
let tokenInputTimer = null;

function byId(id) {
  return document.getElementById(id);
}

function getAccessToken() {
  return byId("access-token").value.trim();
}

function setFeedback(message, isError = false) {
  const feedback = byId("submit-feedback");
  feedback.textContent = message || "";
  feedback.classList.toggle("is-error", isError);
}

function setJobListHint(message) {
  byId("job-list-hint").textContent = message || "";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function renderSummary(summary) {
  const section = byId("summary-section");
  const empty = byId("summary-empty");
  const grid = byId("summary-grid");
  const downloadButton = byId("download-summary-button");

  if (!summary) {
    section.hidden = true;
    empty.hidden = false;
    grid.innerHTML = "";
    downloadButton.disabled = true;
    byId("summary-section-anchor").hidden = true;
    return;
  }

  grid.innerHTML = SUMMARY_ORDER
    .filter((key) => Object.prototype.hasOwnProperty.call(summary, key))
    .map((key) => `
      <article class="paper-summary-card${key === "Overall Score" ? " is-overall" : ""}">
        <span class="metric-label">${escapeHtml(key)}</span>
        <strong class="metric-value">${escapeHtml(summary[key])}</strong>
      </article>
    `)
    .join("");

  downloadButton.disabled = false;
  section.hidden = false;
  empty.hidden = true;
  byId("summary-section-anchor").hidden = false;
}

function clearSummary({ keepSelection = false } = {}) {
  selectedSummary = null;
  selectedSummaryFile = "";
  renderSummary(null);
  if (!keepSelection) {
    currentJobId = null;
    updateSelectedJobUrl(null);
    renderJobList();
  }
}

function totalJobPages(jobs) {
  return Math.max(1, Math.ceil(jobs.length / JOBS_PER_PAGE));
}

function clampJobPage(jobs) {
  currentJobPage = Math.min(Math.max(1, currentJobPage), totalJobPages(jobs));
}

function renderJobPagination(jobs) {
  const pagination = byId("job-pagination");
  const prevButton = byId("job-page-prev");
  const nextButton = byId("job-page-next");
  const label = byId("job-page-label");
  const totalPages = totalJobPages(jobs);

  if (jobs.length <= JOBS_PER_PAGE) {
    pagination.hidden = true;
    label.textContent = "Page 1 / 1";
    prevButton.disabled = true;
    nextButton.disabled = true;
    return;
  }

  clampJobPage(jobs);
  pagination.hidden = false;
  label.textContent = `Page ${currentJobPage} / ${totalPages}`;
  prevButton.disabled = currentJobPage <= 1;
  nextButton.disabled = currentJobPage >= totalPages;
}

function normalizeSummaryFile(value, jobId) {
  const raw = String(value || "").trim();
  if (SUMMARY_FILE_PATTERN.test(raw)) {
    return raw;
  }
  return `olabench_eval_summary_${jobId}.json`;
}

function normalizeJob(job, index) {
  const jobId = String(job?.job_id || job?.id || `job-${index + 1}`).trim();
  if (!jobId) {
    return null;
  }

  const summary = job?.summary;
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return null;
  }

  return {
    job_id: jobId,
    summary_file: normalizeSummaryFile(job?.summary_file, jobId),
    submitted_at: job?.submitted_at || null,
    finished_at: job?.finished_at || null,
    summary,
  };
}

function normalizeJobs(payload) {
  const items = Array.isArray(payload?.jobs) ? payload.jobs : [];
  return items
    .map(normalizeJob)
    .filter(Boolean);
}

function sortJobs(jobs) {
  return [...jobs].sort((left, right) => {
    const leftKey = `${left.finished_at || left.submitted_at || ""}-${left.job_id}`;
    const rightKey = `${right.finished_at || right.submitted_at || ""}-${right.job_id}`;
    return rightKey.localeCompare(leftKey);
  });
}

function jobSearchQuery() {
  return byId("job-search-input").value.trim().toLowerCase();
}

function filteredJobs() {
  const query = jobSearchQuery();
  if (!query) {
    return jobsCache;
  }
  return jobsCache.filter((job) => {
    const haystack = `${job.job_id || ""} ${job.summary_file || ""}`.toLowerCase();
    return haystack.includes(query);
  });
}

function renderJobList() {
  const list = byId("job-list");
  const empty = byId("job-list-empty");
  const jobs = filteredJobs();

  if (!jobsCache.length) {
    list.hidden = true;
    list.innerHTML = "";
    empty.hidden = false;
    empty.textContent = "No runs available yet.";
    renderJobPagination([]);
    return;
  }

  if (!jobs.length) {
    list.hidden = true;
    list.innerHTML = "";
    empty.hidden = false;
    empty.textContent = "No runs match the current search.";
    renderJobPagination([]);
    return;
  }

  clampJobPage(jobs);
  const startIndex = (currentJobPage - 1) * JOBS_PER_PAGE;
  const pageJobs = jobs.slice(startIndex, startIndex + JOBS_PER_PAGE);

  list.innerHTML = pageJobs.map((job) => `
    <button
      type="button"
      class="job-list-item${job.job_id === currentJobId ? " is-selected" : ""}"
      data-job-id="${escapeHtml(job.job_id)}"
    >
      <div class="job-list-row">
        <div>
          <span class="job-list-id">${escapeHtml(job.job_id)}</span>
        </div>
      </div>
      <p class="job-list-message">${escapeHtml(job.summary_file)}</p>
    </button>
  `).join("");

  empty.hidden = true;
  list.hidden = false;
  renderJobPagination(jobs);
}

function updateSelectedJobUrl(jobId) {
  const nextUrl = new URL(window.location.href);
  if (jobId) {
    nextUrl.searchParams.set("job", jobId);
  } else {
    nextUrl.searchParams.delete("job");
  }
  window.history.replaceState({}, "", nextUrl);
}

function selectedJobIdFromUrl() {
  const url = new URL(window.location.href);
  return url.searchParams.get("job");
}

async function sha256Hex(value) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error("This page requires a secure browser context.");
  }

  const encoded = new TextEncoder().encode(value);
  const digest = await window.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function base64UrlToBytes(value) {
  const normalized = String(value || "")
    .replaceAll("-", "+")
    .replaceAll("_", "/");
  const padding = normalized.length % 4 ? "=".repeat(4 - (normalized.length % 4)) : "";
  const binary = window.atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function derivePayloadKey(accessToken, saltBytes) {
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(accessToken),
    "HKDF",
    false,
    ["deriveKey"],
  );

  return window.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: saltBytes,
      info: HKDF_INFO,
    },
    keyMaterial,
    {
      name: "AES-GCM",
      length: 256,
    },
    false,
    ["decrypt"],
  );
}

async function decryptPayload(envelope, accessToken) {
  if (!envelope || typeof envelope !== "object") {
    throw new Error("Encrypted results payload is missing.");
  }
  if (envelope.v !== PAYLOAD_VERSION) {
    throw new Error("Encrypted results payload version is not supported.");
  }
  if (envelope.alg !== "AES-256-GCM" || envelope.kdf !== "HKDF-SHA-256") {
    throw new Error("Encrypted results payload metadata is invalid.");
  }

  try {
    const saltBytes = base64UrlToBytes(envelope.salt);
    const ivBytes = base64UrlToBytes(envelope.iv);
    const ciphertextBytes = base64UrlToBytes(envelope.ciphertext);
    const key = await derivePayloadKey(accessToken, saltBytes);
    const plaintextBuffer = await window.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: ivBytes,
      },
      key,
      ciphertextBytes,
    );
    return JSON.parse(new TextDecoder().decode(plaintextBuffer));
  } catch (error) {
    throw new Error("Unable to decrypt runs for the current access token.");
  }
}

function buildResultUrl(tokenHash, fileName = PAYLOAD_FILE_NAME) {
  return `${RESULT_ROOT}/${tokenHash}/${encodeURIComponent(fileName)}`;
}

function findJob(jobId) {
  return jobsCache.find((job) => job.job_id === jobId) || null;
}

async function loadJobs({ silent = false } = {}) {
  const accessToken = getAccessToken();
  if (!accessToken) {
    loadedAccessToken = "";
    currentTokenHash = "";
    jobsCache = [];
    currentJobPage = 1;
    clearSummary();
    setJobListHint("Enter the access token above to load runs.");
    if (!silent) {
      setFeedback("OLABENCH_EVAL_ACCESS_TOKEN is required.", true);
    }
    return null;
  }

  try {
    const tokenHash = await sha256Hex(accessToken);
    const response = await fetch(buildResultUrl(tokenHash), { cache: "no-store" });

    if (response.status === 404) {
      jobsCache = [];
      loadedAccessToken = accessToken;
      currentTokenHash = tokenHash;
      currentJobPage = 1;
      clearSummary();
      renderJobList();
      setJobListHint("No runs were found for the current access token.");
      if (!silent) {
        setFeedback("No runs available yet.");
      }
      return jobsCache;
    }

    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    const encryptedPayload = await response.json();
    const decryptedPayload = await decryptPayload(encryptedPayload, accessToken);
    jobsCache = sortJobs(normalizeJobs(decryptedPayload));
    loadedAccessToken = accessToken;
    currentTokenHash = tokenHash;
    currentJobPage = 1;
    renderJobList();

    if (jobsCache.length) {
      setJobListHint("All runs for the current access token are listed below.");
    } else {
      setJobListHint("No runs were found for the current access token.");
    }

    const preferredJobId = selectedJobIdFromUrl() || currentJobId;
    if (preferredJobId && findJob(preferredJobId)) {
      selectJob(preferredJobId, { silent: true });
    } else if (!findJob(currentJobId)) {
      clearSummary();
    }

    if (!silent) {
      setFeedback(jobsCache.length ? "Run list refreshed." : "No runs available yet.");
    }
    return jobsCache;
  } catch (error) {
    jobsCache = [];
    currentTokenHash = "";
    loadedAccessToken = "";
    clearSummary();
    renderJobList();
    setJobListHint("Unable to load runs for the current access token.");
    if (!silent) {
      setFeedback(error instanceof Error ? error.message : "Unable to load runs for the current access token.", true);
    }
    return null;
  }
}

function selectJob(jobId, { silent = false } = {}) {
  const job = findJob(jobId);
  if (!job) {
    return null;
  }

  currentJobId = jobId;
  selectedSummary = job.summary;
  selectedSummaryFile = job.summary_file;
  updateSelectedJobUrl(jobId);
  renderJobList();
  renderSummary(job.summary);

  if (!silent) {
    setFeedback("");
  }
  return job.summary;
}

function handleJobListClick(event) {
  const target = event.target.closest("[data-job-id]");
  if (!target) {
    return;
  }
  selectJob(target.dataset.jobId);
}

function handleTokenInteraction() {
  const accessToken = getAccessToken();
  if (!accessToken) {
    loadedAccessToken = "";
    currentTokenHash = "";
    jobsCache = [];
    currentJobPage = 1;
    clearSummary();
    setJobListHint("Enter the access token above to load runs.");
    renderJobList();
    setFeedback("");
    return;
  }

  if (accessToken !== loadedAccessToken) {
    jobsCache = [];
    currentJobPage = 1;
    clearSummary();
    setJobListHint("Loading runs for the current access token...");
    renderJobList();
  }

  if (tokenInputTimer) {
    window.clearTimeout(tokenInputTimer);
  }
  tokenInputTimer = window.setTimeout(() => {
    loadJobs({ silent: true });
  }, 350);
}

function handleTokenConfirm() {
  if (tokenInputTimer) {
    window.clearTimeout(tokenInputTimer);
    tokenInputTimer = null;
  }
  loadJobs({ silent: true });
}

function handleJobSearchInput() {
  currentJobPage = 1;
  renderJobList();
}

function handleJobPagePrev() {
  currentJobPage = Math.max(1, currentJobPage - 1);
  renderJobList();
}

function handleJobPageNext() {
  currentJobPage += 1;
  renderJobList();
}

function handleDownload() {
  if (!selectedSummary) {
    setFeedback("No completed evaluation is loaded.", true);
    return;
  }

  const fileName = selectedSummaryFile || `olabench_eval_summary_${currentJobId || "result"}.json`;
  const blob = new Blob([JSON.stringify(selectedSummary, null, 2)], { type: "application/json" });
  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(objectUrl);
  setFeedback("Results JSON downloaded.");
}

function init() {
  renderSummary(null);
  renderJobList();
  setJobListHint("Enter the access token above to load runs.");

  byId("job-list").addEventListener("click", handleJobListClick);
  byId("job-search-input").addEventListener("input", handleJobSearchInput);
  byId("job-page-prev").addEventListener("click", handleJobPagePrev);
  byId("job-page-next").addEventListener("click", handleJobPageNext);
  byId("access-token").addEventListener("input", handleTokenInteraction);
  byId("access-token").addEventListener("change", handleTokenConfirm);
  byId("access-token").addEventListener("blur", handleTokenConfirm);
  byId("download-summary-button").addEventListener("click", handleDownload);
}

window.addEventListener("DOMContentLoaded", init);
