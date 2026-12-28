import { CalendarDays, ChevronDown } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Block, Button, Poster } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { media } from "../../../../packages/ui/src/tokens";
import { MANAGE_FILM, REVIEWS, TRAINING_TITLES } from "../../../../src/copy";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { keyOf } from "../../../../src/team/coaching/report-key";
import { scrimmageResources } from "../../../../src/team/coaching/scrimmage-resources";
import type {
  Scrimmage,
  ScrimmageChange,
  ScrimmageHistory,
} from "../../../../src/team/coaching/scrimmage-types";
import {
  scrimmageKey,
  skaterChoices,
} from "../../../../src/team/coaching/scrimmage-types";
import type { Recap } from "../../../../src/team/coaching/view";
import { EventRink } from "../../../rinks/event";
import { PageBack } from "../../../shell/back";
import { useTop } from "../../../shell/stage";
import { useMedia } from "../../../shell/standing";
import { Styles } from "../../../shell/styles";
import { clubDay } from "../club-zone";
import { Bare } from "../empty/art";

import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import { useHonePages } from "../pages";
import { broken } from "../replay/answer";
import { type Origin, useOrigin } from "../return";
import { Band } from "../review/band";
import { JerseyDispute } from "../review/jersey-dispute";
import type { PersonalGame, ReviewProps } from "../review/model";
import { ByDate, Dates } from "./dates";
import { Evening } from "./evening";
import { LinkJersey } from "./link";
import { ReviewMatch } from "./match";
import { Numbers } from "./numbers";
import { Person } from "./person";
import { type ResourceProps, Resources, resourceCount } from "./resources";
import { scoring } from "./score";
import styles from "./scrim.css?url";
import { Team } from "./team";

type Props = Pick<ResourceProps, "guide" | "resource"> & {
  openResource: NonNullable<ResourceProps["openResource"]>;
  initialFollow?: boolean;
  versions?: Record<string, string>;
  dispute?: ReviewProps["dispute"];
  history: ScrimmageHistory;
  reviews?: Recap[];
  guild?: string;
  origin?: Origin;
  initialDate?: string;
  initialNumber?: string;
  lesson?: string;
  staff: boolean;
  busy: boolean;
  write: (body: ScrimmageChange) => Promise<boolean>;
  onBack: () => void;
};

function jersey(session: Scrimmage, number: string) {
  return session.skaters.find((s) => String(s.number) === number);
}

export function Scrimmages(props: Props) {
  return (
    <Workspace
      key={JSON.stringify([
        props.staff,
        props.initialDate,
        props.initialNumber,
        props.initialFollow,
        props.lesson,
      ])}
      {...props}
    />
  );
}

