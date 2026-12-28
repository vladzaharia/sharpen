import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  RadioGroup,
  toast,
  WasNow,
} from "../../../packages/ui/src";
import { CHANGE_DECIDED } from "../../../src/copy";
import { gameDateTime, monthOf } from "../../../src/core/game-clock";
import { Crest, emojiCrest } from "../../brand";
import { ApiError } from "../../client";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import { useScheduleWrite } from "../../team/schedule";
import { scopedSearch, useWorkspace } from "../../workspace";
import { SHARED } from "../page-actions";
import css from "./changes.css?url";
import {
  type Change,
  changeOf,
  decidedOf,
  type Held,
  type LeagueData,
  type LeagueTeam,
  leagueKey,
} from "./league-changes";
import { OfficePane, Refusal } from "./parts/office-pane";
import { type Told, tellsLine } from "./told";

type Decision = "apply" | "keep";
/** Who hears of it once the change is taken. Keeping ours tells nobody. */
const told = (tells: Told) => {
  const line = tellsLine(tells, true);
  return /^(Tells|Updates) /.test(line)
    ? `The change ${line.charAt(0).toLowerCase()}${line.slice(1)}`
    : line;
};
/** The same change with other values is another question. */
const keyOf = (row: Held) => `${row.id}-${row.seenAt}`;

