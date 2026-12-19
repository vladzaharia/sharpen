import { useRef, useState } from "react";
import { JERSEY_SIDES, type JerseyHint } from "../../../src/core/jerseys";
import { validFilmDetail } from "../../../src/team/film-detail";
import { filmClock } from "../../../src/team/film-facts";
import type { Film, Review } from "../../../src/team/film-types";
import { get } from "../../client";
import { HockeySweater } from "../../entry-sweater";
import { appWindow } from "../../hosts";
import { plural } from "../../team/format";
import { Button, Field, Form, Notice, SelectField, toast } from "../../ui";
import { useTeamText } from "../team-text";
import type { ScreenProps } from "./frame";
import type { Game } from "./ops";

type Row = { key: number; personId: string; report: Film };
const fields = [
  ["number", "Jersey", 0, 99],
  ["seconds", "Ice time (sec)", 1, 21600],
  ["shifts", "Shifts", 1, 21600],
  ["longest", "Longest (sec)", 1, 21600],
  ["goalsFor", "Goals for", 0, 99],
  ["goalsAgainst", "Goals against", 0, 99],
  ["offensive", "Offensive %", 0, 100],
  ["defensive", "Defensive %", 0, 100],
] as const;

// Keep review metadata and any extra file fields out of the replacement payload.
function reportOf({
  number,
  role,
  url,
  seconds,
  shifts,
  longest,
  shiftSeconds,
  estimatedEdges,
  located,
  neutral,
  goalsFor,
  goalsAgainst,
  offensive,
  defensive,
  partners,
  focus,
}: Film): Film {
  return {
    number,
    role,
    url,
    seconds,
    shifts,
    longest,
    shiftSeconds,
    estimatedEdges,
    located,
    neutral,
    goalsFor,
    goalsAgainst,
    offensive,
    defensive,
    partners: partners.map(({ number, seconds }) => ({ number, seconds })),
    focus,
  };
}

function valid(r: Film, game: Game) {
  return (
    (r.role === "skater" ||
      (r.role === "goalie" && game.kind !== "scrimmage")) &&
    (r.url === "" ||
      (r.role === "skater" &&
        r.url ===
          `https://skyblue-hockey.pages.dev/${game.date}/${r.number}/`)) &&
    fields.every(([key, , min, max]) => {
      const n = r[key];
      const zone = key === "offensive" || key === "defensive";
      return (
        (zone && n === undefined) ||
        (typeof n === "number" &&
          n >= min &&
          n <= max &&
          (zone || Number.isInteger(n)))
      );
    }) &&
    validFilmDetail(r) &&
    (r.offensive ?? 0) + (r.defensive ?? 0) <= 101 &&
    r.longest * r.shifts >= r.seconds &&
    r.longest + r.shifts - 1 <= r.seconds &&
    (r.focus === undefined ||
      (typeof r.focus === "string" && r.focus.length <= 240)) &&
    r.partners.length <= 50 &&
    r.partners.every(
      (p) =>
        Number.isInteger(p.number) &&
        p.number >= 0 &&
        p.number <= 99 &&
        Number.isInteger(p.seconds) &&
        p.seconds > 0 &&
        p.seconds <= r.seconds,
    )
  );
}

