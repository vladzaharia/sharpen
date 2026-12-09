import { logRejected, zonedEpoch } from "../time";
import { excludedTitle } from "../exclude";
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

const withPage = (url: string, page: number) => {
  const u = new URL(url);
  u.searchParams.set("page[number]", String(page));
  return u.toString();
};

export const daysmart: Adapter = {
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
      params.set("include", "resource,homeTeam");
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
    const teams = new Map<string, string>();
    const resources = new Map<string, Resource>();
    for (const item of doc.included ?? []) {
      const a = item.attributes ?? {};
      if (item.type === "teams") teams.set(item.id, String(a.name ?? ""));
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
      if (!resource || /^LR\d+/.test(resource.name)) continue;
      const title = teams.get(String(a.hteam_id)) ?? "";
      if (excludedTitle(title)) continue;
      const rink = candidates.find((r) => {
        const facility = sourceOf(r)?.facilityId;
        return facility === undefined || facility === resource.facilityId;
      });
      if (!rink) continue;
      const [startDate, startTime] = String(a.start).split("T");
      const [endDate, endTime] = String(a.end).split("T");
      const startsAt =
        startDate && startTime
          ? zonedEpoch(startDate, startTime, pack.timeZone)
          : null;
      const endsAt =
        endDate && endTime
          ? zonedEpoch(endDate, endTime, pack.timeZone)
          : null;
      if (startsAt === null || endsAt === null) {
        logRejected(rink.id, event.id);
        continue;
      }
      sessions.push({
        rinkId: rink.id,
        ref: event.id,
        startsAt,
        endsAt,
        surface: rink.surfaces?.[resource.name] ?? resource.name,
      });
    }
    return sessions;
  },

  next(request, body) {
    const page = (JSON.parse(body) as { meta?: { page?: Record<string, number> } })
      .meta?.page;
    const current = Number(new URL(request.url).searchParams.get("page[number]") ?? 1);
    const last = page?.["last-page"];
    if (typeof last !== "number" || current >= last) return null;
    return { ...request, url: withPage(request.url, current + 1) };
  },
};
