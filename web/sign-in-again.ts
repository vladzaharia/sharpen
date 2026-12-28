import { clearToasts, toast } from "../packages/ui/src/toast";
import { embedded } from "./client";
import { signInHref } from "./hosts";

/** What a notice offers when the session is over: the way in, in a new tab, so what was typed
 * stays. The notices of `scope` go once the person is back. */
export const signInAgain = (scope: string, back?: () => void) =>
  embedded
    ? { label: "Reload", run: () => location.reload() }
    : {
        label: "Sign in",
        run: () => {
          window.open(
            signInHref(location.pathname + location.search, location),
            "_blank",
            "noopener,noreferrer",
          );
          addEventListener("focus", () => clearToasts(scope), { once: true });
          back?.();
        },
      };

const HELD = "session-held";

/** A stored change that could not be sent yet. It goes out by itself once the person has signed
 * in and is back, so the notice offers just that; any other reason is said in its own words. */
export function toastHeld(error: unknown, words?: string, scope?: string) {
  if ((error as { status?: number } | null)?.status !== 401)
    return toast(words ?? (error as Error).message, "error", scope);
  toast("Session expired", "error", { scope: HELD, action: signInAgain(HELD) });
}
