import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  DateTimeField,
  localSeconds,
  NumberField,
} from "../../../packages/ui/src";
import { gameDateTime } from "../../../src/core/game-clock";
import { profileQuery } from "../../client";
import { playerPaths } from "../../routes";
import { serverNowMs } from "../../session-clock";
import { zoneLabel } from "../../team/format";
import {
  Badge,
  Button,
  ConfirmDialog,
  Form,
  Modal,
  Notice,
  Pagination,
  Panel,
  SelectField,
  Sheet,
  TextField,
  toast,
} from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { PageSheet } from "../page-actions";
import type { PlayerSharpening, Read } from "./api";
import {
  clock,
  Fact,
  monthDay,
  playerSearch,
  plural,
  useTabletUp,
} from "./shared";
import {
  MAX_INTERVAL,
  MAX_PAIR_NAME,
  pairSummaries,
  parseSkates,
  reconcileCuts,
  removeFromLog,
  type SkateChoice,
  type SkateEntry,
  type SkateLog,
  savePair,
  saveSkate,
  skateSnapshot,
  skateStorageKey,
  subscribeSkates,
  suggestions,
  writeSkates,
} from "./skate-log";

type Data = Read<PlayerSharpening>;
type Pair = SkateLog["pairs"][number];
type Editor =
  | { kind: "pair"; pair?: Pair; thenLog?: boolean }
  | { kind: "outing" | "cut"; entry?: SkateEntry; requested?: string };

const labels = {
  game: "Game",
  practice: "Practice",
  cut: "Sharpened",
  outing: "Outing",
};

function when(at: number, zone: string) {
  return `${monthDay(at, zone)}, ${gameDateTime(at, zone).year} · ${clock(at, zone)}`;
}

function EntryList({
  log,
  zone,
  edit,
  onClose,
}: {
  log: SkateLog;
  zone: string;
  edit: (entry: SkateEntry) => void;
  onClose: () => void;
}) {
  const Layer = useTabletUp() ? Modal : Sheet;
  const [page, setPage] = useState(1);
  const pages = Math.ceil(log.entries.length / 10);
  const current = Math.min(page, pages);
  const entries = [...log.entries].sort((a, b) => b.at - a.at);
  return (
    <PageSheet
      as={Layer}
      title="Skate log"
      onClose={onClose}
      footer={
        pages > 1 ? (
          <Pagination
            label="Skate log"
            page={current}
            pageCount={pages}
            onPageChange={setPage}
          />
        ) : undefined
      }
    >
      {entries.length === 0 ? (
        <p>No entries.</p>
      ) : (
        <ul className="player-rows player-sharp__log">
          {entries.slice((current - 1) * 10, current * 10).map((entry) => (
            <li className="player-sharp__skate" key={entry.id}>
              <div>
                <p className="player-row__title">
                  {log.pairs.find((pair) => pair.id === entry.pairId)?.name}
                </p>
                <p className="player-facts">
                  <Fact>{labels[entry.kind]}</Fact>
                  <Fact>{when(entry.at, zone)}</Fact>
                </p>
              </div>
              <Button onClick={() => edit(entry)}>Edit</Button>
            </li>
          ))}
        </ul>
      )}
    </PageSheet>
  );
}

