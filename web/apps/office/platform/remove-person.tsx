import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  Field,
  ListRow,
  Pending,
  Progress,
  RowList,
} from "../../../../packages/ui/src";
import {
  dayLabel,
  gameDateTime,
  weekdayOf,
} from "../../../../src/core/game-clock";
import type {
  Found,
  Looked,
  Removal,
  Remove,
  Removed,
  Removing,
} from "../../../../src/person-removal/api";
import type { Look } from "../../../../src/person-removal/look";
import type { Kind } from "../../../../src/person-removal/places";
import type { Text } from "../../../../src/person-removal/proof";
import { plainName } from "../../../../src/team/coaching/plain-name";
import { ApiError, get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Facts, once, PersonFind, PersonHead } from "./parts";

const KINDS: Record<Kind, string> = {
  answers: "Answers and attendance",
  lineups: "Lineups and duties",
  suspensions: "Suspensions and penalties",
  sharpening: "Sharpening",
  film: "Film",
  messages: "Messages waiting",
  settings: "Settings and phone",
  other: "Other",
};
/** What somebody wrote, by where it is kept. */
const WRITTEN: Record<string, string> = {
  availability: "Availability note",
  clip_sends: "Clip message",
  discipline_events: "Discipline note",
  film_notes: "Film note",
  game_announcements: "Announcement",
  game_room_reports: "Room report",
  games: "Game note",
  league_approvals: "Approval note",
  pending_completions: "Sharpening note",
  pending_notes: "Sharpening note",
  requests: "Sharpening request",
  reservations: "Sharpening note",
  rule_entries: "Rule",
  rule_entry_overrides: "Rule",
  rule_sets: "Rulebook",
  session_series: "Session description",
  sessions: "Session description",
  skate_labels: "Skate label",
  suspension_games: "Suspension note",
  suspensions: "Suspension note",
  team_events: "Event",
  team_questions: "Question answer",
  teams: "Team name",
  walkins: "Sharpening note",
};
/** The steps outside the server, in the order they run. */
const STEPS: readonly Removal["step"][] = [
  "asks",
  "pools",
  "directory",
  "record",
  "proof",
  "done",
];
const EVERY = 5_000;

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;
/** Some columns keep milliseconds. */
const seconds = (at: number) => (at > 1e11 ? at / 1000 : at);
const goes = (person: Look) => (
  <Facts items={person.counts.map(({ kind, count }) => [KINDS[kind], count])} />
);

function Badges({ person }: { person: Look }) {
  const badges = [
    person.captain && "Captain",
    person.alternate && "Alternate",
    person.goalieAt !== null &&
      `Goalie on ${weekdayOf(gameDateTime(seconds(person.goalieAt)), true)}`,
    person.openSharpening && "Open sharpening",
    person.administrator && "Administrator",
  ].filter((badge): badge is string => !!badge);
  return badges.length ? (
    <div className="platform-actions">
      {badges.map((badge) => (
        <Badge key={badge}>{badge}</Badge>
      ))}
    </div>
  ) : null;
}

const Stays = ({ title, items }: { title: string; items: string[] }) => (
  <div className="platform-section">
    <h4>{title}</h4>
    <p>{items.join(" · ")}</p>
  </div>
);

