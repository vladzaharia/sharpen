import { sha256Hex } from "../../sha256.ts";

// Select only within the current member's projection. This is never a grant.
export const keyOf = (item: unknown) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(item))).slice(0, 16);
