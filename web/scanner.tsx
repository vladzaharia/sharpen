import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Camera, Check, Keyboard, ScanLine } from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Profile } from "../src/profiles";
import { decodeQr, useCamera } from "./camera";
import {
  ApiError,
  get,
  type LabelDetails,
  type ProfileContext,
  type Server,
} from "./client";
import { serviceOrder, useEventRoster } from "./event-reservations";
import { PlayerPicker, PlayerWorkSheet } from "./player";
import type { WorkTarget } from "./sharpening";
import { Button, Field, formData, Notice, Pending, Sheet } from "./ui";
import { SignIn, scopedSearch } from "./workspace";

type ScannerView =
  | { kind: "options" | "people" | "code" | "idle" | "loading" }
  | { kind: "invalid"; message: string; status?: number }
  | { kind: "switch"; code: string; guild: string; name: string }
  | { kind: "unassigned"; code: string; guild: string }
  | { kind: "review"; context: ProfileContext };

function parseCode(input: string) {
  const text = input.trim();
  if (/^https?:/i.test(text)) {
    const url = new URL(text);
    if (![location.origin, "https://sharpen.vlad.gg"].includes(url.origin))
      throw new Error("Use a Sharpen QR label.");
    const code = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(url.pathname)?.[1];
    if (!code) throw new Error("Use a Sharpen QR label.");
    return code.toUpperCase();
  }
  const code = text.toUpperCase();
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code))
    throw new Error("Enter a valid 12-character label code.");
  return code;
}

