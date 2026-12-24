import {
  type InfiniteData,
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Eye,
  type LucideIcon,
  Repeat,
  Search,
  Swords,
  TriangleAlert,
  Zap,
} from "lucide-react";
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Button,
  Crest,
  Group,
  LineChange,
  ListRow,
  Page,
  Pending,
  Poster,
  Roll,
  RowList,
  Sheet,
  toast,
  useReducedMotion,
} from "../../../packages/ui/src";
import { onResize } from "../../../packages/ui/src/climb";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { runOf } from "../../../packages/ui/src/poster-shape";
import { ANALYZE } from "../../../src/copy";
import { isReviewGuild } from "../../../src/core/review-scope";
import {
  type CreditEntry,
  type CreditFeature,
  type CreditStatement,
  features,
} from "../../../src/credits/catalog";
import { levelOf } from "../../../src/shell/level";
import type { IceSession } from "../../../src/team/coaching/ice-api";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { clubCrest } from "../../brand";
import { ApiError, get, workspaceKey } from "../../client";
import { useSignal } from "../../offline/signal";
import { useLayer } from "../../shell/layers";
import { Place } from "../../shell/place";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { clock } from "../../team/format";
import { Failure } from "../../ui";
import { clubDay } from "./club-zone";
import { accountOf, CostSheet } from "./cost-sheet";
import {
  entryView,
  kindsOf,
  monthName,
  monthUse,
  nextPage,
  type Price,
  priceLists,
  resetDay,
  runsLow,
  type Tank,
  tankLabel,
  tankOf,
} from "./credit-view";
import styles from "./credits.css?url";
import { useCurrentFilmAccess } from "./entry";
import { FilmAutoSwitch } from "./film-auto";
import { iceAction, iceQuery } from "./ice/api";
import { approval, canStart, type Review } from "./ice/model";
import { HoneMark } from "./mark";

export type CreditTeam = {
  id: string;
  name: string;
  logo?: string | null;
  color?: string | null;
  hone?: "plus" | "training";
};

type Surface = "gameday" | "player";
type Scope = {
  guild: string;
  surface: Surface;
  /** Of a player: their own credits with this team. */
  personId?: string;
  team: string;
};

const nobody = (guild: string, team: string) => !team || isReviewGuild(guild);

/** The credits of one team, or of one player with it. */
function statementQuery({ guild, surface, personId, team }: Scope, m?: string) {
  return {
    queryKey: [
      ...workspaceKey(guild),
      "credits",
      surface,
      team,
      personId ?? null,
      m,
    ],
    initialPageParam: undefined as ReturnType<typeof nextPage>,
    queryFn: ({
      signal,
      pageParam,
    }: {
      signal: AbortSignal;
      pageParam: ReturnType<typeof nextPage>;
    }) =>
      get<CreditStatement>(`/api/${surface}/credits`, {
        guild,
        values: pageParam ?? { team, month: m },
        signal,
      }),
    getNextPageParam: (last: CreditStatement) => nextPage(team, last),
    gcTime: 0,
    refetchOnMount: "always" as const,
    refetchOnWindowFocus: "always" as const,
    // Asked even when the browser thinks it is offline: the failure tells.
    networkMode: "always" as const,
    meta: { signal: true as const },
  };
}

const useStatement = (scope: Scope, month?: string, enabled = true) =>
  useInfiniteQuery({
    ...statementQuery(scope, month),
    enabled: enabled && !nobody(scope.guild, scope.team),
  });

