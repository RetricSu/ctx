import {
  OpenCodeService,
  type OpenCodeServiceOptions,
} from "./opencode-service.js";

type ServiceFactory = (options?: OpenCodeServiceOptions) => OpenCodeService;

/** Owns every OpenCode server created by the desktop main process. */
export class OpenCodeServiceSupervisor {
  private readonly services = new Set<OpenCodeService>();
  private closing = false;
  private shutdownPromise: Promise<void> | null = null;

  constructor(
    private readonly serviceFactory: ServiceFactory = (options) => new OpenCodeService(options),
  ) {}

  createService(options?: OpenCodeServiceOptions): OpenCodeService {
    if (this.closing) throw new Error("OpenCode services are shutting down.");
    const service = this.serviceFactory(options);
    this.services.add(service);
    return service;
  }

  async stopAll(): Promise<void> {
    const services = [...this.services];
    await Promise.allSettled(services.map((service) => service.stop()));
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.closing = true;
    const shutdownPromise = this.stopAll().finally(() => {
      this.services.clear();
    });
    this.shutdownPromise = shutdownPromise;
    return shutdownPromise;
  }

}