function LogEditor({
  data,
  log,
  editor,
  storageKey,
  snapshot,
  onClose,
  onSave,
}: {
  data: Data;
  log: SkateLog;
  editor: Editor;
  storageKey: string;
  snapshot: string | null;
  onClose: () => void;
  onSave: (next: SkateLog) => void;
}) {
  const Layer = useTabletUp() ? Modal : Sheet;
  const [before] = useState(snapshot);
  const pair = editor.kind === "pair" ? editor.pair : undefined;
  const entry = editor.kind !== "pair" ? editor.entry : undefined;
  const editing = pair ?? entry;
  const [name, setName] = useState(pair?.name ?? "");
  const [interval, setInterval] = useState(pair ? String(pair.interval) : "");
  const [pairId, setPairId] = useState(() => {
    if (entry) return entry.pairId;
    if (editor.kind !== "pair" && editor.requested !== undefined)
      return log.pairs.find((item) => item.id === editor.requested)?.id ?? "";
    return log.pairs.length === 1 ? (log.pairs[0]?.id ?? "") : "";
  });
  const [selected, setSelected] = useState(
    editor.kind === "cut" ? "" : "other",
  );
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const zone = data.timeZone;
  const now = () => Math.floor(serverNowMs(data.serverClock) / 1000);
  const [local, setLocal] = useState(() => {
    const time = gameDateTime(entry?.at ?? now(), zone);
    return {
      date: time.toPlainDate().toString(),
      time: time.toPlainTime().toString({ smallestUnit: "minute" }),
    };
  });

  const action =
    editor.kind === "pair"
      ? pair
        ? "Edit pair"
        : "Add pair"
      : entry
        ? entry.kind === "cut"
          ? "Edit sharpening"
          : "Edit outing"
        : editor.kind === "cut"
          ? "Link sharpening"
          : "Log a skate";
  const removeAction = pair
    ? "Remove pair"
    : entry?.kind === "cut"
      ? "Unlink sharpening"
      : "Remove outing";
  const { games, cuts } = suggestions(log, data, pairId);
  const options =
    editor.kind === "cut"
      ? cuts.map((cut) => ({
          value: JSON.stringify([cut.sessionId, cut.at]),
          ref: cut.sessionId,
          at: cut.at,
          label: `${when(cut.at, zone)} · ${cut.hollow}`,
        }))
      : games.map((game) => ({
          value: JSON.stringify([game.gameId, game.at]),
          ref: game.gameId,
          at: game.at,
          label: `${game.practice ? "Practice" : "Game"} · ${when(game.at, zone)}`,
        }));
  const suggestion = options.find((option) => option.value === selected);
  const manual = entry ? entry.kind === "outing" : selected === "other";

  function changes(): SkateLog {
    if (remove && editing) return removeFromLog(log, editing.id);
    if (editor.kind === "pair")
      return savePair(log, name, Number(interval), pair?.id);
    let choice: SkateChoice;
    if (manual) {
      const at = localSeconds(local.date, local.time, zone);
      if (at === null) throw new Error("Choose a valid date and time.");
      choice = entry
        ? { kind: "edit", id: entry.id, at }
        : { kind: "outing", at };
    } else if (entry) {
      choice = { kind: "edit", id: entry.id };
    } else if (suggestion) {
      choice = {
        kind: editor.kind === "cut" ? "cut" : "game",
        ref: suggestion.ref,
        at: suggestion.at,
      };
    } else throw new Error("Choose an entry.");
    return saveSkate(log, data, pairId, choice, now());
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const next = changes();
      await writeSkates(storageKey, before, next);
      onSave(next);
    } catch (issue) {
      setError(
        issue instanceof Error ? issue : new Error("Couldn’t save changes."),
      );
      setBusy(false);
    }
  }

  if (remove && editing)
    return (
      <ConfirmDialog
        title={
          pair ? `Remove ${pair.name} and its entries?` : `${removeAction}?`
        }
        confirm={removeAction}
        cancel="Keep"
        tone="danger"
        busy={busy}
        error={error}
        onClose={() => setRemove(false)}
        onConfirm={() => void save()}
      />
    );

  const form = "player-skate-editor";
  return (
    <Layer
      title={action}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={
              busy ||
              (editor.kind !== "pair" &&
                (!pairId || (!entry && !manual && !suggestion)))
            }
          >
            {editing ? "Save changes" : action}
          </Button>
        </>
      }
    >
      <Form
        id={form}
        className="player-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {editor.kind === "pair" ? (
          <>
            <TextField
              label="Pair name on this device"
              maxLength={MAX_PAIR_NAME}
              required
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <NumberField
              label="Outings between sharpenings"
              required
              min={1}
              max={MAX_INTERVAL}
              step={1}
              inputMode="numeric"
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
            />
          </>
        ) : (
          <>
            <SelectField
              label="Pair"
              options={log.pairs.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
              value={pairId}
              onValueChange={(id) => {
                setPairId(id);
                if (editor.kind === "cut") setSelected("");
              }}
              empty="Choose a pair"
              required
            />
            {entry && !manual ? (
              <p>
                {labels[entry.kind]} · {when(entry.at, zone)}
              </p>
            ) : !entry && (options.length > 0 || editor.kind === "cut") ? (
              <SelectField
                label={
                  editor.kind === "cut" ? "Completed sharpening" : "Outing"
                }
                options={
                  editor.kind === "cut"
                    ? options
                    : [{ value: "other", label: "Other outing" }, ...options]
                }
                value={selected}
                onValueChange={setSelected}
                required
                empty={
                  options.length
                    ? "Choose a sharpening"
                    : "No sharpenings to link"
                }
                disabled={!options.length}
              />
            ) : null}
            {manual ? (
              <DateTimeField
                label={`Skated (${zoneLabel(zone)})`}
                value={local}
                onValueChange={setLocal}
                timeZone={zone}
                required
              />
            ) : null}
          </>
        )}
        {editing && (
          <Button
            variant="quiet"
            disabled={busy}
            onClick={() => {
              setError(null);
              setRemove(true);
            }}
          >
            {removeAction}
          </Button>
        )}
        {error && <Notice tone="error">{error.message}</Notice>}
      </Form>
    </Layer>
  );
}

