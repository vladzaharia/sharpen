import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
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
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { WALK_IN } from "../../../src/copy";
import { legacyAppOrigin, originOf } from "../../../src/hosts";
import { labelCode } from "../../../src/labels";
import { CANONICAL_ORIGIN } from "../../../src/origin";
import type { Profile } from "../../../src/profiles";
import { sessionReview } from "../../../src/sharpening/work";
import {
  ApiError,
  type EventRoster,
  get,
  type LabelDetails,
  type Server,
} from "../../client";
import { PlayerPicker } from "../../player";
import { grindPaths } from "../../routes";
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
import { useCurrentPage } from "../../use-current-page";
import { SignIn, scopedSearch } from "../../workspace";
import { MyAppsLink } from "../directory";
import { OldPage } from "../frame";
import { type CameraFault, decodeQr, useCamera } from "./camera";
import { orderedReservations } from "./roster";
import { ScanReview } from "./scan-review";

type ScannerView =
  | { kind: "work" | "options" | "people" | "code" | "idle" | "loading" }
  | { kind: "invalid"; message: string; status?: number }
  | { kind: "camera"; fault: CameraFault }
  | { kind: "switch"; code: string; guild: string; name: string }
  | { kind: "unassigned"; code: string; guild: string }
  | { kind: "review"; player: string };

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

