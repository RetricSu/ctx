import { createServer, type Server as HttpServer } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import type { AgentRunLane, RuntimeId } from "../shared/ipc.js";
import { writeAgentToolAdapters, type AgentToolAdapterFiles } from "./agent-tool-adapters.js";

const LOOPBACK_HOST = "127.0.0.1";
const MAX_INVOKE_BYTES = 64_000;

export type AgentToolRisk = "low" | "medium" | "high";
export type AgentToolApproval = "auto" | "human";
export type ToolRuntimeGate = "allow" | "ask";

export interface ToolContext {
  taskId: string;
  runId: string;
  agentId: string;
  lane: AgentRunLane;
}

export interface ToolPolicy {
  lanes?: AgentRunLane[];
  risk: AgentToolRisk;
  approval: AgentToolApproval;
  /** Replay the first successful result for this tool name. */
  once?: boolean;
  runtimeGate?: ToolRuntimeGate;
}

export type ToolInputProperty = {
  type: "string" | "boolean" | "number";
  description?: string;
  enum?: string[];
};

export interface ToolInputSchema {
  type: "object";
  additionalProperties: boolean;
  properties: Record<string, ToolInputProperty>;
  required: string[];
}

export interface ToolApprovalRequest {
  name: string;
  arguments: unknown;
  context: ToolContext;
  risk: AgentToolRisk;
}

export type ToolApprovalHandler = (request: ToolApprovalRequest) => Promise<boolean>;

export type ToolAuthorizer = (toolName: string, args: unknown) => { allowed: boolean; reason?: string } | Promise<{ allowed: boolean; reason?: string }>;

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
  policy: ToolPolicy;
  parse(input: unknown): unknown;
  execute(input: unknown, context: ToolContext): Promise<string>;
  pi?: {
    label: string;
    promptSnippet: string;
    promptGuidelines: string[];
  };
}

export interface AgentToolSpec {
  name: string;
  description: string;
  inputSchema: ToolInputSchema;
}

export interface AgentToolSession {
  readonly context: ToolContext;
  readonly adapters: AgentToolAdapterFiles;
  /** Serializable tool specs for runtimes that host their own tool transport. */
  readonly toolSpecs: AgentToolSpec[];
  readonly loopback: { port: number; token: string };
  ownsTool(name: string): boolean;
  invoke(name: string, args?: unknown, toolCallId?: string): Promise<string>;
  abort(toolCallId: string): boolean;
  close(): Promise<void>;
}

export function selectTools(tools: ToolDefinition[], context: ToolContext): ToolDefinition[] {
  return tools.filter((tool) => {
    if (tool.policy.lanes && !tool.policy.lanes.includes(context.lane)) return false;
    return true;
  });
}

export function runtimeToolAdapters(options: {
  candidate?: boolean;
  toolSession?: AgentToolSession;
}): AgentToolAdapterFiles | null {
  // Candidate generation never receives ctx tools, even if a session was passed.
  if (options.candidate) return null;
  return options.toolSession?.adapters ?? null;
}