/** Every change that waits for an answer: ours, the league's, and one button for each. */
export function ChangeList({
  data,
  onBeaten,
}: {
  data: LeagueData;
  /** Somebody else answered this change first. */
  onBeaten: (id: string) => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const client = useQueryClient();
  const write = useScheduleWrite(guild, data.csrf, "team-league");
  const list = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string>();
  const zone = data.timeZone;
  const open = data.held.find((row) => row.id === search.change);
  const asked = data.held.find((row) => keyOf(row) === asking);
  const sent = write.variables as
    | { id: string; decision: Decision }
    | undefined;
  const at = sent?.id;
  const error = write.error;
  // The change itself moved on: no answer to the old one is taken.
  const stale = error instanceof ApiError && error.status < 500 && !error.field;
  const show = (change?: string) =>
    void navigate({
      to: "/league",
      search: scopedSearch(search, guild, { part: "review", change }),
      replace: true,
      resetScroll: false,
    });

  // An answered change, or one from an old link, leaves the address.
  const gone = search.change !== undefined && !open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it is gone
  useEffect(() => {
    if (gone) show();
  }, [gone]);

  const decide = (row: Held, decision: Decision, target?: string) =>
    write.mutate(
      {
        action: "league-decide",
        id: row.id,
        decision,
        target,
        seenAt: row.seenAt ?? undefined,
      },
      {
        onSuccess: () => {
          toast(decision === "keep" ? "Kept." : "Saved.");
          setAsking(undefined);
          if (open) show();
          list.current?.focus({ preventScroll: true });
        },
        onError: (error) => {
          if (error.message !== CHANGE_DECIDED) return;
          onBeaten(row.id);
          setAsking(undefined);
          write.reset();
          if (open) show();
          list.current?.focus({ preventScroll: true });
          void client.invalidateQueries({ queryKey: leagueKey(guild) });
        },
      },
    );
  const press = (row: Held, words: Change, decision: Decision) => {
    if (decision === "apply" && words.asks) {
      write.reset();
      setAsking(keyOf(row));
    } else decide(row, decision);
  };
  const refusal = (row: Held) =>
    error &&
    at === row.id && (
      <>
        {error.message}
        {stale && (
          <Button
            onClick={() =>
              void client
                .invalidateQueries({ queryKey: leagueKey(guild) })
                .then(() => write.reset())
            }
          >
            Refresh change
          </Button>
        )}
      </>
    );
  const locked = (row: Held) => write.isPending || (stale && at === row.id);
  const busy = (row: Held, decision: Decision) =>
    (write.isPending && at === row.id && sent?.decision === decision) ||
    undefined;

  // The last row answered leaves nothing to focus but what stands in its place.
  const emptied = useRef<HTMLDivElement>(null);
  const had = useRef(false);
  const none = !data.held.length;
  useEffect(() => {
    if (none && had.current) emptied.current?.focus();
    had.current = !none;
  }, [none]);
  if (!data.held.length)
    return (
      <div ref={emptied} tabIndex={-1}>
        <Empty>Nothing to decide</Empty>
      </div>
    );
  const questions = asked && changeOf(asked, zone);
  return (
    <>
      <Styles href={css} />
      <div className="office-changes" ref={list} tabIndex={-1}>
        <ul aria-label="Changes to decide">
          {data.held.map((row) => {
            const words = changeOf(row, zone);
            const team = data.teams.find((one) => one.name === row.team);
            const day =
              row.startsAt === null ? null : gameDateTime(row.startsAt, zone);
            const wrong = asking || open ? null : refusal(row);
            return (
              <li key={row.id} data-open={open === row || undefined}>
                <time dateTime={day?.toPlainDate().toString()}>
                  {day && (
                    <>
                      <b>{day.day}</b>
                      <small>{monthOf(day)}</small>
                    </>
                  )}
                </time>
                <Crest
                  team={emojiCrest(team ?? { name: row.team ?? words.name })}
                  size={30}
                  decorative
                />
                <div className="office-changes__what">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => {
                      write.reset();
                      show(row.id);
                    }}
                  >
                    {words.title}
                  </button>
                  <small>
                    {words.now && <WasNow was={words.was} now={words.now} />}
                    {words.rest && <span>{words.rest}</span>}
                  </small>
                  {row.tells && (
                    <small className="office-changes__tells">
                      {told(row.tells)}
                    </small>
                  )}
                </div>
                <div className="office-changes__do">
                  {words.merge ? (
                    <Button
                      aria-label={`Decide, ${words.title}`}
                      onClick={() => {
                        write.reset();
                        show(row.id);
                      }}
                    >
                      Decide
                    </Button>
                  ) : (
                    (["keep", "apply"] as const).map((decision) => (
                      <Button
                        key={decision}
                        variant={
                          decision === "apply" && words.asks
                            ? "danger"
                            : undefined
                        }
                        aria-label={`${words[decision]}, ${words.title}`}
                        aria-busy={busy(row, decision)}
                        disabled={locked(row)}
                        onClick={() => press(row, words, decision)}
                      >
                        {words[decision]}
                      </Button>
                    ))
                  )}
                </div>
                {wrong && <Refusal error={write.error}>{wrong}</Refusal>}
              </li>
            );
          })}
        </ul>
        {(data.heldTotal ?? 0) > data.held.length && (
          <p className="office-changes__more">
            {data.held.length} of {data.heldTotal?.toLocaleString("en-US")}
          </p>
        )}
      </div>
      {open && !asked && (
        <ChangePane
          key={keyOf(open)}
          row={open}
          team={data.teams.find((one) => one.name === open.team)}
          zone={zone}
          error={write.error}
          refusal={refusal(open)}
          locked={locked(open)}
          busy={(decision) => busy(open, decision)}
          press={(decision, target) =>
            target
              ? decide(open, decision, target)
              : press(open, changeOf(open, zone), decision)
          }
          onClose={() => show()}
        />
      )}
      {asked && questions?.asks && (
        <ConfirmDialog
          title={questions.asks.title}
          confirm={questions.apply}
          cancel={asked.kind === "roster_removed" ? "Cancel" : "Keep game"}
          tone="danger"
          busy={write.isPending}
          disabled={locked(asked)}
          error={at === asked.id ? error : null}
          onConfirm={() => decide(asked, "apply")}
          onClose={() => {
            setAsking(undefined);
            if (stale)
              void client
                .invalidateQueries({ queryKey: leagueKey(guild) })
                .then(() => write.reset());
          }}
        >
          {questions.asks.line}
          {asked.tells && <p className="office-tells">{told(asked.tells)}</p>}
        </ConfirmDialog>
      )}
    </>
  );
}

