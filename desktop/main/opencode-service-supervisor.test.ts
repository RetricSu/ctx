import assert from "node:assert/strict";
import test from "node:test";
import {
  OpenCodeService,
  type OpenCodeServiceEvent,
  type ServiceStatus,
} from "./opencode-service.js";
import { OpenCodeServiceSupervisor } from "./opencode-service-supervisor.js";

class FakeManagedService {
  status: ServiceStatus = "stopped";
  stopCalls = 0;
  private readonly listeners = new Set<(event: OpenCodeServiceEvent) => void>();

  subscribe(listener: (event: OpenCodeServiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  activate(): void {
    this.status = "running";
    this.emit({ kind: "server", status: "running" });
  }

  async stop(): Promise<void> {
    this.stopCalls += 1;
    this.status = "stopped";
    this.emit({ kind: "server", status: "stopped" });
  }

  private emit(event: OpenCodeServiceEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

test("supervisor drains implementation and ad-hoc OpenCode services before shutdown", async () => {
  const created: FakeManagedService[] = [];
  const supervisor = new OpenCodeServiceSupervisor(() => {
    const service = new FakeManagedService();
    created.push(service);
    return service as unknown as OpenCodeService;
  });

  const implementation = supervisor.createService() as unknown as FakeManagedService;
  implementation.activate();
  supervisor.createService();

  await supervisor.shutdown();

  assert.deepEqual(created.map((service) => service.stopCalls), [1, 1]);
  assert.throws(() => supervisor.createService(), /shutting down/);
});

test("supervisor still drains a service restarted after it was stopped", async () => {
  const managed = new FakeManagedService();
  const supervisor = new OpenCodeServiceSupervisor(
    () => managed as unknown as OpenCodeService,
  );
  const service = supervisor.createService() as unknown as FakeManagedService;

  service.activate();
  await service.stop();
  service.activate();
  await supervisor.shutdown();

  assert.equal(service.stopCalls, 2);
  assert.equal(service.status, "stopped");
});
