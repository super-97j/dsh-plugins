// src/index.ts
import z from "@deepseek-ai/schemastery";
import { join as join2 } from "node:path";
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths";

// src/store-warnings.ts
var TEXT = {
  "legacy-data-ignored": (warning) => `legacy snapshot data ignored for ${warning.subject}`,
  "meta-missing": (warning) => `checkpoint metadata missing for ${warning.subject}; discarded new storage`,
  "meta-corrupt": (warning) => `checkpoint metadata corrupt for ${warning.subject}; discarded new storage`,
  "store-too-new": (warning) => `file restore disabled for ${warning.subject}: ${warning.detail ?? ""}`,
  "store-format-unsupported": (warning) => `checkpoint storage for ${warning.subject} discarded: store format ${warning.detail ?? ""} is not supported`,
  "session-format-mismatch": (warning) => `checkpoint storage for ${warning.subject} discarded: session format mismatch (current vs stored: ${warning.detail ?? ""})`,
  "checkpoint-corrupt": (warning) => `corrupt checkpoint ${warning.detail ?? ""} discarded for ${warning.subject}`,
  "gc-failed": (warning) => `checkpoint GC failed for ${warning.subject}: ${warning.detail ?? ""}`,
  "probe-failed": (warning) => `checkpoint probe failed for ${warning.subject}: ${warning.detail ?? ""}`,
  "no-location-pin": (warning) => `checkpoint skipped ${warning.subject}: no location pin`,
  "copy-failed": (warning) => `checkpoint copy failed for ${warning.subject}: ${warning.detail ?? ""}`,
  "remove-failed": (warning) => `failed to remove ${warning.subject}: ${warning.detail ?? ""}`
};
function formatStoreWarning(warning) {
  const render = TEXT[warning.code];
  if (render !== void 0) return render(warning);
  return `checkpoint warning ${String(warning.code)} for ${warning.subject}${warning.detail === void 0 ? "" : `: ${warning.detail}`}`;
}

// src/marker.ts
var REWIND_MARKER_KIND = "dsh-rewind";
var REWIND_MARKER_CONTENT = Object.freeze([
  Object.freeze({ type: "text", text: "(empty message)" })
]);
var REWIND_MARKER_SOURCE = Object.freeze({ kind: REWIND_MARKER_KIND });

// src/rewind.ts
var RewindError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "RewindError";
  }
  code;
};
var CANDIDATE_PREVIEW_CHARS = 80;
var DEFAULT_CANDIDATE_LIMIT = 100;
function isUserMessageEvent(event) {
  return event.type === "user/message";
}
function isHumanUserMessageEvent(event) {
  return isUserMessageEvent(event) && event.data.source.kind === "user";
}
function messagePreview(message) {
  const text = message.content.map((block) => block.type === "text" && typeof block.text === "string" ? block.text : "").join("").replace(/\s+/g, " ").trim();
  return text.length <= CANDIDATE_PREVIEW_CHARS ? text : `${text.slice(0, CANDIDATE_PREVIEW_CHARS - 1)}\u2026`;
}
function listRewindCandidates(events, surface, limit = DEFAULT_CANDIDATE_LIMIT) {
  const surfaceIndexes = /* @__PURE__ */ new Map();
  for (let i = 0; i < surface.length; i++) surfaceIndexes.set(surface[i], i);
  const candidates = [];
  for (let i = events.length - 1; i >= 0 && candidates.length < limit; i--) {
    const event = events[i];
    if (!isHumanUserMessageEvent(event)) continue;
    if (!surfaceIndexes.has(event.seq)) continue;
    candidates.push({
      seq: event.seq,
      time: event.time,
      preview: messagePreview(event.data)
    });
  }
  return candidates;
}
function planRewind(events, surface, targetSeq) {
  const targetEvent = events.find((event) => event.seq === targetSeq);
  if (targetEvent === void 0) {
    throw new RewindError("not-a-user-message", `no session event at seq ${targetSeq}`);
  }
  if (!isHumanUserMessageEvent(targetEvent)) {
    throw new RewindError(
      "not-a-user-message",
      `session event at seq ${targetSeq} is not a human user message (${targetEvent.type})`
    );
  }
  const targetIndex = surface.indexOf(targetSeq);
  if (targetIndex === -1) {
    throw new RewindError(
      "not-on-surface",
      `user message at seq ${targetSeq} is no longer in the model context (shadowed by compaction)`
    );
  }
  const shadowedSeqs = surface.slice(targetIndex);
  return {
    targetSeq,
    targetIndex,
    shadowedSeqs,
    surfaceStart: shadowedSeqs[0],
    surfaceEnd: shadowedSeqs[shadowedSeqs.length - 1]
  };
}

