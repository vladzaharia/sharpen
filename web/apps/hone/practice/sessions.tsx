import type { Selection } from "./catalog";

export type SessionFilters = Selection & { group?: string; basics?: boolean };
