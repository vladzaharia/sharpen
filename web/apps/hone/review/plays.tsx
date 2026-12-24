import { ChevronDown, Play as PlaySign, Timer } from "lucide-react";
import { useState } from "react";
import { Button, Menu, MenuItem, Poster } from "../../../../packages/ui/src";
import type { Learning } from "../../../../src/team/coaching/learning-types";
import type { ScrimmageResource } from "../../../../src/team/coaching/scrimmage-resources";
import { teamExamples } from "../../../../src/team/coaching/scrimmage-review";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { useRemembered } from "../../../shell/memory";
import { replayClock } from "../replay/clock";
import { Still } from "../replay/clips-list";
import { Picture, SHOWN } from "../team-lesson";

/** The plays of one scrimmage, and which of them is shown. It is held for the way back
 * from the film or the practice. */
export function usePlays(session: Scrimmage | undefined, guide?: Learning) {
  const [id, choose] = useRemembered<string | undefined>(
    `hone.lesson.${session?.date ?? ""}`,
    undefined,
  );
  const examples = session && teamExamples(session, guide);
  const items = [...(examples?.items ?? [])].sort(
    (a, b) => a.jump.at - b.jump.at,
  );
  const item =
    items.find((p) => p.card.id === (id ?? examples?.lead?.card.id)) ??
    items[0];
  return { story: examples?.story, items, item, choose };
}

type Plays = ReturnType<typeof usePlays>;

const named = ({ card, jump }: ScrimmageResource) =>
  `${replayClock(jump.at)} · ${card.title}`;

/** The score of a scrimmage with one of its plays on film. */
export function Play({
  session,
  plays: { story, items, item, choose },
  busy,
  learn,
  watch,
  replay,
}: {
  session: Scrimmage;
  plays: Plays;
  busy?: boolean;
  learn?: (card: string) => void;
  watch?: (item: ScrimmageResource) => void;
  replay?: () => void;
}) {
  if (!story) return null;
  const { card } = item ?? {};
  return (
    <>
      <div className="hone-frame__rate">
        <Poster lines={[story.score]} cap={0.26} />
      </div>
      <div className="hone-frame__play">
        <h3>vs {session.opponent}</h3>
        {item && card ? (
          <>
            <div className="hone-frame__play-film">
              <Picture key={card.id} item={item} />
            </div>
            {items.length > 1 ? (
              <Menu
                label="Play"
                align="start"
                disabled={busy}
                trigger={
                  <button
                    type="button"
                    className="hone-frame__skill"
                    disabled={busy}
                  >
                    <span className="sr-only">Play: </span>
                    {card.title}
                    <ChevronDown size={22} strokeWidth={3} aria-hidden />
                  </button>
                }
              >
                {items.map((other) => (
                  <MenuItem
                    key={other.card.id}
                    disabled={other === item}
                    onClick={() => choose(other.card.id)}
                  >
                    {named(other)}
                  </MenuItem>
                ))}
              </Menu>
            ) : (
              <h3>{card.title}</h3>
            )}
            {card.scene && <p>{card.scene.read}</p>}
            <dl>
              <div>
                <dt>Next time</dt>
                <dd>{card.lesson.cue}</dd>
              </div>
              <div>
                <dt>The game</dt>
                <dd>{story.text}</dd>
              </div>
            </dl>
            {card.scene?.limit && <p>{card.scene.limit}</p>}
            <div className="hone-frame__play-go">
              {learn && (
                <Button
                  variant="primary"
                  size="big"
                  disabled={busy}
                  onClick={() => learn(card.id)}
                >
                  <Timer size={20} aria-hidden /> Practice from film
                </Button>
              )}
              {watch && (
                <Button size="big" disabled={busy} onClick={() => watch(item)}>
                  <PlaySign size={20} aria-hidden /> Watch{" "}
                  {replayClock(item.jump.at)}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <p>{story.text}</p>
            {replay && (
              <div className="hone-frame__play-go">
                <Button
                  variant="primary"
                  size="big"
                  disabled={busy}
                  onClick={replay}
                >
                  <PlaySign size={20} aria-hidden /> Watch replay
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** The other plays of the scrimmage. One that is pressed becomes the film in the band. */
export function Others({ plays: { items, item, choose } }: { plays: Plays }) {
  const [all, setAll] = useState(false);
  const others = items.filter((p) => p !== item);
  if (!others.length) return null;
  const title = others.every((p) => p.card.source === "highlight")
    ? "Highlights"
    : "More team plays";
  return (
    <section className="hone-frame__clips">
      <h2>{title}</h2>
      <ul>
        {(all ? others : others.slice(0, SHOWN)).map((play) => (
          <li key={play.card.id}>
            <button type="button" onClick={() => choose(play.card.id)}>
              <span className="hone-frame__clips-still">
                <Still
                  film={{ id: play.jump.id }}
                  at={play.jump.at}
                  name={play.card.title}
                />
                <small>{replayClock(play.jump.at)}</small>
              </span>
              <span className="hone-frame__clips-word">{play.card.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {!all && others.length > SHOWN && (
        <Button className="hone-frame__all" onClick={() => setAll(true)}>
          All {items.length} plays
        </Button>
      )}
    </section>
  );
}
