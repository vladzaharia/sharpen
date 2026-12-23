import { Temporal } from "@js-temporal/polyfill";
import { classify } from "../groups";
import { assertUniqueRefs, logRejected, zonedEpoch } from "../time";
import type { Session, SourceRequest } from "../types";
import { cleanTitle } from "./title";
import { type AdapterDescriptor, hasOnly, REFRESH, recordOf } from "./types";

type CatalogConfig = { adapter: "woocommerce"; category: string };
const HOST = "kentvalleyicecentre.net";
const PAGE = 100;
const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const TITLE =
  /^(\d{4}-\d\d-\d\d)\s+\(([A-Z]{3})\)\s*@\s*(1[0-2]|0?[1-9]):([0-5]\d)\s*([AP]M)\s*[-–]\s*(1[0-2]|0?[1-9]):([0-5]\d)\s*([AP]M)\s+Stick (?:and|&|&amp;) Puck$/i;

function time(hour: string, minute: string, meridiem: string) {
  const h = (Number(hour) % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${minute}`;
}

/** Dates are in product titles. Publication time and inventory count are not session time or skater capacity. */
function listings(body: string, category: string) {
  const products: unknown = JSON.parse(body);
  if (!Array.isArray(products) || !products.length || products.length > PAGE)
    throw new Error("woocommerce: missing or invalid listings");
  return products.map((product) => {
    const p = recordOf(product);
    if (
      !p ||
      typeof p.id !== "number" ||
      !Number.isSafeInteger(p.id) ||
      p.id < 1 ||
      typeof p.name !== "string" ||
      typeof p.is_password_protected !== "boolean" ||
      typeof p.is_in_stock !== "boolean" ||
      !Array.isArray(p.categories) ||
      !p.categories.some((item: unknown) => recordOf(item)?.slug === category)
    )
      throw new Error("woocommerce: unexpected product");
    const name = cleanTitle(p.name);
    const match = TITLE.exec(name);
    if (
      !match?.[1] ||
      WEEKDAYS[Temporal.PlainDate.from(match[1]).dayOfWeek - 1] !==
        match[2]?.toUpperCase()
    )
      throw new Error("woocommerce: unreadable session date or time");
    return {
      ref: String(p.id),
      name,
      date: match[1],
      start: time(match[3] as string, match[4] as string, match[5] as string),
      end: time(match[6] as string, match[7] as string, match[8] as string),
      restricted: p.is_password_protected,
    };
  });
}

export const woocommerce: AdapterDescriptor<"woocommerce", CatalogConfig> = {
  id: "woocommerce",
  name: "WooCommerce",
  domains: [HOST],
  hostsOf: () => [HOST],
  refreshMs: REFRESH,
  reportsSpots: false,
  replacesRange: true,

  isConfig(value): value is CatalogConfig {
    const v = recordOf(value);
    return (
      v?.adapter === "woocommerce" &&
      hasOnly(v, ["adapter", "category"]) &&
      typeof v.category === "string" &&
      /^[a-z0-9-]+$/.test(v.category)
    );
  },

  plan(rinks, range) {
    const requests: SourceRequest[] = [];
    for (const rink of rinks) {
      const source = rink.source;
      if (source?.adapter !== "woocommerce") continue;
      requests.push({
        adapter: "woocommerce",
        key: `woocommerce:${rink.id}`,
        kinds: ["stick-puck"],
        rinkIds: [rink.id],
        method: "GET",
        url: `https://${HOST}/wp-json/wc/store/v1/products?category=${encodeURIComponent(source.category)}&orderby=title&order=desc&per_page=${PAGE}&_fields=id,name,categories,is_in_stock,is_password_protected`,
        since: range.from,
        maxBytes: 500_000,
      });
    }
    return requests;
  },

  listedThrough(body, request, headers) {
    const category = new URL(request.url).searchParams.get("category");
    if (!category || !request.since)
      throw new Error("woocommerce: missing catalog range");
    const days = listings(body, category).map((p) => p.date);
    // A storefront can cap the page below per_page. Never follow pagination links.
    const more =
      days.length === PAGE ||
      Number(headers?.get("X-WP-TotalPages")) > 1 ||
      Number(headers?.get("X-WP-Total")) > days.length ||
      /\brel\s*=\s*"?next\b/i.test(headers?.get("Link") ?? "");
    // A single descending page must reach past the first requested day, including ties.
    if (
      days.some((day, i) => i > 0 && day > (days[i - 1] as string)) ||
      (more && (days.at(-1) as string) >= request.since)
    )
      throw new Error("woocommerce: incomplete date range");
    return days[0] as string;
  },

  parse(rinks, body, pack, kinds) {
    if (!kinds.includes("stick-puck")) return [];
    const rink = rinks[0];
    if (rinks.length !== 1 || rink?.source?.adapter !== "woocommerce")
      throw new Error("woocommerce: expected one rink");
    const sessions: Session[] = [];
    for (const p of listings(body, rink.source.category)) {
      if (p.restricted) continue;
      const group = classify(pack, "stick-puck", p.name);
      if (!group) continue;
      const startsAt = zonedEpoch(p.date, p.start, pack.timeZone);
      const endsAt = zonedEpoch(p.date, p.end, pack.timeZone);
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, p.ref);
        continue;
      }
      sessions.push({
        rinkId: rink.id,
        kind: "stick-puck",
        ref: p.ref,
        startsAt,
        endsAt,
        ...group,
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },
};
