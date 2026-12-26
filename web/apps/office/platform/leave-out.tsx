import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  Field,
  ListRow,
  Pending,
  RowList,
} from "../../../../packages/ui/src";
import type {
  FoundPerson,
  LeftCount,
  LeftKind,
  PersonLook,
} from "../../../../src/team/coaching/leave-out";
import { plainName } from "../../../../src/team/coaching/plain-name";
import { ApiError, get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Facts } from "./parts";

const KINDS: Record<LeftKind, string> = {
  lineups: "Lineup ratings",
  clips: "Film clips",
  sent: "Clips sent",
  links: "Film links",
  practice: "Practice plans",
  history: "Film history",
};
const listed = new Intl.ListFormat("en-US");
const meta = (person: FoundPerson) =>
  [
    person.number && `#${person.number}`,
    listed.format(person.teams),
    !person.account && "No account",
  ]
    .filter(Boolean)
    .join(" · ");
const counts = (left: LeftCount[]) => (
  <Facts items={left.map(({ kind, count }) => [KINDS[kind], count])} />
);
/** Every read is asked for by the operator, so nothing is read again on its own. */
const once = {
  gcTime: 0,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

/** One person of a server, found, checked and left out of game film and lineups. */
export function LeaveOut({
  guild,
  close,
}: {
  guild: string;
  close: () => void;
}) {
  const path = `/api/platform/servers/${guild}/forget`;
  const client = useQueryClient();
  const [word, setWord] = useState("");
  const [term, setTerm] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [typed, setTyped] = useState("");
  const found = useQuery({
    ...once,
    queryKey: ["leave-out", guild, "find", term],
    queryFn: ({ signal }) =>
      get<{ people: FoundPerson[] }>(
        `${path}?find=${encodeURIComponent(term ?? "")}`,
        { signal },
      ),
    enabled: term !== null,
  });
  const lookKey = ["leave-out", guild, "person", chosen];
  const look = useQuery({
    ...once,
    queryKey: lookKey,
    queryFn: ({ signal }) =>
      get<{ csrf: string; person: PersonLook }>(
        `${path}?person=${encodeURIComponent(chosen ?? "")}`,
        { signal },
      ),
    enabled: chosen !== null,
  });
  const write = useMutation({
    gcTime: 0,
    mutationFn: ({ csrf, person }: { csrf: string; person: PersonLook }) =>
      post<{ person: PersonLook }>(path, "", csrf, {
        personId: person.id,
        name: typed,
        counts: person.counts,
      }),
    onSuccess: ({ person }) => {
      setAsked(false);
      client.setQueryData(lookKey, { csrf: look.data?.csrf ?? "", person });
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
  const matches = !!person && plainName(typed) === plainName(person.name);
  const choose = (id: string | null) => {
    write.reset();
    setTyped("");
    setChosen(id);
  };
  return (
    <>
      <Task
        links
        title="Leave a person out"
        onClose={close}
        busy={write.isPending}
        unsaved={false}
        back={
          chosen === null
            ? undefined
            : { to: "Search", onClick: () => choose(null) }
        }
        footer={
          person && (!person.out || person.counts.length > 0) ? (
            <Button
              variant="danger"
              disabled={write.isPending || look.isFetching}
              onClick={() => {
                write.reset();
                setTyped("");
                setAsked(true);
              }}
            >
              Leave out
            </Button>
          ) : undefined
        }
      >
        {chosen === null ? (
          <div className="office-platform platform-pane">
            <form
              className="platform-hold"
              onSubmit={(event) => {
                event.preventDefault();
                const next = word.trim();
                if (next.length < 2) return;
                if (next === term) void found.refetch();
                else setTerm(next);
              }}
            >
              <Field label="Discord ID or name">
                <input
                  value={word}
                  maxLength={100}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setWord(event.target.value)}
                />
              </Field>
              <Button
                type="submit"
                disabled={word.trim().length < 2 || found.isFetching}
              >
                Find
              </Button>
            </form>
            {term !== null && (
              <PrivateRead query={found} what="people">
                {({ people }) =>
                  people.length ? (
                    <RowList label="People found" cells={{ last: true }}>
                      {people.map((one) => (
                        <ListRow
                          key={one.id}
                          item={one.id}
                          className="list-row--wrap"
                          name={<bdi>{one.name}</bdi>}
                          meta={meta(one)}
                          open={
                            <button
                              type="button"
                              aria-label={`${one.name} · ${meta(one)}`}
                              onClick={() => choose(one.id)}
                            >
                              {null}
                            </button>
                          }
                        />
                      ))}
                    </RowList>
                  ) : (
                    <Empty>Nobody found</Empty>
                  )
                }
              </PrivateRead>
            )}
          </div>
        ) : (
          <PrivateRead query={look} what="the person">
            {({ person }) => (
              <div className="office-platform platform-pane">
                <div>
                  <h3>
                    <bdi>{person.name}</bdi>
                  </h3>
                  {person.joined.length > 0 && (
                    <p>Also {listed.format(person.joined)}</p>
                  )}
                  <p>{meta(person)}</p>
                </div>
                {write.isSuccess ? (
                  <output className="platform-section">
                    {person.counts.length ? (
                      <>
                        <strong>Still there</strong>
                        {counts(person.counts)}
                      </>
                    ) : (
                      <strong>Nothing left</strong>
                    )}
                    <span>Sharpen doesn’t tell the team.</span>
                  </output>
                ) : person.counts.length ? (
                  <div className="platform-section">
                    {counts(person.counts)}
                    <p>
                      {person.teams.length
                        ? `Stays on ${listed.format(person.teams)}`
                        : "Stays on the server"}
                    </p>
                  </div>
                ) : (
                  <p>
                    {person.out
                      ? "Left out already. Nothing to clear."
                      : "Nothing to clear"}
                  </p>
                )}
              </div>
            )}
          </PrivateRead>
        )}
      </Task>
      {asked && person && (
        <ConfirmDialog
          title={`Leave ${person.name} out?`}
          confirm="Leave out"
          tone="danger"
          busy={write.isPending}
          disabled={!matches || look.isFetching}
          error={write.error}
          onConfirm={() => {
            if (matches && look.data)
              write.mutate({ csrf: look.data.csrf, person });
          }}
          onClose={() => setAsked(false)}
        >
          <p>
            This can’t be undone. Joining or unlinking records later brings
            nothing back.
          </p>
          {person.counts.length > 0 && (
            <div className="office-platform">{counts(person.counts)}</div>
          )}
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
