import type { UseQueryResult } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { ArrowLeft, Copy } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import {
  Button,
  Empty,
  Field,
  IconButton,
  ListRow,
  RowList,
  toast,
} from "../../../../packages/ui/src";
import type { FoundPerson } from "../../../../src/team/coaching/leave-out";
import { PrivateRead } from "../../../platform-read";
import { Place } from "../../../shell/place";

/** A page of the operator's: its name low under the header, then what it holds. */
export function Screen({
  title,
  sign,
  fact,
  action,
  back,
  children,
}: {
  title: string;
  sign?: ReactElement;
  fact?: ReactNode;
  action?: ReactNode;
  /** The one way back, an arrow at the left of the title. */
  back?: { label: string; go: () => void };
  children: ReactNode;
}) {
  return (
    <Place
      id={`platform ${title}`}
      title={title}
      paint="accent"
      low
      wide
      sign={sign}
      fact={fact}
      way={
        back && (
          <IconButton
            className="platform-back"
            label={back.label}
            onClick={back.go}
          >
            <ArrowLeft size={20} aria-hidden />
          </IconButton>
        )
      }
      action={action}
    >
      <div className="office-platform platform-page">{children}</div>
    </Place>
  );
}

/** A move within the operator's pages. */
export function useGo() {
  const router = useRouter();
  return (to: string, replace = false) =>
    void router.navigate({ to, replace } as never);
}

export const avatarSrc = (id: string, hash?: string) =>
  hash ? `/avatars/${id}/${hash}.png` : undefined;

export function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="platform-copy">
      <span>{label}</span>
      <code>{value}</code>
      <IconButton
        label={`Copy ${label}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => toast(`${label} copied`),
            () => toast("Unable to copy.", "error"),
          )
        }
      >
        <Copy size={16} aria-hidden />
      </IconButton>
    </div>
  );
}

export function Facts({
  items,
  row,
}: {
  items: [string, ReactNode][];
  row?: boolean;
}) {
  return (
    <dl
      className={row ? "platform-facts platform-facts--row" : "platform-facts"}
    >
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const listed = new Intl.ListFormat("en-US");

export const personMeta = (
  person: Pick<FoundPerson, "number" | "teams"> & { account?: boolean },
) =>
  [
    person.number && `#${person.number}`,
    listed.format(person.teams),
    person.account === false && "No account",
  ]
    .filter(Boolean)
    .join(" · ");

/** Every read of one person is asked for by the operator, so nothing is read again on its own. */
export const once = {
  gcTime: 0,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

/** The search for one person of a server, and who was found. */
export function PersonFind({
  word,
  setWord,
  term,
  setTerm,
  found,
  choose,
}: {
  word: string;
  setWord: (word: string) => void;
  term: string | null;
  setTerm: (term: string) => void;
  found: UseQueryResult<{ people: FoundPerson[] }>;
  choose: (id: string) => void;
}) {
  return (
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
                    meta={personMeta(one)}
                    open={
                      <button
                        type="button"
                        aria-label={`${one.name} · ${personMeta(one)}`}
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
  );
}

/** The chosen person: the name, the records joined into it, and where they are. */
export function PersonHead({
  person,
}: {
  person: { name: string; joined: string[] } & Parameters<typeof personMeta>[0];
}) {
  return (
    <div>
      <h3>
        <bdi>{person.name}</bdi>
      </h3>
      {person.joined.length > 0 && <p>Also {listed.format(person.joined)}</p>}
      <p>{personMeta(person)}</p>
    </div>
  );
}
