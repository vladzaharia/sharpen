import { MutationObserver, QueryClient } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConfirmDialog, Modal } from "../../../../packages/ui/src";
import { gameSheet } from "../../../../src/core/rink-guides";
import {
  likelyRinkFilmMinutes,
  rinkFilmMinutes,
} from "../../../../src/team/coaching/budget-pricing";
import type {
  IcePreview,
  IcePrint,
  IceSession,
} from "../../../../src/team/coaching/ice-api";
import { get, post } from "../../../client";
import { type HubData, honeQuery } from "../data";
import { iceAction, iceQuery, listed } from "./api";
import {
  active,
  approval,
  catalog,
  jerseys,
  publication,
  type Review,
  recording,
  reviewSummary,
  rowState,
  shelves,
  standing,
  verifyPreview,
} from "./model";
import { Confirm, Session } from "./session";
import { Sessions } from "./sessions";

vi.mock("../../../rinks/browse", () => ({
  useRinkBrowser: () => ({ show: vi.fn() }),
}));
vi.mock("../../../../src/core/rink-guides", { spy: true });
vi.mock("../../../offline/signal", () => ({
  useSignal: () => ({ on: true }),
}));
vi.mock("../film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../cost-sheet.css?url", () => ({ default: "/cost-sheet.css" }));

vi.mock("../../../client", () => ({
  get: vi.fn(),
  post: vi.fn(),
  workspaceKey: (guild: string) => ["workshop", guild],
}));

// Keep the shared modal's contents and footer in the offline render.
vi.mock("../../../../packages/ui/src", async (load) => ({
  ...(await load<typeof import("../../../../packages/ui/src")>()),
  Modal: ({ title, children, footer }: ComponentProps<typeof Modal>) => (
    <div>
      <h2>{title}</h2>
      {children}
      {footer}
    </div>
  ),
  ConfirmDialog: (p: ComponentProps<typeof ConfirmDialog>) => (
    <div>
      <h2>{p.title}</h2>
      {p.children}
      {p.error && <p role="alert">{p.error.message}</p>}
      <button type="button">{p.cancel ?? "Cancel"}</button>
      <button type="button" disabled={p.busy || p.disabled}>
        {p.confirm}
      </button>
    </div>
  ),
}));

const guild = "server",
  team = "local";
const startsAt = Date.parse("2030-01-06T20:30:00-08:00") / 1000;
const ice: IceSession = {
  id: "a".repeat(32),
  kind: "stick-puck",
  startsAt,
  endsAt: startsAt + 3000,
  venue: "First Arena",
  surface: "South",
  going: false,
  requestable: true,
};
const action = {
  action: "preview",
  id: "10000000-0000-4000-8000-000000000001",
  sessionId: ice.id,
} as const;
const preview: IcePreview = {
  teamId: team,
  id: action.id,
  sessionId: action.sessionId,
  confirmation: "20000000-0000-4000-8000-000000000002",
  clips: 3,
  credits: 6,
  payer: "player",
  minutes: 50,
  duplicate: false,
};
const blue: IcePrint = { number: 0, color: 9, at: 37.95 };
const red: IcePrint = { number: 0, color: 4, at: 0 };
const replay: IceSession = {
  ...ice,
  id: "b".repeat(32),
  kind: "drop-in",
  requestable: false,
  going: true,
  replay: "game-one",
  status: "complete",
  version: "v1",
  prints: [blue, red],
  reviewed: 3,
  reviewedSeconds: 28.2,
  observations: 1,
};
const markup = (
  event: IceSession,
  busy = false,
  more: Partial<ComponentProps<typeof Session>> = {},
) =>
  renderToStaticMarkup(
    <Session
      {...more}
      event={event}
      busy={busy}
      checking={false}
      play={vi.fn()}
      analyze={vi.fn()}
      camera={vi.fn()}
      match={vi.fn()}
    />,
  );
