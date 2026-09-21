import type { RuntimeInventory, RuntimeTarget } from "../shared/ipc.js";
import { canReuseConversationTarget, type AgentRuntimeFactory, type AgentRuntimeService } from "./agent-runtime.js";
import { CodexCliService, inspectCodexInstallation } from "./codex-cli-service.js";
import { DshWebService, inspectDshInstallation } from "./dsh-web-service.js";
import { inspectOpenCodeInstallation, OpenCodeService } from "./opencode-service.js";
import { inspectPiInstallation, PiCliService } from "./pi-cli-service.js";

export class RuntimeRegistry implements AgentRuntimeFactory {
  private readonly services = new Set<AgentRuntimeService>();
  private closing = false;
  private shutdownPromise: Promise<void> | null = null;

  async inspectAll(): Promise<RuntimeInventory> {
    const [openCode, codex, pi, omp, dsh] = await Promise.all([
      inspectOpenCodeInstallation(),
      inspectCodexInstallation(),
      inspectPiInstallation(),
      inspectPiInstallation({ runtimeId: "omp" }),
      inspectDshInstallation(),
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
            : new OpenCodeService();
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
