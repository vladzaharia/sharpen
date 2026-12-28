import { Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { ListRow, Plate, Refusal, RowList } from "../../../packages/ui/src";
import { refusalWords } from "../../../packages/ui/src/states";
import { JERSEY_SIDES, type JerseyHint } from "../../../src/core/jerseys";
import { validFilmDetail } from "../../../src/team/film-detail";
import { filmClock } from "../../../src/team/film-facts";
import type { Film, Review } from "../../../src/team/film-types";
import { get } from "../../client";
import { HockeySweater } from "../../entry-sweater";
import { appWindow } from "../../hosts";
import { PersonField } from "../../shell/pick-person";
import { Task } from "../../shell/side";
import { plural } from "../../team/format";
import { Button, ConfirmDialog, Field, Form, toast } from "../../ui";
import { PlusMark } from "../hone/mark";
import { useTeamText } from "../team-text";
import { filmSeconds } from "./film-time";
import type { ScreenProps } from "./frame";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

type Row = { key: number; personId: string; report: Film };
const fields = [
  ["number", "Jersey", 0, 99],
  ["seconds", "Ice time", 1, 21600],
  ["shifts", "Shifts", 1, 21600],
  ["longest", "Longest", 1, 21600],
  ["goalsFor", "Goals for", 0, 99],
  ["goalsAgainst", "Goals against", 0, 99],
  ["offensive", "Their end, %", 0, 100],
  ["defensive", "Our end, %", 0, 100],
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
              {expectedSide === side && <strong>, scheduled</strong>}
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
  refresh,
  close,
}: {
  props: ScreenProps;
  initial: Review[];
  note: string;
  /** Starts over from the game as it is now. */
  refresh: () => void;
  close: () => void;
}) {
  const { game, sendInOrder, online } = props;
  const sharing = useTeamText();
  const { queue } = useRallyQueues().game.offline;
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
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<number>();
  const [asking, setAsking] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const link = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [thrown, setThrown] = useState<Error>();
  /** Words of the form's own: what an earlier save threw no longer belongs to them. */
  const say = (words: string) => {
    setThrown(undefined);
    setError(words);
  };
  const [busy, setBusy] = useState(false);
  const skaters = game.kind === "scrimmage";
  function add(reports: Film[]) {
    const added = reports.map((report) => ({
      key: next.current++,
      personId: "",
      report,
    }));
    setRows((old) => [...old, ...added]);
    setDirty(true);
    say("");
    return added;
  }
  const [source, setSource] = useState("");
  async function importLink() {
    if (
      source.trim().replace(/\/$/, "") !==
      `https://skyblue-hockey.pages.dev/${game.date}`
    )
      return say("Use the Sky Blue report link for this date.");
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
      say("Couldn’t read the report for this date.");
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
      say(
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
    for (const { key, personId, report } of rows) {
      if (!personId || players.has(personId) || numbers.has(report.number))
        return say("Match each jersey to a different player.");
      if (!valid(report, game)) {
        // The report itself says what is wrong, over the list it stands in.
        setEditing(key);
        return say("Check ice time, shifts and zone percentages.");
      }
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
    say("");
    try {
      const answer = await sendInOrder({
        action: "film-save",
        gameId: game.id,
        revision,
        note: text,
        reports: rows.map(({ personId, report }) => ({ personId, report })),
      });
      if (!(answer as { saved?: boolean })?.saved) {
        // Without a signal the app says so itself.
        const why = queue.missed();
        return say(
          !navigator.onLine
            ? ""
            : why
              ? refusalWords(why)
              : "Couldn’t save reports. Reopen and try again.",
        );
      }
      toast("Reports saved");
      close();
    } catch (e) {
      setError((e as Error).message);
      setThrown(e as Error);
    } finally {
      setBusy(false);
    }
  }
  const person = (id: string) => game.people.find((p) => p.id === id);
  const jerseyOf = (r: Film) =>
    Number.isFinite(r.number) ? `#${r.number}` : "";
  const titleOf = (r: Film) =>
    `${r.role === "skater" ? "Skater" : "Goalie"} ${jerseyOf(r)}`.trim();
  const update = (key: number, change: Partial<Row>) => {
    say("");
    setDirty(true);
    setRows((old) =>
      old.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  };
  const open = rows.find((row) => row.key === editing);
  const stale = revision !== game.revision;
  const problem = stale ? "Game changed" : error;
  const refusal = problem && <Refusal error={thrown}>{problem}</Refusal>;
  const full = rows.length >= 50;

  function reportTask(row: Row) {
    const r = row.report;
    const patch = (change: Partial<Film>) =>
      update(row.key, { report: { ...r, ...change } });
    const title = titleOf(r);
    const number = ([key, label, min, max]: (typeof fields)[number]) => (
      <Field key={`${row.key} ${key}`} label={label}>
        {key === "seconds" || key === "longest" ? (
          // Typed as minutes and seconds, kept as seconds.
          <input
            autoComplete="off"
            pattern="\d{1,3}(:[0-5]\d)?"
            data-invalid="Use minutes and seconds, like 5:18."
            required
            defaultValue={Number.isFinite(r[key]) ? filmClock(r[key]) : ""}
            onChange={(e) => patch({ [key]: filmSeconds(e.target.value) })}
            onBlur={(e) => {
              const seconds = filmSeconds(e.target.value);
              if (Number.isFinite(seconds)) e.target.value = filmClock(seconds);
            }}
          />
        ) : (
          <input
            type="number"
            inputMode={max === 100 ? "decimal" : "numeric"}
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
        )}
      </Field>
    );
    return (
      <Task
        title={person(row.personId)?.name ?? title}
        paint="plus"
        sign={<PlusMark size="18px" />}
        // What is typed here is kept by the reports under it.
        unsaved={false}
        onClose={() => setEditing(undefined)}
        footer={
          <>
            {error && refusal}
            <Button type="submit" form="game-report" variant="primary">
              Done
            </Button>
            <Button
              aria-label={`Remove ${title}`}
              onClick={() => {
                say("");
                setDirty(true);
                setEditing(undefined);
                setRows((old) => old.filter((item) => item.key !== row.key));
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <Form
          id="game-report"
          className="gd-film-notes"
          onSubmit={(e) => {
            e.preventDefault();
            setEditing(undefined);
          }}
        >
          <div className={r.url ? undefined : "gd-film-who"}>
            <PersonField
              label={r.url ? `Player ${jerseyOf(r)}`.trim() : "Player"}
              empty="Choose player"
              value={row.personId}
              onChange={(personId) => update(row.key, { personId })}
              people={game.people.map((p) => ({
                id: p.id,
                name: p.name,
                number: p.number,
              }))}
            />
            {!r.url && number(fields[0])}
          </div>
          {r.url ? (
            <p>
              {filmClock(r.seconds)} on ice, {plural(r.shifts, "shift")},{" "}
              {r.goalsFor} for, {r.goalsAgainst} against
            </p>
          ) : (
            <div className="gd-film-numbers">{fields.slice(1).map(number)}</div>
          )}
          <Field label="Focus for player">
            <input
              maxLength={240}
              value={r.focus ?? ""}
              onChange={(e) => patch({ focus: e.target.value })}
            />
          </Field>
        </Form>
      </Task>
    );
  }

  return (
    <Task
      title="Game reports"
      paint="plus"
      sign={<PlusMark size="18px" />}
      unsaved={dirty}
      links
      busy={busy}
      onClose={close}
      over={open && reportTask(open)}
      footer={
        <>
          {refusal}
          {stale ? (
            <Button
              variant="primary"
              onClick={() => (dirty ? setAsking(true) : refresh())}
            >
              Reopen reports
            </Button>
          ) : (
            <Button
              type="submit"
              form="game-reports"
              variant="primary"
              disabled={busy || !online}
            >
              Save reports
            </Button>
          )}
        </>
      }
    >
      {sharing.dialog}
      {asking && (
        <ConfirmDialog
          title="Discard changes?"
          confirm="Discard changes"
          tone="danger"
          onClose={() => setAsking(false)}
          onConfirm={refresh}
        />
      )}
      <Form
        id="game-reports"
        className="gd-film-notes"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {rows.length > 0 && (
          <RowList
            label="Reports"
            cells={{ lead: true, fact: true, last: true }}
          >
            {rows.map((row) => {
              const r = row.report;
              const name = person(row.personId)?.name;
              return (
                <ListRow
                  key={row.key}
                  lead={
                    <Plate
                      number={
                        Number.isFinite(r.number) ? String(r.number) : null
                      }
                      size={36}
                    />
                  }
                  name={name ?? titleOf(r)}
                  meta={[
                    name && (r.role === "goalie" ? "Goalie" : "Skater"),
                    Number.isFinite(r.shifts) && plural(r.shifts, "shift"),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  fact={Number.isFinite(r.seconds) && filmClock(r.seconds)}
                  open={
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onClick={() => setEditing(row.key)}
                    />
                  }
                />
              );
            })}
          </RowList>
        )}
        <div className="gd-film-adds">
          {(["skater", "goalie"] as const).map((role) =>
            role === "goalie" && skaters ? null : (
              <Button
                key={role}
                aria-label={`Add ${role}`}
                disabled={busy || full}
                onClick={() => {
                  const [added] = add([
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
                  ]);
                  setEditing(added?.key);
                }}
              >
                <Plus size={18} aria-hidden />
                {role === "skater" ? "Skater" : "Goalie"}
              </Button>
            ),
          )}
          <Button
            aria-label="Import JSON file"
            disabled={busy || !online || full}
            onClick={() => file.current?.click()}
          >
            <Upload size={18} aria-hidden />
            File
          </Button>
        </div>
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
        {skaters && !rows.length && (
          <div className="gd-film-link">
            <Field label="Scrimmage report link">
              <input
                ref={link}
                type="url"
                autoCapitalize="none"
                spellCheck={false}
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </Field>
            <Button
              aria-label="Import report"
              disabled={!online || busy}
              onClick={() => {
                // Required for the import alone: the reports save without a link.
                const field = link.current;
                if (!field) return;
                field.required = true;
                const filled = field.reportValidity();
                field.required = false;
                if (filled) void importLink();
              }}
            >
              Import
            </Button>
          </div>
        )}
        <div>
          <Field
            label={
              game.opponent
                ? `Notes on ${game.opponent}`
                : "Notes on the opponent"
            }
          >
            <textarea
              rows={3}
              maxLength={600}
              value={text}
              onChange={(e) => {
                setDirty(true);
                setText(e.target.value);
              }}
            />
          </Field>
          <p className="gd-film-seen">Captains and Alternates see this.</p>
        </div>
        {game.film?.jerseyColors && (
          <FilmJerseys
            jerseyColors={game.film.jerseyColors}
            expectedSide={game.film.expectedSide}
          />
        )}
      </Form>
    </Task>
  );
}