function FilmJerseys({ jerseyColors, expectedSide }: JerseyHint) {
  const data = JSON.stringify({ jerseyColors, expectedSide });
  return (
    <section className="film-jerseys">
      <div className="spread">
        <h3>Team jerseys</h3>
        {!appWindow() && (
          <a
            className="button button--quiet"
            download="jerseys.json"
            href={`data:application/json,${encodeURIComponent(data)}`}
          >
            Download colors
          </a>
        )}
      </div>
      <div className="gd-film-fields">
        {JERSEY_SIDES.map((side) => (
          <figure key={side}>
            <HockeySweater jersey={jerseyColors[side]} />
            <figcaption>
              {side === "home" ? "Home" : "Away"}
              {expectedSide === side && <strong> · Scheduled</strong>}
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

export function FilmEditor({
  props,
  initial,
  note,
  close,
}: {
  props: ScreenProps;
  initial: Review[];
  note: string;
  close: () => void;
}) {
  const { game, sendInOrder, online } = props;
  const sharing = useTeamText();
  const [revision] = useState(game.revision);
  const [text, setText] = useState(note);
  const [rows, setRows] = useState<Row[]>(() =>
    initial.map((r, key) => ({
      key,
      personId: r.personId,
      report: reportOf(r),
    })),
  );
  const next = useRef(initial.length);
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const skaters = game.kind === "scrimmage";
  function add(reports: Film[]) {
    const added = reports.map((report) => ({
      key: next.current++,
      personId: "",
      report,
    }));
    setRows((old) => [...old, ...added]);
    setError("");
  }
  const [source, setSource] = useState("");
  async function importLink() {
    if (
      source.trim().replace(/\/$/, "") !==
      `https://skyblue-hockey.pages.dev/${game.date}`
    )
      return setError("Use the Sky Blue report link for this date.");
    setBusy(true);
    try {
      const { reports } = await get<{ reports: Film[] }>("/api/gameday/game", {
        guild: props.guild,
        values: { id: game.id, film: "skyblue" },
      });
      if (!reports.length || !reports.every((r) => valid(r, game)))
        throw new Error();
      add(reports.map(reportOf));
      setSource("");
    } catch {
      setError("Couldn’t read the report for this date.");
    } finally {
      setBusy(false);
    }
  }
  async function load(input: File) {
    setBusy(true);
    try {
      if (input.size > 1000000) throw new Error();
      const data = JSON.parse(await input.text());
      if (
        !Array.isArray(data) ||
        !data.length ||
        data.length + rows.length > 50
      )
        throw new Error();
      const reports = data.map(reportOf);
      if (!reports.every((r) => valid(r, game))) throw new Error();
      add(reports);
    } catch {
      setError(
        skaters
          ? "Choose valid skater reports for this scrimmage."
          : "Choose valid reports for this game.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    const players = new Set(),
      numbers = new Set();
    for (const { personId, report } of rows) {
      if (!personId || players.has(personId) || numbers.has(report.number))
        return setError("Match each jersey to a different player.");
      if (!valid(report, game))
        return setError("Check ice time, shifts and zone percentages.");
      players.add(personId);
      numbers.add(report.number);
    }
    if (
      !(await sharing.allow(
        text,
        ...rows.map(({ report }) => report.focus ?? ""),
      ))
    )
      return;
    setBusy(true);
    try {
      const answer = await sendInOrder({
        action: "film-save",
        gameId: game.id,
        revision,
        note: text,
        reports: rows.map(({ personId, report }) => ({ personId, report })),
      });
      if (!(answer as { saved?: boolean })?.saved)
        return setError("Couldn’t save reports. Reopen and try again.");
      toast("Reports saved");
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {sharing.dialog}
      {game.film?.jerseyColors && (
        <FilmJerseys
          jerseyColors={game.film.jerseyColors}
          expectedSide={game.film.expectedSide}
        />
      )}
      <Field label="Opponent notes for captains and alternates">
        <textarea
          rows={2}
          maxLength={600}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      {skaters && !rows.length && (
        <>
          <Field label="Scrimmage report URL">
            <input value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
          <Button
            disabled={!online || busy || !source.trim()}
            onClick={() => void importLink()}
          >
            Import report
          </Button>
        </>
      )}
      <input
        hidden
        type="file"
        accept=".json,application/json"
        ref={file}
        onChange={(e) => {
          const input = e.target.files?.[0];
          e.target.value = "";
          if (input) void load(input);
        }}
      />
      {rows.map((row) => {
        const r = row.report;
        const update = (change: Partial<Row>) => {
          setError("");
          setRows((old) =>
            old.map((item) =>
              item.key === row.key ? { ...item, ...change } : item,
            ),
          );
        };
        const patch = (change: Partial<Film>) =>
          update({ report: { ...r, ...change } });
        const jersey = Number.isFinite(r.number) ? `#${r.number}` : "";
        const title =
          `${r.role === "skater" ? "Skater" : "Goalie"} ${jersey}`.trim();
        return (
          <section key={row.key} className="gd-linked-events stack">
            <header>
              <strong>{title}</strong>
              <Button
                variant="quiet"
                aria-label={`Remove ${title}`}
                onClick={() => {
                  setError("");
                  setRows(rows.filter((item) => item !== row));
                }}
              >
                Remove
              </Button>
            </header>
            <SelectField
              label={`Player ${jersey}`.trim()}
              empty="Choose player"
              value={row.personId}
              onValueChange={(personId) => update({ personId })}
              options={game.people.map((p) => ({
                value: p.id,
                label: p.number ? `${p.name} · #${p.number}` : p.name,
              }))}
            />
            {r.url ? (
              <p className="game-line">
                {filmClock(r.seconds)} on ice · {plural(r.shifts, "shift")} ·{" "}
                {r.goalsFor} for · {r.goalsAgainst} against
              </p>
            ) : (
              <div className="gd-film-fields">
                {fields.map(([key, label, min, max]) => (
                  <Field key={key} label={label}>
                    <input
                      type="number"
                      min={min}
                      max={max}
                      step={max === 100 ? "any" : 1}
                      required={max !== 100}
                      value={Number.isFinite(r[key]) ? r[key] : ""}
                      onChange={(e) =>
                        patch({
                          [key]:
                            e.target.valueAsNumber >= 0
                              ? e.target.valueAsNumber
                              : undefined,
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            )}
            <Field label="Focus for player">
              <input
                maxLength={240}
                value={r.focus ?? ""}
                onChange={(e) => patch({ focus: e.target.value })}
              />
            </Field>
          </section>
        );
      })}
      <div className="gd-event-actions">
        <Button
          disabled={busy || rows.length >= 50}
          onClick={() => file.current?.click()}
        >
          Import JSON
        </Button>
        {(["skater", "goalie"] as const).map((role) =>
          role === "goalie" && skaters ? null : (
            <Button
              key={role}
              disabled={busy || rows.length >= 50}
              onClick={() =>
                add([
                  {
                    role,
                    url: "",
                    number: NaN,
                    seconds: NaN,
                    shifts: NaN,
                    longest: NaN,
                    goalsFor: NaN,
                    goalsAgainst: NaN,
                    partners: [],
                  },
                ])
              }
            >
              Add {role}
            </Button>
          ),
        )}
      </div>
      {error && <Notice tone="warning">{error}</Notice>}
      {revision !== game.revision && (
        <Notice tone="warning">Game changed. Reopen reports.</Notice>
      )}
      <Button
        type="submit"
        variant="primary"
        disabled={busy || !online || revision !== game.revision}
      >
        Save reports
      </Button>
    </Form>
  );
}
