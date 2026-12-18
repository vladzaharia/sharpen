import { base64url, hex } from "./bytes";
import { nativeClient } from "./core/native-client";
import { type NativeApp, nativeApp, nativeDestination } from "./native-apps";
import { bodyText } from "./request-body";

const encoder = new TextEncoder();
const token = (value: string | null): value is string =>
  value !== null && /^[A-Za-z0-9_-]{43}$/.test(value);
const digest = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
export const pkce = async (verifier: string) =>
  base64url(await digest(verifier));

export interface NativeRequest {
  app: NativeApp;
  state: string;
  challenge: string;
}

// A sign-in start the shell forwarded: an /auth/ path of lowercase words, never
// a host, a scheme, an encoded character or a traversal.
const startPath = /^\/auth(?:\/[a-z][a-z0-9-]*)+$/;
// A link ticket is a different action. Never degrade it to a normal login.
const linkPath = /^\/auth\/link\/(apple|google)\/([A-Za-z0-9_-]{43})$/;

// The native proof is independent of the Discord state and PKCE verifier.
// Neither the app nor the returning browser gets the other's credentials.
export function nativeStart(
  url: URL,
  checked: (next: unknown) => string | null,
) {
  const params = url.searchParams;
  const app = params.get("app");
  const state = params.get("state");
  const challenge = params.get("code_challenge");
  const via = params.get("via");
  const link = via?.match(linkPath);
  if (
    !nativeApp(app) ||
    !token(state) ||
    !token(challenge) ||
    params.size !== (params.has("via") ? 5 : 4) ||
    !params.has("next") ||
    (via !== null &&
      !link &&
      (!startPath.test(via) || /^\/auth\/link(?:\/|$)/.test(via)))
  )
    return null;
  const next = checked(nativeDestination(app, checked(params.get("next"))));
  if (!next) return null;
  return {
    native: { app, state, challenge },
    next,
    via,
    link: link?.[1] && link[2] ? { method: link[1], ticket: link[2] } : null,
  };
}

// WebView.postUrl and WKWebView.load create top-level navigations without
// an initiating website. A website must not be able to sign a visitor in
// with its own otherwise-valid code and verifier.
export async function nativeProof(request: Request, url: URL) {
  const { headers } = request;
  const origin = headers.get("Origin");
  const kind = headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  const agent = nativeClient(headers.get("User-Agent") ?? "");
  if (
    !agent ||
    request.method !== "POST" ||
    url.search ||
    kind !== "application/x-www-form-urlencoded" ||
    headers.has("Referer") ||
    headers.has("Authorization") ||
    (origin !== null && origin !== "null" && origin !== url.origin) ||
    (headers.get("Sec-Fetch-Site") ?? "none") !== "none" ||
    (headers.get("Sec-Fetch-Mode") ?? "navigate") !== "navigate" ||
    (headers.get("Sec-Fetch-Dest") ?? "document") !== "document"
  )
    return null;
  const params = new URLSearchParams(await bodyText(request, 512));
  const app = params.get("app");
  const state = params.get("state");
  const code = params.get("code");
  const verifier = params.get("code_verifier");
  if (
    params.size !== 4 ||
    !nativeApp(app) ||
    agent.product.toLowerCase() !== app ||
    !token(state) ||
    !token(code) ||
    !token(verifier)
  )
    return null;
  return nativeKey({ app, state, challenge: await pkce(verifier) }, code);
}

/** What a sealed approval carries: the account, when it was approved and where the web view goes. */
export interface NativeIdentity {
  accountId: string;
  issuedAt: string;
  next: string;
  /** How the approving session started; an approval sealed before this field existed has none. */
  method?: "discord" | "apple" | "google" | "email" | "password" | null;
  /** Marks an approval of a provider link, which mints no session. It must carry `link`. */
  kind?: "link";
  /** Key of the web view session that asked to link a provider; only that session may redeem this approval, which then mints none. */
  link?: string;
  /** The provider the sheet linked, which the web view's confirmation makes usable. */
  provider?: "apple" | "google";
  /** The sheet attempt whose link made that provider's row; only that row is confirmed. */
  sheet?: string;
}

// Each random code has a separate key. A wrong proof cannot read or
// consume the row. A dormant shard keeps no readable player identities.
export async function nativeKey(
  { app, state, challenge }: NativeRequest,
  code: string,
) {
  const seed = [app, state, challenge, code].join(".");
  const row = hex(await digest(`lookup.${seed}`));
  const key = await crypto.subtle.importKey(
    "raw",
    await digest(`seal.${seed}`),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  return {
    row,
    async seal(identity: NativeIdentity) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        encoder.encode(JSON.stringify(identity)),
      );
      return btoa(String.fromCharCode(...iv, ...new Uint8Array(ciphertext)));
    },
    async open(data: string): Promise<NativeIdentity> {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const clear = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.subarray(0, 12) },
        key,
        bytes.subarray(12),
      );
      return JSON.parse(new TextDecoder().decode(clear));
    },
  };
}
