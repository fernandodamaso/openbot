import { plugin } from "bun";

export type RouteHandler = (input: { request: Request; params: Record<string, string> }) => Promise<Response>;

export interface LoadedRoute {
  Route: { options: { server: { handlers: Record<string, RouteHandler> } } };
}

interface WorkerExports {
  readonly env: object;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  readonly DurableObject?: abstract new (...parameters: never[]) => object;
  readonly WorkerEntrypoint?: abstract new (...parameters: never[]) => object;
}

export function mockWorkerModules(workerExports: WorkerExports, { router = true } = {}): void {
  plugin({
    name: "worker-modules",
    setup(build) {
      build.module("cloudflare:workers", () => ({ exports: { ...workerExports }, loader: "object" }));
      if (!router) return;
      build.module("@tanstack/solid-router", () => ({
        exports: { createFileRoute: (path: string) => (options: unknown) => ({ path, options }) },
        loader: "object",
      }));
    },
  });
}