function Workspace({
  history,
  reviews,
  guild,
  origin,
  guide,
  resource,
  openResource,
  staff,
  busy,
  write,
  initialFollow,
  versions,
  dispute,
  initialDate,
  initialNumber,
  lesson,
  onBack,
}: Props) {
  const { sessions } = history;
  const pages = useHonePages();
  const [initial] = useState(() => {
    const session = initialDate
      ? sessions.find((s) => s.date === initialDate)
      : initialNumber
        ? sessions.find((s) => jersey(s, initialNumber))
        : sessions[0];
    return {
      date: initialDate ?? session?.date ?? sessions[0]?.date,
      number: initialNumber ?? "",
      followMine:
        initialFollow ??
        (initialNumber === undefined ||
          (session?.myNumber !== undefined &&
            String(session.myNumber) === initialNumber)),
      resource:
        session && lesson
          ? scrimmageResources(session, guide).find(
              (r) => keyOf(r.card.id) === lesson,
            )?.card.id
          : resource,
    };
  });
  const saved = pages?.current?.scrimmage;
  const selected = saved
    ? {
        date: saved.game,
        number: saved.detail,
        followMine: saved.followMine,
        resource: saved.resource,
      }
    : initial;
  function select(next: typeof selected) {
    const snapshot = (state: typeof selected) => ({
      game: state.date ?? "",
      detail: state.followMine
        ? String(sessions.find((s) => s.date === state.date)?.myNumber ?? "")
        : state.number,
      followMine: state.followMine,
      resource: state.resource,
    });
    const target = snapshot(next);
    pages?.open(
      { page: "scrimmages", ...target },
      { scrimmage: target },
      { scrimmage: snapshot(selected) },
      "tab",
    );
  }
  const root = useOrigin(origin);
  const session = sessions.find((s) => s.date === selected.date);
  // On a wide screen the band ends before the bar does, and its right end lies on the ground.
  const three = useMedia(media.three);
  useTop(session ? (three ? "black" : "plus") : "steel");
  const [open, setOpen] = useState<"dates" | "compare" | PersonalGame>();
  const close = () => setOpen(undefined);
  // The row that was pressed is gone with its list: go on from the sweater.
  const pressed = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new jersey
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const row = root.current?.querySelector<HTMLElement>(
      ".hone-scrim__numbers [aria-pressed=true]",
    );
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected.date, selected.number, selected.followMine]);

  const back = <PageBack onBack={onBack} disabled={busy} />;
  const dates = open === "dates" && (
    <Dates
      sessions={sessions}
      current={session?.date}
      busy={busy}
      onClose={close}
      choose={(date) => {
        close();
        if (date !== session?.date)
          select({
            date,
            number: session ? selected.number : "",
            followMine: session ? selected.followMine : true,
            resource: undefined,
          });
      }}
    />
  );
  if (!session)
    return (
      <div className="hone-frame" ref={root} tabIndex={-1}>
        {back}
        <Band
          head={{ id: "hone.scrimmages", title: "Scrimmages" }}
          paint="plus"
        >
          <Bare of="scrimmages" />
          <Poster
            lines={broken(
              sessions.length
                ? "Scrimmage unavailable"
                : "No scrimmage on film yet",
            )}
            cap={0.16}
          />
          <Button
            variant="primary"
            size="big"
            className="hone-frame__act"
            disabled={busy}
            onClick={() =>
              sessions.length
                ? setOpen("dates")
                : pages?.open(
                    staff ? { page: "video" } : { page: "onice" },
                    {},
                    {},
                  )
            }
          >
            {sessions.length ? (
              <>
                <CalendarDays aria-hidden /> Other dates
              </>
            ) : staff ? (
              MANAGE_FILM
            ) : (
              TRAINING_TITLES.onice
            )}
          </Button>
        </Band>
        {dates}
      </div>
    );

  const skaters = skaterChoices(session);
  const skater = jersey(
    session,
    selected.followMine ? String(session.myNumber ?? "") : selected.number,
  );
  const number = String(skater?.number ?? "");
  const mine = skater !== undefined && session.myNumber === skater.number;
  const id = scrimmageKey(session.date);
  const player = staff
    ? session.links?.find(
        (link) => !link.withheld && link.number === skater?.number,
      )?.personId
    : undefined;
  const personal =
    (staff ? !!player : mine) &&
    reviews?.some(
      (r) =>
        r.gameId === id &&
        r.startsAt === session.startsAt &&
        r.role === "skater" &&
        r.number === skater?.number &&
        (!staff || r.personId === player),
    );
  const version = versions?.[id];
  const review =
    mine && !staff && version && dispute
      ? {
          id,
          version,
          at: session.startsAt,
          title: printLabel(printKey(skater.number, session.myColor)),
        }
      : undefined;
  // A matching number on another date can belong to a different skater.
  const matches = skater
    ? sessions.flatMap((s) => {
        const found = jersey(s, mine ? String(s.myNumber ?? "") : number);
        return found ? [{ session: s, skater: found }] : [];
      })
    : [];
  const from = {
    game: session.date,
    detail: number,
    followMine: selected.followMine,
    resource: selected.resource,
  };
  const watch = (at: number, shift?: number) =>
    openResource(from, {
      page: "scrimmages",
      game: session.date,
      detail: number,
      at,
      ...(skater && { playerView: true }),
      ...(shift !== undefined && {
        bookmark: { game: session.date, at, shift },
      }),
    });
  const choose = (next?: number, date = session.date) => {
    pressed.current = true;
    select({
      date,
      number: next === undefined ? "" : String(next),
      followMine:
        next !== undefined &&
        sessions.find((s) => s.date === date)?.myNumber === next,
      resource: date === session.date ? selected.resource : undefined,
    });
  };
  // Only those who link jerseys are told whose they are.
  const nameOf = (jersey: number) => {
    const link =
      staff && session.links?.find((l) => !l.withheld && l.number === jersey);
    return link
      ? history.roster?.find((p) => p.id === link.personId)?.name
      : undefined;
  };
  // Whoever finds themselves under another jersey can say so from there.
  const match = !staff && history.reviewRoster && guild && (
    <ReviewMatch guild={guild} />
  );
  const { score } = scoring(session);
  const count = resourceCount(session, guide);
  const sign = (
    <span {...paintProps("black")} className="hone-scrim__sign">
      <PlusMark label="Hone+" />
    </span>
  );
  return (
    <div className="hone-scrim" ref={root} tabIndex={-1}>
      <Styles href={styles} />
      {back}
      <div className="hone-scrim__board">
        <Block
          id="scrimmage"
          paint="plus"
          shut={{ sign, name: clubDay(session.startsAt) }}
          opened={{
            sign,
            name: (
              <button
                type="button"
                className="hone-scrim__date"
                aria-label={`Scrimmage, ${clubDay(session.startsAt)}`}
                aria-haspopup="dialog"
                disabled={busy || sessions.length < 2}
                onClick={() => setOpen("dates")}
              >
                {clubDay(session.startsAt)}
                {sessions.length > 1 && <ChevronDown aria-hidden />}
              </button>
            ),
            fact: (
              <span className="hone-scrim__score">
                {score}
                <small>vs {session.opponent}</small>
              </span>
            ),
          }}
        >
          <Evening
            key={session.date}
            session={session}
            skater={skater}
            who={
              skater &&
              (mine ? "You" : (nameOf(skater.number) ?? `#${skater.number}`))
            }
            busy={busy}
            choose={choose}
            watch={watch}
            lesson={!!selected.resource}
            review={
              <Button
                size="big"
                disabled={busy}
                onClick={() =>
                  openResource(
                    from,
                    personal
                      ? { page: "review", game: id, player }
                      : { page: "team", game: id },
                  )
                }
              >
                {REVIEWS}
              </Button>
            }
            numbers={
              <Numbers
                skaters={skaters}
                value={skater?.number}
                viewer={session.myNumber}
                nameOf={nameOf}
                busy={busy}
                onChange={(next) => choose(next)}
              />
            }
            film={
              count ? (
                <Resources
                  staff={staff}
                  session={session}
                  number={number}
                  busy={busy}
                  guide={guide}
                  resource={selected.resource}
                  onChoose={(resource) => select({ ...selected, resource })}
                  openResource={(to, visit) =>
                    openResource(
                      { ...to, followMine: selected.followMine },
                      visit,
                    )
                  }
                />
              ) : undefined
            }
            place={
              session.venue && (
                <EventRink rink={session.venue} surface={session.rink} />
              )
            }
          >
            {skater ? (
              <Person
                key={skater.number}
                session={session}
                skater={skater}
                name={nameOf(skater.number)}
                choose={choose}
                busy={busy}
                link={
                  staff && (
                    <LinkJersey
                      history={history}
                      date={session.date}
                      number={skater.number}
                      write={write}
                      busy={busy}
                    />
                  )
                }
              >
                {matches.length > 1 && (
                  <Button
                    size="big"
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => setOpen("compare")}
                  >
                    <CalendarDays aria-hidden /> Compare dates
                  </Button>
                )}
                {review && (
                  <Button
                    variant="quiet"
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => setOpen(review)}
                  >
                    Report a wrong jersey
                  </Button>
                )}
                {!mine && match}
              </Person>
            ) : (
              <Team
                session={session}
                nameOf={nameOf}
                staff={staff}
                choose={choose}
                busy={busy}
              >
                {match}
              </Team>
            )}
          </Evening>
        </Block>
      </div>
      {dates}
      {open === "compare" && skater && (
        <ByDate
          rows={matches}
          number={skater.number}
          mine={mine}
          current={session.date}
          busy={busy}
          onClose={close}
          choose={(date, next) => {
            close();
            if (date !== session.date) choose(next, date);
          }}
        />
      )}
      {typeof open === "object" && dispute && (
        <JerseyDispute
          pending={open}
          current={review}
          onClose={close}
          send={dispute}
          onSuccess={() =>
            root.current
              ?.querySelector<HTMLElement>(
                ".hone-scrim__numbers [aria-pressed=true]",
              )
              ?.focus({ preventScroll: true })
          }
        />
      )}
    </div>
  );
}