// src/engine.ts
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { SessionLogOffset } from "@deepseek-ai/dsh-session";

// src/store/contract.ts
var DEFAULT_MAX_FILE_BYTES = 8 * 1024 * 1024;
var STORE_VERSION_UNSUPPORTED = "store-version-unsupported";
var UnknownStoreVersionError = class extends Error {
  constructor(version, source) {
    super(`checkpoint store version ${version} is newer than this plugin understands (${source})`);
    this.version = version;
    this.source = source;
    this.name = "UnknownStoreVersionError";
  }
  version;
  source;
  code = STORE_VERSION_UNSUPPORTED;
};
function isUnknownStoreVersionError(error) {
  if (typeof error !== "object" || error === null) return false;
  const record = error;
  return record.code === STORE_VERSION_UNSUPPORTED && typeof record.version === "number" && typeof record.source === "string";
}

// src/store/rust.ts
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
function packageRoot() {
  let current = dirname(fileURLToPath(import.meta.url));
  for (; ; ) {
    if (existsSync(join(current, "package.json"))) return current;
    const parent = dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}
function isGlibcLinux() {
  try {
    const report = process.report?.getReport();
    return report?.header?.glibcVersionRuntime !== void 0;
  } catch {
    return true;
  }
}
function targetName() {
  switch (`${process.platform}-${process.arch}`) {
    case "linux-x64":
      if (isGlibcLinux()) return "linux-x64";
      break;
    case "linux-arm64":
      if (isGlibcLinux()) return "linux-arm64";
      break;
    case "darwin-arm64":
      return "macos-arm64";
    case "darwin-x64":
      return "macos-x64";
    case "win32-x64":
      return "win-x64";
  }
  throw new Error(`dsh-rewind native checkpoint store is not available for ${process.platform}-${process.arch}`);
}
function loadNative() {
  const target = targetName();
  const addon = join(packageRoot(), "lib", "native", target, "store.node");
  if (!existsSync(addon)) {
    throw new Error(`dsh-rewind native checkpoint store is missing for ${target}: ${addon}`);
  }
  const module = createRequire(import.meta.url)(addon);
  return module.SnapshotStore;
}
function decode(raw) {
  const frame = JSON.parse(raw);
  if (frame.ok) return frame.value;
  const { error } = frame;
  if (error.kind === "unsupported-version" && typeof error.version === "number" && typeof error.source === "string") {
    throw new UnknownStoreVersionError(error.version, error.source);
  }
  if (error.kind === "range") throw new RangeError(error.message);
  throw new Error(error.message);
}
var SnapshotStore = class {
  native;
  /** Whether the native core loaded on this platform. */
  available;
  /** Why the native core is unavailable; null when loaded. */
  unavailableReason;
  constructor(root, opts) {
    let native = null;
    let reason = null;
    try {
      const Native = loadNative();
      native = new Native(root, opts?.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    this.native = native;
    this.available = native !== null;
    this.unavailableReason = reason;
  }
  isLoaded(sessionId) {
    return this.native?.isLoaded(sessionId) ?? false;
  }
  async exists(path) {
    const native = this.native;
    return native === null ? false : decode(await native.exists(path));
  }
  async loadSession(session, opts) {
    const native = this.native;
    return native === null ? { warnings: [] } : decode(await native.loadSession(session.id, session.version, [...session.messageIds], opts?.force === true));
  }
  async createCheckpoints(sessionId, sessionVersion, messageIds) {
    const native = this.native;
    return native === null ? { warnings: [] } : decode(await native.createCheckpoints(sessionId, sessionVersion, [...messageIds]));
  }
  async captureFirstTouch(sessionId, path) {
    const native = this.native;
    return native === null ? { recorded: false, warnings: [] } : decode(await native.captureFirstTouch(sessionId, path));
  }
  async abandonCurrent(sessionId) {
    const native = this.native;
    if (native !== null) decode(await native.abandonCurrent(sessionId));
  }
  async preview(sessionId, messageId) {
    const native = this.native;
    return native === null ? { files: [], skipped: [], noCheckpoint: true } : decode(await native.preview(sessionId, messageId));
  }
  async restoreAfter(sessionId, messageId) {
    const native = this.native;
    return native === null ? { restored: [], deleted: [], skipped: [], failed: [], noCheckpoint: true } : decode(await native.restoreAfter(sessionId, messageId));
  }
  async pruneStale(opts) {
    const native = this.native;
    return native === null ? { scanned: 0, deleted: 0, freedBytes: 0, kept: 0, remainingBytes: 0, skippedActive: 0, dryRun: opts.dryRun === true } : decode(await native.pruneStale(opts.keepActiveId ?? null, opts.maxAgeDays, opts.dryRun === true));
  }
  async readStoreVersion(sessionId) {
    const native = this.native;
    return native === null ? null : decode(await native.readStoreVersion(sessionId));
  }
};

// src/engine.ts
var CONTRACT_VERSION = 1;
function readLog(session) {
  return session.readEvents();
}
function eventAtOf(events, seq) {
  const event = events[seq];
  return event?.seq === seq ? event : void 0;
}
function targetMessageIdOf(events, targetSeq) {
  const event = eventAtOf(events, targetSeq);
  return event?.type === "user/message" ? event.data.id : void 0;
}
function seqOfUserMessage(events, messageId) {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.type === "user/message" && event.data.id === messageId) return event.seq;
  }
  return void 0;
}
async function storeSessionOf(session) {
  const messageIds = [];
  for (const event of await readLog(session)) {
    if (event.type === "user/message") messageIds.push(event.data.id);
  }
  return { id: session.id, version: session.header.version, messageIds };
}
async function ensureStoreSession(store, session, log) {
  if (store.isLoaded(session.id)) return;
  const { warnings } = await store.loadSession(await storeSessionOf(session));
  for (const warning of warnings) log(`[dsh-rewind] ${formatStoreWarning(warning)}`);
}
var QUIESCE_TIMEOUT_MS = 5e3;
async function waitForAgentIdle(agent, signal, timeoutMs = QUIESCE_TIMEOUT_MS) {
  if (signal?.aborted === true) return false;
  let timer;
  let onAbort;
  try {
    await Promise.race([
      agent.whenIdle(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("rewind idle wait timed out")), timeoutMs);
        onAbort = () => reject(new Error("rewind idle wait aborted"));
        signal?.addEventListener("abort", onAbort, { once: true });
      })
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer !== void 0) clearTimeout(timer);
    if (onAbort !== void 0) signal?.removeEventListener("abort", onAbort);
  }
}
function dropPendingSteering(agent) {
  for (const message of [...agent.inbox.nextStep]) {
    agent.inbox.remove(message.id);
  }
}
function buildMarker() {
  return createUserMessage({ content: REWIND_MARKER_CONTENT, source: REWIND_MARKER_SOURCE });
}
function contractSkip(skip) {
  return {
    path: skip.path,
    reason: skip.reason === "parent" ? "parent-changed" : skip.reason
  };
}
var EngineFailureError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "EngineFailureError";
  }
  code;
};
function withdrawOf(events, targetSeq) {
  const event = eventAtOf(events, targetSeq);
  if (event?.type !== "user/message") {
    throw new EngineFailureError("target-missing", `no user message at seq ${targetSeq}`);
  }
  const content = event.data.content;
  return {
    text: content.map((block) => block.type === "text" ? block.text : "").join(""),
    attachments: content.filter((block) => block.type !== "text")
  };
}
function planOf(events, session, seq) {
  try {
    return planRewind(events, session.surface.nodes, seq);
  } catch (error) {
    if (error instanceof RewindError) {
      throw new EngineFailureError("target-missing", error.message);
    }
    throw error;
  }
}
var RewindEngine = class {
  constructor(deps) {
    this.deps = deps;
  }
  deps;
  /** Sessions with a commit currently executing. */
  inflight = /* @__PURE__ */ new Set();
  /** Whether a commit owns this session right now (the checkpoint pipeline skips then). */
  isCommitting(sessionId) {
    return this.inflight.has(sessionId);
  }
  /**
   * Describe what a commit would do. Read-only and repeatable: it never appends,
   * restores, cancels or mutates checkpoint state.
   */
  async preview(input) {
    try {
      const events = await readLog(input.session);
      const plan = planOf(events, input.session, input.seq);
      const files = await this.previewFiles(input.session, targetMessageIdOf(events, plan.targetSeq));
      return {
        ok: true,
        value: {
          headSeq: input.session.seq - 1,
          withdraw: withdrawOf(events, plan.targetSeq),
          files
        }
      };
    } catch (error) {
      return this.failure(error);
    }
  }
  /**
   * Execute the requested effects after binding to the caller's session head.
   * The order is fixed: validate the target, reserve the session, compare the
   * head (no cancellation yet), then, for a conversation effect, cancel and
   * await quiescence BEFORE planning the surface. A mismatch causes neither a
   * write nor a cancellation; planning after the wait lets the marker cover
   * surface events an in-flight tool appends during cancellation.
   */
  async commit(input) {
    const { agent, mode } = input;
    const session = agent.session;
    const sessionId = session.id;
    try {
      await this.targetEventOf(session, input.seq);
      if (this.inflight.has(sessionId)) {
        throw new EngineFailureError("commit-in-flight", `a rewind is already running for session ${sessionId}`);
      }
      this.inflight.add(sessionId);
      try {
        const head = session.seq - 1;
        if (head !== input.headSeq) {
          throw new EngineFailureError("head-changed", `session head is ${head}, expected ${input.headSeq}`);
        }
        if (mode === "files") {
          const events2 = await readLog(session);
          const plan2 = planOf(events2, session, input.seq);
          if (agent.status !== "idle") {
            throw new EngineFailureError("turn-running", "the turn is still running");
          }
          return {
            ok: true,
            value: { files: await this.commitFiles(session, targetMessageIdOf(events2, plan2.targetSeq)) }
          };
        }
        if (agent.status !== "idle") {
          agent.cancel({ kind: "user" }, { keepInbox: true });
          const stopped = await waitForAgentIdle(agent, input.signal);
          if (!stopped) {
            throw new EngineFailureError("turn-running", "the running turn did not stop in time");
          }
        }
        if (input.signal?.aborted === true) {
          throw new EngineFailureError("turn-running", "the commit was cancelled");
        }
        const events = await readLog(session);
        const plan = planOf(events, session, input.seq);
        const messageId = targetMessageIdOf(events, plan.targetSeq);
        dropPendingSteering(agent);
        session.append("user/message", buildMarker(), {
          surfaceOp: {
            op: "replace",
            startSeq: plan.surfaceStart,
            endSeq: plan.surfaceEnd
          },
          sourceEventSeqs: [...plan.shadowedSeqs]
        });
        const value = {
          conversation: { rewound: true },
          ...mode === "conversation" ? {} : { files: await this.commitFiles(session, messageId) }
        };
        return { ok: true, value };
      } finally {
        this.inflight.delete(sessionId);
      }
    } catch (error) {
      return this.failure(error);
    }
  }
  /** Resolve one seq to its human user message, or `target-missing`. */
  async targetEventOf(session, seq) {
    const [event] = await session.readEvents(SessionLogOffset(seq), SessionLogOffset(seq + 1));
    if (event === void 0 || !isHumanUserMessageEvent(event)) {
      throw new EngineFailureError("target-missing", `no human user message at seq ${seq}`);
    }
  }
  /** Describe the file effect for one target, including why it cannot run. */
  async previewFiles(session, messageId) {
    if (messageId === void 0) return { available: false, reason: "no-checkpoint" };
    await ensureStoreSession(this.deps.store, session, this.log);
    try {
      const preview = await this.deps.store.preview(session.id, messageId);
      if (preview.noCheckpoint) return { available: false, reason: "no-checkpoint" };
      return {
        available: true,
        changes: preview.files,
        skipped: preview.skipped.map(contractSkip)
      };
    } catch (error) {
      if (isUnknownStoreVersionError(error)) {
        this.log(`[dsh-rewind] checkpoint store v${error.version} is newer than this plugin understands; file preview skipped`);
        return { available: false, reason: "store-unsupported" };
      }
      throw error;
    }
  }
  /** Apply the file effect for one target, or report why it did not run. */
  async commitFiles(session, messageId) {
    if (messageId === void 0) return { applied: false, reason: "no-checkpoint" };
    await ensureStoreSession(this.deps.store, session, this.log);
    let outcome;
    try {
      outcome = await this.deps.store.restoreAfter(session.id, messageId);
    } catch (error) {
      if (isUnknownStoreVersionError(error)) {
        this.log(`[dsh-rewind] checkpoint store v${error.version} is newer than this plugin understands; file restore skipped`);
        return { applied: false, reason: "store-unsupported" };
      }
      throw error;
    }
    if (outcome.noCheckpoint) return { applied: false, reason: "no-checkpoint" };
    return {
      applied: true,
      restored: outcome.restored,
      deleted: outcome.deleted,
      skipped: outcome.skipped.map(contractSkip),
      failed: outcome.failed
    };
  }
  log = (message) => {
    this.deps.log?.(message);
  };
  /** Convert an expected failure or an unexpected throw into a result. */
  failure(error) {
    if (error instanceof EngineFailureError) {
      return { ok: false, code: error.code, message: error.message };
    }
    return { ok: false, code: "internal", message: error instanceof Error ? error.message : String(error) };
  }
};

