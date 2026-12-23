// The headers our pages go out with. The server sends them, and the offline worker is built with
// them for the pages it saves.

/** The two origins Cloudflare Web Analytics needs: its beacon script, and where the beacon reports. */
const beaconScript = "https://static.cloudflareinsights.com";
const beaconConnect = "https://cloudflareinsights.com";

export const CONTENT_POLICY = `default-src 'self'; script-src 'self' ${beaconScript}; style-src 'self'; media-src 'self' blob:; img-src 'self' data: https://cdn.shopify.com https://cdn.discordapp.com; connect-src 'self' ${beaconConnect}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;

export type PageHashes = {
  script: string;
  style: string;
  bundle?: string;
  /** The address of a style sheet that several pages share. */
  sheet?: string;
  /** False where no element carries a style attribute. */
  attributes?: boolean;
};

/** The policy of a page that admits its own inline code by hash. */
export const hashedPolicy = (hashes: PageHashes, origin: string, extra = "") =>
  `default-src 'self'; script-src ${hashes.script}${hashes.bundle ? ` ${hashes.bundle}` : ""} ${beaconScript}; style-src-elem ${hashes.style}${hashes.sheet ? ` ${new URL(hashes.sheet, origin).href}` : ""}; style-src-attr ${hashes.attributes === false ? "'none'" : "'unsafe-inline'"}; img-src 'self' data:; connect-src 'self' ${beaconConnect}; frame-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${extra}`;

/** The hash-only script policy would otherwise refuse the docs' offline worker. */
export const DOCS_EXTRA = "; worker-src 'self'";

export const PAGE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cache-Control": "no-store",
};
