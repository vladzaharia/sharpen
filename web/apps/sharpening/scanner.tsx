import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  CalendarDays,
  Camera,
  Check,
  ImageUp,
  Keyboard,
  Pencil,
  ScanLine,
  Search,
  SlidersHorizontal,
  VideoOff,
} from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { APP_NAMES } from "../../../src/core/app-names";
import { legacyAppOrigin, originOf } from "../../../src/hosts";
import { labelCode } from "../../../src/labels";
import { CANONICAL_ORIGIN } from "../../../src/origin";
import type { Profile } from "../../../src/profiles";
import {
  ApiError,
  get,
  type LabelDetails,
  type ProfileContext,
  type Server,
} from "../../client";
import { serviceOrder, useEventRoster } from "../../event-reservations";
import { PlayerPicker, PlayerWorkSheet } from "../../player";
import { labelFailure, ScanResult } from "../../scan-result";
import type { WorkTarget } from "../../sharpening";
import {
  Button,
  Field,
  Form,
  formData,
  Notice,
  Pending,
  Sheet,
  toast,
} from "../../ui";
import { SignIn, scopedSearch } from "../../workspace";
import { AppShell } from "../shell";
import { type CameraFault, decodeQr, useCamera } from "./camera";

type ScannerView =
  | { kind: "options" | "people" | "code" | "idle" | "loading" }
  | { kind: "invalid"; message: string; status?: number }
  | { kind: "camera"; fault: CameraFault }
  | { kind: "switch"; code: string; guild: string; name: string }
  | { kind: "unassigned"; code: string; guild: string }
  | { kind: "review"; context: ProfileContext };

const SCAN_ERROR = "Use a Sharpen QR label.";
const CODE_ERROR = "Enter a 12-character label code.";

