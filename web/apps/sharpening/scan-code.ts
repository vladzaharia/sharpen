import { legacyAppOrigin, originOf } from "../../../src/hosts";
import { labelCode } from "../../../src/labels";
import { CANONICAL_ORIGIN } from "../../../src/origin";

export const LABEL_ERROR = "Use a Sharpen QR label.";
export const CODE_ERROR = "Enter a 12-character label code.";
export const OPERATOR_ERROR = "Operator access required for this label.";
export const LOOKUP_ERROR = "Unable to look up this label.";
const REVOKED_ERROR = "This QR code was revoked.";
const CHANGED_ERROR = "This label's assignment changed.";
export const LARGEST_PHOTO = 12 * 1024 * 1024;

/** The code in what was typed or read: a bare code, or the address on one of our own labels. */
export function parseCode(input: string, origin: string) {
  const text = input.trim();
  if (!text) throw new Error(CODE_ERROR);
  if (/^https?:/i.test(text)) {
    const legacy = legacyAppOrigin(origin, "sharpening");
    const code = labelCode(text, [
      origin,
      CANONICAL_ORIGIN,
      originOf(origin, "sharpening"),
      ...(legacy ? [legacy] : []),
    ]);
    if (!code) throw new Error(LABEL_ERROR);
    return code;
  }
  const code = text.toUpperCase();
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code)) throw new Error(CODE_ERROR);
  return code;
}

export type FaultKind =
  | "blocked"
  | "nocamera"
  | "discord"
  | "unknown"
  | "unavailable"
  | "lookup"
  | "notsharpen"
  | "toobig"
  | "noqr"
  | "revoked"
  | "operator"
  | "signin";

/** Which screen a refused lookup is. */
export function faultOf(message: string, status?: number): FaultKind {
  if (status === 401) return "signin";
  if (status === 404) return "unknown";
  if (message === REVOKED_ERROR) return "revoked";
  if (message === OPERATOR_ERROR) return "operator";
  if (status === 403) return "unavailable";
  return "lookup";
}

/** Somebody else assigned the label between the read and the answer. */
export const changedMeanwhile = (message: string, status?: number) =>
  status === 412 || message.startsWith(CHANGED_ERROR);
