"use strict";

// src/action.ts
var import_node_crypto3 = require("node:crypto");

// src/clock.ts
var AbortedError = class extends Error {
  constructor() {
    super("aborted");
    this.name = "AbortedError";
  }
};
var realClock = {
  now: () => Date.now(),
  sleep: (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortedError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortedError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    signal?.addEventListener("abort", onAbort, { once: true });
  })
};

// src/io.ts
var CODES = { red: 31, green: 32, yellow: 33, bold: 1, dim: 2 };
function paint(io2, style, text) {
  return io2.color ? `\x1B[${CODES[style]}m${text}\x1B[0m` : text;
}
function wantsColor(env, isTty) {
  if (env.NO_COLOR !== void 0 && env.NO_COLOR !== "") return false;
  if (env.FORCE_COLOR !== void 0 && env.FORCE_COLOR !== "" && env.FORCE_COLOR !== "0") return true;
  return isTty || env.GITHUB_ACTIONS === "true";
}
function clean(text, max = 300) {
  const s = String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 3)}...` : s;
}
function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

// src/types.ts
var IMPACTS = ["critical", "serious", "moderate", "minor"];
function sumCounts(c) {
  if (!c) return 0;
  return IMPACTS.reduce((n, i) => n + (Number(c[i]) || 0), 0);
}
function countAtOrAbove(c, threshold) {
  if (!c) return 0;
  const upto = IMPACTS.indexOf(threshold);
  return IMPACTS.slice(0, upto + 1).reduce((n, i) => n + (Number(c[i]) || 0), 0);
}

// src/format.ts
var SCOPE_NOTE = "Automated checks find part of the accessibility issues, not all of them. A result without findings is not a statement of conformance; manual review is still needed.";
var PAGE_FAILURE = {
  auth_required: "asked for a password or login",
  blocked: "refused automated access",
  not_found: "not found",
  server_error: "server error",
  http_error: "HTTP error",
  not_public: "private or internal address",
  redirected_off_origin: "redirected to another host",
  timeout: "took too long to load",
  unreachable: "could not be reached",
  load_error: "could not be loaded",
  error: "scanner error on Seviranta's side"
};
function pageProblem(p) {
  if (p.result === "skipped") return "skipped, the time budget for this check ran out";
  let s = PAGE_FAILURE[p.code ?? ""] ?? clean(p.code ?? "not checked", 40);
  if (p.code === "redirected_off_origin" && p.redirectedTo) s += ` (${clean(p.redirectedTo, 100)})`;
  if (typeof p.status === "number") s += ` (HTTP ${p.status})`;
  return s;
}
function wcagText(f) {
  const c = (f.wcag ?? []).map((x) => clean(x, 12)).filter(Boolean);
  return c.length ? `WCAG ${c.join(", ")}` : "best practice (no WCAG criterion)";
}
function notCheckedPages(r) {
  const list2 = r.pages?.list;
  if (Array.isArray(list2) && list2.length) {
    return list2.filter((p) => p.result !== "scanned").map((p) => ({ path: p.path || p.url, problem: pageProblem(p) }));
  }
  return (r.pages?.failed ?? []).map((f) => ({ path: f.url, problem: pageProblem({ result: "failed", ...f }) }));
}
function pad(s, n, right = false) {
  return right ? s.padStart(n) : s.padEnd(n);
}
function countsTable(r) {
  const rows = [["All issues", r.counts]];
  if (r.newCounts) rows.push(["New", r.newCounts]);
  if (r.unknownCounts && sumCounts(r.unknownCounts) > 0) rows.push(["Not comparable", r.unknownCounts]);
  const head = pad("", 16) + IMPACTS.map((i) => pad(i[0].toUpperCase() + i.slice(1), 10, true)).join("") + pad("Total", 8, true);
  const out = [head];
  for (const [label, c] of rows) {
    out.push(pad(label, 16) + IMPACTS.map((i) => pad(String(Number(c?.[i]) || 0), 10, true)).join("") + pad(String(sumCounts(c)), 8, true));
  }
  return out;
}
function topFindings(r, n) {
  const fs = [...r.findings ?? []];
  const rank = (f) => (f.comparison === "new" ? 0 : 1) * 10 + (f.impact ? IMPACTS.indexOf(f.impact) : 4);
  return fs.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i).slice(0, n).map((x) => x.f);
}
function renderText(io2, view, v) {
  const tone = v.tone === "ok" ? "green" : v.tone === "warn" ? "yellow" : "red";
  io2.out("");
  io2.out(paint(io2, "bold", paint(io2, tone, v.headline)));
  for (const d of v.details) io2.out(d);
  const r = view?.result ?? null;
  if (r && v.kind !== "config" && v.kind !== "service") {
    if (sumCounts(r.counts) > 0 || r.newCounts) {
      io2.out("");
      for (const line of countsTable(r)) io2.out(line);
      if (typeof r.fixed === "number" && r.newCounts) io2.out(`Fixed since the baseline: ${r.fixed}`);
    }
    if (v.comparison) io2.out(v.comparison);
    const top = topFindings(r, 5);
    if (top.length) {
      const compared = r.newCounts !== null;
      io2.out("");
      io2.out(compared ? "Top issues (new first):" : "Top issues:");
      top.forEach((f, i) => {
        const tag = compared && f.comparison === "new" ? "NEW " : "";
        io2.out(`  ${i + 1}. ${tag}${f.impact ?? "minor"}, ${wcagText(f)}: ${clean(f.help ?? f.rule, 200)}`);
        const extra = typeof f.newElements === "number" && f.newElements > 0 && f.comparison === "new" ? ` (${f.newElements} new)` : "";
        io2.out(`     Page ${clean(f.path, 200)}, ${plural(f.elements, "element", "elements")}${extra}.${f.helpUrl ? ` How to fix: ${clean(f.helpUrl, 300)}` : ""}`);
      });
      const more = sumCounts(r.counts) - top.length;
      if (more > 0) io2.out(`  ...and ${plural(more, "more issue", "more issues")}.`);
    }
    const missing = notCheckedPages(r);
    if (missing.length) {
      io2.out("");
      io2.out(`Pages not checked (${missing.length} of ${r.pages?.requested ?? missing.length}):`);
      for (const m of missing.slice(0, 25)) io2.out(`  ${clean(m.path, 200)}: ${m.problem}`);
      if (missing.length > 25) io2.out(`  ...and ${missing.length - 25} more.`);
    }
  }
  if (v.planNote) {
    io2.out("");
    io2.out(paint(io2, "yellow", v.planNote));
  }
  if (view) {
    io2.out("");
    io2.out(`Scan id: ${clean(view.id, 80)}`);
    if (view.reportUrl) io2.out(`Report: ${clean(view.reportUrl, 300)}`);
  }
  if (r) io2.out(SCOPE_NOTE);
  io2.out(paint(io2, v.exitCode === 0 ? v.tone === "ok" ? "green" : "yellow" : "red", v.buildLine));
}

// src/github.ts
var import_node_crypto = require("node:crypto");
var import_node_fs = require("node:fs");
var isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var str = (v) => typeof v === "string" && v.trim() !== "" ? v.trim() : void 0;
var SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/i;
function input(env, name) {
  return env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "";
}
function booleanInput(env, name) {
  const v = input(env, name).trim().toLowerCase();
  if (v === "") return null;
  if (["true", "yes", "1", "on"].includes(v)) return true;
  if (["false", "no", "0", "off"].includes(v)) return false;
  return null;
}
function readEvent(env) {
  const p = env.GITHUB_EVENT_PATH;
  if (!p) return null;
  try {
    const v = JSON.parse((0, import_node_fs.readFileSync)(p, "utf8"));
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}
function get(o, ...keys) {
  let cur = o;
  for (const k of keys) {
    if (!isObj(cur)) return void 0;
    cur = cur[k];
  }
  return cur;
}
function secretsUnavailableReason(env, event) {
  const actor = env.GITHUB_ACTOR ?? "";
  const triggering = env.GITHUB_TRIGGERING_ACTOR ?? "";
  if (actor === "dependabot[bot]" || triggering === "dependabot[bot]") return "dependabot";
  const pr = get(event, "pull_request");
  if (isObj(pr)) {
    const head = str(get(pr, "head", "repo", "full_name"));
    const base2 = str(get(pr, "base", "repo", "full_name"));
    if (get(pr, "head", "repo") === null || head && base2 && head.toLowerCase() !== base2.toLowerCase()) return "fork";
  }
  return null;
}
function githubRef(env, event, baseBranchInput) {
  const ref = {};
  const eventName = env.GITHUB_EVENT_NAME ?? "";
  const pr = get(event, "pull_request");
  let branch;
  let commit;
  if (isObj(pr)) {
    branch = str(env.GITHUB_HEAD_REF) ?? str(get(pr, "head", "ref"));
    commit = str(get(pr, "head", "sha"));
    const n = get(pr, "number") ?? get(event, "number");
    if (typeof n === "number" && Number.isInteger(n) && n > 0) ref.pullRequest = n;
  } else if (eventName === "repository_dispatch") {
    const gitRef = str(get(event, "client_payload", "git", "ref"));
    if (gitRef && !SHA.test(gitRef)) branch = gitRef;
    commit = str(get(event, "client_payload", "git", "sha"));
  } else if (eventName === "deployment_status" || eventName === "deployment") {
    const depRef = str(get(event, "deployment", "ref"));
    if (depRef && !SHA.test(depRef)) branch = depRef;
    commit = str(get(event, "deployment", "sha"));
  } else if (env.GITHUB_REF_TYPE !== "tag") {
    branch = str(env.GITHUB_HEAD_REF) ?? str(env.GITHUB_REF_NAME);
  }
  commit ??= str(env.GITHUB_SHA);
  if (branch) ref.branch = branch.replace(/^refs\/heads\//, "");
  if (commit && /^[0-9a-f]{7,64}$/i.test(commit)) ref.commit = commit.toLowerCase();
  const base2 = str(baseBranchInput) ?? str(env.GITHUB_BASE_REF) ?? str(get(event, "repository", "default_branch"));
  if (base2) ref.baseBranch = base2.replace(/^refs\/heads\//, "");
  const repo = str(env.GITHUB_REPOSITORY);
  if (repo) ref.repository = repo;
  const server = str(env.GITHUB_SERVER_URL);
  const runId = str(env.GITHUB_RUN_ID);
  if (server && repo && runId) ref.runUrl = `${server.replace(/\/+$/, "")}/${repo}/actions/runs/${runId}`;
  return ref;
}
function escapeData(s) {
  return s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function escapeProperty(s) {
  return escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
}
function command(name, message, props = {}) {
  const p = Object.entries(props).map(([k, v]) => `${k}=${escapeProperty(v)}`).join(",");
  return `::${name}${p ? ` ${p}` : ""}::${escapeData(message)}`;
}
function maskLines(secret2) {
  if (!secret2.trim()) return [];
  const out = [command("add-mask", secret2)];
  for (const part of secret2.split(/\r?\n/)) if (part.trim() && part !== secret2) out.push(command("add-mask", part));
  return out;
}
function formatOutputs(outputs) {
  let s = "";
  for (const [name, value] of Object.entries(outputs)) {
    let delimiter = `ghadelimiter_${(0, import_node_crypto.randomUUID)()}`;
    while (value.includes(delimiter)) delimiter = `ghadelimiter_${(0, import_node_crypto.randomUUID)()}`;
    s += `${name}<<${delimiter}