function parseCode(input: string) {
  const text = input.trim();
  if (!text) throw new Error(CODE_ERROR);
  if (/^https?:/i.test(text)) {
    const legacy = legacyAppOrigin(location.origin, "sharpening");
    const code = labelCode(text, [
      location.origin,
      CANONICAL_ORIGIN,
      originOf(location.origin, "sharpening"),
      ...(legacy ? [legacy] : []),
    ]);
    if (!code) throw new Error(SCAN_ERROR);
    return code;
  }
  const code = text.toUpperCase();
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(code)) throw new Error(CODE_ERROR);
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
  const [typedCode, setTypedCode] = useState("");
  const [codeError, setCodeError] = useState("");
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
  async function lookup(value: string, typed = false) {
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
      if (signal.aborted) return;
      if (typed && error instanceof ApiError && error.status === 404) {
        // A typo stays in the field, with the reason under it.
        setCodeError(error.message);
        setView({ kind: "code" });
      } else fail(error);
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
      setView({ kind: "camera", fault: camera.error });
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
    formData(event);
    try {
      parseCode(typedCode);
    } catch (error) {
      setCodeError(error instanceof Error ? error.message : CODE_ERROR);
      return;
    }
    setCodeError("");
    void lookup(typedCode, true);
  }
  function retryCamera() {
    camera.clearError();
    setArmed(true);
    setView({ kind: "idle" });
  }
  const rosterQuery = useEventRoster(
    guild,
    run.target.kind === "event" ? run.target.id : "",
    run.target.kind === "event",
  );
  const roster = rosterQuery.isError ? undefined : rosterQuery.data;
  const done = roster?.reservations.filter((r) => r.completed_at).length ?? 0;
  const nextUp = roster?.reservations
    .filter((r) => !r.completed_at)
    .sort((a, b) => serviceOrder(a) - serviceOrder(b) || a.slot - b.slot)[0];
  const returnSearch = scopedSearch(search, guild);
  const toOptions = () => setView({ kind: "options" });
  const toPeople = () => setView({ kind: "people" });
  /** What resolves an empty result: back to the camera, or start it. */
  const next = (
    <Button variant="primary" onClick={armed ? dismiss : start}>
      <ScanLine size={18} aria-hidden /> {armed ? "Scan next" : "Start camera"}
    </Button>
  );
  const options = (
    <>
      <div className="actions spread">
        <strong>{eventName || "Walk-in"}</strong>
        <Button variant="quiet" onClick={onChange}>
          <Pencil size={16} aria-hidden /> Change
        </Button>
      </div>
      {!camera.ready ? (
        <Button variant="primary" disabled={!guild} onClick={start}>
          <Camera size={18} aria-hidden /> Start camera
        </Button>
      ) : (
        <Button variant="primary" onClick={dismiss}>
          <ScanLine size={18} aria-hidden /> Resume scanning
        </Button>
      )}
      <div className="scan-grid">
        <Button disabled={!guild} onClick={toPeople}>
          <Search size={17} aria-hidden /> Find player
        </Button>
        <Button disabled={!guild} onClick={() => setView({ kind: "code" })}>
          <Keyboard size={17} aria-hidden /> Enter code
        </Button>
        <Button disabled={!guild} onClick={() => image.current?.click()}>
          <ImageUp size={17} aria-hidden /> Scan image
        </Button>
        {run.target.kind === "event" && (
          <Link
            className="button"
            to="/events/$eventId"
            params={{ eventId: run.target.id }}
            search={returnSearch}
          >
            <CalendarDays size={17} aria-hidden /> Event view
          </Link>
        )}
        {armed && (
          <Button
            onClick={() => {
              setArmed(false);
              setView({ kind: "options" });
            }}
          >
            <VideoOff size={17} aria-hidden /> Stop camera
          </Button>
        )}
      </div>
      <Button variant="quiet" onClick={onExit}>
        Exit scanner
      </Button>
    </>
  );
  const dock =
    view.kind === "idle" ? (
      <>
        <span className="scanner-status" role="status">
          {receipt ? (
            <>
              <Check size={17} aria-hidden /> {receipt}
            </>
          ) : camera.ready ? null : (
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
        <div className="scan-footer">
          <Button onClick={toPeople}>
            <Search size={17} aria-hidden /> Find player
          </Button>
          <Button onClick={toOptions}>
            <SlidersHorizontal size={17} aria-hidden /> Options
          </Button>
        </div>
      </>
    ) : undefined;
  const result = { onFind: toPeople, onOptions: toOptions, onClose: dismiss };
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label="Skate label scanner"
      dock={dock}
      options={
        view.kind === "options"
          ? { title: "Scan skates", onClose: dismiss, children: options }
          : undefined
      }
    >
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
      {view.kind === "people" && (
        <Sheet title="Find player" onClose={dismiss}>
          <PlayerPicker
            guild={guild}
            onPick={(player) => void pick(player)}
            focusOnMount
          />
          {!armed && (
            <Button variant="quiet" onClick={toOptions}>
              <SlidersHorizontal size={17} aria-hidden /> Options
            </Button>
          )}
        </Sheet>
      )}
      {view.kind === "code" && (
        <Sheet title="Enter code" onClose={dismiss}>
          <Form className="stack" onSubmit={typed}>
            <Field label="Label code or URL" error={codeError}>
              <input
                name="code"
                value={typedCode}
                onChange={(event) => {
                  setTypedCode(event.target.value);
                  setCodeError("");
                }}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
              />
            </Field>
            <Button type="submit" variant="primary">
              Look up
            </Button>
          </Form>
        </Sheet>
      )}
      {view.kind === "loading" && (
        <Sheet title="Looking up label" onClose={dismiss}>
          <Pending />
        </Sheet>
      )}
      {view.kind === "invalid" && (
        <ScanResult
          title={labelFailure(view.status, view.message).title}
          primary={view.status === 401 ? <SignIn /> : next}
          {...result}
        >
          {labelFailure(view.status, view.message).text && (
            <Notice tone="error">
              {labelFailure(view.status, view.message).text}
            </Notice>
          )}
        </ScanResult>
      )}
      {view.kind === "camera" && (
        <ScanResult
          title={view.fault === "blocked" ? "Camera blocked" : "No camera"}
          primary={
            view.fault === "blocked" ? (
              <Button variant="primary" onClick={retryCamera}>
                <Camera size={18} aria-hidden /> Try again
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={() => setView({ kind: "code" })}
              >
                <Keyboard size={18} aria-hidden /> Enter code
              </Button>
            )
          }
          {...result}
        >
          {view.fault === "blocked" && (
            <Notice tone="error">Allow camera access in the browser.</Notice>
          )}
        </ScanResult>
      )}
      {view.kind === "switch" && (
        <ScanResult
          title={view.name}
          primary={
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
          }
          {...result}
        >
          <Notice tone="warning">This label uses a different server.</Notice>
        </ScanResult>
      )}
      {view.kind === "unassigned" && (
        <ScanResult
          title="Unassigned label"
          primary={
            <Link
              className="button button--primary"
              to="/labels"
              search={scopedSearch(search, view.guild, { code: view.code })}
            >
              Assign label
            </Link>
          }
          {...result}
        >
          <dl className="scan-code">
            <dt>Label</dt>
            <dd>{view.code}</dd>
          </dl>
        </ScanResult>
      )}
      {view.kind === "review" && (
        <PlayerWorkSheet
          context={view.context}
          target={run.target}
          eventName={eventName}
          onClose={dismiss}
          onSaved={(message, name) => {
            const text = `${name} · ${message}`;
            setReceipt(text);
            if (!armed) toast(text);
            setView({ kind: armed ? "idle" : "options" });
          }}
          onNext={armed ? dismiss : start}
          onFind={toPeople}
          onOptions={toOptions}
        />
      )}
    </AppShell>
  );
}
