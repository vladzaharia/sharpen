import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Send } from "lucide-react";
import { Plate } from "../../../../packages/ui/src";
import { issueTag } from "../../../../src/copy";
import { get, workspaceKey } from "../../../client";
import { Task } from "../../../shell/side";
import { plural } from "../../../team/format";
import { Button } from "../../../ui";
import { firstName } from "../day/words";
import type { Game, Person } from "../ops";
import type { Swap } from "./model";

/** The players who may not play as they stand, with why. */
export const issuesOf = (people: Person[]) =>
  people.flatMap((person) => {
    const tags = person.issues.flatMap((issue) => {
      const tag = issueTag(issue);
      return tag?.tone === "warning" ? [tag.text] : [];
    });
    return tags.length ? [{ person, text: tags.join(", ") }] : [];
  });

const Side = ({ person }: { person?: Person }) => (
  <Plate number={person?.number} state={person ? undefined : "open"} />
);

/** Where publishing posts: a stand-in has to know before he presses. */
export function PostsTo({ game }: { game: Game }) {
  const { data } = useQuery({
    queryKey: [...workspaceKey(game.guildId), "lineup-channel", game.id],
    queryFn: ({ signal }) =>
      get<{ channel: string | null }>("/api/gameday/bench/lineup-channel", {
        guild: game.guildId,
        values: { team: game.teamId, game: game.id },
        signal,
      }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return data?.channel ? (
    <p className="rally-board__to">Posts to #{data.channel}</p>
  ) : null;
}

/** Old number out, new number in, in the bar itself. */
export function SwapsInBar({
  swaps,
  people,
}: {
  swaps: Swap[];
  people: Map<string, Person>;
}) {
  return (
    <div className="rally-board__inbar">
      {swaps.map((swap) => (
        <span key={swap.place}>
          <Side person={people.get(swap.out ?? "")} />
          <ArrowRight aria-hidden />
          <Side person={people.get(swap.in ?? "")} />
          <b>{swap.place}</b>
        </span>
      ))}
    </div>
  );
}

/** What everybody will be told, before they are. */
export function PublishSheet({
  game,
  title = "Publish",
  swaps,
  people,
  busy,
  blocked,
  onPublish,
  onPick,
  onClose,
}: {
  game: Game;
  title?: string;
  swaps: Swap[];
  people: Map<string, Person>;
  busy: boolean;
  blocked?: boolean;
  /** Without it the sheet only lists what is wrong. */
  onPublish?: () => void;
  onPick: (person: Person) => void;
  onClose: () => void;
}) {
  const issues = issuesOf(game.people);
  return (
    <Task
      title={title}
      paint={onPublish ? "accent" : "warning"}
      fact={swaps.length ? plural(swaps.length, "change") : undefined}
      busy={busy}
      onClose={onClose}
      footer={
        onPublish && (
          <Button
            variant="primary"
            disabled={blocked || busy}
            onClick={onPublish}
          >
            <Send aria-hidden />
            Publish
          </Button>
        )
      }
    >
      <div className="rally-board__publish">
        {onPublish && <PostsTo game={game} />}
        {swaps.map((swap) => {
          const [out, who] = [swap.out, swap.in].map((id) =>
            people.get(id ?? ""),
          );
          return (
            <div className="rally-board__swap" key={swap.place}>
              <div>
                <b>
                  {who
                    ? `${firstName(who.name)} in`
                    : `${firstName(out?.name ?? "")} out`}
                </b>
                <small>{swap.place}</small>
              </div>
              <Side person={out} />
              <ArrowRight aria-hidden />
              <Side person={who} />
            </div>
          );
        })}
        {issues.length > 0 && (
          <section className="rally-board__issues">
            {onPublish && <h3>{plural(issues.length, "issue")}</h3>}
            {issues.map(({ person, text }) => (
              <button
                type="button"
                key={person.id}
                onClick={() => onPick(person)}
              >
                <Plate number={person.number} />
                <b>{person.name}</b>
                <span>{text}</span>
              </button>
            ))}
          </section>
        )}
      </div>
    </Task>
  );
}
