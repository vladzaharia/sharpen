import type { Plugin } from "vite";
import type { OfflineApp, WorkerConfig } from "../web/offline/files.ts";

export const RETIRE_WORKERS: boolean;
export const APP_SOURCES: Record<Exclude<OfflineApp, "docs">, string[]>;

type Output = Record<string, unknown>;
export function offlineList(
  app: OfflineApp,
  bundle: Output,
  publicDir: string,
  pages?: WorkerConfig["pages"],
): WorkerConfig & { bytes: number; mediaBytes: number };
export function bundleWorker(
  config: WorkerConfig,
  options?: { retire?: boolean },
): Promise<string>;
export function offlineWorkers(): Plugin;
export function idleWorkers(): Plugin;
