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
 * tells, where it is a page that only Hone+ has. */
export const waitingLevel = (): Level =>
  recalledTraining() ??
  (waitHead(...here())[1] === "accent" ? "basic" : "plus");
