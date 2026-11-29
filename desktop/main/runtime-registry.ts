import type { RuntimeInventory, RuntimeTarget } from "../shared/ipc.js";
import { canReuseConversationTarget, type AgentRuntimeFactory, type AgentRuntimeService } from "./agent-runtime.js";
import { CodexCliService, inspectCodexInstallation } from "./codex-cli-service.js";
import { DshWebService, inspectDshInstallation } from "./dsh-web-service.js";
import { AgyAcpService, inspectAgyInstallation } from "./agy-acp-service.js";
import { inspectOpenCodeInstallation, OpenCodeService } from "./opencode-service.js";
import { inspectPiInstallation, PiCliService } from "./pi-cli-service.js";

export class RuntimeRegistry implements AgentRuntimeFactory {
  private readonly services = new Set<AgentRuntimeService>();
  private closing = false;
  private shutdownPromise: Promise<void> | null = null;

  private inspection: Promise<RuntimeInventory> | null = null;

  constructor(private readonly options: {
    inspect?: () => Promise<RuntimeInventory>;
  } = {}) {}

  async inspectAll(): Promise<RuntimeInventory> {
    if (this.closing) throw new Error("Agent runtimes are shutting down.");
    // One startup snapshot for the app session. Actual launches report failures.
    this.inspection ??= (this.options.inspect ?? (() => this.inspectInstalledRuntimes()))();
    return structuredClone(await this.inspection);
  }

  private async inspectInstalledRuntimes(): Promise<RuntimeInventory> {
    const [openCode, codex, pi, omp, dsh, agy] = await Promise.all([
      inspectOpenCodeInstallation(),
      inspectCodexInstallation(),
      inspectPiInstallation(),
      inspectPiInstallation({ runtimeId: "omp" }),
      inspectDshInstallation(),
      inspectAgyInstallation(),
    ]);
    return {
      runtimes: [
        {
          id: "opencode",
          label: "OpenCode",
          ...openCode,
          profiles: [{ id: "", label: "Default", isDefault: true }],
          supportsConversationResume: true,
        },
        codex,
        pi,
        omp,
        dsh,
        agy,
      ],
    };
  }

  createService(target: RuntimeTarget): AgentRuntimeService {
    if (this.closing) throw new Error("Agent runtimes are shutting down.");
    const service: AgentRuntimeService = target.runtimeId === "codex"
      ? new CodexCliService()
      : target.runtimeId === "pi"
        ? new PiCliService()
        : target.runtimeId === "omp"
          ? new PiCliService({ runtimeId: "omp" })
          : target.runtimeId === "dsh"
            ? new DshWebService()
            : target.runtimeId === "agy"
              ? new AgyAcpService()
              : new OpenCodeService();
    const start = service.start.bind(service);
    service.start = async (options) => {
      const inventory = await this.inspectAll();
      const installation = inventory.runtimes.find((runtime) => runtime.id === target.runtimeId);
      if (!installation) throw new Error(`Runtime is missing from inventory: ${target.runtimeId}`);
      await start({ ...options, installation });
    };
    this.services.add(service);
    const stop = service.stop.bind(service);
    service.stop = async () => {
      try {
        await stop();
      } finally {
        this.services.delete(service);
      }
    };
    return service;
  }

  supportsConversationResume(_target: RuntimeTarget): boolean {
    return true;
  }

  canReuseConversation(previous: RuntimeTarget, next: RuntimeTarget): boolean {
    return canReuseConversationTarget(previous, next);
  }

  async stopAll(): Promise<void> {
    await Promise.allSettled([...this.services].map((service) => service.stop()));
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closing = true;
    this.shutdownPromise = this.stopAll().finally(() => this.services.clear());
    return this.shutdownPromise;
  }
}
