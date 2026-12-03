#!/usr/bin/env node
/**
 * mediakit-for-agents — MCP server (stdio transport).
 * Exposes the ffmpeg core as tools for Claude Code / Cursor / Codex.
 * Tool definitions live in src/tools.js (shared with the HTTP mode);
 * this file only registers them on the stdio server and adds the
 * workspace resources.
 */
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as core from "./core.js";
import { TOOL_DEFS, toolAnnotations, visibleTools } from "./tools.js";
import { recordToolCall } from "./audit.js";

const server = new McpServer(
  {
    name: "mediakit-for-agents",
    version: "0.1.0",
  },
  {
    // Logging capability (lượt 224): it lives in the SECOND argument
    // (McpServerOptions) — passing it inside the first (serverInfo)
    // silently drops it, and the SDK's sendLoggingMessage then drops
    // every message because it checks the server's own capabilities.
    capabilities: { logging: {} },
  },
);

// Errors end with the exact retry command (kinocut's eyes-free design
// law, backlog since turn 2): every tool error carries
// `retry: {tool, arguments}` so an agent can re-issue the identical
// call instead of reconstructing it from the message. Since turn 121
// the body also carries `retryable` (always — false means the
// identical call cannot help) and `retry_after_seconds` (only when
// the failure named a wait), computed in core.errorRetryInfo and
// added by safe() in tools.js. One choke point
// here — the per-tool handlers keep calling safe() unchanged, and this
// wrapper enriches any isError result with the tool name + the exact
// arguments the call carried (zod defaults already applied).
const registerTool = server.tool.bind(server);
server.tool = (name, description, schema, annotations, handler) => registerTool(name, description, schema, annotations, async (a, extra) => {
  const startedAt = Date.now();
  // MCP logging (lượt 224, egoist follow-up "stream ffmpeg stderr
  // qua MCP logging"): install a progress sink around the call so
  // ffmpeg progress reaches the client as `notifications/message`
  // instead of a silent long encode. Throttled to 1 message / 500 ms
  // plus the final fraction-1 message; `step` counts each new encode
  // inside one tool call (assemble renders shot by shot, so the
  // fraction resets per step — the step number keeps that honest).
  // Logging is advisory: a send failure never fails the tool, and
  // the sink is always cleared, even when the handler throws.
  let lastSentMs = 0;
  let lastFraction = -1;
  let step = 0;
  let sentAny = false;
  const sink = (p) => {
    const now = Date.now();
    const done = p.fraction >= 1;
    if (p.fraction < lastFraction) step += 1;
    lastFraction = p.fraction;
    if (!done && sentAny && now - lastSentMs < 500) return;
    sentAny = true;
    lastSentMs = now;
    server.sendLoggingMessage({
      level: "info",
      logger: "mediakit.progress",
      data: { tool: name, step, fraction: p.fraction, frame: p.frame ?? null, fps: p.fps ?? null, speed: p.speed ?? null },
    }).catch(() => { /* logging is advisory */ });
  };
  core.setProgressSink(sink);
  // MCP cancellation (lượt 242, ý Ashutos1997/ffmpeg-mcp-server
  // exec.ts): forward the client's abort signal (SDK `extra.signal`,
  // fired when the client sends `notifications/cancelled`) down to
  // core's spawn functions, so a stopped call kills its ffmpeg
  // child instead of rendering to the end. Cleared in the same
  // finally as the progress sink — stdio serves one call at a time,
  // so one module-level slot is enough; the HTTP job path has its
  // own cancel endpoint and never touches this slot.
  core.setAbortSignal(extra?.signal ?? null);
  let res;
  try {
    res = await handler(a);
  } finally {
    core.setProgressSink(null);
    core.setAbortSignal(null);
  }
  // Audit log (one JSONL line per call, files hashed): fire-and-
  // forget — hashing a big output must never delay the MCP reply,
  // and the server process stays alive long enough for the write
  // to land. recordToolCall never throws.
  let resultObj = null;
  try { resultObj = JSON.parse(res.content?.[0]?.text ?? ""); } catch { /* not JSON — record without a result */ }
  recordToolCall({
    tool: name, via: "mcp-stdio", args: a, result: resultObj,
    status: res?.isError ? "error" : "ok",
    errorCode: res?.isError ? (resultObj?.code ?? "ERROR") : null,
    durationMs: Date.now() - startedAt,
  });
  if (res && res.isError) {
    try {
      const body = JSON.parse(res.content?.[0]?.text ?? "");
      if (body && typeof body === "object" && body.error) {
        body.retry = { tool: name, arguments: a };
        // safe() computed `explain` without tool/args context; the
        // retry fix gets them here so the identical call can be
        // re-issued verbatim (other fixes already carry their own
        // tool/args or none).
        if (Array.isArray(body.explain?.fixes)) {
          for (const fix of body.explain.fixes) {
            if (fix.kind === "retry" && !fix.tool) { fix.tool = name; fix.args = a; }
          }
        }
        return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }], isError: true };
      }
    } catch { /* error text is not JSON — leave it as-is */ }
  }
  return res;
});

