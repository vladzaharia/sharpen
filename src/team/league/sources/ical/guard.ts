import { hostMode } from "../../../../hosts";
import { LEAGUE_SOURCES } from "../../sources";

/**
 * The fetch guard of a link a person supplies (design 5.4). A calendar link names any host, so nothing is fetched
 * before the link passes `checkLink`, the host's addresses pass `checkAddresses` (resolved over DNS-over-HTTPS, before
 * every request and every redirect hop), and a redirect is followed here, by hand, never off the host. Refusals carry
 * a code and never the link.
 */

export type RefusalCode =
  | "link"
  | "scheme"
  | "credentials"
  | "port"
  | "host"
  | "own"
  | "address"
  | "dns"
  | "redirect"
  | "hops"
  | "robots"
  | "budget"
  | "type";

export class GuardError extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode) {
    super(`The calendar link was refused (${code}).`);
    this.name = "GuardError";
    this.code = code;
  }
}

const MAX_HOPS = 3;
const DOH = "https://cloudflare-dns.com/dns-query";
const DOH_BYTES = 16 * 1024;
const MAX_ADDRESSES = 16;
/** Names no calendar lives on: local ones and the platform's own (the account's workers.dev included). */
const LOCAL_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "home.arpa",
  "workers.dev",
  "lan",
  "intranet",
  "corp",
  "private",
];

/** The numbers of a dotted IPv4 address, or null. */
export function parseIpv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) =>
    /^\d{1,3}$/.test(part) ? Number(part) : Number.NaN,
  );
  return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

/** The 16 bytes of an IPv6 address (with `::` and a trailing dotted IPv4 handled), or null. */
export function parseIpv6(text: string): number[] | null {
  const zone = text.indexOf("%");
  const input = (zone === -1 ? text : text.slice(0, zone)).toLowerCase();
  if (!input.includes(":") || /[^0-9a-f:.]/.test(input)) return null;
  const halves = input.split("::");
  if (halves.length > 2) return null;
  const groups = (side: string | undefined): number[] | null => {
    if (side === undefined || side === "") return [];
    const out: number[] = [];
    const parts = side.split(":");
    for (const [i, part] of parts.entries()) {
      if (part.includes(".")) {
        const v4 = i === parts.length - 1 ? parseIpv4(part) : null;
        if (!v4) return null;
        out.push((v4[0] as number) * 256 + (v4[1] as number));
        out.push((v4[2] as number) * 256 + (v4[3] as number));
      } else if (/^[0-9a-f]{1,4}$/.test(part))
        out.push(Number.parseInt(part, 16));
      else return null;
    }
    return out;
  };
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  if (!head || !tail) return null;
  let words: number[];
  if (halves.length === 2) {
    const fill = 8 - head.length - tail.length;
    if (fill < 1) return null;
    words = [...head, ...new Array<number>(fill).fill(0), ...tail];
  } else words = head;
  if (words.length !== 8) return null;
  return words.flatMap((word) => [word >> 8, word & 255]);
}

/** Whether an IPv4 address is one a calendar may never be fetched from: private, loopback, link-local, CGNAT, multicast, reserved. */
export function refusedIpv4(a: number[]): boolean {
  const [p, q, r] = a as [number, number, number, number];
  return (
    p === 0 ||
    p === 10 ||
    p === 127 ||
    p >= 224 ||
    (p === 100 && q >= 64 && q <= 127) ||
    (p === 169 && q === 254) ||
    (p === 172 && q >= 16 && q <= 31) ||
    (p === 192 && q === 0 && (r === 0 || r === 2)) ||
    (p === 192 && q === 88 && r === 99) ||
    (p === 192 && q === 168) ||
    (p === 198 && (q === 18 || q === 19)) ||
    (p === 198 && q === 51 && r === 100) ||
    (p === 203 && q === 0 && r === 113)
  );
}

