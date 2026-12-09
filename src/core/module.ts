import type { Message } from "../protocol";
import type { Migration } from "./migrations";

/** A row of `posts`. */
export type Post = {
  id: string;
  kind: string;
  channel_id: string;
  message_id: string | null;
  original: string | null;
  expires_at: number;
  publish_at: number;
  revision: number;
  published_revision: number;
  published_phase: string;
  next_attempt: number;
  attempts: number;
  active: number;
  pin: number;
  module: string;
};

/** What a module may reach in the Workshop that hosts it. */
export interface Core {
  storage: DurableObjectStorage;
}

export interface PostKind {
  /** The message for this post; null retires it (active = 0). */
  render(core: Core, post: Post): Message | null;
  /** A change forces a re-render. */
  phase(core: Core, post: Post): string;
  /** Future instants (epoch ms) at which the phase changes. */
  edges(core: Core, post: Post): number[];
}

/** The contract grows per package (design 2.3, 13.4): T02a has migrations, enabled and post kinds; owns, route, wake, tick, profileSection and apps arrive with their packages, each added to the broken stub in test/team-stub.ts. */
export interface Module {
  id: "sharpening" | "team";
  /** Run after the core list, isolated per module. */
  migrations: Migration[];
  enabled(core: Core): boolean;
  /** Post kind name to renderer. */
  posts: Record<string, PostKind>;
}

/** Modules besides sharpening. The team module joins here when it lands. */
export const MODULES: Module[] = [];

export function postKinds(modules: Module[]): Map<string, PostKind> {
  const kinds = new Map<string, PostKind>();
  for (const module of modules)
    for (const [name, kind] of Object.entries(module.posts))
      kinds.set(name, kind);
  return kinds;
}
