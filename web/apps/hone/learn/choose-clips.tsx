import { useState } from "react";
import {
  Climb,
  Crest,
  ListRow,
  Plate,
  RadioGroup,
  RowList,
  Sheet,
} from "../../../../packages/ui/src";
import type { clipSources } from "../../../../src/team/coaching/practice-reads";
import { clubCrest } from "../../../brand";
import { plural } from "../../../team/format";
import { plusPaint } from "../film";
import { PlusMark } from "../mark";
import type { Props } from "./types";

type Choice = ReturnType<typeof clipSources>[number];

/** Whose clips, and from which recording. */
export function ChooseClips({
  data,
  choices,
  staff,
  view,
  game,
  scored,
  onClose,
  onChoose,
}: {
  data: Props["data"];
  choices: Choice[];
  staff: boolean;
  view?: string;
  game?: string;
  /** How a game ended, where that is known. */
  scored: (game: string) => string;
  onClose: () => void;
  onChoose: (next: { subject: string; game: string }) => void;
}) {
  const [whose, setWhose] = useState(view ?? choices[0]?.id ?? "");
  const choice = choices.find((p) => p.id === whose) ?? choices[0];
  const day = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone: data.timeZone,
    }).formatToParts(at * 1000);
    const part = (type: string) => parts.find((p) => p.type === type)?.value;
    return { month: part("month"), day: part("day") };
  };
  const film = choice?.subject.kind === "scout" ? [] : (data.replays ?? []);
  const games = new Map<string, { at: number; title: string; clips: number }>();
  for (const { games: played } of choice?.findings ?? [])
    for (const { id, at, title, clips } of played) {
      if (!clips.length) continue;
      const had = games.get(id);
      games.set(id, {
        at,
        title: film.find((g) => g.game === id)?.opponent ?? title,
        clips: (had?.clips ?? 0) + clips.length,
      });
    }
  // A game that is on film without one clear clip still says so.
  for (const { game: id, startsAt, opponent } of film)
    if (id && !games.has(id))
      games.set(id, { at: startsAt, title: opponent, clips: 0 });
  const rows = [...games].sort(([, a], [, b]) => b.at - a.at);
  const numberOf = (person: string) =>
    data.reviews?.find((r) => r.personId === person)?.number.toString();
  const picture = ({ subject, label }: Choice) =>
    subject.kind === "personal" ? (
      <Plate number={data.practice?.self?.number} size={40} me />
    ) : subject.kind === "player" ? (
      <Plate number={numberOf(subject.id)} size={40} />
    ) : (
      <Crest team={clubCrest({ name: label })} size={40} decorative />
    );
  return (
    <Sheet
      title="Choose clips"
      paint={plusPaint}
      sign={<PlusMark label="Hone+" tag />}
      onClose={onClose}
      className="hone-clips__choose"
    >
      {choices.length > 1 && (
        <section>
          <Climb as="h2">Whose</Climb>
          <RadioGroup
            label="Whose clips"
            hideLabel
            tiles
            value={choice?.id}
            onValueChange={setWhose}
            options={choices.map((p) => ({
              value: p.id,
              label: p.label,
              content: (
                <>
                  {picture(p)}
                  <span>
                    {!staff && p.subject.kind === "team" ? "Team" : p.label}
                  </span>
                </>
              ),
            }))}
          />
        </section>
      )}
      <section>
        <Climb as="h2">Recording</Climb>
        <RowList label="Recording" cells={{ lead: true, fact: true }}>
          {rows.map(([id, { at, title, clips }]) => {
            const date = day(at);
            return (
              <ListRow
                key={id}
                item={id}
                className="hone-clips__recording"
                aria-current={(id === game && choice?.id === view) || undefined}
                data-none={!clips || undefined}
                lead={
                  <span className="hone-clips__lead">
                    <span className="hone-clips__when">
                      {date.day}
                      <small>{date.month}</small>
                    </span>
                    <Crest
                      team={clubCrest({ name: title })}
                      size={40}
                      decorative
                    />
                  </span>
                }
                name={title}
                meta={scored(id) || undefined}
                fact={clips ? plural(clips, "clip") : "None clear"}
                open={
                  <button
                    type="button"
                    onClick={() =>
                      choice && onChoose({ subject: choice.id, game: id })
                    }
                  />
                }
              />
            );
          })}
        </RowList>
      </section>
    </Sheet>
  );
}