/** Whether an IPv6 address is refused: anything outside global unicast, the documentation, tunnelling and translation ranges, and any that embeds a refused IPv4 address. */
export function refusedIpv6(b: number[]): boolean {
  const word = (i: number) =>
    ((b[i * 2] as number) << 8) | (b[i * 2 + 1] as number);
  const embedded = (at: number) => b.slice(at, at + 4);
  // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (the old IPv4-compatible form) carry an IPv4 address.
  const zeros = (n: number) => b.slice(0, n).every((x) => x === 0);
  if (zeros(10) && word(5) === 0xffff) return refusedIpv4(embedded(12));
  if (zeros(12)) return true;
  // 64:ff9b::/96 (NAT64) and 64:ff9b:1::/48 (local NAT64).
  if (word(0) === 0x64 && word(1) === 0xff9b)
    return word(2) !== 0 || refusedIpv4(embedded(12));
  // Only 2000::/3 is global unicast.
  if ((word(0) & 0xe000) !== 0x2000) return true;
  // 2001::/32 (Teredo), 2001:db8::/32 (documentation), 2002::/16 (6to4), 3fff::/20 (documentation).
  if (word(0) === 0x2001 && (word(1) === 0 || word(1) === 0xdb8)) return true;
  if (word(0) === 0x2002) return true;
  if (word(0) === 0x3fff && (word(1) & 0xf000) === 0) return true;
  return false;
}

/** Whether an address given as text may not be fetched from; text that is no address is refused too. */
export function refusedAddress(text: string): boolean {
  const v4 = parseIpv4(text);
  if (v4) return refusedIpv4(v4);
  const v6 = parseIpv6(text);
  return v6 ? refusedIpv6(v6) : true;
}

/** Every address in the list must pass, and the list must hold one. */
export function checkAddresses(addresses: readonly string[]): boolean {
  return addresses.length > 0 && !addresses.some(refusedAddress);
}

/** Zones outside our own that lead back into the product (the Discord Activity proxy serves the app under them). */
const PRODUCT_SUFFIXES = ["discordsays.com"];

/** Hosts that belong to the platform or to a fixed host of another source: no way around a budget or into the product. */
function ownHost(host: string, deny: readonly string[]): boolean {
  if (hostMode(host) !== "single") return true;
  if (
    deny.some(
      (name) => name === "*" || host === name || host.endsWith(`.${name}`),
    )
  )
    return true;
  if (
    PRODUCT_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    )
  )
    return true;
  for (const source of Object.values(LEAGUE_SOURCES))
    if ("fixed" in source.hosts)
      for (const fixed of source.hosts.fixed)
        if (host === fixed || host.endsWith(`.${fixed}`)) return true;
  return false;
}

export type LinkCheck =
  | { ok: true; url: string; host: string }
  | { ok: false; code: RefusalCode };

/**
 * The syntax and host rules of a link: https only (`webcal://` becomes `https://`), no credentials, the default port,
 * no address in place of a name, not the product's own hosts or another source's. The returned `url` is the one stored
 * and fetched: the parser's form, without a fragment.
 */
export function checkLink(
  input: unknown,
  robots = false,
  deny: readonly string[] = [],
): LinkCheck {
  if (typeof input !== "string") return { ok: false, code: "link" };
  let text = input.trim();
  if (
    !text ||
    text.length > 2048 ||
    /[\s\\]/.test(text) ||
    [...text].some((c) => c.charCodeAt(0) < 32)
  )
    return { ok: false, code: "link" };
  if (/^webcal:\/\//i.test(text)) text = `https://${text.slice(9)}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, code: "link" };
  }
  if (url.protocol !== "https:") return { ok: false, code: "scheme" };
  if (url.username || url.password) return { ok: false, code: "credentials" };
  if (url.port) return { ok: false, code: "port" };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const labels = host.split(".");
  if (
    !host ||
    host.includes(":") ||
    host.startsWith("[") ||
    labels.length < 2 ||
    labels.some((label) => !label) ||
    // An address in a name's place, in any spelling (dotted, decimal, hex).
    /^(0x[0-9a-f]*|\d+)$/i.test(labels[labels.length - 1] as string) ||
    !/^[a-z0-9.-]+$/.test(host) ||
    LOCAL_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    )
  )
    return { ok: false, code: "host" };
  if (ownHost(host, deny)) return { ok: false, code: "own" };
  // robots.txt is read as robots.txt, never as a calendar.
  if (!robots && url.pathname === "/robots.txt")
    return { ok: false, code: "link" };
  url.hash = "";
  return { ok: true, url: url.href, host };
}

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** The body up to `limit` bytes, or null past it. The stream is cancelled at the limit; the body is never read whole first. */
export async function readCapped(
  response: Response,
  limit: number,
): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The A and AAAA addresses of a host over DNS-over-HTTPS. This check is defence in depth and does not bind: a Worker's
 * `fetch` resolves the name again and cannot be pinned to the address seen here, so a name that answers differently the
 * second time passes it. What holds is the platform refusing private and internal destinations, plus the refusals by
 * name and by address form in `checkLink`. Throws `dns` when nothing resolves or a lookup fails: no answer is no permission. */