export type EntryMode = "camera" | "options" | "people" | "label";
export type Run = { target: WorkTarget; entry: EntryMode };
export function ScannerExperience({
  guild,
  servers,
  directCode,
  run,
  eventName,
  onChange,
  onExit,
}: {
  guild: string;
  servers: Server[];
  directCode?: string;
  run: Run;
  eventName?: string;
  onChange: () => void;
  onExit: () => void;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const [view, setView] = useState<ScannerView>({
    kind:
      run.entry === "label"
        ? "loading"
        : run.entry === "camera"
          ? "idle"
          : run.entry,
  });
  const [armed, setArmed] = useState(run.entry === "camera");
  const [receipt, setReceipt] = useState("");
  const [startedDirect, setStartedDirect] = useState(false);
  const attempt = useRef<AbortController | undefined>(undefined);
  const image = useRef<HTMLInputElement>(null);
  const camera = useCamera(
    armed,
    armed && view.kind === "idle",
    (value) => void lookup(value),
  );
  useEffect(() => () => attempt.current?.abort(), []);

  function dismiss() {
    attempt.current?.abort();
    if (!armed && view.kind === "options") {
      onExit();
      return;
    }
    setView({ kind: armed ? "idle" : "options" });
  }
  function fail(error: unknown) {
    setView({
      kind: "invalid",
      message:
        error instanceof Error
          ? error.message
          : "Unable to look up this label.",
      status: error instanceof ApiError ? error.status : undefined,
    });
  }
  function begin() {
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    setReceipt("");
    setView({ kind: "loading" });
    return controller;
  }
  async function resolve(code: string, owner: string, signal: AbortSignal) {
    const data = await get<LabelDetails>("/api/label-details", {
      guild: owner,
      values: { code },
      signal,
    });
    if (signal.aborted) return;
    if (!data.profile) setView({ kind: "unassigned", code, guild: owner });
    else {
      const context = await get<ProfileContext>("/api/profile", {
        guild: owner,
        values: { id: data.profile.discord_id },
        signal,
      });
      if (!signal.aborted) setView({ kind: "review", context });
    }
  }
  async function lookup(value: string) {
    const { signal } = begin();
    try {
      const code = parseCode(value);
      const owner = await get<{ guildId: string }>("/api/label", {
        values: { code },
        signal,
      });
      if (signal.aborted) return;
      if (owner.guildId !== guild) {
        const other = servers.find((entry) => entry.id === owner.guildId);
        if (!other)
          throw new ApiError("Operator access required for this label.", 403);
        setView({
          kind: "switch",
          code,
          guild: owner.guildId,
          name: other.name,
        });
        return;
      }
      await resolve(code, owner.guildId, signal);
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  }
  async function pick(profile: Profile) {
    const { signal } = begin();
    try {
      const context = await get<ProfileContext>("/api/profile", {
        guild,
        values: { id: profile.discord_id },
        signal,
      });
      if (!signal.aborted) setView({ kind: "review", context });
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  }
  function start() {
    setArmed(true);
    setView({ kind: "idle" });
  }
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        !guild ||
        event.isComposing ||
        event.key !== "/" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      if (view.kind === "idle" || view.kind === "options") {
        event.preventDefault();
        setView({ kind: "people" });
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [guild, view.kind]);
  useEffect(() => {
    if (directCode && !startedDirect && run.entry === "label") {
      setStartedDirect(true);
      const { signal } = begin();
      void resolve(directCode, guild, signal).catch((error) => {
        if (!signal.aborted) fail(error);
      });
    }
  });
  useEffect(() => {
    if (camera.error && armed) {
      setArmed(false);
      setView({ kind: "invalid", message: camera.error });
    }
  }, [camera.error, armed]);
  async function loadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const { signal } = begin();
    try {
      if (file.size > 12 * 1024 * 1024)
        throw new Error("Choose an image under 12 MB.");
      const bitmap = await createImageBitmap(file);
      try {
        const code = await decodeQr(bitmap, bitmap.width, bitmap.height);
        if (signal.aborted) return;
        if (!code) throw new Error("No QR code found.");
        await lookup(code);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (!signal.aborted) fail(error);
    }
  }
  function typed(event: FormEvent<HTMLFormElement>) {
    const values = formData(event);
    void lookup(String(values.get("code") ?? ""));
  }
  const roster = useEventRoster(
    guild,
    run.target.kind === "event" ? run.target.id : "",
    run.target.kind === "event",
  ).data;
  const done = roster?.reservations.filter((r) => r.completed_at).length ?? 0;
  const nextUp = roster?.reservations
    .filter((r) => !r.completed_at)
    .sort((a, b) => serviceOrder(a) - serviceOrder(b) || a.slot - b.slot)[0];
  const returnSearch = scopedSearch(search, guild);
  const eventLink = run.target.kind === "event" && (
    <Link
      className="button button--quiet"
      to="/events/$eventId"
      params={{ eventId: run.target.id }}
      search={returnSearch}
    >
      Event view
    </Link>
  );
  const options = (
    <>
      <div className="actions spread">
        <strong>{eventName || "Ad-hoc"}</strong>
        <Button variant="quiet" onClick={onChange}>
          Change
        </Button>
      </div>
      {eventLink}
      {!camera.ready ? (
        <Button variant="primary" disabled={!guild} onClick={start}>
          <Camera size={18} aria-hidden /> Start camera
        </Button>
      ) : (
        <Button variant="primary" onClick={dismiss}>
          <ScanLine size={18} aria-hidden /> Resume scanning
        </Button>
      )}
      <Button disabled={!guild} onClick={() => setView({ kind: "people" })}>
        <Keyboard size={18} aria-hidden /> Find player
      </Button>
      <Button disabled={!guild} onClick={() => image.current?.click()}>
        Scan image
      </Button>
      <Button disabled={!guild} onClick={() => setView({ kind: "code" })}>
        Enter label code
      </Button>
      {armed && (
        <Button
          onClick={() => {
            setArmed(false);
            setView({ kind: "options" });
          }}
        >
          Stop camera
        </Button>
      )}
      <Button variant="quiet" onClick={onExit}>
        Exit scanner
      </Button>
    </>
  );
  return (
    <main className="scanner" id="main" aria-label="Skate label scanner">
      <video ref={camera.video} playsInline muted autoPlay aria-hidden />
      <input
        ref={image}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => void loadImage(event)}
        aria-label="Scan label image"
      />
      {view.kind === "idle" && (
        <div className="scanner-dock">
          <span className="scanner-status" role="status">
            {receipt ? (
              <>
                <Check size={17} aria-hidden /> {receipt}
              </>
            ) : camera.ready ? (
              "Scanner ready"
            ) : (
              "Starting camera…"
            )}
          </span>
          {run.target.kind === "event" && (
            <span className="scanner-status">
              {roster
                ? `${eventName} · ${done + roster.walkups.length} / ${roster.reservations.length + roster.walkups.length}${nextUp ? ` · Next ${nextUp.number ? `${nextUp.number} ` : ""}${nextUp.name}` : ""}`
                : `${eventName} · …`}
            </span>
          )}
          <Button variant="quiet" onClick={() => setView({ kind: "people" })}>
            Find player
          </Button>
          <Button variant="quiet" onClick={() => setView({ kind: "options" })}>
            Options
          </Button>
        </div>
      )}
      {view.kind === "options" && (
        <Sheet title="Scan skates" onClose={dismiss}>
          {options}
        </Sheet>
      )}
      {view.kind === "people" && (
        <Sheet title="Find player" onClose={dismiss}>
          <PlayerPicker
            guild={guild}
            onPick={(player) => void pick(player)}
            focusOnMount
          />
          {!armed && (
            <Button
              variant="quiet"
              onClick={() => setView({ kind: "options" })}
            >
              Scanner options
            </Button>
          )}
        </Sheet>
      )}
      {view.kind === "code" && (
        <Sheet title="Enter label code" onClose={dismiss}>
          <form className="inline-form" onSubmit={typed}>
            <Field label="Label code or URL">
              <input name="code" autoComplete="off" required />
            </Field>
            <Button type="submit" variant="primary">
              Look up
            </Button>
          </form>
        </Sheet>
      )}
      {view.kind === "loading" && (
        <Sheet title="Looking up label" onClose={dismiss}>
          <Pending />
        </Sheet>
      )}
      {view.kind === "invalid" && (
        <Sheet
          title={view.status === 403 ? "Operator access required" : "Scanner"}
          onClose={dismiss}
        >
          <Notice tone="error">{view.message}</Notice>
          <div className="actions">
            {view.status === 401 ? (
              <SignIn />
            ) : (
              <Button variant="primary" onClick={dismiss}>
                {armed ? "Scan next" : "Scanner options"}
              </Button>
            )}
            <Button onClick={() => setView({ kind: "people" })}>
              Find player
            </Button>
          </div>
        </Sheet>
      )}
      {view.kind === "switch" && (
        <Sheet title={view.name} onClose={dismiss}>
          <Notice tone="warning">This label uses a different server.</Notice>
          <div className="actions">
            <Button
              variant="primary"
              onClick={() => {
                void navigate({
                  to: "/s/$code",
                  params: { code: view.code },
                  search: scopedSearch(search, view.guild),
                });
              }}
            >
              Open result
            </Button>
            <Button onClick={dismiss}>Scan next</Button>
          </div>
        </Sheet>
      )}
      {view.kind === "unassigned" && (
        <Sheet title="Unassigned label" onClose={dismiss}>
          <code>{view.code}</code>
          <div className="actions">
            <Link
              className="button button--primary"
              to="/labels"
              search={scopedSearch(search, view.guild, { code: view.code })}
            >
              Assign label
            </Link>
            <Button onClick={armed ? dismiss : start}>Scan next</Button>
          </div>
        </Sheet>
      )}
      {view.kind === "review" && (
        <PlayerWorkSheet
          context={view.context}
          target={run.target}
          eventName={eventName}
          onClose={dismiss}
          onSaved={(message) => {
            setReceipt(message);
            setView({ kind: armed ? "idle" : "options" });
          }}
          actions={(busy) =>
            !armed && (
              <Button onClick={start} disabled={busy}>
                <ScanLine size={16} aria-hidden /> Scan next
              </Button>
            )
          }
        />
      )}
      {receipt && !armed && view.kind === "options" && (
        <div className="sr-only" role="status">
          {receipt}
        </div>
      )}
    </main>
  );
}
