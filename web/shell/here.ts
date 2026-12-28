import { entryApp } from "../../src/core/sweater";
import { hostRole, internalPath } from "../../src/hosts";
import type { Level } from "../../src/shell/level";
import { waitHead } from "../../src/shell/place-names";
import { recalledTraining } from "./recalled";

/** The app and the internal path of this address. */
export function here() {
  const url = new URL(location.href);
  const path = internalPath(url) + url.search;
  const role = hostRole(url.hostname);
  const app = entryApp(path) ?? (role === "auth" ? "auth" : "launcher");
  return [app, path] as const;
}

/** The training place before the team is known: what was here last. The first time the address
 * tells, where it is a page that only Hone+ has; elsewhere the place waits. */
export function waitingLevel(): Level | undefined {
  const kept = recalledTraining();
  if (kept || typeof location === "undefined") return kept;
  return waitHead(...here())[1] === "accent" ? undefined : "plus";
}