// src/snapshot-cleanup.ts
var DEFAULT_MAX_AGE_DAYS = 30;
var DEFAULT_CLEANUP_CONFIG = { enabled: false, maxAgeDays: DEFAULT_MAX_AGE_DAYS };
function isAborted(signal) {
  return signal?.aborted === true;
}
async function runAutoCleanupCheck(deps, sessionId) {
  try {
    const loaded = await deps.readConfig();
    if (!loaded.ok) {
      deps.log(`[dsh-rewind] snapshot cleanup config invalid; auto-cleanup skipped: ${loaded.error}`);
      return;
    }
    if (!loaded.config.enabled) return;
    if (isAborted(deps.signal)) return;
    await deps.pruner.pruneStale({ keepActiveId: sessionId, maxAgeDays: loaded.config.maxAgeDays });
  } catch (error) {
    deps.log(`[dsh-rewind] snapshot auto-cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

// src/index.ts
var name = "dsh-rewind";
var inject = ["tools", "settings"];
var CONTRACT_HEALTH_PATH = "/api/dsh-rewind/v1/health";
var CONTRACT_PREVIEW_PATH = "/api/dsh-rewind/v1/preview";
var CONTRACT_COMMIT_PATH = "/api/dsh-rewind/v1/commit";
var REWIND_CANDIDATES_PATH = "/api/dsh-rewind/candidates";
var DEFAULT_UI_OWNER = "auto";
var SNAPSHOT_DIR_NAME = "rewind-snapshots";
var DEFAULT_FILE_CHECKPOINTING_ENABLED = true;
var Config = z.object({
  snapshotDir: z.string().required(false),
  dshHome: z.string().required(false),
  maxFileBytes: z.number().step(1).min(0).default(DEFAULT_MAX_FILE_BYTES),
  uiOwner: z.union(["auto", "self"]).default(DEFAULT_UI_OWNER).volatile(),
  fileCheckpointingEnabled: z.boolean().default(DEFAULT_FILE_CHECKPOINTING_ENABLED).volatile(),
  autoCleanupEnabled: z.boolean().default(DEFAULT_CLEANUP_CONFIG.enabled).volatile(),
  autoCleanupMaxAgeDays: z.number().step(1).min(1).default(DEFAULT_CLEANUP_CONFIG.maxAgeDays).volatile()
});
function isFileCheckpointingEnabled(config) {
  return config?.fileCheckpointingEnabled?.get() !== false;
}
var TRACKED_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "apply_patch"]);
function isSubagentSession(session) {
  const header = session.header;
  return header.origin === "subagent" || (header.delegationDepth ?? 0) > 0;
}
function applyPatchPaths(input) {
  const paths = [];
  for (const line of input.split("\n")) {
    const text = line.trimEnd();
    const header = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/.exec(text);
    if (header !== null) {
      const path = header[1].trim();
      if (path.length > 0) paths.push(path);
      continue;
    }
    const move = /^\*\*\* Move to: (.+)$/.exec(text);
    if (move !== null) {
      const path = move[1].trim();
      if (path.length > 0) paths.push(path);
    }
  }
  return [...new Set(paths)];
}
function mutationPathsOf(exec) {
  if (exec.name === "write" || exec.name === "edit") {
    const path = exec.arguments.file_path;
    return typeof path === "string" ? [path] : [];
  }
  if (exec.name === "apply_patch") {
    const input = exec.arguments.input;
    return typeof input === "string" ? applyPatchPaths(input) : [];
  }
  return [];
}
function isFsAbort(error) {
  return error?.code === "FS_ABORTED";
}
async function captureFirstTouch(ctx, fs, workingDirectory, store, exec) {
  if (!TRACKED_TOOLS.has(exec.name)) return;
  const agent = exec.agent;
  if (agent === void 0) return;
  if (isSubagentSession(agent.session)) return;
  if (exec.host !== void 0) return;
  const paths = mutationPathsOf(exec);
  if (paths.length === 0) return;
  const cwd = await workingDirectory.ensure(agent, exec.signal);
  await ensureStoreSession(store, agent.session, (message) => ctx.logger.warn(message));
  for (const path of paths) {
    let target;
    try {
      target = await fs.resolve(path, { cwd, signal: exec.signal });
    } catch (error) {
      if (!isFsAbort(error)) {
        ctx.logger.warn(`[dsh-rewind] first-touch resolve failed for ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    if (fs.processPathFromHostPath(target.displayPath) === void 0) continue;
    const { warnings } = await store.captureFirstTouch(agent.session.id, target.displayPath);
    for (const warning of warnings) ctx.logger.warn(`[dsh-rewind] ${formatStoreWarning(warning)}`);
  }
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function createCandidatesHandler(agentsOf) {
  return async (request) => {
    const failure = (code, message) => Response.json({
      ok: false,
      error: { code, message, details: {} }
    });
    try {
      if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
        return new Response("content type must be application/json", { status: 415 });
      }
      let payload;
      try {
        payload = await request.json();
      } catch {
        return failure("rewind/bad-request", "body is not JSON");
      }
      if (!isRecord(payload)) return failure("rewind/bad-request", "invalid payload");
      const sessionId = payload["sessionId"];
      if (typeof sessionId !== "string" || sessionId.length === 0) {
        return failure("rewind/bad-request", "sessionId must be a non-empty string");
      }
      const agents = agentsOf();
      if (agents === void 0) return failure("rewind/agents-unavailable", "agent registry is unavailable");
      const agent = agents.get(sessionId);
      if (agent === void 0) return failure("rewind/session-not-found", `session ${sessionId} is not attached`);
      return Response.json({
        ok: true,
        value: { candidates: listRewindCandidates(await agent.session.readEvents(), agent.session.surface.nodes) }
      });
    } catch (error) {
      return failure("rewind/failed", error instanceof Error ? error.message : String(error));
    }
  };
}
var CONTRACT_STATUS = {
  "bad-request": 400,
  "session-not-found": 404,
  "target-missing": 404,
  "head-changed": 409,
  "turn-running": 409,
  "commit-in-flight": 409,
  "internal": 500
};
function contractFailure(code, message) {
  return Response.json({ ok: false, error: { code, message } }, { status: CONTRACT_STATUS[code] });
}
function contractSuccess(value) {
  return Response.json({ ok: true, value });
}
async function readContractPayload(request) {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return { ok: false, response: contractFailure("bad-request", "content-type must be application/json") };
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return { ok: false, response: contractFailure("bad-request", "body is not JSON") };
  }
  if (!isRecord(payload)) {
    return { ok: false, response: contractFailure("bad-request", "body must be a JSON object") };
  }
  return { ok: true, payload };
}
function createContractHandlers(deps) {
  const agentOf = (payload) => {
    const sessionId = payload["sessionId"];
    if (typeof sessionId !== "string" || sessionId.length === 0) {
      return contractFailure("bad-request", "sessionId must be a non-empty string");
    }
    const agents = deps.agents();
    if (agents === void 0) {
      deps.logError("[dsh-rewind] the agent registry is unavailable");
      return contractFailure("internal", "the agent registry is unavailable");
    }
    const agent = agents.get(sessionId);
    if (agent === void 0) {
      return contractFailure("session-not-found", `session ${sessionId} is not attached`);
    }
    return agent;
  };
  const health = async () => contractSuccess({ contract: CONTRACT_VERSION });
  const targetSeqOf = async (payload, session) => {
    const seq = payload["seq"];
    const messageId = payload["messageId"];
    if (seq !== void 0) {
      if (messageId !== void 0) return contractFailure("bad-request", "give seq or messageId, not both");
      if (typeof seq !== "number" || !Number.isSafeInteger(seq)) {
        return contractFailure("bad-request", "seq must be an integer");
      }
      return seq;
    }
    if (typeof messageId !== "string" || messageId.length === 0) {
      return contractFailure("bad-request", "either seq or messageId is required");
    }
    const resolved = seqOfUserMessage(await session.readEvents(), messageId);
    return resolved === void 0 ? contractFailure("target-missing", `no user message with id ${messageId}`) : resolved;
  };
  const preview = async (request) => {
    const parsed = await readContractPayload(request);
    if (!parsed.ok) return parsed.response;
    const agent = agentOf(parsed.payload);
    if (agent instanceof Response) return agent;
    const seq = await targetSeqOf(parsed.payload, agent.session);
    if (seq instanceof Response) return seq;
    const result = await deps.engine.preview({ session: agent.session, seq });
    if (!result.ok) {
      if (result.code === "internal") deps.logError(`[dsh-rewind] preview failed: ${result.message}`);
      return contractFailure(result.code, result.message);
    }
    const { headSeq, withdraw, files } = result.value;
    return contractSuccess({
      headSeq,
      withdraw,
      files: files.available ? { available: true, changes: files.changes, skipped: files.skipped } : { available: false, reason: files.reason }
    });
  };
  const commit = async (request) => {
    const parsed = await readContractPayload(request);
    if (!parsed.ok) return parsed.response;
    const agent = agentOf(parsed.payload);
    if (agent instanceof Response) return agent;
    const seq = await targetSeqOf(parsed.payload, agent.session);
    if (seq instanceof Response) return seq;
    const headSeq = parsed.payload["headSeq"];
    const mode = parsed.payload["mode"];
    if (typeof headSeq !== "number" || !Number.isSafeInteger(headSeq)) {
      return contractFailure("bad-request", "headSeq must be an integer");
    }
    if (mode !== "conversation" && mode !== "files" && mode !== "both") {
      return contractFailure("bad-request", "mode must be conversation, files or both");
    }
    const result = await deps.engine.commit({ agent, seq, headSeq, mode });
    if (!result.ok) {
      if (result.code === "internal") deps.logError(`[dsh-rewind] commit failed: ${result.message}`);
      return contractFailure(result.code, result.message);
    }
    await deps.syncFiles(agent, result.value.files);
    const value = {};
    if (result.value.conversation !== void 0) value["conversation"] = result.value.conversation;
    const files = result.value.files;
    if (files !== void 0) {
      value["files"] = files.applied ? {
        applied: true,
        restored: files.restored,
        deleted: files.deleted,
        skipped: files.skipped,
        failed: files.failed
      } : { applied: false, reason: files.reason };
    }
    return contractSuccess(value);
  };
  const guard = (handler) => async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      deps.logError(`[dsh-rewind] contract route failed: ${error instanceof Error ? error.message : String(error)}`);
      return contractFailure("internal", "internal error");
    }
  };
  return { health: guard(health), preview: guard(preview), commit: guard(commit) };
}
async function resolveObservationTarget(fs, path) {
  try {
    return await fs.resolve(path);
  } catch {
    return void 0;
  }
}
async function syncRestoreObservations(ctx, fs, agent, outcome) {
  if (fs === void 0) return;
  const actor = { agent };
  for (const path of outcome.deleted) {
    const target = await resolveObservationTarget(fs, path);
    if (target === void 0) continue;
    ctx.emit("fs/observed", target, { kind: "absent" }, actor);
  }
  for (const path of outcome.restored) {
    const target = await resolveObservationTarget(fs, path);
    if (target === void 0) continue;
    const info = await fs.stat(target).catch(() => void 0);
    if (info === void 0) continue;
    ctx.emit("fs/observed", target, { kind: "present", version: info.version }, actor);
  }
}
async function syncCommittedFiles(ctx, fs, agent, files) {
  if (files?.applied !== true) return;
  await syncRestoreObservations(ctx, fs, agent, {
    restored: [...files.restored],
    deleted: [...files.deleted],
    skipped: [],
    failed: [],
    noCheckpoint: false
  });
}
async function maybeRunAutoCleanup(ctx, store, sessionId, config, signal, gate) {
  if (gate.checked || signal?.aborted === true) return;
  gate.checked = true;
  try {
    await runAutoCleanupCheck({
      pruner: store,
      readConfig: () => readCleanupPolicy(config),
      log: (msg) => ctx.logger.warn(msg),
      ...signal === void 0 ? {} : { signal }
    }, sessionId);
  } catch (error) {
    try {
      ctx.logger.warn(`[dsh-rewind] snapshot auto-cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    } catch {
    }
  }
}
async function readCleanupPolicy(config) {
  if (config === void 0) {
    return { ok: false, error: "snapshot cleanup policy unavailable" };
  }
  return {
    ok: true,
    config: {
      enabled: config.autoCleanupEnabled.get() ?? DEFAULT_CLEANUP_CONFIG.enabled,
      maxAgeDays: config.autoCleanupMaxAgeDays.get() ?? DEFAULT_CLEANUP_CONFIG.maxAgeDays
    }
  };
}
function apply(ctx, config) {
  const cleanupGate = { checked: false };
  const lifecycle = new AbortController();
  ctx.effect(() => () => {
    lifecycle.abort();
  }, "dsh-rewind lifecycle abort");
  ctx.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), "dsh-rewind page policy");
  });
  const storeRoot = config?.snapshotDir ?? join2(resolveDshHome(config?.dshHome), SNAPSHOT_DIR_NAME);
  const store = new SnapshotStore(storeRoot, { maxFileBytes: config?.maxFileBytes });
  if (!store.available) {
    ctx.logger.warn(`[dsh-rewind] native checkpoint store unavailable; file checkpoints and restore are disabled (${store.unavailableReason})`);
  }
  const engine = new RewindEngine({
    store,
    log: (message) => ctx.logger.warn(message)
  });
  let fsService;
  ctx.on("agent/created", async ({ agent }) => {
    const session = agent.session;
    if (isSubagentSession(session)) return;
    try {
      if (lifecycle.signal.aborted) return;
      const { warnings } = await store.loadSession(await storeSessionOf(session), { force: true });
      for (const warning of warnings) ctx.logger.warn(`[dsh-rewind] ${formatStoreWarning(warning)}`);
    } catch (error) {
      ctx.logger.warn(`[dsh-rewind] checkpoint store load failed for ${session.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, { global: true });
  ctx.on("agent/pre-step", async ({ agent }, next) => {
    const decision = await next();
    if (decision.kind !== "enter" || lifecycle.signal.aborted) return decision;
    const session = agent.session;
    if (isSubagentSession(session)) return decision;
    void maybeRunAutoCleanup(ctx, store, session.id, config, lifecycle.signal, cleanupGate);
    try {
      if (!isFileCheckpointingEnabled(config)) {
        await store.abandonCurrent(session.id).catch(() => void 0);
        return decision;
      }
      if (engine.isCommitting(session.id)) return decision;
      await ensureStoreSession(store, session, (message) => ctx.logger.warn(message));
      const batch = [];
      const seen = /* @__PURE__ */ new Set();
      for (const message of decision.messages) {
        if (message.source.kind !== "user" || seen.has(message.id)) continue;
        seen.add(message.id);
        batch.push(message.id);
      }
      if (batch.length === 0) return decision;
      const { warnings } = await store.createCheckpoints(session.id, session.header.version, batch);
      for (const warning of warnings) ctx.logger.warn(`[dsh-rewind] ${formatStoreWarning(warning)}`);
    } catch (error) {
      await store.abandonCurrent(agent.session.id).catch(() => void 0);
      ctx.logger.warn(`[dsh-rewind] checkpoint creation failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return decision;
  }, { prepend: true, global: true });
  ctx.inject(["connection"], (scope) => {
    const connection = scope.connection;
    if (connection === void 0) return;
    const agentsOf = () => scope.get("agents");
    const registerRoute = (path, methods, handler) => {
      try {
        scope.effect(() => connection.fetch.register({
          path,
          methods,
          requestBody: "buffered",
          fetch: handler
        }), `dsh-rewind ${path} route`);
      } catch (error) {
        ctx.logger.error(`[dsh-rewind] route registration failed for ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const contract = createContractHandlers({
      engine,
      agents: agentsOf,
      syncFiles: (agent, files) => syncCommittedFiles(ctx, fsService, agent, files),
      logError: (message) => ctx.logger.error(message)
    });
    registerRoute(CONTRACT_HEALTH_PATH, ["GET"], contract.health);
    registerRoute(CONTRACT_PREVIEW_PATH, ["POST"], contract.preview);
    registerRoute(CONTRACT_COMMIT_PATH, ["POST"], contract.commit);
    registerRoute(REWIND_CANDIDATES_PATH, ["POST"], createCandidatesHandler(agentsOf));
  });
  ctx.inject(["fs", "workingDirectory"], (scope) => {
    const fs = scope.fs;
    const workingDirectory = scope.workingDirectory;
    fsService = fs;
    scope.effect(() => () => {
      fsService = void 0;
    }, "dsh-rewind fs capture");
    scope.on("tools/execute", async (exec, next) => {
      if (lifecycle.signal.aborted) return next();
      const session = exec.agent?.session;
      if (session !== void 0 && !isSubagentSession(session)) {
        void maybeRunAutoCleanup(ctx, store, session.id, config, lifecycle.signal, cleanupGate);
      }
      try {
        if (!isFileCheckpointingEnabled(config)) {
          if (session !== void 0 && !isSubagentSession(session)) {
            await store.abandonCurrent(session.id).catch(() => void 0);
          }
        } else {
          await captureFirstTouch(ctx, fs, workingDirectory, store, exec);
        }
      } catch (error) {
        ctx.logger.warn(`[dsh-rewind] first-touch capture failed for ${exec.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
      return next();
    });
  });
}
export {
  Config,
  DEFAULT_FILE_CHECKPOINTING_ENABLED,
  DEFAULT_UI_OWNER,
  SnapshotStore,
  apply,
  applyPatchPaths,
  inject,
  name
};