${value}
${delimiter}
`;
  }
  return s;
}
function writeOutputs(env, outputs) {
  const file = env.GITHUB_OUTPUT;
  if (!file) return false;
  (0, import_node_fs.appendFileSync)(file, formatOutputs(outputs), "utf8");
  return true;
}
function appendSummary(env, markdown) {
  const file = env.GITHUB_STEP_SUMMARY;
  if (!file) return false;
  (0, import_node_fs.appendFileSync)(file, markdown.endsWith("\n") ? markdown : `${markdown}
`, "utf8");
  return true;
}

// src/inputs.ts
var import_node_crypto2 = require("node:crypto");

// src/version.ts
var VERSION = "0.1.0";
var DEFAULT_API_URL = "https://seviranta-scan-worker.onrender.com";
var PRICING_URL = "https://seviranta.com/en/pricing";

// src/inputs.ts
var InputError = class extends Error {
  fix;
  constructor(message, fix) {
    super(message);
    this.name = "InputError";
    this.fix = fix;
  }
};
function optName(surface, cli, action = cli) {
  return surface === "cli" ? `--${cli}` : action;
}
var has = (v) => typeof v === "string" && v.trim() !== "";
var BRANCH = /^[A-Za-z0-9._/+@#-]{1,255}$/;
var COMMIT = /^[0-9a-fA-F]{7,64}$/;
var REPO = /^[A-Za-z0-9._-]{1,100}(\/[A-Za-z0-9._-]{1,100}){1,9}$/;
var LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;
var SECRET = /^[!-~]{1,512}$/;
var BASIC_USER = /^[^\u0000-\u001f\u007f:]+$/u;
var BASIC_PASSWORD = /^[^\u0000-\u001f\u007f]+$/u;
var MAX_PATH = 1024;
function keyProblem(key) {
  if (!has(key)) return "missing";
  const k = key.trim();
  if (!k.startsWith("sv_")) return "not_sv";
  if (/\s/.test(k)) return "whitespace";
  return null;
}
function parseDeployUrl(raw, surface) {
  const name = optName(surface, "url");
  const fix = `Fix: pass the full address of the deployment, for example ${name === "url" ? "url: " : "--url "}https://preview.example.com`;
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) throw new InputError(`${name} must start with https:// or http:// (got "${short(s)}").`, fix);
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new InputError(`${name} is not a valid address (got "${short(s)}").`, fix);
  }
  if (u.username || u.password) {
    throw new InputError(
      `${name} must not contain a user name or password: addresses end up in logs.`,
      surface === "cli" ? "Fix: remove them from the address and set SEVIRANTA_BASIC_AUTH_USER and SEVIRANTA_BASIC_AUTH_PASSWORD instead." : "Fix: remove them from the address and use the inputs basic-auth-user and basic-auth-password (from secrets) instead."
    );
  }
  if (u.port) throw new InputError(`${name} must use the standard port (no :${u.port}).`, "Fix: scan the public address of the deployment on port 443 or 80.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.startsWith("[") || /^[0-9.]+$/.test(host)) {
    throw new InputError(`${name} must use a domain name, not an IP address or a local name (got "${host}").`, "Fix: use the public domain name of the deployment.");
  }
  u.hash = "";
  return u;
}
function short(s) {
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}
function parsePaths(entries, singles, surface) {
  const raw = [];
  for (const e of entries) raw.push(...e.split(/[,\r\n]+/));
  raw.push(...singles);
  const name = optName(surface, "paths");
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const r of raw) {
    const p = r.trim();
    if (!p) continue;
    const bad = () => new InputError(
      `${name} has an invalid path "${short(p)}". Paths start with one "/" and stay on the same site.`,
      `Fix: use paths like /, /pricing or /contact?ref=ci; put the site itself in ${optName(surface, "url")}.`
    );
    if (!p.startsWith("/") || p.startsWith("//") || p.includes("\\") || p.length > MAX_PATH || /[\u0000- \u007f]/.test(p)) throw bad();
    let normal;
    try {
      const u = new URL(p, "https://ci.invalid");
      if (u.origin !== "https://ci.invalid") throw bad();
      normal = u.pathname + u.search;
    } catch (err) {
      if (err instanceof InputError) throw err;
      throw bad();
    }
    const q = normal.indexOf("?");
    const pn = q < 0 ? normal : normal.slice(0, q);
    const key = (pn.length > 1 ? pn.replace(/\/+$/, "") || "/" : pn) + (q < 0 ? "" : normal.slice(q));
    if (!seen.has(key)) {
      seen.add(key);
      out.push(normal);
    }
  }
  return out;
}
function parseDuration(raw, surface) {
  const name = surface === "cli" ? "--timeout" : "timeout-minutes";
  const m = /^(\d+(?:\.\d+)?)\s*(s|m|h)?$/i.exec(raw.trim());
  const fix = surface === "cli" ? "Fix: use a value like 90s, 15m or 1h." : "Fix: use a number of minutes, for example 15.";
  if (!m || !m[1]) throw new InputError(`${name} is not a duration (got "${short(raw)}").`, fix);
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  const ms = Math.round(n * (unit === "s" ? 1e3 : unit === "h" ? 36e5 : 6e4));
  if (ms < 3e4 || ms > 72e5) throw new InputError(`${name} must be between 30 seconds and 2 hours (got "${short(raw)}").`, fix);
  return ms;
}
function durationLabel(ms) {
  if (ms % 36e5 === 0) return `${ms / 36e5}h`;
  if (ms % 6e4 === 0) return `${ms / 6e4}m`;
  return `${Math.round(ms / 1e3)}s`;
}
function parseApiUrl(raw, surface) {
  const s = has(raw) ? raw.trim() : DEFAULT_API_URL;
  const name = surface === "cli" ? "--api-url" : "api-url";
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new InputError(`${name} is not a valid address.`, `Fix: leave ${name} out to use ${DEFAULT_API_URL}.`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) {
    throw new InputError(`${name} must use https:// so the API key is never sent unencrypted.`, `Fix: leave ${name} out to use ${DEFAULT_API_URL}.`);
  }
  if (u.username || u.password || u.search || u.hash) {
    throw new InputError(`${name} must be a plain address without credentials, query or fragment.`, `Fix: leave ${name} out to use ${DEFAULT_API_URL}.`);
  }
  return u.toString().replace(/\/+$/, "");
}
function normalizeBranch(raw) {
  return raw.trim().replace(/^refs\/heads\//, "");
}
function isValidBranch(raw) {
  const b = normalizeBranch(raw);
  return BRANCH.test(b) && !b.includes("..");
}
function parseRef(r, surface) {
  const ref = {};
  const bad = (cli, action, what) => new InputError(`${optName(surface, cli, action)} is not valid: ${what}.`, `Fix: correct or remove ${optName(surface, cli, action)}.`);
  if (has(r.branch)) {
    const b = normalizeBranch(r.branch);
    if (!BRANCH.test(b) || b.includes("..")) throw bad("branch", "branch", "use a git branch name");
    ref.branch = b;
  }
  if (has(r.baseBranch)) {
    const b = normalizeBranch(r.baseBranch);
    if (!BRANCH.test(b) || b.includes("..")) throw bad("base-branch", "base-branch", "use a git branch name such as main");
    ref.baseBranch = b;
  }
  if (has(r.commit)) {
    const c = r.commit.trim();
    if (!COMMIT.test(c)) throw bad("commit", "commit", "use a commit hash of 7 to 64 hex characters");
    ref.commit = c.toLowerCase();
  }
  if (has(r.pr)) {
    const s = r.pr.trim();
    const n = Number(s);
    if (!/^\d+$/.test(s) || !Number.isInteger(n) || n < 1 || n > 1e9) throw bad("pr", "pull request", "use a positive pull request number");
    ref.pullRequest = n;
  }
  if (has(r.repository)) {
    const s = r.repository.trim();
    if (s.length > 300 || !REPO.test(s)) throw bad("repository", "repository", "use owner/repo");
    ref.repository = s;
  }
  if (has(r.runUrl)) {
    try {
      const u = new URL(r.runUrl.trim());
      if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && u.toString().length <= 500) ref.runUrl = u.toString();
    } catch {
    }
  }
  return ref;
}
function parseAuth(r, surface, url) {
  const bypassName = surface === "cli" ? "SEVIRANTA_VERCEL_BYPASS" : "vercel-bypass-secret";
  const userName = surface === "cli" ? "SEVIRANTA_BASIC_AUTH_USER" : "basic-auth-user";
  const passName = surface === "cli" ? "SEVIRANTA_BASIC_AUTH_PASSWORD" : "basic-auth-password";
  const bypass2 = has(r.bypassSecret) ? r.bypassSecret.trim() : null;
  const user = has(r.basicUser) ? r.basicUser : null;
  const pass = typeof r.basicPassword === "string" && r.basicPassword !== "" ? r.basicPassword : null;
  if (bypass2 && (user || pass)) {
    throw new InputError(`Both ${bypassName} and Basic Auth are set; a scan uses one of them.`, `Fix: keep ${bypassName} for a Vercel preview, or ${userName} and ${passName} for a password, not both.`);
  }
  let auth = null;
  if (bypass2) {
    if (!SECRET.test(bypass2)) throw new InputError(`${bypassName} must be 1 to 512 visible characters without spaces.`, `Fix: copy the value of Vercel's "Protection Bypass for Automation" again into ${bypassName}.`);
    auth = { type: "vercel", bypassSecret: bypass2 };
  } else if (user || pass) {
    if (!user || !pass) throw new InputError(`Basic Auth needs both ${userName} and ${passName}.`, `Fix: set both, or neither.`);
    if (!BASIC_USER.test(user) || Buffer.byteLength(user, "utf8") > 256) throw new InputError(`${userName} must not contain a colon or control characters.`, `Fix: correct ${userName}.`);
    if (!BASIC_PASSWORD.test(pass) || Buffer.byteLength(pass, "utf8") > 512) throw new InputError(`${passName} must not contain control characters or line breaks.`, `Fix: correct ${passName}.`);
    auth = { type: "basic", username: user, password: pass };
  }
  if (auth && url.protocol !== "https:") {
    throw new InputError("A bypass secret or password only travels over https.", `Fix: use the https:// address of the deployment in ${optName(surface, "url")}.`);
  }
  return auth;
}
function requestHash(url, paths, locale) {
  return (0, import_node_crypto2.createHash)("sha256").update(JSON.stringify([url, paths, locale ?? ""]), "utf8").digest("hex").slice(0, 12);
}
function idempotencyKeyFor(env, url, paths, locale) {
  const hash = requestHash(url, paths, locale);
  const run = env.GITHUB_RUN_ID;
  if (env.GITHUB_ACTIONS === "true" && run && /^\d+$/.test(run)) {
    const attempt = env.GITHUB_RUN_ATTEMPT && /^\d+$/.test(env.GITHUB_RUN_ATTEMPT) ? env.GITHUB_RUN_ATTEMPT : "1";
    return `gh-${run}-${attempt}-${hash}`;
  }
  return `cli-${(0, import_node_crypto2.randomUUID)()}-${hash}`;
}
function buildScanOptions(r, surface, env) {
  const keyIssue = keyProblem(r.apiKey);
  if (keyIssue) throw keyInputError(keyIssue, surface);
  const apiKey = (r.apiKey ?? "").trim();
  const apiUrl = parseApiUrl(r.apiUrl, surface);
  if (!has(r.url)) {
    throw new InputError(`${optName(surface, "url")} is required.`, `Fix: pass the address to check, for example ${surface === "cli" ? "--url" : "url:"} https://preview.example.com`);
  }
  const u = parseDeployUrl(r.url, surface);
  const paths = parsePaths(r.paths ?? [], r.singlePaths ?? [], surface);
  if (paths.length > 0 && (u.pathname !== "/" || u.search)) {
    throw new InputError(
      `${optName(surface, "url")} contains a path (${short(u.pathname + u.search)}) and ${optName(surface, "paths")} is set too.`,
      `Fix: give ${optName(surface, "url")} as the site address only (for example ${u.origin}) and list every page in ${optName(surface, "paths")}.`
    );
  }
  const mode = has(r.mode) ? r.mode.trim().toLowerCase() : "report";
  if (mode !== "report" && mode !== "gate") {
    throw new InputError(`${optName(surface, "mode")} must be report or gate (got "${short(mode)}").`, "Fix: use report to only report, or gate to fail on new issues.");
  }
  const failOn = has(r.failOn) ? r.failOn.trim().toLowerCase() : "serious";
  if (!IMPACTS.includes(failOn)) {
    throw new InputError(`${optName(surface, "fail-on")} must be one of ${IMPACTS.join(", ")} (got "${short(String(failOn))}").`, "Fix: use serious (the default) or critical.");
  }
  let locale = null;
  if (has(r.locale)) {
    const l = r.locale.trim();
    if (!LOCALE.test(l)) throw new InputError(`${optName(surface, "locale")} must be a language tag like en-US or nl-NL (got "${short(l)}").`, `Fix: correct or remove ${optName(surface, "locale")}.`);
    locale = l;
  }
  const timeoutMs = has(r.timeout) ? parseDuration(r.timeout, surface) : 15 * 6e4;
  const ref = parseRef(r, surface);
  const auth = parseAuth(r, surface, u);
  const url = u.toString();
  const idempotencyKey = has(r.idempotencyKey) ? r.idempotencyKey.trim() : idempotencyKeyFor(env, url, paths, locale);
  return {
    surface,
    apiUrl,
    apiKey,
    url,
    host: u.hostname.toLowerCase().replace(/\.$/, ""),
    paths,
    mode,
    failOn,
    failOnUnknown: r.failOnUnknown === true,
    failOnServiceError: r.failOnServiceError === true,
    ref,
    locale,
    timeoutMs,
    timeoutLabel: durationLabel(timeoutMs),
    auth,
    idempotencyKey,
    jsonFile: has(r.jsonFile) ? r.jsonFile.trim() : null,
    quiet: r.quiet === true
  };
}
function keyInputError(problem, surface) {
  const where = surface === "cli" ? "set the environment variable SEVIRANTA_API_KEY from your CI secret store (never as a command line flag)" : "add the repository secret SEVIRANTA_API_KEY (Settings > Secrets and variables > Actions) and pass it as api-key: ${{ secrets.SEVIRANTA_API_KEY }}";
  switch (problem) {
    case "missing":
      return new InputError("No Seviranta API key was found.", `Fix: ${where}.`);
    case "not_sv":
      return new InputError("The API key does not start with sv_, so it is not a Seviranta API key.", `Fix: copy the full key from the Seviranta dashboard (API keys) and ${where}.`);
    default:
      return new InputError("The API key contains spaces or line breaks.", `Fix: copy the key again without extra characters and ${where}.`);
  }
}