/** The latest answers: what was chosen, by whom and when. */
export function DecidedList({
  data,
  beaten,
}: {
  data: LeagueData;
  /** The line to mark: the answer that was there first. */
  beaten?: string;
}) {
  if (!data.decided.length) return null;
  const now = Date.now() / 1000;
  return (
    <section
      className="office-changes__decided"
      aria-labelledby="office-decided"
    >
      <Styles href={css} />
      <h2 id="office-decided">Decided</h2>
      <ul>
        {data.decided.map((row) => {
          const words = decidedOf(row, data.timeZone);
          const team = data.teams.find((one) => one.name === row.team);
          return (
            <li key={row.id} data-this={row.id === beaten || undefined}>
              <Crest
                team={emojiCrest(team ?? { name: row.team ?? words.title })}
                size={30}
                decorative
              />
              <div>
                <b>{words.title}</b>
                <small>{words.outcome}</small>
              </div>
              <time dateTime={new Date(row.at * 1000).toISOString()}>
                {row.by}, {stamp(row.at, now, data.timeZone)}
              </time>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ChangePane({
  row,
  team,
  zone,
  refusal,
  error,
  locked,
  busy,
  press,
  onClose,
}: {
  row: Held;
  team?: LeagueTeam;
  zone: string;
  refusal: ReactNode;
  error: Error | null;
  locked: boolean;
  busy: (decision: Decision) => true | undefined;
  press: (decision: Decision, target?: string) => void;
  onClose: () => void;
}) {
  const words = changeOf(row, zone);
  const several = row.candidates.length > 1;
  const [target, setTarget] = useState(
    several ? "" : (row.candidates[0]?.id ?? ""),
  );
  return (
    <OfficePane
      {...SHARED}
      title={words.name}
      fact={words.merge || row.startsAt === null ? undefined : words.gameTime}
      onClose={onClose}
      busy={locked && !refusal}
      unsaved={false}
      footer={
        <>
          {row.tells && <p className="office-tells">{told(row.tells)}</p>}
          <Button
            aria-busy={busy("keep")}
            disabled={locked}
            onClick={() => press("keep")}
          >
            {several ? "Keep all" : words.keep}
          </Button>
          <Button
            variant={words.asks ? "danger" : "primary"}
            aria-busy={busy("apply")}
            disabled={locked || (words.merge && !target)}
            onClick={() => press("apply", words.merge ? target : undefined)}
          >
            {words.apply}
          </Button>
        </>
      }
    >
      <div className="office-changes__pane">
        {/* Above the two times: at the foot it would lie on them. */}
        {refusal && <Refusal error={error}>{refusal}</Refusal>}
        <p className="office-changes__team">
          {team && <Crest team={emojiCrest(team)} size={36} decorative />}
          <span>
            <b>{words.title}</b>
            {row.team && row.team !== words.rest && <small>{row.team}</small>}
          </span>
        </p>
        {words.now && (
          <dl className="office-changes__two">
            <div>
              <dt>Ours</dt>
              <dd>
                <s>{words.was}</s>
              </dd>
            </div>
            <div data-league="">
              <dt>{words.source}</dt>
              <dd>{words.now}</dd>
            </div>
          </dl>
        )}
        {words.merge && (
          <dl className="office-changes__two" data-dates="">
            <div data-league="">
              <dt>League</dt>
              <dd>{words.gameTime}</dd>
            </div>
            {!several && row.candidates[0] && (
              <div>
                <dt>Ours</dt>
                <dd>
                  {stamp(row.candidates[0].startsAt, Date.now() / 1000, zone)}
                </dd>
              </div>
            )}
          </dl>
        )}
        {several && (
          <RadioGroup
            label="Which of ours is it?"
            value={target}
            onValueChange={setTarget}
            options={row.candidates.map((one) => ({
              value: one.id,
              label: `${one.opponent}, ${stamp(one.startsAt, Date.now() / 1000, zone)}`,
            }))}
          />
        )}
      </div>
    </OfficePane>
  );
}
