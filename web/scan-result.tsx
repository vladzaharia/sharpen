import { SCENES } from "../src/copy";
import "./scan-result.css";

/** One wording for a label that cannot be opened, on a direct link. The line is the cause or nothing. */
export function labelFailure(
  status: number | undefined,
  message: string,
): { title: readonly [string, string]; line: string; again: boolean } {
  if (status === 404) return { ...SCENES.label, again: false };
  if (status === 403)
    return { title: ["Label", "unavailable"], line: message, again: false };
  return { title: ["Couldn’t load", "this label"], line: "", again: true };
}
