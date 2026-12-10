import { excludedTitle } from "../exclude";
import { assertUniqueRefs, logRejected, splitLocal, zonedEpoch } from "../time";
import type { Adapter, Rink, Session, SourceRequest } from "../types";

type Source = Extract<Rink["source"], { adapter: "daysmart" }>;
const sourceOf = (rink: Rink): Source | null =>
  rink.source.adapter === "daysmart" ? rink.source : null;
const keyOf = (s: Source) =>
  `daysmart:${s.company}:${s.eventTypeId ?? ""}:${s.teamNameLike ?? ""}`;

type Resource = { name: string; facilityId: number | null };
type Doc = {
  data: {
    id: string;
    attributes: Record<string, unknown>;
    relationships?: Record<string, { data?: { id?: string } | null }>;
  }[];
  included?: {
    type: string;
    id: string;
    attributes?: Record<string, unknown>;
  }[];
};

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value);

/** Spots from an event summary; undefined when it is missing, closed, invite-only or not whole numbers. */
function spotsOf(
  summary: Record<string, unknown> | undefined,
  registerCapacity: unknown,
): Session["spots"] {
  if (!summary) return undefined;
  const status = summary.registration_status;
  if (status !== "open" && status !== "full") return undefined;
  const capacity = whole(summary.composite_capacity)
    ? summary.composite_capacity
    : registerCapacity;
  const remaining = summary.remaining_registration_slots;
  if (!whole(capacity) || capacity <= 0 || !whole(remaining)) return undefined;
  return {
    left: status === "full" ? 0 : Math.min(Math.max(remaining, 0), capacity),
    capacity,
  };
}

const spotsField = (spots: Session["spots"]) => (spots ? { spots } : {});

const withPage = (url: string, page: number) => {
  const u = new URL(url);
  u.searchParams.set("page[number]", String(page));
  return u.toString();
};

export const daysmart: Adapter = {
  reportsSpots: true,

  plan(rinks, range) {
    const byKey = new Map<string, SourceRequest>();
    for (const rink of rinks) {
      const source = sourceOf(rink);
      if (!source) continue;
      const key = keyOf(source);
      const planned = byKey.get(key);
      if (planned) {
        planned.rinkIds.push(rink.id);
        continue;
      }
      const params = new URLSearchParams({ company: source.company });
      params.set("filter[start_date__gte]", range.from);
      params.set("filter[start_date__lte]", range.to);
      if (source.eventTypeId)
        params.set("filter[event_type_id]", source.eventTypeId);
      if (source.teamNameLike)
        params.set("filter[homeTeam.name__like]", source.teamNameLike);
      params.set("include", "resource,homeTeam,summary");
      params.set("sort", "start");
      params.set("page[size]", "200");
      params.set("page[number]", "1");
      byKey.set(key, {
        key,
        rinkIds: [rink.id],
        method: "GET",
        url: `https://api.daysmartrecreation.com/v1/events?${params}`,
        maxBytes: 2_000_000,
      });
    }
    return [...byKey.values()];
  },

  parse(rinks, body, pack) {
    const doc = JSON.parse(body) as Doc;
    if (!doc || !Array.isArray(doc.data))
      throw new Error("daysmart: no data array");
    if (!Array.isArray(doc.included) && doc.data.length > 0)
      throw new Error("daysmart: no included array");
    const teams = new Map<string, string>();
    const resources = new Map<string, Resource>();
    const summaries = new Map<string, Record<string, unknown>>();
    for (const item of doc.included ?? []) {
      const a = item.attributes ?? {};
      if (item.type === "teams") teams.set(item.id, String(a.name ?? ""));
      if (item.type === "event-summaries") summaries.set(item.id, a);
      if (item.type === "resources")
        resources.set(item.id, {
          name: String(a.name ?? "").trim(),
          facilityId: typeof a.facility_id === "number" ? a.facility_id : null,
        });
    }
    const candidates = rinks.filter((r) => sourceOf(r));
    const sessions: Session[] = [];
    for (const event of doc.data) {
      const a = event.attributes;
      if (a.parent_event_id != null || a.publish === false) continue;
      const resource = resources.get(String(a.resource_id));
      if (!resource)
        throw new Error(`daysmart: unknown resource ${a.resource_id}`);
      if (/^LR\d+/.test(resource.name)) continue;
      const title = teams.get(String(a.hteam_id));
      if (title === undefined)
        throw new Error(`daysmart: unknown team ${a.hteam_id}`);
      if (excludedTitle(title)) continue;
      const [startDate, startTime] = splitLocal(a.start);
      const [endDate, endTime] = splitLocal(a.end);
      // A rink serves the event when its event type matches; an exact facility wins,
      // and a rink without a facility serves the rest only when all eligible rinks share one company.
      const eligible = candidates.filter((r) => {
        const type = sourceOf(r)?.eventTypeId;
        return type === undefined || type === String(a.event_type_id);
      });
      const rink =
        eligible.find((r) => {
          const facility = sourceOf(r)?.facilityId;
          return facility !== undefined && facility === resource.facilityId;
        }) ??
        (new Set(eligible.map((r) => sourceOf(r)?.company)).size === 1
          ? eligible.find((r) => sourceOf(r)?.facilityId === undefined)
          : undefined);
      if (!rink) continue;
      const startsAt = zonedEpoch(startDate, startTime, pack.timeZone);
      const endsAt = zonedEpoch(endDate, endTime, pack.timeZone);
      if (startsAt === null || endsAt === null || endsAt <= startsAt) {
        logRejected(rink.id, event.id);
        continue;
      }
      sessions.push({
        rinkId: rink.id,
        ref: event.id,
        startsAt,
        endsAt,
        surface: rink.surfaces?.[resource.name] ?? resource.name,
        ...spotsField(
          spotsOf(
            summaries.get(String(event.relationships?.summary?.data?.id)),
            a.register_capacity,
          ),
        ),
      });
    }
    assertUniqueRefs(sessions);
    return sessions;
  },

  next(request, body) {
    const page = (
      JSON.parse(body) as { meta?: { page?: Record<string, unknown> } }
    ).meta?.page;
    const current = Number(
      new URL(request.url).searchParams.get("page[number]") ?? 1,
    );
    const last = Number(page?.["last-page"]);
    if (page?.["last-page"] == null || !Number.isFinite(last))
      throw new Error("daysmart: no last-page");
    if (current >= last) return null;
    return { ...request, url: withPage(request.url, current + 1) };
  },
};