/** What is left of each team, for the ways to them. */
function useBalances(scope: Omit<Scope, "team">, teams: CreditTeam[]) {
  return useQueries({
    queries: teams.map((team) => ({
      queryKey: [
        ...workspaceKey(scope.guild),
        "credits",
        "left",
        scope.surface,
        team.id,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        get<CreditStatement>(`/api/${scope.surface}/credits`, {
          guild: scope.guild,
          values: { team: team.id },
          signal,
        }),
      enabled: !nobody(scope.guild, team.id),
      refetchOnMount: "always" as const,
      // Asked even when the browser thinks it is offline: the failure tells.
      networkMode: "always" as const,
    })),
    // The time of a failure stays while the balance is asked again.
    combine: (all) =>
      all.map(({ data, errorUpdatedAt }) => ({
        statement: data,
        failed: !data && errorUpdatedAt > 0,
      })),
  });
}

/** The place of the credits in the address, as the links in messages have it. */
export const CREDITS_TAB = "extra-usage";

/** The row in Settings that leads here. */
export function CreditsRow({
  teams,
  at,
  ...scope
}: Omit<Scope, "team"> & { teams: CreditTeam[]; at?: string }) {
  const search = useSearch({ strict: false });
  const open = useCreditTeams(scope, teams);
  const first = open.find(({ team }) => team.id === at) ?? open[0];
  if (!first) return null;
  return (
    <RowList
      className="preference-links"
      label="Credits"
      cells={{ lead: true }}
    >
      <ListRow
        lead={<Coins size={21} aria-hidden />}
        name="Credits"
        meta={first.left !== undefined && `${first.left} left`}
        open={
          <Link
            to="."
            search={{ ...search, tab: CREDITS_TAB, team: first.team.id }}
          />
        }
      />
    </RowList>
  );
}

/**
 * The way here from Settings. Without Hone+ it is there while there is a balance or any activity,
 * or while the balance cannot be read; with `hone` it is also there for any team that has Hone.
 */
export function useCreditTeams(
  scope: Omit<Scope, "team">,
  teams: CreditTeam[],
  hone = false,
): { team: CreditTeam; left?: number }[] {
  const balances = useBalances(scope, teams);
  return teams.flatMap((team, i) => {
    if (nobody(scope.guild, team.id)) return [];
    const { statement, failed } = balances[i] ?? {};
    const left = statement?.balance.available;
    const kept =
      !!statement &&
      (statement.balance.available > 0 ||
        statement.entries.length > 0 ||
        statement.months.length > 1);
    const level = levelOf(team);
    const has = level === "plus" || (hone && level === "basic");
    return has || kept || failed ? [{ team, left }] : [];
  });
}

/** Whether every balance has answered once, so that the ways to them are drawn with the rest.
 * Without teams it is not known yet whose they are. */
export function useCreditsKnown(
  scope: Omit<Scope, "team">,
  teams: CreditTeam[] | undefined,
) {
  const [known, setKnown] = useState(false);
  const all = useBalances(scope, teams ?? []).every(
    ({ statement, failed }, i) =>
      nobody(scope.guild, teams?.[i]?.id ?? "") || !!statement || failed,
  );
  if (!known && teams && all) setKnown(true);
  return known;
}

/** Whether there is anything of this team's to see: `undefined` until its balance has answered. */
export function useCreditsShown(scope: Omit<Scope, "team">, team?: CreditTeam) {
  const teams = team ? [team] : [];
  const [balance] = useBalances(scope, teams);
  const [open] = useCreditTeams(scope, teams);
  if (team && nobody(scope.guild, team.id)) return false;
  return open ? true : balance?.statement ? false : undefined;
}

const root = () => document.documentElement;
const watchScheme = (change: () => void) => {
  const seen = new MutationObserver(change);
  seen.observe(root(), { attributeFilter: ["data-scheme"] });
  return () => seen.disconnect();
};
const useLight = () =>
  useSyncExternalStore(
    watchScheme,
    () => root().dataset.scheme === "light",
    () => false,
  );

/* ---------- Signs ---------- */
const glyph = (children: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
const stick = glyph(
  <>
    <path d="M20 2 11.6 17.6A4.5 4.5 0 0 1 7.6 20H4a2 2 0 0 1 0-4h3.1a1 1 0 0 0 .9-.5L15.5 2" />
    <path d="M17 20h4" />
  </>,
);
const net = glyph(
  <path d="M3 21V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v15M9 4v13M15 4v13M3 10.5h18M3 17h18" />,
);
const board = glyph(
  <>
    <path d="M7 5V2M17 5V2" />
    <rect x="2" y="5" width="20" height="15" rx="2" />
    <path d="M6.5 10 8 9v7M15 9h2.5v7H15ZM11.8 10.8v.01M11.8 14.4v.01" />
  </>,
);
const cone = glyph(
  <path d="M2.5 21h19M5 21l5.2-17.2a1 1 0 0 1 1-.8h1.6a1 1 0 0 1 1 .8L19 21M8.3 10h7.4M6.5 16h11" />,
);
const mask = glyph(
  <>
    <path d="M12 2C7 2 4 5.6 4 10.5c0 3 .8 5.5 2.5 8L9 22h6l2.5-3.5c1.7-2.5 2.5-5 2.5-8C20 5.6 17 2 12 2Z" />
    <path d="M7.5 9.5h9M8 13.5h8M10 17.5h4" />
  </>,
);
const icon = (Icon: LucideIcon) => <Icon aria-hidden="true" />;
const signs: Record<CreditFeature, ReactNode> = {
  dropIn: net,
  stickPuck: stick,
  game: board,
  practice: cone,
  goalie: mask,
  scrimmage: icon(Swords),
  skills: icon(Repeat),
  quick: icon(Zap),
  basic: icon(Eye),
  deep: icon(Search),
};

/* ---------- The number and its tank ---------- */
const share = (v: number) => ({ "--v": v }) as CSSProperties;
const units = (count: number, state?: "left" | "held") =>
  Array.from({ length: count }, (_, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: units have no other name
    <i key={`${state}${i}`} data-is={state} />
  ));

/** A player's credits are strips to count; a team's hundreds are lengths. */
function TankBar({ tank, solid }: { tank: Tank; solid: boolean }) {
  const { included, extra } = tank;
  // More than the month gives was taken from the extra ones.
  const left = Math.min(tank.left, included);
  const held = Math.min(tank.held, included - left);
  const used = Math.max(0, included - left - held);
  const bar = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  const before = useRef<string[]>(undefined);
  const key = [left, held, used, extra].join();

  useLayoutEffect(() => {
    const all = [...(bar.current?.querySelectorAll("i") ?? [])];
    if (bar.current && key) {
      const was = before.current;
      before.current = all.map((unit) => unit.dataset.is ?? "");
      if (still) return;
      if (!was) {
        all.forEach((unit, i) => {
          unit.animate(
            [
              {
                transform: solid ? "scaleX(0)" : "translateY(60%) scaleY(0)",
                transformOrigin: "0 100%",
              },
              { transform: "none", transformOrigin: "0 100%" },
            ],
            {
              duration: 340,
              delay: (i / all.length) * 260,
              easing: "cubic-bezier(.34,1.3,.64,1)",
              fill: "backwards",
            },
          );
        });
      } else if (!solid) {
        // A credit that is spent jumps out of the row and lands hollow.
        let spent = 0;
        for (let i = all.length - 1; i >= 0; i--) {
          const unit = all[i];
          if (!unit || was[i] !== "left" || unit.dataset.is === "left")
            continue;
          unit.animate(
            [
              { transform: "none", background: "var(--ink)" },
              {
                transform: "translateY(-64px)",
                background: "var(--ink)",
                offset: 0.4,
              },
              { transform: "translateY(5px)", offset: 0.8 },
              { transform: "none" },
            ],
            {
              duration: 480,
              delay: 80 + spent++ * 45,
              easing: "cubic-bezier(.3,.7,.4,1)",
              fill: "backwards",
            },
          );
        }
      }
    }
  }, [key, solid, still]);

  // Its parts lean with its height, and the numbers under it stand below their own part.
  useLayoutEffect(() => {
    const own = bar.current;
    if (!own) return;
    const lean = () => {
      const slant = Number.parseFloat(
        getComputedStyle(own).getPropertyValue("--slant"),
      );
      own.parentElement?.style.setProperty(
        "--lean",
        `${Math.round(own.offsetHeight * Math.tan((Math.abs(slant || 0) * Math.PI) / 180))}px`,
      );
    };
    lean();
    return onResize(own, lean);
  }, []);

  return (
    <div
      ref={bar}
      className="hone-credits__tank"
      role="img"
      aria-label={tankLabel(tank)}
      data-solid={solid || undefined}
    >
      {included > 0 && (
        <span style={share(included)}>
          {solid ? (
            <>
              {left > 0 && <i data-is="left" style={share(left)} />}
              {held > 0 && <i data-is="held" style={share(held)} />}
              {used > 0 && <i style={share(used)} />}
            </>
          ) : (
            <>
              {units(left, "left")}
              {units(held, "held")}
              {units(used)}
            </>
          )}
        </span>
      )}
      {extra > 0 && (
        <span style={share(extra)}>
          {solid ? <i data-is="left" style={share(1)} /> : units(extra, "left")}
        </span>
      )}
    </div>
  );
}

function Key({ tank }: { tank: Tank }) {
  const parts = [
    { id: "left", v: tank.left, n: tank.left, of: `of ${tank.included}` },
    { id: "held", v: tank.held, n: tank.held, of: "held" },
    { id: "used", v: tank.used, n: tank.used, of: "used" },
    { id: "extra", v: tank.extra, n: `+${tank.extra}`, of: "extra" },
  ].filter(({ v }) => v > 0);
  return (
    <ul className="hone-credits__key" aria-hidden="true">
      {parts.map(({ id, v, n, of }) => (
        <li key={id} data-part={id} style={share(v)}>
          <b>{n}</b>
          {of}
        </li>
      ))}
    </ul>
  );
}

/** More strips than this cannot be counted any more. */
const COUNTABLE = 60;
/** The sign of Hone+ on its own black, whatever the band is painted in. */
const MARK: Paint = { team: "#000000", second: "#12e8ca" };
const LEFT = 0.09 * 0.5 + 0.5 * runOf("left") * 1.05;

function Balance({
  paint,
  plus,
  team,
  balance,
  named,
}: {
  /** What the band calls itself beside its mark. */
  named: string;
  paint: Paint;
  plus: boolean;
  team: CreditTeam;
  balance: CreditStatement["balance"];
}) {
  const tank = tankOf(balance);
  const run = runOf(tank.total.toLocaleString("en-US")) + LEFT;
  return (
    <header className="hone-credits__band">
      <section
        className="hone-credits__left"
        {...paintProps(paint)}
        style={
          {
            ...paintProps(paint).style,
            "--run": Math.max(run, 1.4),
          } as CSSProperties
        }
        aria-label="Balance"
      >
        <p className="hone-credits__name" data-plus={plus || undefined}>
          {plus ? (
            <span className="hone-credits__mark" {...paintProps(MARK)}>
              <HoneMark plus size={30} />
            </span>
          ) : (
            <Crest team={clubCrest(team)} size={32} decorative />
          )}
          <b>{named}</b>
          {plus && balance.included > 0 && (
            <em>Resets {resetDay(balance.month)}</em>
          )}
        </p>
        <p className="hone-credits__big">
          <Roll value={tank.total.toLocaleString("en-US")} />
          <span className="hone-credits__word">
            {runsLow(tank) && (
              <span className="hone-credits__low" {...paintProps("black")}>
                <TriangleAlert aria-hidden="true" />
                {tank.total > 0 ? "Low" : "Empty"}
              </span>
            )}
            <span className="sr-only"> </span>left
          </span>
        </p>
        <TankBar tank={tank} solid={tank.included + tank.extra > COUNTABLE} />
        <Key tank={tank} />
      </section>
    </header>
  );
}

/* ---------- Costs ---------- */
function PriceRow({ price }: { price: Price }) {
  return (
    <li className="hone-credits__price" data-short={price.short || undefined}>
      {signs[price.id]}
      <div>
        <b>{price.name}</b>
        {price.words && (
          <small>
            {price.pucks > 0 && (
              <span className="hone-credits__pucks" aria-hidden="true">
                {units(price.pucks)}
              </span>
            )}
            {price.words}
          </small>
        )}
      </div>
      <em data-free={!price.credits || undefined}>
        {price.credits || "Free"}
        {price.credits > 0 && <span className="sr-only"> credits</span>}
      </em>
    </li>
  );
}

type Costs = { surface: Surface; left: number; team: string };
function Prices({ surface, left, team }: Costs) {
  return priceLists(surface, left, team).map(({ name, prices }) => (
    <Group key={name} name={name} heading="h3">
      <ul className="hone-credits__prices">
        {prices.map((price) => (
          <PriceRow key={price.id} price={price} />
        ))}
      </ul>
    </Group>
  ));
}

const kindOf = (event: IceSession): "stickPuck" | "dropIn" =>
  event.kind === "drop-in" ? "dropIn" : "stickPuck";

/** Ice that waits for its analysis. Its price is the button. */
function Takes({
  scope,
  balance,
  refresh,
  costs,
  open,
}: {
  scope: Scope;
  balance: CreditStatement["balance"];
  refresh: () => Promise<unknown>;
  costs: Costs;
  open: () => void;
}) {
  const { guild, team, surface } = scope;
  const staff = surface === "gameday";
  const film = useCurrentFilmAccess(team, staff);
  const client = useQueryClient();
  const at = { guild, team, staff };
  const { on } = useSignal();
  const [review, show] = useState<Review>();
  const [short, tooFew] = useState<IceSession>();
  const request = useMutation(iceAction(at));
  const busy = request.isPending;
  const options = iceQuery(at, busy || !!review);
  const ice = useQuery({ ...options, enabled: !!film?.plus });
  const takes = ice.data?.events.filter(canStart).slice(0, 3) ?? [];
  const locked = useRef(false);
  const [asked, ask] = useState<string>();

  async function check(event: IceSession) {
    if (locked.current || !on) return;
    if (balance.available < features[kindOf(event)].credits) {
      tooFew(event);
      return;
    }
    locked.current = true;
    ask(event.id);
    try {
      await client.cancelQueries({ queryKey: options.queryKey, exact: true });
      const { preview } = await request.mutateAsync({
        action: "preview",
        id: crypto.randomUUID(),
        sessionId: event.id,
      });
      // A sheet that waited for this gives way to the answer.
      tooFew(undefined);
      if (preview?.duplicate) {
        toast("Already requested", "neutral");
        await ice.refetch();
      } else if (preview) show({ event, preview });
    } catch (error) {
      tooFew(undefined);
      refused(error, "Couldn’t check this session.");
    } finally {
      locked.current = false;
      ask(undefined);
    }
  }
  function refused(error: unknown, words: string) {
    toast(
      error instanceof ApiError && error.status < 500 ? error.message : words,
      "error",
    );
    // Without a reply it may have started: it is read back, never sent again.
    void ice.refetch();
    void refresh();
  }
  async function run() {
    if (!review || !("preview" in review) || locked.current) return;
    const now = ice.data?.events.find(({ id }) => id === review.event.id);
    const action = approval(review, now);
    if (!action) return;
    locked.current = true;
    try {
      await client.cancelQueries({ queryKey: options.queryKey, exact: true });
      const { saved } = await request.mutateAsync(action);
      if (saved) client.setQueryData(options.queryKey, saved);
      show(undefined);
      toast("Analysis started");
      await refresh();
    } catch (error) {
      show(undefined);
      refused(error, "Check the session before trying again.");
    } finally {
      locked.current = false;
      void client.invalidateQueries({
        queryKey: [...workspaceKey(guild), "credits"],
      });
    }
  }

  // Credits arrived under a sheet that had too few: it has no price to confirm yet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once for each rise
  useEffect(() => {
    if (short && !review) void check(short);
  }, [balance.available, on]);

  const preview = review && "preview" in review ? review.preview : undefined;
  const current =
    review && ice.data?.events.find(({ id }) => id === review.event.id);
  const paper = review?.event ?? short;
  const payer = preview?.payer ?? (staff ? "team" : "player");
  if (film === undefined || (film?.plus && ice.isPending))
    return (
      <Group name="Video analysis">
        <Pending />
      </Group>
    );
  return (
    <>
      {film?.plus && ice.isError && on ? (
        <Group name="Video analysis">
          <Failure error={ice.error} retry={() => void ice.refetch()} />
        </Group>
      ) : takes.length ? (
        <Group
          name="Video analysis"
          action={
            <Button aria-haspopup="dialog" onClick={open}>
              All costs
            </Button>
          }
        >
          <ul className="hone-credits__takes">
            {takes.map((event) => {
              const { name, credits } = features[kindOf(event)];
              const day = clubDay(event.startsAt);
              return (
                <li className="hone-credits__take" key={event.id}>
                  <span className="hone-credits__frame">
                    {signs[kindOf(event)]}
                  </span>
                  <div>
                    <b>{name}</b>
                    <small>{day}</small>
                  </div>
                  <button
                    type="button"
                    className="hone-credits__ticket"
                    aria-haspopup="dialog"
                    data-short={balance.available < credits || undefined}
                    aria-label={`${ANALYZE} ${name}, ${day}, ${credits} credits`}
                    // Not `disabled`: that drops the focus the confirmation hands back.
                    aria-disabled={!!asked || undefined}
                    disabled={!on}
                    onClick={() => void check(event)}
                  >
                    <b>{credits}</b>
                    <span>{ANALYZE}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Group>
      ) : (
        <div className="hone-credits__all">
          <Prices {...costs} />
        </div>
      )}
      {paper && (
        <CostSheet
          title={features[kindOf(paper)].name}
          fact={clubDay(paper.startsAt)}
          cost={preview?.credits ?? features[kindOf(paper)].credits}
          payer={payer}
          club={{ id: team, name: costs.team }}
          account={staff || payer === "player" ? accountOf(balance) : undefined}
          action={ANALYZE}
          busy={busy || !!asked}
          offline={!on}
          refusal={
            review && !approval(review, current)
              ? "Session changed. Open it again."
              : undefined
          }
          onConfirm={run}
          onClose={() => {
            show(undefined);
            tooFew(undefined);
          }}
        />
      )}
    </>
  );
}

/* ---------- The month ---------- */
const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: DEFAULT_TIMEZONE,
  day: "numeric",
  weekday: "short",
});
function Day({ at }: { at: number }) {
  const of = (type: string) =>
    parts.formatToParts(at * 1000).find((part) => part.type === type)?.value;
  return (
    <span className="hone-credits__day">
      <b>{of("day")}</b>
      <small>{of("weekday")}</small>
    </span>
  );
}

function Rows({ entries, label }: { entries: CreditEntry[]; label: string }) {
  return (
    <ul className="hone-credits__rows" aria-label={label}>
      {entries.map((entry) => {
        const { name, meta, amount, state } = entryView(entry);
        return (
          <li key={entry.id}>
            <Day at={entry.at} />
            <span
              className="hone-credits__sign"
              data-extra={!entry.feature || undefined}
            >
              {entry.feature ? signs[entry.feature] : icon(Coins)}
            </span>
            <span>
              <b>{name}</b>
              {meta && <small>{meta}</small>}
            </span>
            <em data-is={state}>{amount}</em>
          </li>
        );
      })}
    </ul>
  );
}

function Month({
  scope,
  statement,
  heading: Heading,
}: {
  scope: Scope;
  /** The month that runs. */
  statement: CreditStatement;
  heading: "h2" | "h3";
}) {
  const { months, balance } = statement;
  const { on } = useSignal();
  const [chosen, choose] = useState(balance.month);
  const all = months.includes(balance.month)
    ? months
    : [balance.month, ...months];
  const at = Math.max(0, all.indexOf(chosen));
  const month = all[at] ?? balance.month;
  const query = useInfiniteQuery({
    ...statementQuery(scope, month === balance.month ? undefined : month),
    placeholderData: keepPreviousData as (
      data?: InfiniteData<CreditStatement, ReturnType<typeof nextPage>>,
    ) => typeof data,
  });
  const pages = query.isPlaceholderData ? undefined : query.data?.pages;
  const first = pages?.[0];
  const entries = pages?.flatMap((page) => page.entries) ?? [];
  const name = monthName(month, balance.month);
  const older = useRef<HTMLButtonElement>(null);
  const newer = useRef<HTMLButtonElement>(null);
  const turn = (to: number) => {
    const next = all[to];
    if (!next) return;
    choose(next);
    // The end of the list switches a button off; the focus goes to the other one.
    if (to === all.length - 1) newer.current?.focus();
    else if (to === 0) older.current?.focus();
  };
  const kinds = first
    ? query.hasNextPage
      ? []
      : kindsOf(entries, first.summary.used, first.balance.included)
    : [];
  return (
    <div className="hone-credits__month">
      <div className="hone-credits__months">
        <Button
          ref={older}
          aria-label="Month before"
          disabled={!on || at >= all.length - 1}
          onClick={() => turn(at + 1)}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <Heading aria-live="polite">
          {name}
          <small>{first && monthUse(first)}</small>
        </Heading>
        <Button
          ref={newer}
          aria-label="Month after"
          disabled={!on || at === 0}
          onClick={() => turn(at - 1)}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
      <LineChange id={month} label={name}>
        <div className="hone-credits__turn">
          {/* With no signal the strip says so: what was read stays. */}
          {query.isError && on ? (
            <Failure error={query.error} retry={() => void query.refetch()} />
          ) : !first ? (
            on && <Pending />
          ) : entries.length === 0 ? (
            <div className="hone-credits__none">
              <Poster lines={["No activity"]} cap={0.12} />
            </div>
          ) : (
            <>
              {kinds.length > 0 && (
                <ul className="hone-credits__kinds">
                  {kinds.map(({ id, used, share: part }) => (
                    <li key={id}>
                      {signs[id]}
                      <span>{features[id].name}</span>
                      <i style={share(part)} />
                      <em>{used}</em>
                    </li>
                  ))}
                </ul>
              )}
              <Rows entries={entries} label={name} />
              {query.hasNextPage && (
                <Button
                  className="hone-credits__more"
                  disabled={!on || query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  Show more
                </Button>
              )}
            </>
          )}
        </div>
      </LineChange>
    </div>
  );
}

/* ---------- The page ---------- */
export function Credits({
  teams,
  select,
  beside,
  ...scope
}: Scope & {
  teams: CreditTeam[];
  select?: (team: string) => void;
  /** In a side, under its title, rather than on a page of its own. */
  beside?: boolean;
}) {
  const team = teams.find(({ id }) => id === scope.team);
  const query = useStatement(scope);
  const { on } = useSignal();
  const light = useLight();
  const prices = useLayer("credit-prices");
  const history = useLayer("credit-history");
  const others = useCreditTeams(
    scope,
    select ? teams.filter(({ id }) => id !== scope.team) : [],
  );
  const still = useReducedMotion();
  const wipe = useRef<HTMLDivElement>(null);
  const shown = useRef(scope.team);
  const statement = query.data?.pages[0];
  const plus = !!team && levelOf(team) === "plus";
  const paint: Paint = plus
    ? light
      ? { team: "#00685b", second: "#ffffff" }
      : { team: "#12e8ca", second: "#000000" }
    : team?.color
      ? { team: team.color }
      : "steel";

  // Another team: its field passes over the page with the cut in front.
  const ready = !!statement;
  useLayoutEffect(() => {
    if (!ready || shown.current === scope.team) return;
    shown.current = scope.team;
    const scroller = beside ? wipe.current?.closest(".layer-body") : window;
    scroller?.scrollTo({ top: 0, behavior: "instant" });
    if (still) return;
    wipe.current?.animate(
      [
        {
          clipPath:
            "polygon(0 0, 0 0, -12% calc(100% + 100cqi * var(--tan) * 0.12), 0 100%)",
        },
        {
          clipPath:
            "polygon(0 0, 124% 0, 112% calc(100% - 100cqi * var(--tan) * 1.12), 0 100%)",
        },
      ],
      { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }, [ready, scope.team, still, beside]);

  if (!team || nobody(scope.guild, scope.team)) return null;
  const costs = statement && {
    surface: scope.surface,
    left: statement.balance.available,
    team: team.name,
  };
  const now = statement ? monthName(statement.month, statement.month) : "";
  // A side has said "Credits" already: its band names the team.
  const named =
    !plus || beside
      ? team.name
      : scope.surface === "gameday"
        ? "Team credits"
        : "Credits";
  const Costs = beside ? Sheet : Task;
  const body = (
    <>
      <Styles href={styles} />
      <div
        className="hone-credits"
        data-kept={!plus || undefined}
        data-beside={beside || undefined}
        // The side is quiet; what is left is not.
        data-volume={beside ? "loud" : undefined}
      >
        <div className="hone-credits__wipe" ref={wipe}>
          {statement ? (
            <Balance
              paint={paint}
              plus={plus}
              named={named}
              team={team}
              balance={statement.balance}
            />
          ) : (
            <header className="hone-credits__band">
              <div className="hone-credits__left" {...paintProps(paint)}>
                <p className="hone-credits__name" data-plus={plus || undefined}>
                  {plus && (
                    <span className="hone-credits__mark" {...paintProps(MARK)}>
                      <HoneMark plus size={30} />
                    </span>
                  )}
                  <b>{named}</b>
                </p>
                {!query.isError && (
                  <div className="hone-credits__wait" aria-hidden="true">
                    <p className="hone-credits__big">0</p>
                    <div className="hone-credits__tank" />
                    <ul className="hone-credits__key">
                      <li>
                        <b>0</b>0
                      </li>
                    </ul>
                  </div>
                )}
              </div>
            </header>
          )}
        </div>
        {on && query.isError && statement && (
          <p className="hone-credits__lost" role="alert">
            <TriangleAlert aria-hidden="true" />
            <span>Last updated {clock(query.dataUpdatedAt / 1000)}</span>
            <button
              type="button"
              disabled={query.isFetching}
              onClick={() =>
                void query.refetch().then(({ isSuccess }) => {
                  if (isSuccess) toast("Credits updated");
                })
              }
            >
              Try again
            </button>
          </p>
        )}
        <Page wide>
          {!statement || !costs ? (
            query.isError ? (
              <Failure error={query.error} retry={() => void query.refetch()} />
            ) : (
              <Pending />
            )
          ) : (
            <Fragment key={scope.team}>
              <div className="hone-credits__main">
                {statement.filmAuto !== undefined && (
                  <FilmAutoSwitch
                    guild={scope.guild}
                    team={scope.team}
                    on={statement.filmAuto}
                    saved={() => query.refetch()}
                  />
                )}
                {plus && (
                  <Takes
                    scope={scope}
                    balance={statement.balance}
                    refresh={() => query.refetch()}
                    costs={costs}
                    open={prices.show}
                  />
                )}
                <div className="hone-credits__recent">
                  <Group
                    name={now}
                    action={
                      <Button aria-haspopup="dialog" onClick={history.show}>
                        History
                      </Button>
                    }
                    none={
                      statement.entries.length ? undefined : <p>No activity</p>
                    }
                  >
                    {statement.entries.length > 0 && (
                      <Rows
                        entries={statement.entries.slice(0, 4)}
                        label={now}
                      />
                    )}
                  </Group>
                </div>
                {others.length > 0 && (
                  <ul className="hone-credits__others">
                    {others.map(({ team: other, left }) => (
                      <li key={other.id}>
                        <button
                          type="button"
                          disabled={!on}
                          onClick={() => select?.(other.id)}
                        >
                          <Crest team={clubCrest(other)} size={32} decorative />
                          <b>{other.name}</b>
                          <em>{left !== undefined && `${left} left`}</em>
                          <ChevronRight aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {!beside && (
                <section className="hone-credits__pane" aria-label="History">
                  <Month scope={scope} statement={statement} heading="h2" />
                </section>
              )}
            </Fragment>
          )}
        </Page>
      </div>
      {prices.open && costs && (
        <Costs
          title="All costs"
          paint="snow"
          className="hone-credits__layer"
          onClose={prices.close}
        >
          <Prices {...costs} />
        </Costs>
      )}
      {history.open && statement && (
        <Sheet
          title="History"
          paint="snow"
          className="hone-credits__layer"
          onClose={history.close}
        >
          <Month scope={scope} statement={statement} heading="h3" />
        </Sheet>
      )}
    </>
  );
  if (beside) return body;
  return (
    <Place
      id="credits"
      title={plus ? "Credits" : `Credits, ${team.name}`}
      paint={paint}
      bare
    >
      {body}
    </Place>
  );
}
