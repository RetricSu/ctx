import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RuntimeId } from "../shared/ipc.js";
import type { ToolDefinition, ToolInputProperty, ToolInputSchema } from "./agent-tools.js";

export interface AgentToolMcpServer {
  name: string;
  path: string;
  approvalMode: "approve" | "review";
}

export interface AgentToolAdapterFiles {
  toolNames: string[];
  mcpServers: AgentToolMcpServer[];
  opencodePluginDir: string;
  opencodePermissions: Record<string, "allow">;
  piExtensionPath: string;
  dshPatchPath: string;
}

export type PiAdapterRuntimeId = "pi" | "omp";

export async function writeAgentToolAdapters(
  dir: string,
  port: number,
  token: string,
  tools: ToolDefinition[],
  runtimeId?: RuntimeId,
): Promise<AgentToolAdapterFiles> {
  const toolGate = (tool: ToolDefinition): "allow" | "ask" =>
    tool.policy.runtimeGate ?? (tool.policy.approval === "auto" ? "allow" : "ask");
  const allowTools = tools.filter((tool) => toolGate(tool) === "allow");
  const askTools = tools.filter((tool) => toolGate(tool) === "ask");
  const opencodePluginDir = path.join(dir, "opencode");
  const dshPluginPath = path.join(dir, "dsh-tools.mjs");
  const dshPatchPath = path.join(dir, "dsh-tools.patch.yml");
  const piExtensionPath = path.join(dir, "pi-tools.ts");
  // An unspecified runtime retains the full adapter bundle for standalone callers.
  await mkdir(runtimeId === "opencode" || !runtimeId ? path.join(opencodePluginDir, "tools") : dir, { recursive: true });
  const mcpServers: AgentToolMcpServer[] = [];
  if ((!runtimeId || runtimeId === "codex") && allowTools.length > 0) {
    const mcpPath = path.join(dir, "mcp-ctx_tools.mjs");
    await writeFile(mcpPath, mcpServerSource(port, token, allowTools, "ctx-tools"));
    mcpServers.push({ name: "ctx_tools", path: mcpPath, approvalMode: "approve" });
  }
  if ((!runtimeId || runtimeId === "codex") && askTools.length > 0) {
    const mcpPath = path.join(dir, "mcp-ctx_tools_ask.mjs");
    await writeFile(mcpPath, mcpServerSource(port, token, askTools, "ctx-tools-ask"));
    mcpServers.push({ name: "ctx_tools_ask", path: mcpPath, approvalMode: "review" });
  }
  if (!runtimeId || runtimeId === "opencode") {
    await Promise.all(tools.map((tool) =>
      writeFile(path.join(opencodePluginDir, "tools", `${tool.name}.js`), opencodeToolSource(port, token, tool))));
  }
  if (!runtimeId || runtimeId === "pi" || runtimeId === "omp") {
    await writeFile(piExtensionPath, piExtensionSource(port, token, tools, runtimeId === "omp" ? "omp" : "pi"));
  }
  if (!runtimeId || runtimeId === "dsh") {
    await Promise.all([
      writeFile(dshPluginPath, dshPluginSource(port, token, tools)),
      writeFile(dshPatchPath, dshPatchSource(dshPluginPath)),
    ]);
  }
  const opencodePermissions: Record<string, "allow"> = {};
  for (const tool of allowTools) opencodePermissions[tool.name] = "allow";
  return {
    toolNames: tools.map((tool) => tool.name),
    mcpServers,
    opencodePluginDir,
    opencodePermissions,
    piExtensionPath,
    dshPatchPath,
  };
}

function mcpServerSource(port: number, token: string, tools: ToolDefinition[], serverName: string): string {
  const specs = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
  }));
  return `#!/usr/bin/env node
const respond = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const fail = (id, message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\\n");
const tools = ${JSON.stringify(specs)};
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (;;) {
    const newline = buffer.indexOf("\\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    void handle(message);
  }
});
async function handle(message) {
  const { id, method, params } = message;
  if (method === "initialize") {
    respond(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: ${JSON.stringify(serverName)}, version: "0.1.0" },
    });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized") return;
  if (method === "tools/list") {
    respond(id, { tools });
    return;
  }
  if (method === "tools/call") {
    try {
      const name = String(params?.name ?? "");
      const args = params?.arguments ?? {};
      const text = await invoke(${port}, ${JSON.stringify(token)}, name, args, id == null ? undefined : String(id));
      respond(id, { content: [{ type: "text", text }] });
    } catch (error) {
      fail(id, error instanceof Error ? error.message : String(error));
    }
    return;
  }
  if (id !== undefined) fail(id, "Method not found");
}
${invokeHelperSource()}
`;
}