export async function resolveHost(
  host: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<string[]> {
  const ask = async (type: "A" | "AAAA") => {
    const init: RequestInit = {
      headers: { Accept: "application/dns-json" },
      redirect: "error",
    };
    if (signal) init.signal = signal;
    const response = await fetcher(
      `${DOH}?name=${encodeURIComponent(host)}&type=${type}`,
      init,
    );
    if (!response.ok) throw new GuardError("dns");
    const bytes = await readCapped(response, DOH_BYTES);
    if (!bytes) throw new GuardError("dns");
    const body = JSON.parse(new TextDecoder().decode(bytes)) as {
      Status?: number;
      Answer?: { type?: number; data?: unknown }[];
    };
    // NXDOMAIN (3) and an empty answer are "no address of this kind"; any other status is a failure.
    if (body.Status !== 0 && body.Status !== 3) throw new GuardError("dns");
    const wanted = type === "A" ? 1 : 28;
    return (body.Answer ?? [])
      .filter((answer) => answer.type === wanted)
      .map((answer) => answer.data)
      .filter((data): data is string => typeof data === "string");
  };
  let found: string[][];
  try {
    found = await Promise.all([ask("A"), ask("AAAA")]);
  } catch (error) {
    if (error instanceof GuardError) throw error;
    throw new GuardError("dns");
  }
  const all = found.flat();
  if (!all.length || all.length > MAX_ADDRESSES) throw new GuardError("dns");
  return all;
}

export type GuardHooks = {
  /** Whether robots.txt allows the path of a redirect target on the same host; absent: allowed. */
  allowPath?: (path: string) => boolean;
  /** The request is the host's robots.txt, which is read as text and may sit at that path. */
  robots?: boolean;
  /** Asked before each hop after the first request: false when the server's budget is spent. */
  hop?: () => boolean;
  /** Host names an operator refuses (with their subdomains), judged on every hop. */
  deny?: readonly string[];
  /** The fetch both the lookups and the requests go through; default the global one. */
  fetcher?: Fetcher;
};

/**
 * One guarded request. The link is checked and its host resolved before it is sent, and again for each redirect hop
 * (`redirect: "manual"`, at most 3 hops, same host only, never to http). A DNS answer that changed between hops is
 * judged afresh. Throws `GuardError`; the returned response is the last one, its body unread.
 */
export async function guardedFetch(
  link: string,
  init: RequestInit,
  hooks: GuardHooks = {},
): Promise<Response> {
  const fetcher: Fetcher =
    hooks.fetcher ?? ((input, options) => fetch(input, options));
  const first = checkLink(link, hooks.robots, hooks.deny);
  if (!first.ok) throw new GuardError(first.code);
  const signal = init.signal ?? undefined;
  let current = first.url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const checked = checkLink(current, hooks.robots, hooks.deny);
    if (!checked.ok) throw new GuardError(checked.code);
    if (checked.host !== first.host) throw new GuardError("redirect");
    if (hop > 0 && hooks.hop && !hooks.hop()) throw new GuardError("budget");
    if (!checkAddresses(await resolveHost(checked.host, fetcher, signal)))
      throw new GuardError("address");
    if (hop > 0 && hooks.allowPath) {
      const target = new URL(checked.url);
      if (!hooks.allowPath(`${target.pathname}${target.search}`))
        throw new GuardError("robots");
    }
    const response = await fetcher(checked.url, {
      ...init,
      redirect: "manual",
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    await response.body?.cancel();
    const location = response.headers.get("Location");
    if (!location) throw new GuardError("redirect");
    let next: URL;
    try {
      next = new URL(location, checked.url);
    } catch {
      throw new GuardError("redirect");
    }
    // A redirect to http or to another scheme is never followed: checkLink refuses it above on the next pass, but say it here.
    if (next.protocol !== "https:") throw new GuardError("scheme");
    current = next.href;
  }
  throw new GuardError("hops");
}

/** A calendar by its type, or plain text that begins as one. The first bytes are enough to tell. */
export function isCalendar(
  contentType: string | null,
  bytes: Uint8Array,
): boolean {
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase();
  const head = new TextDecoder()
    .decode(bytes.subarray(0, 1024))
    .replace(/^﻿/, "")
    .trimStart();
  const begins = /^BEGIN:VCALENDAR\r?\n/i.test(head);
  if (type === "text/calendar") return begins;
  return (
    (type === "text/plain" || type === "application/octet-stream") && begins
  );
}