type EntryMode = "camera" | "options" | "people" | "code" | "image";
export function ScannerExperience({
  guild,
  servers,
  directCode,
  target,
  roster,
  error,
  retry,
  children,
  onStart,
  onChange,
  onExit,
  bare = false,
}: {
  guild: string;
  servers: Server[];
  directCode?: string;
  target: WorkTarget;
  roster?: EventRoster;
  error: Error | null;
  retry: () => void;
  children: (
    enter: (entry: EntryMode) => void,
    pick: (player: Profile) => void,
    view: ScannerView["kind"],
  ) => ReactNode;
  onStart: () => void;
  onChange: () => void;
  onExit: () => void;
  /** The bench under it is a page by itself, up to every edge. */
  bare?: boolean;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const eventName = roster?.description;
  const router = useRouter();
  const isCurrent = useCurrentPage();
  const scanKey = [guild, target.kind === "event" ? target.id : ""].join(":");
  const scanning = useLocation({
    select: (l) => l.state.grindScan === scanKey,
  });
  const previous = useRef(scanning);
  function startEntry() {
    if (!directCode && !scanning)
      void navigate({
        to: ".",
        search: true,
        hash: true,
        state: (current) => ({ ...current, grindScan: scanKey }),
        resetScroll: false,
        hashScrollIntoView: false,
      });
    onStart();
  }
  const [view, setView] = useState<ScannerView>({
    kind: directCode ? "loading" : "work",
  });
  const [armed, setArmed] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const [receipt, setReceipt] = useState("");
  const [startedDirect, setStartedDirect] = useState(false);
  const [typedCode, setTypedCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const attempt = useRef<AbortController | undefined>(undefined);
  const image = useRef<HTMLInputElement>(null);
  const camera = useCamera(
    armed,
    armed && !error && view.kind === "idle",
    (value) => void lookup(value),
  );
  useEffect(() => () => attempt.current?.abort(), []);

  useLayoutEffect(() => {
    // Back cancels every outstanding lookup and tears down the camera. Forward
    // and reload never restart a permission prompt without a user action.
    if (previous.current && !scanning) {
      attempt.current?.abort();
      setArmed(false);
      setView({ kind: "work" });
    }
    previous.current = scanning;
  }, [scanning]);
  function returnToWork() {
    attempt.current?.abort();
    setArmed(false);
    setView({ kind: "work" });
    if (scanning && !directCode) router.history.back();
    else if (directCode) {
      void navigate({
        to: target.kind === "event" ? "/apps/sharpening" : grindPaths.walkIn,
        search: scopedSearch(
          search,
          guild,
          target.kind === "event" ? { event: target.id } : {},
        ),
        replace: true,
      });
    }
  }
  function dismiss() {
    attempt.current?.abort();
    if (armed) setView({ kind: "idle" });
    else returnToWork();
  }
  useEffect(() => {
    if (view.kind === "work" && opener.current?.isConnected) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [view.kind]);
  function fail(error: unknown) {
    if (error instanceof ApiError && [401, 403].includes(error.status))
      setArmed(false);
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
    if (
      data.guildId !== owner ||
      data.label.code.toUpperCase() !== code.toUpperCase()
    )
      throw new ApiError("Label unavailable.", 403);
    if (!data.profile) setView({ kind: "unassigned", code, guild: owner });
    else setView({ kind: "review", player: data.profile.discord_id });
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
  function pick(profile: Profile) {
    if (view.kind === "work") {
      if (document.activeElement instanceof HTMLElement)
        opener.current = document.activeElement;
      startEntry();
    }
    attempt.current?.abort();
    setReceipt("");
    setView({ kind: "review", player: profile.discord_id });
  }
  function start() {
    camera.clearError();
    setArmed(true);
    setView({ kind: "idle" });
  }
  function enter(entry: EntryMode) {
    if (document.activeElement instanceof HTMLElement)
      opener.current = document.activeElement;
    setReceipt("");
    if (entry === "image") {
      image.current?.click();
      return;
    }
    startEntry();
    if (entry === "camera") start();
    else setView({ kind: entry });
  }
  // The bar's Scan is a link, `?scan=1`. The entry it made becomes the open scanner, so Back
  // closes it and returns to where Scan was pressed.
  const asked = search.scan;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each press of the link
  useEffect(() => {
    if (!asked) return;
    void navigate({
      to: ".",
      search: (current) => ({ ...current, scan: undefined }),
      hash: true,
      replace: true,
      state: (current) => ({ ...current, grindScan: scanKey }),
      resetScroll: false,
      hashScrollIntoView: false,
    });
    setReceipt("");
    onStart();
    start();
  }, [asked]);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        view.kind === "idle" &&
        !document.querySelector('[role="dialog"]')
      ) {
        event.preventDefault();
        returnToWork();
        return;
      }
      if (
        !guild ||
        error ||
        event.defaultPrevented ||
        event.isComposing ||
        event.key !== "/" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      if (
        view.kind === "work" &&
        // The passive tour invitation dismisses on focus elsewhere. Keep
        // the shortcut available until a tour or a real task takes focus.
        !document.querySelector(
          'dialog[open],[role="dialog"]:not(.coach--offer),[role="alertdialog"],[role="menu"]',
        )
      ) {
        event.preventDefault();
        const find = document.querySelector<HTMLInputElement>(
          '[data-tour="grind-find"] input[type=search]',
        );
        if (find) find.focus();
        else enter("people");
      } else if (view.kind === "idle" || view.kind === "options") {
        event.preventDefault();
        setView({ kind: "people" });
      }
    };
    // Heard before the frame's search, which shares the "/" key: at the bench it finds a player.
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  });
  useEffect(() => {
    if (directCode && !startedDirect) {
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
      if (view.kind === "idle")
        setView({ kind: "camera", fault: camera.error });
    }
  }, [camera.error, armed, view.kind]);
  async function loadImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (view.kind === "work") startEntry();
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
  const progress = roster && sessionReview(roster);
  const nextUp =
    roster && orderedReservations(roster).find((r) => !r.completed_at);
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
        <Button
          variant="quiet"
          onClick={() => {
            attempt.current?.abort();
            setArmed(false);
            setView({ kind: "work" });
            onChange();
          }}
        >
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
        {target.kind === "event" && (
          <Link
            className="button"
            to={grindPaths.sessions}
            replace={scanning}
            search={scopedSearch(search, guild, { session: target.id })}
          >
            <CalendarDays size={17} aria-hidden /> Session details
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
      <Button
        variant="quiet"
        onClick={() => {
          onExit();
          returnToWork();
        }}
      >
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
        {target.kind === "event" && (
          <span className="scanner-status">
            {eventName}
            {progress &&
              ` · ${progress.reviewed} of ${progress.total} reviewed`}
            {nextUp &&
              ` · Next ${nextUp.number ? `#${nextUp.number} ` : ""}${nextUp.name}`}
          </span>
        )}
        <div className="scan-footer">
          <Button className="scan-cancel" onClick={returnToWork}>
            Cancel
          </Button>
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
  const page = (
    <>
      <div hidden={armed} inert={armed}>
        {children(enter, (player) => void pick(player), view.kind)}
      </div>
      {armed && (
        <div className="grind-camera">
          <h1 className="sr-only">Skate label scanner</h1>
          <video ref={camera.video} playsInline muted autoPlay aria-hidden />
          {dock && <div className="app-dock">{dock}</div>}
        </div>
      )}
      {view.kind === "options" && (
        <Sheet title="Scan skates" onClose={dismiss}>
          {options}
          <MyAppsLink guild={guild} />
        </Sheet>
      )}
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
              <Button variant="primary" onClick={start}>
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
                  replace: scanning,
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
              to={grindPaths.labels}
              replace={scanning}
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
        <ScanReview
          key={view.player}
          player={view.player}
          guild={guild}
          target={target}
          roster={roster}
          error={error}
          retry={retry}
          onDenied={() => setArmed(false)}
          onClose={dismiss}
          onSaved={(message, name) => {
            const text = `${name} · ${message}`;
            if (!armed)
              toast(text, message === "Not sharpened." ? "neutral" : "success");
            if (!isCurrent()) return;
            setReceipt(text);
            if (armed) setView({ kind: "idle" });
            else returnToWork();
          }}
          onNext={armed ? dismiss : undefined}
          onFind={armed ? toPeople : undefined}
          onOptions={armed ? toOptions : undefined}
        />
      )}
    </>
  );
  if (bare) return page;
  return (
    <OldPage
      title={
        directCode
          ? "Skate label"
          : target.kind === "event"
            ? "Tonight’s session"
            : WALK_IN
      }
      kind="own"
    >
      {page}
    </OldPage>
  );
}