// src/markdown.ts
var MAX_SUMMARY_BYTES = 1024 * 1024 - 64 * 1024;
function md(text, max = 300) {
  return clean(text, max).replace(/([\\*_[\]#~!()])/g, "\\$1").replace(/^([-+=])(\s)/, "\\$1$2").replace(/^(\d+)\.(\s)/, "$1\\.$2").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\|/g, "&#124;").replace(/`/g, "&#96;").replace(/@/g, "&#64;");
}
function safeUrl(raw) {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString().replace(/[()<>\s"'`|[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  } catch {
    return null;
  }
}
var cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function countsRow(label, c) {
  return `| ${label} | ${IMPACTS.map((i) => String(Number(c?.[i]) || 0)).join(" | ")} | ${sumCounts(c)} |`;
}
function renderMarkdown(view, v, opts = {}) {
  const out = [];
  out.push("## Seviranta accessibility check", "");
  out.push(`**${md(v.headline, 600)}**`, "");
  out.push(md(v.buildLine, 400), "");
  for (const d of v.details) out.push(`> ${md(d, 1e3)}`);
  if (v.details.length) out.push("");
  const r = view?.result ?? null;
  if (r && v.kind !== "config" && v.kind !== "service") {
    if (sumCounts(r.counts) > 0 || r.newCounts) {
      out.push(`| | ${IMPACTS.map(cap).join(" | ")} | Total |`, `|---|${IMPACTS.map(() => "---:").join("|")}|---:|`);
      out.push(countsRow("All issues", r.counts));
      if (r.newCounts) out.push(countsRow("New", r.newCounts));
      if (r.unknownCounts && sumCounts(r.unknownCounts) > 0) out.push(countsRow("Not comparable", r.unknownCounts));
      out.push("");
      if (typeof r.fixed === "number" && r.newCounts) out.push(`Fixed since the baseline: ${r.fixed}`, "");
    }
    if (v.comparison) out.push(md(v.comparison, 600), "");
    const top = topFindings(r, 10);
    if (top.length) {
      const compared = r.newCounts !== null;
      out.push(`### ${compared ? "Top issues (new first)" : "Top issues"}`, "");
      out.push(`| ${compared ? "New | " : ""}Severity | WCAG | Issue | Page | Elements |`);
      out.push(`|${compared ? "---|" : ""}---|---|---|---|---:|`);
      for (const f of top) {
        const help = md(f.help ?? f.rule, 200);
        const link = safeUrl(f.helpUrl);
        const issue = link ? `[${help}](${link})` : help;
        const cells = [
          ...compared ? [f.comparison === "new" ? "new" : f.comparison === "unknown" ? "not compared" : ""] : [],
          md(f.impact ?? "minor", 20),
          md(wcagText(f), 60),
          issue,
          md(f.path, 200),
          String(Number(f.elements) || 0)
        ];
        out.push(`| ${cells.join(" | ")} |`);
      }
      const more = sumCounts(r.counts) - top.length;
      if (more > 0) out.push("", `...and ${plural(more, "more issue", "more issues")}.`);
      out.push("");
    }
    const missing = notCheckedPages(r);
    if (missing.length) {
      out.push(`### Pages not checked (${missing.length} of ${r.pages?.requested ?? missing.length})`, "", "| Page | What happened |", "|---|---|");
      for (const m of missing.slice(0, 50)) out.push(`| ${md(m.path, 200)} | ${md(m.problem, 200)} |`);
      if (missing.length > 50) out.push("", `...and ${missing.length - 50} more.`);
      out.push("");
    }
  }
  if (v.planNote) out.push(md(v.planNote, 1e3), "");
  if (view) {
    const report = safeUrl(view.reportUrl);
    out.push(`Scan id: \`${clean(view.id, 80).replace(/`/g, "")}\`${report ? ` ([open the report](${report}))` : ""}`, "");
  }
  const run = safeUrl(opts.runUrl);
  if (run) out.push(`[Workflow run](${run})`, "");
  if (r) out.push(`_${md(SCOPE_NOTE, 400)}_`, "");
  let text = out.join("\n");
  if (Buffer.byteLength(text, "utf8") > MAX_SUMMARY_BYTES) {
    const cut = text.slice(0, MAX_SUMMARY_BYTES / 4);
    text = `${cut.slice(0, Math.max(0, cut.lastIndexOf("\n")))}

(The summary was shortened to stay under GitHub's size limit.)
`;
  }
  return text;
}

// src/scan.ts
var import_node_fs2 = require("node:fs");

// src/api.ts
var ApiError = class extends Error {
  status;
  body;
  retryAfter;
  constructor(status, body, retryAfter) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
  }
};
var NetworkError = class extends Error {
  detail;
  constructor(detail) {
    super(`Could not reach the Seviranta API (${detail}).`);
    this.name = "NetworkError";
    this.detail = detail;
  }
};
var MAX_WAIT_MS = 6e4;
var DEFAULT_ATTEMPTS = 8;
var REQUEST_TIMEOUT_MS = 3e4;
var NO_RETRY = /* @__PURE__ */ new Set(["daily_limit"]);
var LIMITED_ATTEMPTS = { url_unresolvable: 3 };
var isObj2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var CATEGORIES = /* @__PURE__ */ new Set(["configuration", "site", "transient", "service"]);
function parseRetryAfter(value, now) {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v);
  const at = Date.parse(v);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1e3)) : null;
}
function errorBody(status, json, location) {
  const e = isObj2(json) && isObj2(json.error) ? json.error : null;
  if (e && typeof e.code === "string") {
    const category = CATEGORIES.has(e.category) ? e.category : status >= 500 ? "service" : "configuration";
    return {
      ...e,
      code: e.code,
      message: typeof e.message === "string" ? e.message : `HTTP ${status}`,
      category,
      retryable: typeof e.retryable === "boolean" ? e.retryable : status >= 500 || status === 429
    };
  }
  if (status >= 300 && status < 400) {
    return {
      code: "unexpected_redirect",
      message: `The API address answered with a redirect (HTTP ${status}${location ? ` to ${clean(location, 200)}` : ""}).`,
      category: "configuration",
      retryable: false
    };
  }
  if (status >= 200 && status < 300) {
    return { code: "bad_response", message: "The Seviranta API sent a response this tool could not read.", category: "service", retryable: true };
  }
  return {
    code: `http_${status}`,
    message: `The API answered HTTP ${status} without a Seviranta error body.`,
    category: status >= 500 ? "service" : status === 429 ? "transient" : "configuration",
    retryable: status >= 500 || status === 429
  };
}
var Client = class {
  o;
  fetchImpl;
  constructor(o) {
    this.o = o;
    this.fetchImpl = o.fetch ?? globalThis.fetch;
  }
  backoff(attempt) {
    const base2 = Math.min(MAX_WAIT_MS, 2e3 * 2 ** (attempt - 1));
    const r = (this.o.random ?? Math.random)();
    return Math.round(base2 / 2 + r * base2 / 2);
  }
  async call(method, path, c) {
    const { clock } = this.o;
    const maxAttempts = c.maxAttempts ?? DEFAULT_ATTEMPTS;
    const url = this.o.baseUrl.replace(/\/+$/, "") + path;
    const headers = {
      Authorization: `Bearer ${this.o.apiKey}`,
      Accept: "application/json",
      "User-Agent": `seviranta-ci/${VERSION} (${this.o.surface ?? "cli"}; node ${process.version})`
    };
    const body = c.body === void 0 ? void 0 : JSON.stringify(c.body);
    if (body !== void 0) headers["Content-Type"] = "application/json";
    for (let attempt = 1; ; attempt++) {
      if (c.signal?.aborted) throw new AbortedError();
      const left = c.deadline - clock.now();
      const timeoutMs = Math.max(5e3, Math.min(c.timeoutMs ?? REQUEST_TIMEOUT_MS, left));
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      c.signal?.addEventListener("abort", onAbort, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
      let failure;
      try {
        const res = await this.fetchImpl(url, { method, headers, body, signal: ctrl.signal, redirect: "manual" });
        const text = await res.text();
        let json = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          json = null;
        }
        if (res.status >= 200 && res.status < 300 && isObj2(json)) {
          return { status: res.status, headers: res.headers, data: json };
        }
        const eb = errorBody(res.status, json, res.headers.get("location"));
        const headerWait = parseRetryAfter(res.headers.get("retry-after"), clock.now());
        const bodyWait = typeof eb.retryAfter === "number" ? eb.retryAfter : null;
        failure = { kind: "api", error: new ApiError(res.status, eb, headerWait ?? bodyWait) };
      } catch (err) {
        if (c.signal?.aborted) throw new AbortedError();
        const e = err;
        const detail = timedOut ? `no answer within ${Math.round(timeoutMs / 1e3)}s` : clean(e.cause?.code ?? e.cause?.message ?? e.message ?? "network error", 120);
        failure = { kind: "network", detail };
      } finally {
        clearTimeout(timer);
        c.signal?.removeEventListener("abort", onAbort);
      }
      let retry;
      let waitMs;
      let what;
      if (failure.kind === "network") {
        retry = attempt < maxAttempts;
        waitMs = this.backoff(attempt);
        what = `Could not reach the Seviranta API (${failure.detail})`;
      } else {
        const { error } = failure;
        const limit = LIMITED_ATTEMPTS[error.body.code];
        retry = attempt < maxAttempts && !NO_RETRY.has(error.body.code) && (limit === void 0 || attempt < limit) && (error.body.retryable === true || error.status === 429 || error.status >= 500);
        waitMs = error.retryAfter !== null ? Math.min(MAX_WAIT_MS, Math.max(1e3, error.retryAfter * 1e3)) : this.backoff(attempt);
        what = `The Seviranta API answered HTTP ${error.status} (${clean(error.body.code, 60)})`;
      }
      const thrown = failure.kind === "network" ? new NetworkError(failure.detail) : failure.error;
      if (!retry || clock.now() + waitMs > c.deadline) throw thrown;
      this.o.onRetry?.(`${what}. Retrying in ${Math.max(1, Math.round(waitMs / 1e3))}s (attempt ${attempt + 1} of ${maxAttempts}).`);
      await clock.sleep(waitMs, c.signal);
    }
  }
  whoami(c) {
    return this.call("GET", "/v1/whoami", c);
  }
  /** 202 = a new scan; 200 with Idempotent-Replayed = the scan this key started earlier. */
  async createScan(body, c) {
    const r = await this.call("POST", "/v1/scans", { ...c, body });
    return { view: r.data, replayed: r.headers.get("idempotent-replayed") === "true" || r.status === 200 };
  }
  async getScan(id, c) {
    return (await this.call("GET", `/v1/scans/${encodeURIComponent(id)}`, c)).data;
  }
  /** Best effort and quick: GitHub gives a cancelled job a few seconds before it kills it. */
  async cancelScan(id, timeoutMs = 5e3) {
    try {
      await this.call("POST", `/v1/scans/${encodeURIComponent(id)}/cancel`, {
        deadline: this.o.clock.now() + timeoutMs,
        timeoutMs,
        maxAttempts: 2
      });
      return true;
    } catch (err) {
      return err instanceof ApiError && err.body.code === "already_finished";
    }
  }
};