function opencodeToolSource(port: number, token: string, tool: ToolDefinition): string {
  const args = Object.fromEntries(
    Object.entries(tool.inputSchema.properties).map(([name, property]) => [name, adapterProperty(property)]),
  );
  return `export default {
  description: ${JSON.stringify(tool.description)},
  args: ${JSON.stringify(args)},
  async execute(args) {
    return invoke(${port}, ${JSON.stringify(token)}, ${JSON.stringify(tool.name)}, args);
  },
};
${invokeHelperSource()}
`;
}

function piExtensionSource(port: number, token: string, tools: ToolDefinition[], runtimeId: PiAdapterRuntimeId): string {
  // Keep the keyword `import` out of this template. electron-vite's esm-shim
  // regex-matches `import ... from` anywhere in the main chunk and injects CJS
  // shims after the last hit; a match here crashes the packaged app on launch.
  const im = "import";
  const registrations = tools.map((tool) => {
    const label = tool.pi?.label ?? tool.name;
    const promptSnippet = tool.pi?.promptSnippet ?? tool.description;
    const guidelines = tool.pi?.promptGuidelines ?? [];
    return `  pi.registerTool({
    name: ${JSON.stringify(tool.name)},
    label: ${JSON.stringify(label)},
    description: ${JSON.stringify(tool.description)},
    promptSnippet: ${JSON.stringify(promptSnippet)},
    promptGuidelines: ${JSON.stringify(guidelines)},
    parameters: ${piParametersSource(tool.inputSchema)},
    async execute(toolCallId, params) {
      const text = await invoke(${port}, ${JSON.stringify(token)}, ${JSON.stringify(tool.name)}, params, toolCallId);
      return { content: [{ type: "text", text }], details: {} };
    },
  });`;
  }).join("\n");
  const header = runtimeId === "omp"
    ? "export default function (pi) {\n  const Type = pi.typebox;"
    : `${im} { Type } from "@earendil-works/pi-ai";
${im} type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {`;
  return `${header}
${registrations}
}
${invokeHelperSource()}
`;
}

function dshPluginSource(port: number, token: string, tools: ToolDefinition[]): string {
  // Loaded from a temp path via `dsh --patch`. Must not import packages —
  // Node resolves them from this file's directory, which has no node_modules.
  const registrations = tools.map((tool) => `  ctx.tools.register({
    name: ${JSON.stringify(tool.name)},
    description: ${JSON.stringify(tool.description)},
    parameters: ${JSON.stringify(tool.inputSchema)},
    output: {
      schema: { type: "string" },
      render(_args, value) { return [{ type: "text", text: String(value) }]; },
    },
    async execute(args) {
      return invoke(${port}, ${JSON.stringify(token)}, ${JSON.stringify(tool.name)}, args);
    },
  });`).join("\n");
  return `export const name = "ctx-tools";
export const inject = ["tools"];

export function apply(ctx) {
${registrations}
}
${invokeHelperSource()}
`;
}

function dshPatchSource(pluginPath: string): string {
  return `- insert:\n    - id: ctx-tools\n      name: ${JSON.stringify(pluginPath)}\n`;
}

function piParametersSource(schema: ToolInputSchema): string {
  const required = new Set(schema.required);
  const fields = Object.entries(schema.properties).map(([name, property]) => {
    const type = piTypeSource(property);
    return `${name}: ${required.has(name) ? type : `Type.Optional(${type})`}`;
  });
  if (fields.length === 0) return "Type.Object({})";
  return `Type.Object({\n      ${fields.join(",\n      ")},\n    })`;
}

function piTypeSource(property: ToolInputProperty): string {
  const description = JSON.stringify(property.description ?? "");
  if (property.type === "boolean") return `Type.Boolean({ description: ${description} })`;
  if (property.type === "number") return `Type.Number({ description: ${description} })`;
  if (property.enum && property.enum.length > 0) {
    if (property.type !== "string") throw new Error("enum is only supported on string tool parameters.");
    const literals = property.enum.map((value) => `Type.Literal(${JSON.stringify(value)})`);
    return `Type.Union([${literals.join(", ")}], { description: ${description} })`;
  }
  return `Type.String({ description: ${description} })`;
}

function adapterProperty(property: ToolInputProperty): Record<string, unknown> {
  return {
    type: property.type,
    ...(property.description ? { description: property.description } : {}),
    ...(property.enum && property.enum.length > 0 ? { enum: property.enum } : {}),
  };
}

function invokeHelperSource(): string {
  return `async function invoke(port, token, name, args, toolCallId) {
  const response = await fetch("http://127.0.0.1:" + port + "/invoke", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ name, arguments: args ?? {}, ...(toolCallId ? { toolCallId } : {}) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text);
  return text;
}
`;
}
