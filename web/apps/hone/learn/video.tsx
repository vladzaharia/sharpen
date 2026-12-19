import {
  Button,
  Empty,
  Field,
  ListRow,
  Options,
  RowList,
} from "../../../../packages/ui/src";
import {
  profileKey,
  profiles,
  recordingDates,
} from "../../../../src/team/coaching/practice-reads";
import { teaching, topics } from "../../../../src/team/coaching/topics";
import { dayLabel, plural } from "../../../team/format";
import { clock } from "../data";
import { ScrimmageList } from "../hub";
import { observationTime, type Subject } from "../review/model";
import type { Props } from "./types";

export function Video(props: Props) {
  const { data, staff, go, examples, filters, change } = props;
  const sources: {
    id: string;
    label: string;
    subject: Subject;
    findings: NonNullable<typeof data.evidence>["team"];
  }[] = profiles(data, staff).map((p) => ({ ...p, id: profileKey(p) }));
  if (staff)
    for (const scout of data.evidence?.scouts ?? []) {
      sources.push({
        id: `scout-${scout.id}`,
        label: scout.name,
        subject: { kind: "scout", id: scout.id },
        findings: scout.findings,
      });
    }
  const choices = sources.filter((p) =>
    p.findings.some((f) => f.games.some((g) => g.clips.length > 0)),
  );
  const selected = filters.subject
    ? choices.find((p) => p.id === filters.subject)
    : choices[0];
  const moments =
    selected?.findings
      .flatMap((f) =>
        f.games.flatMap((game) =>
          game.clips.map((c) => ({ game, c, key: f.key })),
        ),
      )
      .sort((a, b) => b.game.at - a.game.at || a.c.at - b.c.at) ?? [];
  const dates = [
    ...new Map(moments.map(({ game }) => [game.id, game])).values(),
  ];
  const when = recordingDates(dates.map((d) => d.at));
  const current = filters.game
    ? dates.find((d) => d.id === filters.game)
    : dates[0];
  const clips = moments.filter((m) => m.game.id === current?.id);
  const games = data.replays ?? [];
  const faceoff = recordingDates(games.map((g) => g.startsAt));
  const archive = !!data.scrimmages?.sessions.length;
  return (
    <>
      {games.length > 0 && (
        <section className="hp-stack">
          <div className="hp-line">
            <h2>Game replays</h2>
            {games.length > 3 && (
              <Button variant="quiet" onClick={() => go("replays")}>
                View all {games.length}
              </Button>
            )}
          </div>
          <RowList label="Game replays" cells={{ last: true }}>
            {games.slice(0, 3).map((g) => (
              <ListRow
                key={g.id}
                name={g.opponent}
                meta={`${faceoff(g.startsAt)} · ${clock(g.seconds)}`}
                open={
                  <button
                    type="button"
                    aria-label={`Watch replay · ${faceoff(g.startsAt)} · ${g.opponent}`}
                    onClick={() => go("replays", g.id)}
                  />
                }
              />
            ))}
          </RowList>
        </section>
      )}
      {archive && <ScrimmageList {...props} />}
      {selected && current ? (
        <section className="hp-stack">
          <h2>Reviewed clips</h2>
          <div className="hp-fields hl-filters">
            <Field label="View">
              <Options
                options={choices.map((s) => ({ id: s.id, name: s.label }))}
                value={selected.id}
                onChange={(e) => change({ subject: e.currentTarget.value })}
              />
            </Field>
            {dates.length === 1 ? (
              <strong>
                {dayLabel(current.at)} · {current.title}
              </strong>
            ) : (
              <Field label="Recording">
                <Options
                  options={dates.map((d) => ({
                    id: d.id,
                    name: `${when(d.at)} · ${d.title}`,
                  }))}
                  value={current.id}
                  onChange={(e) =>
                    change({
                      subject: selected.id,
                      game: e.currentTarget.value,
                    })
                  }
                />
              </Field>
            )}
          </div>
          <RowList
            label={plural(clips.length, "clip")}
            cells={{ lead: true, last: true }}
          >
            {clips.map(({ key, c, game }) => (
              <ListRow
                key={key + c.id}
                lead={
                  <strong className="hl-timestamp">
                    {observationTime(c.at)}
                  </strong>
                }
                name={topics[key].name}
                meta={`${teaching(key, c.matched)} · ${c.angle === "goalie" ? "Goalie view" : "Rink view"}`}
                open={
                  <button
                    type="button"
                    aria-label={`Watch ${observationTime(c.at)} · ${topics[key].name} · ${teaching(key, c.matched)}`}
                    onClick={() =>
                      examples({
                        name: "film",
                        subject: selected.subject,
                        key,
                        game: game.id,
                        watch: c.id,
                      })
                    }
                  />
                }
              />
            ))}
          </RowList>
        </section>
      ) : filters.subject || filters.game ? (
        <Empty
          action={<Button onClick={() => change({})}>Show recordings</Button>}
        >
          Recording unavailable.
        </Empty>
      ) : (
        !archive &&
        !games.length && (
          <Empty
            action={
              staff ? undefined : (
                <Button onClick={() => go("onice")}>OnIce</Button>
              )
            }
          >
            No video available.
          </Empty>
        )
      )}
      {staff && (
        <div className="hp-actions">
          <Button onClick={() => go("scouting")}>Scouting</Button>
          {!!data.evidence?.matchups.length && (
            <Button onClick={() => go("matchups")}>Head to head</Button>
          )}
        </div>
      )}
    </>
  );
}