// src/errors.ts
var secret = (s) => s === "cli" ? "update the CI secret that fills SEVIRANTA_API_KEY" : "update the repository secret SEVIRANTA_API_KEY (Settings > Secrets and variables > Actions)";
var bypass = (s) => s === "cli" ? "SEVIRANTA_VERCEL_BYPASS" : "the input vercel-bypass-secret";
var basic = (s) => s === "cli" ? "SEVIRANTA_BASIC_AUTH_USER and SEVIRANTA_BASIC_AUTH_PASSWORD" : "the inputs basic-auth-user and basic-auth-password";
var flag = (s, cli, action) => s === "cli" ? `--${cli}` : action;
var upgrade = (d) => d.plan === "free" ? "" : `, or see ${PRICING_URL}`;
var list = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
var REF_SOURCES = {
  branch: ["--branch", "the branch from the GitHub event"],
  baseBranch: ["--base-branch", "the input base-branch"],
  commit: ["--commit", "the commit from the GitHub event"],
  pullRequest: ["--pr", "the pull request number from the GitHub event"],
  repository: ["GITHUB_REPOSITORY", "GITHUB_REPOSITORY"],
  runUrl: ["GITHUB_SERVER_URL, GITHUB_REPOSITORY and GITHUB_RUN_ID", "the run link (GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID)"]
};
var ERROR_FIXES = {
  auth_missing: (_d, s) => `Fix: ${s === "cli" ? "set SEVIRANTA_API_KEY" : "pass api-key: ${{ secrets.SEVIRANTA_API_KEY }}"} with a key from the Seviranta dashboard.`,
  key_required: (_d, s) => `Fix: use an API key that starts with sv_ (dashboard > API keys), not a login token, and ${secret(s)}.`,
  key_invalid: (_d, s) => `Fix: copy the full key again (it starts with sv_) or create a new key in the dashboard, then ${secret(s)}.`,
  key_expired: (_d, s) => `Fix: create a new key in the dashboard and ${secret(s)}.`,
  key_revoked: (_d, s) => `Fix: create a new key in the dashboard and ${secret(s)}.`,
  scope_missing: (d, s) => `Fix: create a key with the permissions scan.run and report.read${typeof d.scope === "string" ? ` (this one lacks ${d.scope})` : ""} and ${secret(s)}.`,
  rate_limited: () => "Fix: nothing to change for a single run. If it repeats, run the check less often (on pull requests and on pushes to the main branch, with concurrency and cancel-in-progress).",
  ip_rate_limited: () => "Fix: nothing to change for a single run. If it repeats, fewer jobs from this runner should call Seviranta at the same time.",
  body_invalid: (d, s) => d.field === "locale" ? `Fix: pass a language tag like en-US to ${flag(s, "locale", "locale")}, or leave it out.` : "Fix: update @seviranta/ci (or the action) to the latest version; if it persists, send the request id to Seviranta support.",
  body_too_large: (_d, s) => `Fix: pass fewer or shorter ${flag(s, "paths", "paths")}.`,
  url_invalid: (_d, s) => `Fix: pass the full https:// address of the deployment in ${flag(s, "url", "url")}, with a domain name, the standard port and no user name or password.`,
  url_private: () => "Fix: scan a public address. Private and internal addresses are never scanned.",
  url_unresolvable: () => "Fix: check the address for typos. If the deployment was just created, run the check after the deployment has finished (for example on deployment_status with state success).",
  url_path_conflict: (_d, s) => `Fix: give ${flag(s, "url", "url")} as the site address only (for example https://example.com) and put every page in ${flag(s, "paths", "paths")}.`,
  paths_invalid: (_d, s) => `Fix: give ${flag(s, "paths", "paths")} that start with / on the same site, for example /, /pricing, /contact.`,
  too_many_paths: (d, s) => `Fix: pass at most ${typeof d.max === "number" ? d.max : "the plan's number of"} ${flag(s, "paths", "paths")}${upgrade(d)}.`,
  ref_invalid: (d, s) => {
    const f = typeof d.field === "string" ? REF_SOURCES[d.field] : void 0;
    return f ? `Fix: correct ${s === "cli" ? f[0] : f[1]}.` : "Fix: check the branch, commit and pull request values passed to the check.";
  },
  idempotency_key_invalid: () => "Fix: update @seviranta/ci (or the action); it creates the idempotency key itself.",
  idempotency_conflict: () => "Fix: this run already started a scan with other input under the same key. Re-run the workflow (a new attempt uses a new key).",
  auth_invalid: (_d, s) => `Fix: check ${bypass(s)} (visible characters, no spaces), or ${basic(s)} (no colon in the user name).`,
  auth_requires_https: (_d, s) => `Fix: use the https:// address of the deployment in ${flag(s, "url", "url")} when you pass a bypass secret or password.`,
  auth_unavailable: () => "Fix: nothing on your side. Re-run later, or check a deployment that needs no password.",
  site_not_allowed: (d) => {
    const site = typeof d.site === "string" ? d.site : "its site";
    const pats = list(d.previewPatterns);
    return `Fix: this key is bound to ${site}${pats.length ? ` and previews matching ${pats.join(", ")}` : ""}. Use an address on ${site}, or add a preview pattern for this address to the key in the dashboard.`;
  },
  preview_needs_site_key: () => "Fix: create a key bound to your site with a preview pattern for these addresses (for example project-*-team.vercel.app) and use that key.",
  // Neutral on purpose: this text ships in a fixed release and must stay true before and after the Shopify app is published.
  shopify_store: () => "Fix: remove this CI step for this store. Seviranta checks Shopify stores with its app for Shopify instead; the message above says where to get it.",
  plan_required: () => `Fix: see ${PRICING_URL}.`,
  site_limit: (d) => `Fix: check a site that is already in use (previews share its slot when its key has a matching preview pattern)${upgrade(d)}.`,
  queue_full: (d) => d.scope === "global" ? "Fix: nothing on your side; the check waits and retries by itself." : "Fix: let the other checks of this account finish, or cancel older ones (use concurrency with cancel-in-progress in the workflow).",
  daily_limit: (d) => `Fix: run the check where it matters (pull requests and pushes to the main branch, with concurrency and cancel-in-progress)${upgrade(d)}.`,
  not_found: () => "Fix: read the scan with the same API key that started it.",
  method_not_allowed: (_d, s) => `Fix: update @seviranta/ci (or the action), and check ${flag(s, "api-url", "api-url")} if you set it.`,
  already_finished: () => "Fix: nothing to do; the scan had already finished.",
  service_unavailable: () => "Fix: nothing on your side. Re-run the job later.",
  internal: () => "Fix: nothing on your side. Re-run the job; if it repeats, send the request id to Seviranta support.",
  // Made by this tool, not by the server.
  unexpected_redirect: (_d, s) => `Fix: set ${flag(s, "api-url", "api-url")} to the final address, or leave it out to use the default.`,
  bad_response: () => "Fix: nothing on your side. Re-run the job later.",
  http_404: (_d, s) => `Fix: check ${flag(s, "api-url", "api-url")}, or leave it out to use the default.`
};
var SCAN_ERROR_FIXES = {
  auth_unreadable: () => "Fix: nothing on your side. Re-run the job.",
  interrupted: () => "Fix: nothing on your side. Re-run the job.",
  expired: () => "Fix: nothing on your side. Re-run the job; the queue was busy for more than 30 minutes.",
  internal: () => "Fix: nothing on your side. Re-run the job."
};
var REASON_FIXES = {
  pages_auth_required: (_d, s) => `Fix: for a protected Vercel preview set ${bypass(s)} to the Protection Bypass for Automation secret; for a password set ${basic(s)}.`,
  pages_blocked: () => "Fix: allow the Seviranta scanner in your firewall or bot protection for this address.",
  pages_not_public: () => "Fix: scan a public address. Private and internal addresses are never scanned.",
  redirected_off_origin: (_d, s) => `Fix: use the final address in ${flag(s, "url", "url")}, or give access (${bypass(s)} or Basic Auth) so the preview does not send visitors to a login page.`,
  pages_not_found: (_d, s) => `Fix: check ${flag(s, "url", "url")} and ${flag(s, "paths", "paths")}, and that this deployment is the one you meant.`,
  pages_server_error: () => "Fix: make sure the deployment is ready and healthy, then run the check after it has finished deploying.",
  scan_error: () => "Fix: nothing on your side. Re-run the job.",
  pages_unreachable: (_d, s) => `Fix: check that ${flag(s, "url", "url")} is deployed and public, then re-run.`,
  incomplete: () => "Fix: see the pages that were not checked below. Re-run if pages were skipped for time, or check fewer pages."
};
function fallbackFix(category) {
  switch (category) {
    case "service":
    case "transient":
      return "Fix: nothing on your side. Re-run the job later.";
    case "site":
      return "Fix: check that the site is reachable and healthy, then re-run.";
    default:
      return "Fix: see the message above; update @seviranta/ci if it mentions a field you did not set.";
  }
}
function fixForError(code, category, details, s) {
  const f = ERROR_FIXES[code];
  return f ? f(details, s) : fallbackFix(category);
}
function fixForScanError(code, category, s) {
  const f = SCAN_ERROR_FIXES[code];
  return f ? f({}, s) : fallbackFix(category);
}
function fixForReason(code, category, s) {
  const f = REASON_FIXES[code];
  return f ? f({}, s) : fallbackFix(category);
}

