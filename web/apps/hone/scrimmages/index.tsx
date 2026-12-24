import { ChevronLeft } from "lucide-react";
import { useRef, useState } from "react";
import {
  Button,
  Empty,
  Field,
  IconButton,
  ListRow,
  Options,
  RowList,
} from "../../../../packages/ui/src";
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
import { dateLabel } from "../../../team/format";
import { scrollerOf } from "../../scroller";
import { useHonePages } from "../pages";
import { type Origin, useOrigin } from "../return";
import { JerseyDispute } from "../review/jersey-dispute";
import type { PersonalGame, ReviewProps } from "../review/model";
import { Goals, SessionSummary, Shifts, scoring } from "./footage";
import {
  JerseyDetails,
  JerseyList,
  JerseySummary,
  JerseyZones,
  type Selection,
  SkaterHeading,
} from "./jerseys";
import { LinkJersey } from "./link";
import { ReviewMatch } from "./match";
import { type ResourceProps, Resources } from "./resources";
import styles from "./scrimmages.css?url";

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

const dateName = (session: Scrimmage) =>
  `${dateLabel(session.date, null)}, ${session.date.slice(0, 4)}`;

function Scores({
  sessions,
  current,
  busy,
  change,
}: {
  sessions: Scrimmage[];
  current: Scrimmage;
  busy: boolean;
  change: (date: string) => void;
}) {
  if (sessions.length < 2) return null;
  return (
    <section className="hsc-stack hsc-dates">
      <h2>Scores by date</h2>
      <RowList label="Scores by date" cells={{ last: true }}>
        {sessions.map((s) => (
          <ListRow
            key={s.date}
            item={s.date}
            name={dateName(s)}
            meta={`vs ${s.opponent}`}
            menu={<strong>{scoring(s).score}</strong>}
            open={
              <button
                type="button"
                aria-current={s === current ? "date" : undefined}
                disabled={busy}
                onClick={() => change(s.date)}
              />
            }
          />
        ))}
      </RowList>
    </section>
  );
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
  const [pending, ask] = useState<PersonalGame>();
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
  const goalHeading = useRef<HTMLHeadingElement>(null);
  const datePicker = useRef<HTMLSelectElement>(null);
  const numberPicker = useRef<HTMLSelectElement>(null);
  function choose({ session, skater }: Selection) {
    const picker = selected.date === session.date ? numberPicker : datePicker;
    select({
      date: session.date,
      number: String(skater.number),
      followMine: session.myNumber === skater.number,
      resource: selected.date === session.date ? selected.resource : undefined,
    });
    scrollerOf(root.current)?.scrollTo(0, 0);
    picker.current?.focus({ preventScroll: true });
  }

  const session = sessions.find((s) => s.date === selected.date);
  const heading = (
    <div className="hsc-heading">
      <PageBack onBack={onBack} disabled={busy}>
        <IconButton
          label="Back"
          variant="quiet"
          disabled={busy}
          onClick={onBack}
        >
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
      </PageBack>
      <h1>Scrimmages</h1>
    </div>
  );
  function content(session: Scrimmage) {
    const skaters = skaterChoices(session);
    const skater =
      session.date === selected.date
        ? jersey(
            session,
            selected.followMine
              ? String(session.myNumber ?? "")
              : selected.number,
          )
        : undefined;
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
    const changeDate = (date: string) =>
      select({
        date,
        number,
        followMine: selected.followMine,
        resource: date === selected.date ? selected.resource : undefined,
      });
    const playback = {
      busy,
      watch: (at: number, shift?: number) =>
        openResource(
          {
            game: session.date,
            detail: number,
            resource: selected.resource,
            followMine: selected.followMine,
          },
          {
            page: "scrimmages",
            game: session.date,
            detail: number,
            at,
            ...(skater && { playerView: true }),
            ...(shift !== undefined && {
              bookmark: { game: session.date, at, shift },
            }),
          },
        ),
    };
    const { score, goals } = scoring(session);
    // A matching number on another date can belong to a different skater.
    const matches = skater
      ? sessions.flatMap((s) => {
          const found = jersey(s, mine ? String(s.myNumber ?? "") : number);
          return found ? [{ session: s, skater: found }] : [];
        })
      : [];
    return (
      <>
        {pending && dispute && (
          <JerseyDispute
            pending={pending}
            current={review}
            onClose={() => ask(undefined)}
            send={dispute}
            onSuccess={() =>
              numberPicker.current?.focus({ preventScroll: true })
            }
          />
        )}
        <header className="hsc-toolbar">
          {heading}
          <div className="hsc-pickers">
            <Field label="Scrimmage date">
              <Options
                ref={datePicker}
                disabled={busy}
                options={sessions.map((s) => ({
                  id: s.date,
                  name: dateName(s),
                }))}
                value={session.date}
                onChange={(e) => changeDate(e.currentTarget.value)}
              />
            </Field>
            <Field label="Jersey">
              <Options
                ref={numberPicker}
                disabled={busy || !skaters.length}
                options={skaters.map((s) => ({
                  id: String(s.number),
                  name: `#${s.number}${session.myNumber === s.number ? " · you" : ""}`,
                }))}
                value={number}
                empty="Team"
                onChange={(e) =>
                  select({
                    ...selected,
                    number: e.currentTarget.value,
                    followMine:
                      session.myNumber !== undefined &&
                      String(session.myNumber) === e.currentTarget.value,
                  })
                }
              />
            </Field>
          </div>
        </header>
        <div className="hsc-workspace">
          <Scores
            sessions={sessions}
            current={session}
            busy={busy}
            change={changeDate}
          />
          <div className="hsc-report" data-jersey={skater ? number : undefined}>
            {!staff && history.reviewRoster && guild && (
              <ReviewMatch guild={guild} />
            )}
            <SessionSummary
              session={session}
              score={score}
              target={goalHeading}
              {...playback}
            >
              <Button
                disabled={busy}
                onClick={() =>
                  openResource(
                    {
                      game: session.date,
                      detail: number,
                      followMine: selected.followMine,
                      resource: selected.resource,
                    },
                    personal
                      ? { page: "review", game: id, player }
                      : { page: "team", game: id },
                  )
                }
              >
                {personal
                  ? staff
                    ? "Player review"
                    : "My review"
                  : "Team review"}
              </Button>
            </SessionSummary>
            {session.venue && (
              <EventRink
                key={`venue-${session.date}`}
                rink={session.venue}
                surface={session.rink}
              />
            )}
            {skater && (
              <div
                className="hsc-columns hsc-personal"
                key={JSON.stringify(["estimates", session.date, number])}
              >
                <JerseySummary
                  skater={skater}
                  color={mine ? session.myColor : undefined}
                  compare={
                    matches.length > 1 && (
                      <JerseyList
                        rows={matches}
                        personal={mine}
                        current={{ session, skater }}
                        choose={choose}
                        busy={busy}
                      />
                    )
                  }
                >
                  {staff && (
                    <LinkJersey
                      history={history}
                      date={session.date}
                      number={skater.number}
                      write={write}
                      busy={busy}
                    />
                  )}
                  {review && (
                    <Button
                      variant="quiet"
                      disabled={busy}
                      onClick={() => ask(review)}
                    >
                      Report a wrong jersey
                    </Button>
                  )}
                </JerseySummary>
                <Shifts skater={skater} {...playback} />
              </div>
            )}
            <Resources
              key={session.date}
              staff={staff}
              session={session}
              number={number}
              busy={busy}
              guide={guide}
              resource={selected.resource}
              onChoose={(id) => select({ ...selected, resource: id })}
              openResource={(from, to) =>
                openResource({ ...from, followMine: selected.followMine }, to)
              }
            />
            <div
              className="hsc-columns"
              key={JSON.stringify([session.date, number])}
            >
              <div className="hsc-column">
                {skater ? (
                  <>
                    <JerseyZones skater={skater} />
                    <JerseyDetails session={session} skater={skater} />
                  </>
                ) : skaters.length ? (
                  <section className="hsc-stack hsc-team">
                    <SkaterHeading session={session} />
                    <JerseyList
                      rows={skaters.map((skater) => ({ session, skater }))}
                      choose={choose}
                      busy={busy}
                    />
                  </section>
                ) : (
                  <Empty>No jersey reports.</Empty>
                )}
              </div>
              <div className="hsc-column">
                <Goals
                  goals={goals}
                  viewer={session.myNumber}
                  target={goalHeading}
                  {...playback}
                />
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="app-content hone-scrimmages" ref={root} tabIndex={-1}>
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-scrimmages" />
      )}
      {session ? (
        content(session)
      ) : (
        <>
          {heading}
          <Empty>
            {sessions.length ? "Scrimmage unavailable." : "No scrimmages yet."}
          </Empty>
          {sessions.length > 0 && (
            <Field label="Scrimmage date">
              <Options
                empty="Choose a scrimmage"
                value=""
                disabled={busy}
                options={sessions.map((s) => ({
                  id: s.date,
                  name: dateName(s),
                }))}
                onChange={(e) =>
                  select({
                    date: e.currentTarget.value,
                    number: "",
                    followMine: true,
                    resource: undefined,
                  })
                }
              />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