/** What was removed. The steps outside are read until they are done, and only while this is open. */
function Receipt({
  path,
  first,
  texts,
}: {
  path: string;
  first: Removal;
  texts: Text[];
}) {
  const { data } = useQuery({
    ...once,
    queryKey: ["remove-person", path, "removal", first.id],
    queryFn: ({ signal }) =>
      get<Pick<Removing, "removal">>(
        `${path}?removal=${encodeURIComponent(first.id)}`,
        { signal },
      ),
    initialData: { removal: first },
    refetchInterval: (query) =>
      query.state.data?.removal.step === "done" ? false : EVERY,
  });
  const { records, left, kinds, step } = data.removal;
  return (
    <>
      <output className="platform-section">
        <div className="office-remove__state">
          {step === "done" ? (
            <strong>Removed</strong>
          ) : (
            <Progress
              label="Finishing"
              value={STEPS.indexOf(step)}
              max={STEPS.length - 1}
            />
          )}
        </div>
        <span>
          {plural(records, "record")} · {left} left
          {kinds.length > 0 &&
            `: ${kinds.map((kind) => KINDS[kind]).join(", ")}`}
        </span>
        <span>Sharpen doesn’t tell the team.</span>
      </output>
      {texts.length > 0 && (
        <div className="platform-section">
          <h4>Their name is still in</h4>
          <RowList label="Their name is still in">
            {texts.map(({ table, column, row, team, at }) => {
              const key = `${table} ${column} ${JSON.stringify(row)}`;
              return (
                <ListRow
                  key={key}
                  item={key}
                  className="list-row--wrap"
                  name={WRITTEN[table] ?? "Other"}
                  meta={[
                    team,
                    at !== null && dayLabel(seconds(at), Date.now() / 1000),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              );
            })}
          </RowList>
        </div>
      )}
    </>
  );
}

/** One person of a server, found, shown with what goes and what stays, and removed after two questions. */
export function RemovePerson({
  guild,
  server,
  close,
}: {
  guild: string;
  /** The server's name, for the first question. */
  server: string;
  close: () => void;
}) {
  const path = `/api/platform/servers/${guild}/remove-person`;
  const client = useQueryClient();
  const [word, setWord] = useState("");
  const [term, setTerm] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [question, setQuestion] = useState<1 | 2 | null>(null);
  const [typed, setTyped] = useState("");
  const [league, setLeague] = useState(false);
  const [film, setFilm] = useState(false);
  const found = useQuery({
    ...once,
    queryKey: ["remove-person", path, "find", term],
    queryFn: ({ signal }) =>
      get<Found>(`${path}?find=${encodeURIComponent(term ?? "")}`, { signal }),
    enabled: term !== null,
  });
  const look = useQuery({
    ...once,
    queryKey: ["remove-person", path, "person", chosen],
    queryFn: ({ signal }) =>
      get<Looked>(`${path}?person=${encodeURIComponent(chosen ?? "")}`, {
        signal,
      }),
    enabled: chosen !== null,
  });
  const write = useMutation({
    gcTime: 0,
    mutationFn: ({ csrf, body }: { csrf: string; body: Remove }) =>
      post<Removed>(path, "", csrf, body),
    onSuccess: () => {
      setQuestion(null);
      void client.invalidateQueries({ queryKey: ["platform", "audit"] });
    },
    onError: async (error) => {
      if (accessRefused(error)) {
        close();
        await client.resetQueries({ queryKey: ["platform", "server", guild] });
      } else if (error instanceof ApiError && error.code === "stale")
        await look.refetch();
    },
  });
  const person = chosen === null ? undefined : look.data?.person;
  const refusal = look.data?.refusal ?? null;
  const unready = !!refusal || look.isFetching || (!!person?.film && !film);
  const matches = !!person && plainName(typed) === plainName(person.name);
  const choose = (id: string | null) => {
    // Whoever was found before the removal is no longer there to be found.
    if (write.isSuccess) {
      setWord("");
      setTerm(null);
    }
    write.reset();
    setLeague(false);
    setFilm(false);
    setChosen(id);
  };
  return (
    <>
      <Task
        links
        title="Remove a person"
        onClose={close}
        busy={write.isPending}
        unsaved={false}
        back={
          chosen === null
            ? undefined
            : { to: "Search", onClick: () => choose(null) }
        }
        footer={
          person && !write.isSuccess ? (
            <div className="office-platform office-remove__foot">
              {refusal && <p>{refusal}</p>}
              <Button
                variant="danger"
                disabled={write.isPending || unready}
                onClick={() => {
                  write.reset();
                  setTyped("");
                  setQuestion(1);
                }}
              >
                Remove
              </Button>
            </div>
          ) : undefined
        }
      >
        {chosen === null ? (
          <PersonFind
            word={word}
            setWord={setWord}
            term={term}
            setTerm={setTerm}
            found={found}
            choose={choose}
          />
        ) : (
          <PrivateRead query={look} what="the person">
            {({ person }) => (
              <div className="office-platform platform-pane office-remove">
                <PersonHead person={person} />
                {write.data ? (
                  <Receipt
                    path={path}
                    first={write.data.removal}
                    texts={write.data.texts}
                  />
                ) : (
                  <>
                    <Badges person={person} />
                    {person.counts.length > 0 && (
                      <div className="platform-section">
                        <h4>Goes</h4>
                        {goes(person)}
                      </div>
                    )}
                    <Stays
                      title="Stays without them"
                      items={["Team totals", "Ring counts", "Team film"]}
                    />
                    <Stays
                      title="Stays"
                      items={[
                        "League lists",
                        "Discord messages",
                        "Their account",
                      ]}
                    />
                    {(person.league || person.film) && (
                      <div className="platform-section">
                        {person.league && (
                          <Checkbox
                            label="Also leave out their league record"
                            checked={league}
                            onCheckedChange={setLeague}
                          />
                        )}
                        {person.film && (
                          <Checkbox
                            label="Their saved league film is cleared"
                            checked={film}
                            onCheckedChange={setFilm}
                          />
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </PrivateRead>
        )}
      </Task>
      {question === 1 && person && (
        <ConfirmDialog
          key="what"
          title={`Remove ${person.name} from ${server}?`}
          confirm="Continue"
          disabled={unready}
          onConfirm={() => setQuestion(2)}
          onClose={() => setQuestion(null)}
        >
          <div className="office-platform platform-section">
            <h3>Goes</h3>
            {goes(person)}
          </div>
        </ConfirmDialog>
      )}
      {question === 2 && person && (
        <ConfirmDialog
          key="sure"
          title="This can’t be undone"
          confirm="Remove for good"
          tone="danger"
          busy={write.isPending}
          disabled={!matches || unready}
          error={write.error}
          onConfirm={() => {
            if (matches && look.data)
              write.mutate({
                csrf: look.data.csrf,
                body: {
                  personId: person.id,
                  name: typed,
                  counts: person.counts,
                  league,
                  film,
                },
              });
          }}
          onClose={() => setQuestion(null)}
        >
          <Field label="Their name">
            <input
              value={typed}
              autoComplete="off"
              spellCheck={false}
              disabled={write.isPending}
              onChange={(event) => setTyped(event.target.value)}
            />
          </Field>
          {write.isPending && <Pending />}
        </ConfirmDialog>
      )}
    </>
  );
}