// src/verdict.ts
var FREE_PLAN_FALLBACK = "On the free plan every finding is shown and nothing is compared. Showing only new issues and blocking a build on them are part of paid plans: https://seviranta.com/en/pricing";
var NOT_A_VERDICT = "This is not a verdict on your site.";
var CUSTOMER_SIDE = /* @__PURE__ */ new Set(["daily_limit", "url_unresolvable"]);
function effectiveCategory(code, category) {
  return CUSTOMER_SIDE.has(code) ? "configuration" : category;
}
function thresholdText(failOn) {
  return failOn === "critical" ? "critical" : `${failOn} or worse`;
}
function base(over) {
  return { details: [], comparison: null, planNote: null, newIssues: null, totalIssues: null, ...over };
}
function serviceVerdict(s, headline, details, outcome = "error") {
  const strict = s.failOnServiceError;
  return base({
    exitCode: strict ? 1 : 0,
    kind: "service",
    tone: strict ? "fail" : "warn",
    headline,
    details,
    outcome,
    buildLine: strict ? `Build fails: ${optName(s.surface, "fail-on-service-error")} is on.` : `Build passes: a check that could not run for a temporary reason or a problem on Seviranta's side never fails the build (set ${optName(s.surface, "fail-on-service-error")} to change this).`
  });
}
function configVerdict(_s, headline, details, kind = "config", outcome = "error") {
  return base({
    exitCode: 1,
    kind,
    tone: "fail",
    headline,
    details,
    outcome,
    buildLine: "Build fails: the check could not run with this setup, so there is no result to rely on."
  });
}
function verdictFromError(err, s) {
  if (err instanceof InputError) return configVerdict(s, `Could not start the check: ${err.message}`, [err.fix]);
  if (err instanceof ApiError) {
    const b = err.body;
    const cat = effectiveCategory(b.code, b.category);
    const fix = fixForError(b.code, cat, b, s.surface);
    const rid = typeof b.requestId === "string" ? [`Request id: ${clean(b.requestId, 80)} (quote it if you contact Seviranta support).`] : [];
    const message = clean(b.message, 1e3);
    if (cat === "configuration" || cat === "site") return configVerdict(s, `Could not start the check: ${message}`, [fix, ...rid]);
    if (cat === "transient") return serviceVerdict(s, `The check could not run right now: ${message} ${NOT_A_VERDICT}`, [fix, ...rid]);
    return serviceVerdict(s, `The check could not run because of a problem on Seviranta's side. ${NOT_A_VERDICT}`, [message, fix, ...rid]);
  }
  if (err instanceof NetworkError) {
    return serviceVerdict(s, `Could not reach the Seviranta API. ${NOT_A_VERDICT}`, [
      `Last error: ${err.detail}.`,
      `Fix: nothing on your side if this is temporary; re-run the job later. If it keeps failing, check that this runner can reach ${s.apiUrl}.`
    ]);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return serviceVerdict(s, `The check stopped on an unexpected error in seviranta-ci. ${NOT_A_VERDICT}`, [
    `Error: ${clean(msg, 300)}.`,
    "Fix: re-run the job; if it repeats, update @seviranta/ci (or the action) and report the error to Seviranta support."
  ]);
}
function timeoutVerdict(s, cancelled) {
  return base({
    exitCode: 1,
    kind: "timeout",
    tone: "fail",
    headline: `The check did not finish within ${s.timeoutLabel}${cancelled ? "; the scan was cancelled" : ""}.`,
    details: [
      NOT_A_VERDICT,
      `Fix: re-run the job. If the queue is often busy, raise ${s.surface === "cli" ? "--timeout" : "timeout-minutes"}, or check fewer pages.`
    ],
    buildLine: "Build fails: the check did not finish in time.",
    outcome: "cancelled"
  });
}
function stoppedVerdict(_s, signal, cancelled) {
  return base({
    exitCode: 1,
    kind: "stopped",
    tone: "fail",
    headline: `The check was stopped (${clean(signal, 20) || "signal"})${cancelled ? "; the scan was cancelled" : ""}.`,
    details: [NOT_A_VERDICT],
    buildLine: "Build fails: the check was stopped before it finished.",
    outcome: "cancelled"
  });
}
var SHORT_REASON = {
  pages_auth_required: "the site asks for a password or login",
  pages_blocked: "the site refused automated access",
  pages_not_public: "the address is not public",
  redirected_off_origin: "the pages redirect to another host",
  pages_not_found: "every page answered 404 Not Found",
  pages_server_error: "the site answered with server errors",
  pages_unreachable: "no page could be loaded",
  scan_error: "the scanner failed on Seviranta's side"
};
function shortReason(r) {
  const code = r.reason?.code ?? "";
  if (code === "incomplete" || !SHORT_REASON[code]) {
    return `only ${r.pages?.scanned ?? 0} of ${plural(r.pages?.requested ?? 0, "page", "pages")} could be checked`;
  }
  return SHORT_REASON[code] ?? code;
}
function issuesText(n, c, adjective) {
  const present = IMPACTS.filter((i) => (Number(c[i]) || 0) > 0);
  const noun = n === 1 ? "issue" : "issues";
  if (present.length === 1) return { lead: `${n} ${adjective}${present[0]} ${noun}`, tail: "" };
  return { lead: `${n} ${adjective}${noun}`, tail: present.length ? ` (${present.map((i) => `${c[i]} ${i}`).join(", ")})` : "" };
}
function distinctPaths(r, filter) {
  return new Set((r.findings ?? []).filter(filter).map((f) => f.path)).size;
}
function pagesWithFindings(r) {
  const list2 = r.pages?.list;
  if (Array.isArray(list2) && list2.length) return list2.filter((p) => p.result === "scanned" && (p.findings ?? 0) > 0).length;
  return distinctPaths(r, () => true);
}
function comparisonNote(r, s) {
  const baseName = r.baseline?.branch ?? s.baseBranch ?? "the base branch";
  switch (r.comparison?.status) {
    case "compared": {
      const at = r.baseline?.commit ? ` (commit ${r.baseline.commit.slice(0, 7)})` : "";
      return `Compared with the latest check of ${baseName}${at}.`;
    }
    case "engine_changed":
      return `Compared with the latest check of ${baseName}, but that check used another version of the scanner: some issues may show as new because the rules changed, not the code. Gate mode does not fail this run.`;
    case "no_baseline_yet":
      return s.branch && s.baseBranch && s.branch === s.baseBranch ? `This is the first check of ${baseName}: it is now the baseline, and the next run compares against it.` : `There is no completed check of ${baseName} yet, so nothing was compared and every issue is shown. Run this check once on ${baseName} (for example on push); from then on, runs compare against it.`;
    case "no_base_branch":
      return `No base branch was given, so nothing was compared and every issue is shown. Set ${optName(s.surface, "base-branch")} (for example main) to compare with the latest check of that branch.`;
    case "no_overlap":
      return `The latest check of ${baseName} did not include these pages, so nothing was compared. Check the same paths on ${baseName} and on this branch.`;
    case "free_plan":
      return null;
    // the plan note carries the server's own text
    default:
      return r.comparison?.message ? clean(r.comparison.message, 500) : null;
  }
}
function verdictFromView(view, s, blockingFallback = true) {
  const blocking = typeof view.blocking === "boolean" ? view.blocking : blockingFallback;
  if (view.status === "cancelled") {
    return configVerdict(
      s,
      "The scan was cancelled before it finished.",
      [NOT_A_VERDICT, "Fix: someone cancelled it in the dashboard or through the API; re-run the job to check again."],
      "cancelled",
      "cancelled"
    );
  }
  if (view.status === "failed") {
    const e = view.error;
    const cat = e?.category ?? "service";
    const fix = fixForScanError(e?.code ?? "internal", cat, s.surface);
    const message = e?.message ? clean(e.message, 1e3) : "The scan failed on Seviranta's side.";
    if (cat === "configuration" || cat === "site") return configVerdict(s, `The check failed: ${message}`, [fix]);
    return serviceVerdict(s, `The check could not finish because of a problem on Seviranta's side. ${NOT_A_VERDICT}`, [message, fix]);
  }
  if (view.status !== "completed") {
    return serviceVerdict(s, `The scan ended in an unexpected state (${clean(view.status, 20)}). ${NOT_A_VERDICT}`, ["Fix: re-run the job."]);
  }
  const r = view.result;
  if (!r) {
    if (view.resultRequiresScope) {
      return configVerdict(s, "The scan finished, but this API key may not read results.", [fixForError("scope_missing", "configuration", { scope: view.resultRequiresScope }, s.surface)]);
    }
    return serviceVerdict(s, `The scan finished without a result. ${NOT_A_VERDICT}`, ["Fix: re-run the job."]);
  }
  const total = sumCounts(r.counts);
  const status = r.comparison?.status ?? "";
  const planNote = status === "free_plan" ? clean(r.comparison.message || FREE_PLAN_FALLBACK, 1e3) : !blocking ? FREE_PLAN_FALLBACK : null;
  const comparison = comparisonNote(r, s);
  const newTotal = r.newCounts ? sumCounts(r.newCounts) : null;
  if (r.outcome === "inconclusive") {
    const reason = r.reason;
    const cat = reason?.category ?? "transient";
    const fix = reason ? fixForReason(reason.code, cat, s.surface) : "Fix: re-run the job.";
    const headline2 = `Could not check the site: ${shortReason(r)}.`;
    const v = cat === "configuration" || cat === "site" ? configVerdict(s, headline2, [fix], "inconclusive", "inconclusive") : serviceVerdict(s, `${headline2} ${NOT_A_VERDICT}`, [fix], "inconclusive");
    return { ...v, comparison: null, planNote: null, totalIssues: total, newIssues: newTotal };
  }
  const scanned = r.pages?.scanned ?? 0;
  const requested = r.pages?.requested ?? scanned;
  const details = [];
  if (r.reason) {
    details.push(`${clean(r.reason.message, 500)}`);
    details.push(fixForReason(r.reason.code, r.reason.category, s.surface));
  }
  let headline;
  if (r.outcome === "passed" || total === 0) {
    headline = `No accessibility issues found by the automated check on ${scanned} of ${plural(requested, "page", "pages")}`;
  } else if (r.newCounts && (status === "compared" || status === "engine_changed")) {
    const n = newTotal ?? 0;
    if (n > 0) {
      const t = issuesText(n, r.newCounts, "new ");
      headline = `${t.lead} on ${plural(Math.max(1, distinctPaths(r, (f) => f.comparison === "new")), "page", "pages")}${t.tail}`;
    } else {
      const unknown = sumCounts(r.unknownCounts ?? null);
      const known = total - unknown;
      headline = `No new accessibility issues on ${scanned} of ${plural(requested, "page", "pages")}`;
      if (known > 0) headline += `; ${plural(known, "known issue remains", "known issues remain")}`;
      if (unknown > 0) headline += `; ${plural(unknown, "issue is", "issues are")} on pages the baseline did not check`;
    }
  } else {
    const t = issuesText(total, r.counts, "");
    headline = `${t.lead.replace(/issues?$/, (m) => `accessibility ${m}`)} on ${pagesWithFindings(r)} of ${plural(requested, "page", "pages")}${t.tail}`;
  }
  const compared = status === "compared" && r.newCounts !== null;
  const gateNew = compared ? countAtOrAbove(r.newCounts, s.failOn) : 0;
  const gateUnknown = compared && s.failOnUnknown ? countAtOrAbove(r.unknownCounts ?? null, s.failOn) : 0;
  const gateCount = gateNew + gateUnknown;
  const at = thresholdText(s.failOn);
  let exitCode = 0;
  let tone = total === 0 ? "ok" : "warn";
  let buildLine;
  if (s.mode === "report") {
    buildLine = "Build passes: report mode never fails the build on findings.";
    if (total === 0) tone = "ok";
  } else if (!blocking) {
    buildLine = "Build passes: on the free plan, findings never fail the build.";
  } else if (!compared) {
    buildLine = status === "engine_changed" ? "Build passes: the scanner version changed since the baseline, so gate mode does not fail this run." : "Build passes: gate mode fails on new issues, and this run had nothing to compare with.";
  } else if (gateCount > 0) {
    exitCode = 2;
    tone = "fail";
    const parts = [];
    if (gateNew > 0) parts.push(plural(gateNew, "new issue", "new issues"));
    if (gateUnknown > 0) parts.push(`${plural(gateUnknown, "issue", "issues")} on pages the baseline did not check (fail-on-unknown)`);
    buildLine = `Build fails: ${parts.join(" and ")} at ${at} (gate mode).`;
  } else {
    tone = (newTotal ?? 0) > 0 ? "warn" : "ok";
    buildLine = `Build passes: no new issues at ${at}${s.failOnUnknown ? ", also on pages the baseline did not check" : ""}.`;
  }
  return {
    exitCode,
    kind: total === 0 ? "passed" : "issues",
    tone,
    headline,
    details,
    comparison,
    buildLine,
    planNote,
    outcome: r.outcome === "passed" ? "passed" : "issues",
    newIssues: newTotal,
    totalIssues: total
  };
}

// src/scan.ts
var MIN_POLL_S = 2;
var MAX_POLL_S = 60;
var EXPIRY_WARNING_DAYS = 30;
function verdictSettings(o) {
  return {
    surface: o.surface,
    mode: o.mode,
    failOn: o.failOn,
    failOnUnknown: o.failOnUnknown,
    failOnServiceError: o.failOnServiceError,
    branch: o.ref.branch ?? null,
    baseBranch: o.ref.baseBranch ?? null,
    timeoutLabel: o.timeoutLabel,
    apiUrl: o.apiUrl
  };
}
function scanBody(o) {
  const body = { url: o.url, idempotencyKey: o.idempotencyKey };
  if (o.paths.length) body.paths = o.paths;
  if (Object.keys(o.ref).length) body.ref = o.ref;
  if (o.auth) body.auth = o.auth;
  if (o.locale) body.locale = o.locale;
  return body;
}
function signalName(signal) {
  const r = signal?.reason;
  return typeof r === "string" ? r : "signal";
}
async function runScan(o, d) {
  const { io: io2, clock } = d;
  const s = verdictSettings(o);
  const say = (line) => {
    if (!o.quiet) io2.out(line);
  };
  const warn = (line) => io2.out(paint(io2, "yellow", line));
  const client = new Client({
    baseUrl: o.apiUrl,
    apiKey: o.apiKey,
    clock,
    ...d.fetch ? { fetch: d.fetch } : {},
    ...d.random ? { random: d.random } : {},
    surface: o.surface === "action" ? "github-action" : "cli",
    onRetry: (m) => say(paint(io2, "yellow", m))
  });
  const deadline = clock.now() + o.timeoutMs;
  let whoami = null;
  let view = null;
  let lastError = null;
  const finish = (verdict) => {
    renderText(io2, view, verdict);
    if (o.jsonFile) {
      const payload = view ?? { v: 1, error: errorPayload(lastError, verdict) };
      try {
        (0, import_node_fs2.writeFileSync)(o.jsonFile, `${JSON.stringify(payload, null, 2)}
`, "utf8");
      } catch (err) {
        warn(`Could not write ${clean(o.jsonFile, 200)}: ${clean(err.message, 200)}`);
      }
    }
    return { verdict, view, whoami };
  };
  say(`Seviranta accessibility check (seviranta-ci ${VERSION})`);
  const what = o.paths.length ? `${o.url} (${plural(o.paths.length, "page", "pages")})` : o.url;
  const gate = o.mode === "gate" ? `, fails the build on new issues at ${o.failOn === "critical" ? "critical" : `${o.failOn} or worse`}` : "";
  say(`Checking ${what}. Mode: ${o.mode}${gate}${o.ref.baseBranch ? `; compared with ${o.ref.baseBranch}` : ""}.`);
  try {
    whoami = (await client.whoami({ deadline, ...d.signal ? { signal: d.signal } : {} })).data;
  } catch (err) {
    if (err instanceof AbortedError) return finish(stoppedVerdict(s, signalName(d.signal), false));
    lastError = err;
    return finish(verdictFromError(err, s));
  }
  const pre = preflight(whoami, o, s, clock.now(), warn);
  if (pre) return finish(pre);
  try {
    const created = await client.createScan(scanBody(o), { deadline, ...d.signal ? { signal: d.signal } : {} });
    view = created.view;
    say(created.replayed ? `Using scan ${clean(view.id, 80)}, started earlier in this run.` : `Scan ${clean(view.id, 80)} started.`);
  } catch (err) {
    if (err instanceof AbortedError) return finish(stoppedVerdict(s, signalName(d.signal), false));
    lastError = err;
    return finish(verdictFromError(err, s));
  }
  let lastStatus = "";
  let lastPos = null;
  let lastScanned = -1;
  const report = (v) => {
    const pos = typeof v.queuePosition === "number" ? v.queuePosition : null;
    const scanned = v.progress?.scanned ?? 0;
    const total = v.progress?.total ?? v.paths?.length ?? 0;
    if (v.status === "queued" && (lastStatus !== "queued" || pos !== lastPos)) say(`Queued${pos !== null ? ` (position ${pos})` : ""}.`);
    if (v.status === "running" && (lastStatus !== "running" || scanned !== lastScanned)) say(`Running: ${scanned} of ${plural(total, "page", "pages")} checked.`);
    lastStatus = v.status;
    lastPos = pos;
    lastScanned = scanned;
  };
  report(view);
  const giveUp = async () => view ? client.cancelScan(view.id) : false;
  while (view.status === "queued" || view.status === "running") {
    const remaining = deadline - clock.now();
    if (remaining <= 0) return finish(timeoutVerdict(s, await giveUp()));
    const asked = typeof view.pollAfterSeconds === "number" ? view.pollAfterSeconds : view.status === "queued" ? 10 : 5;
    const waitMs = Math.min(Math.max(MIN_POLL_S, Math.min(MAX_POLL_S, asked)) * 1e3, remaining);
    try {
      await clock.sleep(waitMs, d.signal);
      view = await client.getScan(view.id, { deadline, ...d.signal ? { signal: d.signal } : {} });
    } catch (err) {
      if (err instanceof AbortedError) return finish(stoppedVerdict(s, signalName(d.signal), await giveUp()));
      if (clock.now() >= deadline) return finish(timeoutVerdict(s, await giveUp()));
      lastError = err;
      const cancelled = await giveUp();
      const v = verdictFromError(err, s);
      if (cancelled) v.details.push("The scan was cancelled because its status could not be read.");
      return finish(v);
    }
    report(view);
  }
  say(`Scan ${view.status}.`);
  const blockingFallback = whoami.plan?.blocking ?? (whoami.plan?.level === "free" ? false : true);
  return finish(verdictFromView(view, s, blockingFallback));
}
function preflight(w, o, s, now, warn) {
  const scopes = Array.isArray(w.key?.scopes) ? w.key.scopes : [];
  for (const scope of ["scan.run", "report.read"]) {
    if (!scopes.includes(scope)) {
      return verdictFromError(
        new ApiError(403, {
          code: "scope_missing",
          scope,
          message: `This API key lacks the "${scope}" permission.`,
          category: "configuration",
          retryable: false
        }, null),
        s
      );
    }
  }
  if (w.plan?.ci === false) {
    return verdictFromError(new ApiError(403, { code: "plan_required", message: "This account's plan does not include CI checks.", category: "configuration", retryable: false }, null), s);
  }
  const exp = w.key?.expiresAt ? Date.parse(w.key.expiresAt) : NaN;
  if (Number.isFinite(exp)) {
    const days = Math.floor((exp - now) / 864e5);
    if (days < EXPIRY_WARNING_DAYS) {
      const secret2 = o.surface === "cli" ? "the CI secret SEVIRANTA_API_KEY" : "the repository secret SEVIRANTA_API_KEY";
      warn(
        `Your API key expires on ${new Date(exp).toISOString().slice(0, 10)} (${days <= 0 ? "today" : `in ${plural(days, "day", "days")}`}). Create a new key in the dashboard and update ${secret2} before then.`
      );
    }
  }
  return null;
}
function errorPayload(err, v) {
  if (err instanceof ApiError) return { ...err.body, httpStatus: err.status };
  if (err instanceof NetworkError) return { code: "network_error", message: err.message, category: "service", retryable: true };
  return { code: v.kind, message: v.headline };
}

// src/action.ts
var TITLE = "Seviranta accessibility check";
function settingsFallback(env, failOnServiceError) {
  return {
    surface: "action",
    mode: "report",
    failOn: "serious",
    failOnUnknown: false,
    failOnServiceError,
    branch: null,
    baseBranch: null,
    timeoutLabel: "15m",
    apiUrl: input(env, "api-url").trim() || env.SEVIRANTA_API_URL || DEFAULT_API_URL
  };
}
function bool(env, name) {
  const raw = input(env, name).trim();
  if (!raw) return false;
  const b = booleanInput(env, name);
  if (b === null) throw new InputError(`${name} must be true or false (got "${clean(raw, 40)}").`, `Fix: use ${name}: true, or leave it out.`);
  return b;
}
async function runAction(d) {
  const { env, io: io2 } = d;
  const clock = d.clock ?? realClock;
  const rawKey = input(env, "api-key");
  for (const secret2 of [rawKey, input(env, "vercel-bypass-secret"), input(env, "basic-auth-password")]) {
    for (const value of /* @__PURE__ */ new Set([secret2, secret2.trim()])) if (value) for (const l of maskLines(value)) io2.out(l);
  }
  const token = `seviranta-${(0, import_node_crypto3.randomUUID)()}`;
  io2.out(command("stop-commands", token));
  const event = readEvent(env);
  let view = null;
  let verdict;
  let runUrl = null;
  const failOnServiceErrorRaw = booleanInput(env, "fail-on-service-error") === true;
  const why = rawKey.trim() ? null : secretsUnavailableReason(env, event);
  if (why) {
    verdict = {
      exitCode: 0,
      kind: "skipped",
      tone: "ok",
      headline: why === "fork" ? "Skipped: GitHub does not pass secrets to workflows on pull requests from forks, so this run has no Seviranta API key." : "Skipped: GitHub does not pass repository secrets to Dependabot runs, so this run has no Seviranta API key.",
      details: [
        why === "fork" ? "This is expected and not a verdict on the site. The check runs on pull requests from branches of this repository and on pushes." : "This is expected and not a verdict on the site. To check Dependabot pull requests as well, add SEVIRANTA_API_KEY as a Dependabot secret (Settings > Secrets and variables > Dependabot)."
      ],
      comparison: null,
      buildLine: "Build passes: the check was skipped.",
      planNote: null,
      outcome: "skipped",
      newIssues: null,
      totalIssues: null
    };
    renderText(io2, null, verdict);
  } else {
    try {
      const baseBranchInput = input(env, "base-branch").trim();
      const ref = githubRef(env, event, baseBranchInput || void 0);
      runUrl = ref.runUrl ?? null;
      if (ref.branch && !isValidBranch(ref.branch)) {
        io2.out(paint(io2, "yellow", `The branch name "${clean(ref.branch, 80)}" has characters the API does not accept; the scan is sent without a branch.`));
        delete ref.branch;
      }
      if (!baseBranchInput && ref.baseBranch && !isValidBranch(ref.baseBranch)) delete ref.baseBranch;
      const raw = {
        apiKey: rawKey,
        apiUrl: input(env, "api-url").trim() || env.SEVIRANTA_API_URL,
        url: input(env, "url"),
        paths: [input(env, "paths")],
        mode: input(env, "mode"),
        failOn: input(env, "fail-on"),
        failOnUnknown: bool(env, "fail-on-unknown"),
        failOnServiceError: bool(env, "fail-on-service-error"),
        branch: ref.branch,
        baseBranch: ref.baseBranch,
        commit: ref.commit,
        pr: ref.pullRequest ? String(ref.pullRequest) : void 0,
        repository: ref.repository,
        runUrl: ref.runUrl,
        locale: input(env, "locale"),
        timeout: input(env, "timeout-minutes"),
        bypassSecret: input(env, "vercel-bypass-secret"),
        basicUser: input(env, "basic-auth-user"),
        basicPassword: input(env, "basic-auth-password")
      };
      const options = buildScanOptions(raw, "action", env);
      const result = await runScan(options, {
        io: io2,
        clock,
        ...d.fetch ? { fetch: d.fetch } : {},
        ...d.signal ? { signal: d.signal } : {},
        ...d.random ? { random: d.random } : {}
      });
      verdict = result.verdict;
      view = result.view;
    } catch (err) {
      verdict = verdictFromError(err, settingsFallback(env, failOnServiceErrorRaw));
      renderText(io2, null, verdict);
    }
  }
  io2.out(`::${token}::`);
  try {
    writeOutputs(env, {
      "scan-id": view?.id ?? "",
      outcome: verdict.outcome,
      "new-issues": verdict.newIssues === null ? "" : String(verdict.newIssues),
      "total-issues": verdict.totalIssues === null ? "" : String(verdict.totalIssues),
      "report-url": view?.reportUrl ?? ""
    });
    appendSummary(env, renderMarkdown(view, verdict, { runUrl }));
  } catch (err) {
    io2.out(paint(io2, "yellow", `Could not write the step outputs or the job summary: ${clean(err.message, 200)}`));
  }
  const kind = verdict.exitCode !== 0 ? "error" : verdict.tone === "warn" ? "warning" : "notice";
  io2.out(command(kind, verdict.headline, { title: TITLE }));
  return verdict.exitCode;
}

// src/action-main.ts
var controller = new AbortController();
var signals = 0;
var onSignal = (name) => {
  signals++;
  if (signals > 1) process.exit(130);
  controller.abort(name);
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
var io = {
  out: (line) => {
    process.stdout.write(`${line}
`);
  },
  color: wantsColor(process.env, process.stdout.isTTY === true)
};
runAction({ env: process.env, io, signal: controller.signal }).then(
  (code) => {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.exitCode = code;
  },
  (err) => {
    io.out(`::error title=Seviranta accessibility check::The action stopped on an unexpected error: ${clean(err instanceof Error ? err.message : String(err), 300).replace(/%/g, "%25")}`);
    process.exitCode = 1;
  }
);
