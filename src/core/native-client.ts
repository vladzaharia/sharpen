import { hostRole, publicUrl } from "../hosts.ts";
import { APP_NAMES } from "./app-names.ts";

/** Shared navigation hint only. Sign-in always verifies a separate one-time proof. */
export function nativeClient(userAgent: string) {
  const match =
    /(?: SharpenBuild\/([1-9]\d{0,8}))?(?: SharpenAuth\/2)? SharpenNative\/1 (iOS|Android) (Stride|Rally)(?: (direct|fdroid|play))?$/.exec(
      userAgent,
    );
  if (!match) return null;
  const [, build, platform, product, channel] = match;
  if (!platform || !product || (platform === "Android") !== Boolean(channel))
    return null;
  return {
    platform,
    product,
    channel,
    multipleMethods: match[0].includes(" SharpenAuth/2 "),
    /** Which build of the app this is; null where the app does not say. */
    build: build ? Number(build) : null,
  };
}

/** Older shells only launch the system browser for the original Discord link.
 * This hint controls presentation only. Provider availability and approval
 * are checked independently by the sign-in service. */
export function canOpenSignIn(userAgent: string, start: string) {
  const client = nativeClient(userAgent);
  return !client || client.multipleMethods || start === "/auth/discord";
}

/** Only a direct Android install owns the on-device updater. Keep the URL
 * on the matching verified product host even if the user switches apps. */
export function nativeUpdateHref(
  id: keyof typeof APP_NAMES,
  { origin }: { origin: string },
  userAgent: string,
) {
  if (id !== "player" && id !== "gameday") return null;
  const client = nativeClient(userAgent);
  if (client?.channel !== "direct" || client.product !== APP_NAMES[id])
    return null;
  const app = new URL(publicUrl(`/apps/${id}`, origin), origin);
  return app.origin === origin && hostRole(app.hostname) === id
    ? new URL("/native/updates", app).href
    : null;
}