const dialog = (review: Review, current = review.event) =>
  renderToStaticMarkup(
    <Confirm
      review={review}
      current={current}
      busy={false}
      submit={vi.fn()}
      close={vi.fn()}
    />,
  );

describe("Open ice film", () => {
  it("keeps a net feed separate from a session replay or a recording order", () => {
    expect(markup(ice)).not.toContain("Upload goalie clip");
    const self = markup({ ...ice, requestable: false, goalieCamera: "upload" });
    expect(self).toContain("Upload goalie clip");
    expect(self).not.toMatch(/Analysis unavailable|Analyze session/);
    const combined = markup({ ...replay, goalieCamera: "upload" });
    expect(combined).toContain("Upload goalie clip");
    expect(combined).toContain("Watch replay");
    const archived = markup({
      ...ice,
      requestable: false,
      goalieCamera: "clips",
    });
    expect(archived).toContain("Goalie clips");
    expect(archived).not.toContain("Upload goalie clip");
  });
  it("says who sees the analysis where it is ordered", () => {
    const shared = "sees the recording and the shared review.";
    const own = "Only you, your Captain and Alternates see your coaching.";
    const player =
      "Only the matched player, you and Alternates see that player’s coaching.";
    const html = markup(ice, false, { club: "Ice Owls" });
    expect(html).toContain(`Everyone on Ice Owls ${shared}`);
    expect(html.split(own)).toHaveLength(2);
    expect(html).not.toContain(player);
    const staff = markup(ice, false, { staff: true });
    expect(staff).toContain(`Everyone on your team ${shared}`);
    expect(staff).toContain(player);
    expect(staff).not.toContain(own);
    for (const event of [{ ...ice, requestable: false }, replay])
      expect(markup(event)).not.toContain(shared);
    // Choosing a jersey is the other place that decides who sees something.
    expect(markup(replay)).toContain(own);
  });
  it("prices the review by its kind before it is ordered and only there", () => {
    const text = (event: IceSession, left?: number) =>
      markup(event, false, { left })
        .replace(/<svg.*?<\/svg>/gs, ">")
        .replace(/<[^>]*>/g, "");
    expect(text(ice, 19)).toMatch(/6 credits19>13 left/);
    expect(text({ ...ice, kind: "drop-in" }, 19)).toMatch(
      /15 credits19>4 left/,
    );
    expect(text(ice, 5)).toMatch(/6 credits5 left/);
    expect(text(ice)).toMatch(/6 credits(?!\d)/);
    for (const event of [
      { ...ice, requestable: false },
      { ...ice, status: "running" as const },
      { ...ice, status: "uncertain" as const },
      replay,
    ])
      expect(text(event, 19)).not.toMatch(/credits|19/);
    const already = markup(ice, false, { left: 19, already: vi.fn() });
    expect(already).toMatch(/Already.*requested/);
    expect(already).toContain("No credits used");
    expect(already).toContain("Open session");
    expect(already).not.toMatch(/Analyze|13 left/);
  });
  it("lets a Captain or Alternate say who pays beside the price", () => {
    const payers = (team?: number, own?: number) => ({
      value: "team" as const,
      team: team === undefined ? undefined : { left: team },
      own: own === undefined ? undefined : { left: own },
      choose: vi.fn(),
    });
    const offered = { ...ice, kind: "drop-in" as const };
    const both = markup(offered, false, { payers: payers(84, 3), left: 84 });
    expect(both).toContain("Team credits, 84 to 69 left");
    expect(both).toContain("Your credits, 12 short");
    const none = markup(offered, false, { payers: payers(1, 3), left: 1 });
    expect(none).toContain("Team credits, 14 short");
    expect(none).toContain("Your credits, 12 short");
    // Not read yet: both can be chosen and neither claims an amount.
    const unread = markup(offered, false, { payers: payers() });
    expect(unread.match(/type="radio"/g)).toHaveLength(2);
    expect(unread).not.toMatch(/\d (left|short)/);
    const player = markup(offered, false, { left: 40 });
    expect(player).toMatch(/40.*25 left/);
    expect(player).not.toMatch(/type="radio"|Team credits/);
  });

  it("puts one state on the poster and in the row", () => {
    const of = (change: Partial<IceSession>, staff = false) =>
      standing({ ...ice, ...change }, staff).lines.join(" ");
    expect(of({})).toBe("Not reviewed");
    expect(of({ status: "reserved" })).toBe("Starting");
    expect(of({ status: "running" })).toBe("Being reviewed");
    expect(of({ status: "uncertain" })).toBe("Needs review");
    expect(of({ status: "failed" })).toBe("Review failed");
    expect(of({ requestable: false })).toBe("Analysis unavailable");
    expect(of(replay)).toBe("Which one is you?");
    expect(of({ ...replay, prints: [], observations: 0 })).toBe(
      "No clear read",
    );
    const read = {
      ...replay,
      patterns: [{ key: "touch" as const, hits: 5, seen: 8 }],
    };
    expect(of(read, true)).toBe("5 of 8");
    expect(of(read)).toBe("Which one is you?");
    expect(rowState(ice)).toBeUndefined();
    expect(rowState({ ...ice, status: "failed" })).toBe("Failed");
    const waiting = { status: "running", waiting: true } as const;
    expect(of(waiting)).toBe("Waiting");
    expect(rowState({ ...ice, ...waiting })).toBe("Waiting");
    const partial = { ...replay, partial: true as const };
    expect(rowState(partial)).toBe("Partly reviewed");
    expect(of({ ...partial, prints: [], observations: 0 })).toBe(
      "Partly reviewed",
    );
    expect(rowState(replay)).toBe("Reviewed");
  });
  it("lifts my own and the reviewed sessions above the days, newest first", () => {
    const later = { ...ice, id: "later", startsAt: startsAt + 86400 * 2 };
    const asked = { ...ice, id: "asked", status: "running" as const };
    const { mine, days } = shelves(
      [ice, replay, later, asked],
      startsAt + 86400 * 3,
    );
    expect(mine.map((e) => e.id)).toEqual([replay.id, "asked"]);
    expect(days.map(([, held]) => held.map((e) => e.id))).toEqual([
      ["later"],
      [ice.id],
    ]);
  });
  it.each([
    ["Kraken Community Iceplex", "Rink 2", "iceplex", 2],
    ["KCI", "VMFH Rink 3", "iceplex", 3],
    ["Sno-King Renton", "Small Ice", "renton", 2],
    ["Sno-King Renton", "Renton Large Ice", "renton", 1],
    ["Sno-King Snoqualmie", "Rink B", "snoqualmie", 2],
    ["Everett Community Ice Rink", "Main Rink", "angel", 1],
  ] as const)(
    "links %s · %s to the selected ice and preserves the recording label",
    (venue, surface, id, sheet) => {
      const html = markup({ ...replay, venue, surface });
      expect(html).toContain("Rink guide");
      expect(html).toContain(`${venue} · ${surface}`);
      expect(html).toMatch(/going/i);
      expect(gameSheet).toHaveBeenLastCalledWith(
        expect.objectContaining({ id }),
        venue,
        surface,
      );
      expect(gameSheet).toHaveLastReturnedWith(sheet);
    },
  );

  it("keeps unknown venues, session rows, confirmations and pending actions as plain text", () => {
    const venue = "Doug Mitchell Thunderbird Sports Centre";
    const surface = "Father Bauer Arena";
    const unlisted = markup({ ...ice, venue, surface });
    expect(unlisted).toContain(`${venue} · ${surface}`);
    expect(unlisted).not.toContain("Rink guide");
    const event = {
      ...ice,
      venue: "Kraken Community Iceplex",
      surface: "Rink 2",
    };
    expect(markup(event)).toContain("Rink guide");
    expect(markup(event, true)).toMatch(
      /disabled[^>]*>[^<]*(<[^>]*>)*[^<]*Rink 2/,
    );
    const list = renderToStaticMarkup(
      <Sessions
        events={[event]}
        selected={event.id}
        busy={false}
        select={vi.fn()}
      />,
    );
    expect(list).toContain("Kraken Community Iceplex · Rink 2");
    for (const html of [
      list,
      dialog({
        event: { ...event, ...{ replay: "x", prints: [blue], version: "v1" } },
        print: blue,
      }),
    ]) {
      expect(html).toContain(recording(event).rink);
      expect(html).not.toContain("Rink guide");
    }
  });

  it.each([false, true])(
    "uses the current Hone grant, role and team for both calls (staff %s)",
    async (staff) => {
      const client = new QueryClient();
      const scope = { guild, team, staff };
      const path = staff ? "/api/gameday/hone/ice" : "/api/player/hone/ice";
      const query = iceQuery(scope, false);
      const data = { teamId: team, events: [ice] };
      vi.mocked(get).mockResolvedValueOnce(data);
      expect(await client.fetchQuery(query)).toEqual(data);
      expect(get).toHaveBeenLastCalledWith(path, {
        guild,
        values: { team },
        signal: expect.any(AbortSignal),
      });
      for (const change of [
        { staff: !staff },
        { guild: "other" },
        { team: "other" },
      ])
        expect(
          client.getQueryData(
            iceQuery({ ...scope, ...change }, false).queryKey,
          ),
        ).toBeUndefined();

      const req = new MutationObserver(client, iceAction(scope));
      vi.mocked(post).mockClear();
      const key = honeQuery(guild, team, staff).queryKey;
      const hub = {
        team,
        guildId: guild,
        csrf: "fixture",
        hone: true,
        plus: true,
      } as HubData;
      for (const change of [
        { guildId: "other" },
        { team: "other" },
        { plus: false },
        { hone: false },
      ]) {
        client.setQueryData(key, { ...hub, ...change });
        await expect(req.mutate(action)).rejects.toThrow("unavailable");
      }
      expect(post).not.toHaveBeenCalled();
      client.setQueryData(key, hub);
      const priced = { ...preview, payer: staff ? "team" : "player" };
      vi.mocked(post).mockResolvedValueOnce(priced).mockResolvedValueOnce(data);
      expect(await req.mutate(action)).toEqual({ preview: priced });
      expect(post).toHaveBeenCalledExactlyOnceWith(path, guild, "fixture", {
        team,
        ...action,
      });
      const run = approval({ event: ice, preview }, ice);
      if (!run) throw new Error("No confirmation");
      expect(await req.mutate(run)).toEqual({ saved: data });
      expect(post).toHaveBeenLastCalledWith(path, guild, "fixture", {
        team,
        ...action,
        action: "run",
        confirmation: preview.confirmation,
      });
      for (const verb of ["match", "unmatch"] as const) {
        const body = {
          action: verb,
          sessionId: replay.id,
          number: blue.number,
          color: blue.color,
          version: "v1",
        };
        vi.mocked(post).mockResolvedValueOnce(data);
        await req.mutate(body);
        expect(post).toHaveBeenLastCalledWith(path, guild, "fixture", {
          team,
          ...body,
        });
      }
      vi.mocked(post).mockResolvedValueOnce({ ...data, teamId: "other" });
      await expect(req.mutate(run)).rejects.toThrow("unavailable");
      client.clear();
    },
  );

  it("checks the published replay and grant after a refresh on the same team", () => {
    const client = new QueryClient();
    const scope = { guild, team, staff: false };
    const key = honeQuery(guild, team, false).queryKey;
    const hub = {
      team,
      guildId: guild,
      hone: true,
      plus: true,
      replays: [{ id: "game-one", sessionId: replay.id }],
    } as HubData;
    const visible = () => listed(client, scope, "game-one", replay.id);
    client.setQueryData(key, hub);
    expect(visible()).toBe(true);
    expect(listed(client, scope, "game-one", ice.id)).toBe(false);
    client.setQueryData(key, { ...hub, replays: [] });
    expect(visible()).toBeFalsy();
    client.setQueryData(key, { ...hub, plus: false });
    expect(visible()).toBeFalsy();
    client.clear();
  });

  it("refreshes for a publication, removal or new match and ignores a Going change", () => {
    const pending = publication([{ ...ice, status: "reserved" }]);
    expect(publication([{ ...ice, status: "running", going: true }])).toBe(
      pending,
    );
    const sent = publication([replay]);
    expect(sent).not.toBe(pending);
    expect(publication([{ ...replay, going: false }, ice])).toBe(sent);
    expect(publication([{ ...replay, version: "v2", personal: 1 }])).not.toBe(
      sent,
    );
    expect(publication([])).not.toBe(sent);
  });

  it("says once in the open session that only some of its plays were reviewed", () => {
    const partial = { ...replay, partial: true as const };
    const read = { patterns: [{ key: "touch" as const, hits: 5, seen: 8 }] };
    const asked = { mine: undefined };
    for (const event of [
      { ...partial, prints: partial.prints?.map((p) => ({ ...p, ...asked })) },
      { ...partial, ...read, prints: [] },
      { ...partial, prints: [], observations: 0 },
    ])
      expect(markup(event).match(/Partly/g)).toHaveLength(1);
    expect(markup(replay)).not.toContain("Partly");
  });

  it("says before the order that long film may not finish", () => {
    const at = (minutes: number) =>
      dialog({
        event: { ...ice, endsAt: ice.startsAt + minutes * 60 },
        preview: { ...preview, minutes },
      });
    expect(at(likelyRinkFilmMinutes + 1)).toContain(
      "Film this long may not finish.",
    );
    expect(at(likelyRinkFilmMinutes)).not.toContain("may not finish");
  });

  it("gives the limit in place of a price when a session is too long", () => {
    const html = markup({ ...ice, long: true });
    expect(
      html.split(
        `The limit is ${rinkFilmMinutes} minutes. Choose a shorter session.`,
      ),
    ).toHaveLength(2);
    expect(html).toMatch(/aria-label="Analyze session"[^>]* disabled/);
    expect(html).not.toMatch(/data-priced|Your credits/);
    expect(markup(ice)).not.toContain("The limit is");
  });

  it("keeps the schedule in order and offers a review without Going", () => {
    const html = renderToStaticMarkup(
      <Sessions
        events={[ice, replay]}
        selected={ice.id}
        busy={false}
        select={vi.fn()}
      />,
    );
    expect(html).toMatch(/<ul.*aria-label="Mine"/);
    expect(html).toMatch(/<ul.*aria-label="Sun Jan 6/);
    expect(html.indexOf("Drop-in")).toBeLessThan(
      html.indexOf("Stick and Puck"),
    );
    expect(html).toContain("Reviewed");
    expect(html).toContain("First Arena · South");
    expect(html).toContain('aria-current="true"');
    expect(recording(ice).time.replaceAll("\u00a0", " ")).toBe(
      "Sun Jan 6, 8:30 PM – 9:20 PM PT",
    );
    expect(markup(ice)).toContain("Analyze session");
    expect(markup({ ...ice, requestable: false })).not.toContain("Analyze");
    expect(markup(ice, true)).toMatch(
      /aria-label="Analyze session"[^>]* disabled/,
    );
    expect(() => catalog({ teamId: team, events: [ice, ice] }, team)).toThrow();
  });

  it("polls only active work and keeps a failed analysis replay watchable", () => {
    for (const status of [
      "reserved",
      "running",
      "complete",
      "failed",
      "uncertain",
      "cancelled",
      "withdrawn",
    ] as const) {
      expect(active({ ...ice, status })).toBe(
        ["reserved", "running"].includes(status),
      );
    }
    const html = markup({ ...ice, status: "running" });
    expect(html).toMatch(/Being.*reviewed/);
    expect(html).not.toContain("Analyze session");
    expect(markup({ ...ice, status: "uncertain", requestable: false })).toMatch(
      /Needs.*review/,
    );
    expect(
      markup({ ...replay, status: "failed", prints: undefined }),
    ).toContain("Watch replay");
    expect(markup(replay, true)).toMatch(
      /disabled(?:(?!<button).)*Watch replay/,
    );
    expect(reviewSummary(replay)).toBe(
      "3 clips reviewed (28.2 s) · 1 observation",
    );
    expect(reviewSummary({ ...ice, reviewed: 0, observations: 0 })).toBe(
      "0 clips reviewed · 0 observations",
    );
    expect(reviewSummary(ice)).toBe("");
  });

  it("binds the scheduled recording and the original confirmation, never a second request", () => {
    const review = { event: ice, preview };
    const html = dialog(review);
    expect(html).toMatch(/Cancel.*Analyze</);
    expect(html).toMatch(/6.*credits.*Your credits/);
    expect(html).not.toMatch(/price|USD|\$|fixture|confirmation/i);
    expect(approval(review, { ...ice, going: true })).toEqual({
      ...action,
      action: "run",
      confirmation: preview.confirmation,
    });
    for (const change of [
      { id: "different" },
      { startsAt: startsAt + 1 },
      { endsAt: startsAt + 61 },
      { venue: "Other" },
      { surface: "North" },
      { requestable: false },
      { status: "reserved" as const },
    ]) {
      const current = { ...ice, ...change };
      expect(approval(review, current)).toBeUndefined();
      expect(dialog(review, current)).toMatch(
        /Session changed.*disabled.*Analyze</,
      );
    }
    expect(
      approval({ event: ice, preview: { ...preview, minutes: 59 } }, ice),
    ).toBeUndefined();
    const duplicate = { event: ice, preview: { ...preview, duplicate: true } };
    expect(approval(duplicate, ice)).toBeUndefined();
    expect(dialog(duplicate)).toMatch(/disabled.*Analyze</);
  });

  it("rejects mismatched approvals before offering to start", () => {
    for (const change of [
      { id: "other" },
      { sessionId: "other" },
      { teamId: "other" },
      { confirmation: "" },
      { clips: -1 },
      { minutes: 0 },
      { credits: 1.2 },
      { credits: 0 },
      { payer: "team" },
      { duplicate: true },
      { clips: 1.1 },
      { duplicate: undefined },
    ])
      expect(() =>
        verifyPreview(
          team,
          action,
          { ...preview, ...change } as IcePreview,
          false,
        ),
      ).toThrow();
  });

  it("names a payer only for a Captain or Alternate, and holds the reply to it", () => {
    const own = { ...action, payer: "player" as const };
    expect(verifyPreview(team, own, preview, true)).toBe(preview);
    expect(() =>
      verifyPreview(team, own, { ...preview, payer: "team" }, true),
    ).toThrow();
    expect(() => verifyPreview(team, action, preview, true)).toThrow();
    expect(approval({ event: ice, preview }, ice, true)).toMatchObject({
      action: "run",
      payer: "player",
    });
    expect(approval({ event: ice, preview }, ice)).not.toHaveProperty("payer");
  });

  it("keeps both #0 colors distinct, with no personal claims or names in the shared view", () => {
    const taken = {
      ...red,
      taken: true as const,
      personId: "hidden-person",
      name: "Hidden name",
    };
    const event = { ...replay, prints: [blue, taken], personal: 8 };
    const html = markup(event);
    expect(html).toContain("Blue 0");
    expect(html).toContain("Red 0</b><small>Taken");
    expect(html).not.toMatch(/<input[^>]*disabled/);
    expect(html).toMatch(/disabled.*>Match my jersey/);
    expect(html).not.toMatch(
      /hidden-person|Hidden name|personal observation|Remove match|Of you/,
    );
    expect(approval({ event, print: taken }, event)).toBeUndefined();
    expect(approval({ event, print: blue }, event)).toEqual({
      action: "match",
      sessionId: event.id,
      number: 0,
      color: 9,
      version: "v1",
    });
    expect(dialog({ event, print: blue })).toMatch(
      /Blue 0.*Cancel.*Match jersey/,
    );
  });

  it("unbinds only the viewer's automatic or manual match with the frozen version", () => {
    for (const mine of ["auto", "manual"] as const) {
      const print = { ...blue, mine };
      const event = { ...replay, prints: [red, print], personal: 1 };
      const html = markup(event);
      expect(html).toMatch(/My jersey.*Blue 0/);
      expect(html).toContain("1 personal observation");
      expect(html).toContain("Watch 0:37");
      expect(html).toContain("Remove match");
      expect(html).not.toContain("Matched automatically");
      expect(jerseys(event)[0]).toEqual(print);
      expect(approval({ event, print: red }, event)).toBeUndefined();
      const review = { event, print };
      expect(approval(review, event)).toEqual({
        action: "unmatch",
        sessionId: event.id,
        number: 0,
        color: 9,
        version: "v1",
      });
      expect(dialog(review)).toMatch(/Remove this match.*Cancel.*Remove/);
      for (const change of [
        { version: "v2" },
        { replay: "new" },
        { prints: [blue] },
        { prints: [{ ...print, at: 1 }] },
        { prints: [] },
      ])
        expect(approval(review, { ...event, ...change })).toBeUndefined();
    }
  });

  it("preserves time zero, withholds ambiguous numbers and allows read-only inspection", () => {
    const mine = { ...red, mine: "auto" as const };
    const html = markup({
      ...replay,
      prints: [mine],
      personal: 0,
      version: undefined,
    });
    expect(html).toContain("Watch 0:00");
    expect(html).toContain("0 personal observations");
    expect(html).not.toContain("Remove match");
    for (const prints of [
      [blue, blue],
      [mine, { ...blue, mine: "manual" as const }],
      [{ ...red, number: 100 }],
      [{ ...blue, color: 0 }],
      [{ ...blue, at: 3600 }],
    ]) {
      expect(jerseys({ ...replay, prints })).toEqual([]);
      expect(markup({ ...replay, prints })).not.toContain("Match my jersey");
    }
  });
});

it("only offers distinct recorded times inside the session", () => {
  const html = (more: number[]) =>
    markup({ ...replay, prints: [{ ...blue, mine: "auto", at: 0, more }] });
  expect(html([30, 61])).toContain("Watch 1:01");
  for (const times of [
    [30, 30],
    [30, 28],
    [30, 3600],
    [30, 60, 90],
    [30, NaN],
  ]) {
    expect(html(times)).not.toContain("Watch 0:30");
    expect(html(times)).toContain("Watch 0:00");
  }
});

it("shows a shared sample and limits the teaching link to my own replay example", () => {
  const sample: IceSession = {
    ...replay,
    patterns: [
      { key: "touch", hits: 5, seen: 8, mine: { hits: 1, seen: 2, start: 0 } },
      { key: "finish", hits: 2, seen: 3 },
    ],
  };
  const anonymous = markup(sample);
  expect(anonymous).toContain("Session review");
  expect(anonymous).toContain("5 of 8");
  expect(anonymous).not.toContain("You 1 of");
  expect(anonymous).not.toContain("Watch 0:00 · Wall receptions");
  const html = markup({
    ...sample,
    prints: [{ ...red, mine: "manual" }, blue],
  });
  expect(html).toContain("Session 5 of 8");
  expect(html).toContain("You 1 of 2");
  expect(html).toContain("Watch 0:00 · Wall receptions");
  expect(html).toContain("Shots on target");
  expect(html).not.toContain("· Shots on target");
});