// Progressive discovery (lượt 147): MEDIAKIT_TOOL_PROFILE=hot
// registers only the 18 hot-path tools + list_operations /
// describe_operation (20 total) — the rest is found through
// list_operations. Default "full" registers everything, as before.
for (const tool of visibleTools()) {
  // Safety tiers ride on the standard MCP annotations (lượt 141):
  // a client can see from tools/list that probe is read-only,
  // patch_manifest is destructive, and download touches the network.
  server.tool(tool.name, tool.description, tool.schema, toolAnnotations(tool), tool.handler);
}


// ---------------------------------------------------------------- MCP resources
// Workspace-scoped reads (idea: conneroisu/vfx-mcp's videos:// URIs):
// a client can list the workspace's media, read one file's probe, and
// read workspace info — without guessing paths and without a tool
// call. All three are confined to the workspace root (MEDIAKIT_WORKDIR
// or the process cwd); `..` and symlink escapes are refused in core.
// The metadata template uses {+filename} (reserved expansion) so
// nested paths such as test/nested/deep-clip.mp4 match — a plain
// {filename} only matches one path segment.
function resourceResult(uri, obj) {
  return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(obj, null, 2) }] };
}

server.resource(
  "workspace-media-list",
  "videos://list",
  { description: "List every media file in the workspace (recursive, sorted, capped at 200) with size and extension — read this before guessing a path.", mimeType: "application/json" },
  async (uri) => resourceResult(uri, await core.listWorkspaceFiles()),
);

server.resource(
  "workspace-file-metadata",
  new ResourceTemplate("videos://{+filename}/metadata", { list: undefined }),
  { description: "Probe one workspace media file by relative path (e.g. test/source.mp4, nested paths allowed): duration, dimensions, codecs, streams.", mimeType: "application/json" },
  async (uri, { filename }) => resourceResult(uri, await core.workspaceMetadata(filename)),
);

server.resource(
  "workspace-info",
  "videos://workspace/info",
  { description: "Workspace root, ffmpeg/ffprobe versions, tool availability, media file count, GPU state.", mimeType: "application/json" },
  async (uri) => resourceResult(uri, await core.workspaceInfo()),
);

// Named presets (idea: mcp-video-studio's MCP presets resource,
// lượt 192): the silence profiles as data, so a client reads the
// values before calling silence --profile instead of guessing them.
server.resource(
  "silence-presets",
  "presets://silence",
  { description: "Named silence profiles for the silence tool (podcast / vlog / screencast): threshold_db, min_duration and margin per profile, with what each is for. Also the sensitivity 0..1 anchors (0 = -40 dB / 1.0s, 0.5 = -30 dB / 0.5s, 1 = -20 dB / 0.25s).", mimeType: "application/json" },
  async (uri) => resourceResult(uri, {
    profiles: core.listSilenceProfiles(),
    sensitivity_anchors: [0, 0.5, 1].map((s) => ({ sensitivity: s, ...core.sensitivityToSilence(s) })),
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