function OwnedLog({
  data,
  storageKey,
  shortcut,
  requested,
}: {
  data: Data;
  storageKey: string;
  shortcut: boolean;
  requested?: string;
}) {
  const navigate = useNavigate();
  const detail = usePageDetail("skates");
  const snapshot = useSyncExternalStore(subscribeSkates, () =>
    skateSnapshot(storageKey),
  );
  const saved = useMemo(() => parseSkates(snapshot), [snapshot]);
  const log = useMemo(() => saved && reconcileCuts(saved, data), [data, saved]);
  const [screen, setScreen] = useState<Editor | null>(() =>
    !shortcut
      ? null
      : log?.pairs.length
        ? { kind: "outing", requested }
        : { kind: "pair", thenLog: true },
  );
  const [correctionFailed, setCorrectionFailed] = useState(false);
  useEffect(() => {
    if (log && log !== saved && snapshot !== undefined)
      void writeSkates(storageKey, snapshot, log).catch(() =>
        setCorrectionFailed(true),
      );
  }, [log, saved, snapshot, storageKey]);

  if (!log || snapshot === undefined)
    return (
      <Notice tone="error">Can’t open the skate log on this device.</Notice>
    );

  function close() {
    setScreen(null);
    if (detail.value === "history") detail.close();
    if (shortcut)
      void navigate({
        to: playerPaths.sharpening,
        search: playerSearch(data.guildId),
        replace: true,
        resetScroll: false,
      });
  }

  const pairs = pairSummaries(log);
  const canLink = pairs.some(
    ({ id }) => suggestions(log, data, id).cuts.length > 0,
  );
  return (
    <Panel
      title="Skate log"
      className="player-sharp__panel player-sharp__skates"
      actions={
        <Button
          aria-haspopup="dialog"
          onClick={() => setScreen({ kind: "pair" })}
        >
          Add pair
        </Button>
      }
    >
      {!pairs.length && (
        <p className="player-facts">
          <Fact>Track outings between sharpenings.</Fact>
        </p>
      )}
      {(pairs.length > 0 || log.entries.length > 0 || correctionFailed) && (
        <ul className="player-rows">
          {pairs.map((pair) => (
            <li className="player-sharp__skate" key={pair.id}>
              <div>
                <p className="player-row__title">{pair.name}</p>
                <p className="player-facts">
                  <Fact>
                    {pair.count} of {plural(pair.interval, "outing")}
                  </Fact>
                  {pair.dueKey && (
                    <Fact>
                      <Badge tone="warning">Sharpening due</Badge>
                    </Fact>
                  )}
                </p>
              </div>
              <Button onClick={() => setScreen({ kind: "pair", pair })}>
                Edit pair
              </Button>
            </li>
          ))}
          {pairs.length > 0 && (
            <li className="player-sharp__skate">
              <Button
                variant="ink"
                onClick={() => setScreen({ kind: "outing" })}
              >
                Log a skate
              </Button>
              {canLink && (
                <Button onClick={() => setScreen({ kind: "cut" })}>
                  Link sharpening
                </Button>
              )}
            </li>
          )}
          {log.entries.length > 0 && (
            <li className="player-sharp__skate">
              <Button variant="quiet" onClick={() => detail.open("history")}>
                View log
              </Button>
            </li>
          )}
          {correctionFailed && log !== saved && (
            <li className="player-sharp__skate">
              <Notice tone="error">Couldn’t update the skate log.</Notice>
            </li>
          )}
        </ul>
      )}
      {!screen && detail.value === "history" ? (
        <EntryList
          log={log}
          zone={data.timeZone}
          onClose={close}
          edit={(entry) =>
            setScreen({ kind: entry.kind === "cut" ? "cut" : "outing", entry })
          }
        />
      ) : screen && (log === saved || correctionFailed) ? (
        <LogEditor
          key={screen.kind}
          data={data}
          editor={screen}
          log={log}
          storageKey={storageKey}
          snapshot={snapshot}
          onClose={close}
          onSave={(next) => {
            if (screen.kind === "pair" && screen.thenLog)
              setScreen({ kind: "outing", requested: next.pairs.at(-1)?.id });
            else if (
              screen.kind !== "pair" &&
              screen.entry &&
              next.entries.length
            )
              setScreen(null);
            else {
              close();
              if (shortcut && screen.kind === "outing") toast("Outing logged.");
            }
          }}
        />
      ) : null}
    </Panel>
  );
}

export function SkateLogSection({ data }: { data: Data }) {
  const { guild } = useWorkspace();
  const profile = useQuery({ ...profileQuery(guild), enabled: false });
  const search = useSearch({ strict: false });
  const owner = profile.data?.profile.discord_id;
  if (
    !owner ||
    profile.data?.guildId !== guild ||
    data.guildId !== guild ||
    data.viewer?.discordId !== owner
  )
    return null;
  const key = skateStorageKey(guild, owner);
  const shortcut = search.skates === "log";
  return (
    <OwnedLog
      key={JSON.stringify([key, search.skates, search.pair])}
      storageKey={key}
      data={data}
      shortcut={shortcut}
      requested={search.pair}
    />
  );
}