export async function openAgentToolSession(options: {
  context: ToolContext;
  tools: ToolDefinition[];
  approve?: ToolApprovalHandler;
  authorize?: ToolAuthorizer;
  runtimeId?: RuntimeId;
}): Promise<AgentToolSession> {
  const tools = selectTools(options.tools, options.context);
  if (tools.length === 0) throw new Error("No Agent tools are visible in this session.");
  const token = randomBytes(24).toString("hex");
  const dir = path.join(os.tmpdir(), `ctx-agent-tools-${randomBytes(6).toString("hex")}`);
  const host = new ToolHost(options.context, tools, options.approve, options.authorize);
  const server = createServer((request, response) => {
    if (request.method !== "POST" || request.url !== "/invoke" || request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      if (chunks.reduce((total, item) => total + item.length, 0) > MAX_INVOKE_BYTES) request.destroy();
    });
    request.on("end", () => {
      void (async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            name?: unknown;
            arguments?: unknown;
            toolCallId?: unknown;
          };
          if (typeof body.name !== "string" || !body.name) throw new Error("tool name required");
          const toolCallId = typeof body.toolCallId === "string" && body.toolCallId ? body.toolCallId : undefined;
          const result = await host.invoke(body.name, body.arguments ?? {}, toolCallId);
          response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(result);
        } catch (error) {
          response.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
            .end(error instanceof Error ? error.message : String(error));
        }
      })();
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, LOOPBACK_HOST, () => resolve());
    });
    server.unref();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Agent tool server failed to bind.");
    await mkdir(dir, { recursive: true });
    const adapters = await writeAgentToolAdapters(dir, address.port, token, tools, options.runtimeId);
    let closed = false;
    return {
      context: options.context,
      adapters,
      toolSpecs: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
      loopback: { port: address.port, token },
      ownsTool: (name) => host.ownsTool(name),
      invoke: (name, args, toolCallId) => host.invoke(name, args ?? {}, toolCallId),
      abort: (toolCallId) => host.abort(toolCallId),
      async close() {
        if (closed) return;
        closed = true;
        host.close();
        await closeServer(server);
        await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      },
    };
  } catch (error) {
    await closeServer(server).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

interface InFlightInvoke {
  toolCallId?: string | undefined;
  abort(reason?: string): void;
}

class ToolHost {
  private closed = false;
  private readonly toolsByName: Map<string, ToolDefinition>;
  private readonly callResults = new Map<string, string>();
  private readonly onceResults = new Map<string, string>();
  private readonly inFlightInvokes = new Set<InFlightInvoke>();

  constructor(
    private readonly context: ToolContext,
    tools: ToolDefinition[],
    private readonly approve: ToolApprovalHandler | undefined,
    private readonly authorize: ToolAuthorizer | undefined,
  ) {
    this.toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
  }

  ownsTool(name: string): boolean {
    return this.toolsByName.has(name);
  }

  async invoke(name: string, args: unknown, toolCallId?: string): Promise<string> {
    if (this.closed) throw new Error("Task is no longer active.");
    const tool = this.toolsByName.get(name);
    if (!tool) throw new Error(`Unknown tool: ${name}`);
    if (this.authorize) {
      const auth = await this.authorize(name, args);
      if (!auth.allowed) {
        throw new Error(auth.reason ?? `Tool ${name} is not permitted.`);
      }
    }
    if (toolCallId) {
      const cached = this.callResults.get(`${name}:${toolCallId}`);
      if (cached !== undefined) return cached;
    }
    if (tool.policy.once) {
      const cached = this.onceResults.get(name);
      if (cached !== undefined) return cached;
    }
    const parsed = tool.parse(args);
    let rejectInFlight!: (reason: Error) => void;
    const abortPromise = new Promise<never>((_, reject) => {
      rejectInFlight = reject;
    });
    const inFlight: InFlightInvoke = {
      toolCallId,
      abort: (reason = "Tool call aborted") => rejectInFlight(new Error(reason)),
    };
    this.inFlightInvokes.add(inFlight);
    try {
      const runExecution = async () => {
        if (tool.policy.approval === "human") {
          const allowed = this.approve
            ? await this.approve({ name: tool.name, arguments: parsed, context: this.context, risk: tool.policy.risk })
            : false;
          if (!allowed) throw new Error(`${tool.name} requires human approval.`);
        }
        if (this.authorize) {
          const auth = await this.authorize(name, parsed);
          if (!auth.allowed) throw new Error(auth.reason ?? "Tool is no longer authorized.");
        }
        return await tool.execute(parsed, this.context);
      };
      const result = await Promise.race([
        runExecution(),
        abortPromise,
      ]);
      if (toolCallId) this.callResults.set(`${name}:${toolCallId}`, result);
      if (tool.policy.once) this.onceResults.set(name, result);
      return result;
    } finally {
      this.inFlightInvokes.delete(inFlight);
    }
  }

  abort(toolCallId: string): boolean {
    if (!toolCallId) return false;
    let matched = false;
    for (const inFlight of Array.from(this.inFlightInvokes)) {
      if (inFlight.toolCallId === toolCallId) {
        inFlight.abort("Tool call aborted");
        this.inFlightInvokes.delete(inFlight);
        matched = true;
      }
    }
    return matched;
  }

  close(): void {
    this.closed = true;
    for (const inFlight of Array.from(this.inFlightInvokes)) {
      inFlight.abort("Tool call aborted");
    }
    this.inFlightInvokes.clear();
  }
}

function closeServer(server: HttpServer): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
