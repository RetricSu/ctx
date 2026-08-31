import { createServer, type Server as HttpServer } from "node:http";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";

const LOOPBACK_HOST = "127.0.0.1";

export interface RenameTaskBridge {
  port: number;
  token: string;
  dir: string;
  mcpPath: string;
  dshPluginPath: string;
  dshPatchPath: string;
  close(): Promise<void>;
}

export async function startRenameTaskBridge(
  onRenameTask: (title: string) => Promise<string>,
): Promise<RenameTaskBridge> {
  const token = randomBytes(24).toString("hex");
  const dir = path.join(os.tmpdir(), `ctx-rename-${randomBytes(6).toString("hex")}`);
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/rename" || request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      if (chunks.reduce((total, item) => total + item.length, 0) > 4_096) request.destroy();
    });
    request.on("end", () => {
      void (async () => {
        try {
          const title = JSON.parse(Buffer.concat(chunks).toString("utf8")).title;
          if (typeof title !== "string") throw new Error("title required");
          const renamed = await onRenameTask(title);
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(renamed);
        } catch (error) {
          response.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
            .end(error instanceof Error ? error.message : String(error));
        }
      })();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, LOOPBACK_HOST, () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Rename tool server failed to bind.");
  await mkdir(dir, { recursive: true });
  const mcpPath = path.join(dir, "mcp-rename-task.mjs");
  const dshPluginPath = path.join(dir, "dsh-rename-task.mjs");
  const dshPatchPath = path.join(dir, "dsh-rename-task.patch.yml");
  await writeFile(mcpPath, mcpRenameServerSource(address.port, token));
  await writeFile(dshPluginPath, dshRenamePluginSource(address.port, token));
  await writeFile(dshPatchPath, dshRenamePatchSource(dshPluginPath));
  return {
    port: address.port,
    token,
    dir,
    mcpPath,
    dshPluginPath,
    dshPatchPath,
    async close() {
      await closeServer(server);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

export function mcpRenameServerSource(port: number, token: string): string {
  return `#!/usr/bin/env node
const respond = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
const fail = (id, message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message } }) + "\\n");
const tool = {
  name: "rename_task",
  description: "Rename this ctx task. Call once after you understand the request so the Projects sidebar shows a short name instead of the first message.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: { title: { type: "string", description: "New task title, max 80 chars." } },
    required: ["title"],
  },
};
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
      serverInfo: { name: "ctx-rename-task", version: "0.1.0" },
    });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized") return;
  if (method === "tools/list") {
    respond(id, { tools: [tool] });
    return;
  }
  if (method === "tools/call") {
    try {
      const title = String(params?.arguments?.title ?? params?.title ?? "");
      const response = await fetch("http://127.0.0.1:${port}/rename", {
        method: "POST",
        headers: { authorization: "Bearer ${token}", "content-type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(text);
      respond(id, { content: [{ type: "text", text }] });
    } catch (error) {
      fail(id, error instanceof Error ? error.message : String(error));
    }
    return;
  }
  if (id !== undefined) fail(id, "Method not found");
}
`;
}

export function dshRenamePluginSource(port: number, token: string): string {
  // Keep the keyword `import` out of this template. electron-vite's esm-shim
  // regex-matches `import ... from` anywhere in the main chunk and injects CJS
  // shims after the last hit; a match here crashes the packaged app on launch.
  const im = "import";
  return `${im} { defineTool } from "@deepseek-ai/dsh-tools";

export const name = "ctx-rename-task";
export const inject = ["tools"];

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: "rename_task",
    description: "Rename this ctx task. Call once after you understand the request so the Projects sidebar shows a short name instead of the first message.",
    parameters: {
      title: { type: "string", required: true, description: "New task title, max 80 chars." },
    },
    output: {
      schema: { type: "string", required: true },
      render(_args, value) { return String(value); },
    },
    async execute(args) {
      const response = await fetch("http://127.0.0.1:${port}/rename", {
        method: "POST",
        headers: { authorization: "Bearer ${token}", "content-type": "application/json" },
        body: JSON.stringify({ title: String(args.title ?? "") }),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(text);
      return text;
    },
  }));
}
`;
}

export function dshRenamePatchSource(pluginPath: string): string {
  return `- insert:\n    - id: ctx-rename-task\n      name: ${JSON.stringify(pluginPath)}\n`;
}

function closeServer(server: HttpServer): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
