import {
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Profile } from "../../../src/profiles";
import {
  ApiError,
  type EventRoster,
  get,
  type LabelDetails,
  type Server,
} from "../../client";
import { useSignal } from "../../offline/signal";
import { grindPaths, routePaths } from "../../routes";
import type { WorkTarget } from "../../sharpening";
import { SideArea, useSide } from "../../shell/area";
import { toast } from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch } from "../../workspace";
import { UNDO_CLOSED } from "./bench/pair";
import { decodeQr, useCamera } from "./camera";
import { type CamView, ScanBody } from "./scan";
import {
  type FaultKind,
  faultOf,
  LARGEST_PHOTO,
  LOOKUP_ERROR,
  OTHER_CLUB_ERROR,
  parseCode,
} from "./scan-code";
import {
  AssignTask,
  CodeTask,
  Finding,
  FindTask,
  ScanReview,
} from "./scan-tasks";
import { grindSides } from "./sides";

/** A picture chosen where there is no scanner yet, for the one `?scan=image` opens. */
let handed: File | undefined;
export function handImage(file: File) {
  handed = file;
}

export type EntryMode = "camera" | "people" | "code" | "image";
type Layer =
  | { kind: "code" | "people" | "assign" }
  | { kind: "review"; player: string; late?: boolean };

/** What the bench needs to know of the scanner that stands in it. */
export type ScanOnBench = {
  /** The camera's block. Missing while it is off. */
  body?: ReactNode;
  /** Something of the scanner is open, in the stack or over it. */
  on: boolean;
  reviewing: boolean;
};

class Refused extends Error {
  constructor(readonly kind: FaultKind) {
    super(kind);
  }
}

export function ScanHost({
  guild,
  servers,
  directCode,
  target,
  roster,
  error,
  retry,
  children,
  onStart,
  onExit,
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
    scan: ScanOnBench,
  ) => ReactNode;
  onStart: () => void;
  onExit: () => void;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { history } = useRouter();
  const isCurrent = useCurrentPage();
  const { on: signal, retry: listen } = useSignal();
  const scanKey = [guild, target.kind === "event" ? target.id : ""].join(":");
  const scanning = useLocation({
    select: (l) => l.state.grindScan === scanKey,
  });
  const previous = useRef(scanning);
  const [cam, setCam] = useState<CamView>({
    kind: directCode ? "looking" : "off",
  });
  const [layer, setLayer] = useState<Layer>();
  const [armed, setArmed] = useState(false);
  const [present, setPresent] = useState(false);
  const [codeError, setCodeError] = useState("");
  const opener = useRef<HTMLElement | null>(null);
  const attempt = useRef<AbortController | undefined>(undefined);
  const image = useRef<HTMLInputElement>(null);
  const on = cam.kind !== "off" || !!layer;
  // A session's bench draws "Find player" at its side. Elsewhere it lies over the scanner.
  const sided = target.kind === "event" && !directCode;
  const side = useSide();
  const finding = sided && side.name === "find";
  const camera = useCamera(
    armed && present && signal,
    armed && !error && !layer && !finding && cam.kind === "idle",
    (value) => void lookup(value),
  );
  useEffect(() => () => attempt.current?.abort(), []);

  const shut = useCallback(() => {
    attempt.current?.abort();
    setArmed(false);
    setCam({ kind: "off" });
    setLayer(undefined);
  }, []);
  useLayoutEffect(() => {
    // Back cancels every outstanding lookup and tears down the camera. Forward
    // and reload never restart a permission prompt without a user action.
    if (previous.current && !scanning) shut();
    previous.current = scanning;
  }, [scanning, shut]);

  function startEntry() {
    // The camera or a code closes what was being looked for.
    if (finding && scanning) side.close();
    if (!directCode && !scanning)
      void navigate({
        to: ".",
        search: finding ? (current) => ({ ...current, side: undefined }) : true,
        hash: true,
        state: (current) => ({ ...current, grindScan: scanKey }),
        resetScroll: false,
        hashScrollIntoView: false,
      });
    onStart();
  }
  function returnToWork() {
    shut();
    onExit();
    if (directCode)
      void navigate({
        to: target.kind === "event" ? "/apps/sharpening" : grindPaths.walkIn,
        search: scopedSearch(
          search,
          guild,
          target.kind === "event" ? { event: target.id } : {},
        ),
        replace: true,
      });
    else if (scanning) history.back();
  }
  /** Closes what lies over the camera, or the scanner when nothing is under it. */
  function dismiss() {
    attempt.current?.abort();
    setLayer(undefined);
    if (cam.kind === "off" || (cam.kind === "looking" && !armed))
      returnToWork();
    else if (cam.kind === "looking") setCam({ kind: "idle" });
  }
  // Another stripe was opened: the camera stops with its block.
  const left = useRef(returnToWork);
  left.current = returnToWork;
  const standing = useRef({ present: false, cam: cam.kind });
  standing.current.cam = cam.kind;
  const stand = useCallback((here: boolean) => {
    standing.current.present = here;
    setPresent(here);
    if (here) return;
    setTimeout(() => {
      const { present, cam } = standing.current;
      if (!present && cam !== "off") left.current();
    });
  }, []);
  useEffect(
    () => () => {
      standing.current.cam = "off";
    },
    [],
  );
  // The block comes up as soon as it is in the stack.
  const inStack = cam.kind !== "off";
  useEffect(() => {
    if (!inStack) return;
    const { pathname, search: asked, hash, state } = history.location;
    const query = new URLSearchParams(asked);
    query.set("open", SCAN_JOB);
    history.replace(`${pathname}?${query}${hash}`, state);
  }, [inStack, history]);
  useEffect(() => {
    if (!on && opener.current?.isConnected) {
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [on]);

  function fail(cause: unknown) {
    setLayer(undefined);
    if (cause instanceof Refused)
      return setCam({ kind: "fault", fault: cause.kind });
    const status = cause instanceof ApiError ? cause.status : undefined;
    if (status === 401 || status === 403) setArmed(false);
    // Nobody answered: the session on the bench finds out whether there is a signal.
    if (status === undefined) void listen();
    const message = cause instanceof Error ? cause.message : LOOKUP_ERROR;
    setCam({
      kind: "fault",
      fault: faultOf(message, status),
      said: status && status < 500 ? message : LOOKUP_ERROR,
    });
  }
  function begin(quiet = false) {
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    if (!quiet) setCam({ kind: "looking" });
    return controller;
  }
  const review = (player: string) => {
    setLayer({ kind: "review", player });
    setCam({ kind: armed ? "idle" : "off" });
  };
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
    if (data.profile) return review(data.profile.discord_id);
    setCam({ kind: "unassigned", label: data });
    setLayer((now) => (now?.kind === "assign" ? now : undefined));
  }
  async function lookup(value: string, typed = false) {
    last.current = value;
    const { signal } = begin(typed);
    try {
      let code: string;
      try {
        code = parseCode(value, location.origin);
      } catch {
        throw new Refused("notsharpen");
      }
      const owner = await get<{ guildId: string }>("/api/label", {
        values: { code },
        signal,
      });
      if (signal.aborted) return;
      if (owner.guildId !== guild) {
        const other = servers.find((entry) => entry.id === owner.guildId);
        if (!other) throw new ApiError(OTHER_CLUB_ERROR, 403);
        setLayer(undefined);
        setCam({ kind: "foreign", code, guild: other.id, name: other.name });
        return;
      }
      await resolve(code, owner.guildId, signal);
    } catch (cause) {
      if (signal.aborted) return;
      // A typo stays in the field, with the reason under it.
      if (typed && cause instanceof ApiError && cause.status === 404)
        setCodeError(cause.message);
      else fail(cause);
    }
  }
  function pick(profile: Profile) {
    if (!on) {
      if (document.activeElement instanceof HTMLElement)
        opener.current = document.activeElement;
      startEntry();
    }
    attempt.current?.abort();
    review(profile.discord_id);
  }
  function start() {
    camera.clearError();
    setLayer(undefined);
    setArmed(true);
    setCam({ kind: "idle" });
  }
  const last = useRef("");
  const again = () => {
    // The network failed, not the label.
    if (cam.kind === "fault" && cam.fault === "lookup" && last.current)
      void lookup(last.current);
    else if (armed) setCam({ kind: "idle" });
    else start();
  };
  const overlay = (kind: "code" | "people" | "assign") => {
    attempt.current?.abort();
    setCodeError("");
    setLayer({ kind });
  };
  /** Somebody was picked at the side. The entry Find made becomes the open scanner. */
  function found(player: string) {
    attempt.current?.abort();
    if (scanning) side.close();
    else {
      void navigate({
        to: ".",
        search: (current) => ({ ...current, side: undefined }),
        hash: true,
        replace: true,
        state: (current) => ({ ...current, grindScan: scanKey }),
        resetScroll: false,
        hashScrollIntoView: false,
      });
      onStart();
    }
    review(player);
  }
  function enter(entry: EntryMode) {
    if (entry === "people" && sided && !on) return side.open("find");
    if (document.activeElement instanceof HTMLElement)
      opener.current = document.activeElement;
    if (entry === "image") {
      image.current?.click();
      return;
    }
    startEntry();
    if (entry === "camera") start();
    else overlay(entry);
  }
  // The bar's Scan is a link, `?scan=1`. The entry it made becomes the open scanner, so Back
  // closes it and returns to where Scan was pressed.
  const asked = search.scan;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each press of the link
  useEffect(() => {
    if (!asked) return;
    // Old links to "Find" lead to its side, which is no scanner of its own.
    const toSide = asked === "find" && sided;
    void navigate({
      to: ".",
      search: (current) => ({
        ...current,
        scan: undefined,
        side: toSide ? "find" : finding ? undefined : current.side,
      }),
      hash: true,
      replace: true,
      state: toSide ? true : (current) => ({ ...current, grindScan: scanKey }),
      resetScroll: false,
      hashScrollIntoView: false,
    });
    if (toSide) return;
    onStart();
    if (asked === "find") overlay("people");
    else if (asked === "code") overlay("code");
    else if (asked === "image") {
      // The entry is this navigation's own, so reading the picture makes none.
      void loadImage(handed, true);
      handed = undefined;
    } else start();
  }, [asked]);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || layer || finding)
        return;
      if (
        // The passive tour invitation dismisses on focus elsewhere. Keep
        // the keys available until a tour or a real task takes focus.
        document.querySelector(
          'dialog[open],[role="dialog"]:not(.coach--offer),[role="alertdialog"],[role="menu"]',
        )
      )
        return;
      if (
        event.key === "Escape" &&
        (cam.kind === "idle" || cam.kind === "fault")
      ) {
        event.preventDefault();
        returnToWork();
        return;
      }
      if (
        error ||
        !signal ||
        event.key !== "/" ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      event.preventDefault();
      if (on) overlay("people");
      else enter("people");
    };
    // Heard before the frame's search, which shares the "/" key: at the bench it finds a player.
    window.addEventListener("keydown", keyboard, true);
    return () => window.removeEventListener("keydown", keyboard, true);
  });
  const started = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each address
  useEffect(() => {
    if (!directCode || started.current) return;
    started.current = true;
    last.current = directCode;
    const { signal } = begin();
    void resolve(directCode, guild, signal).catch((cause) => {
      if (!signal.aborted) fail(cause);
    });
  }, [directCode]);
  useEffect(() => {
    if (!camera.error || !armed) return;
    setArmed(false);
    if (cam.kind === "idle" && !layer)
      setCam({
        kind: "fault",
        fault: camera.error === "blocked" ? "blocked" : "nocamera",
      });
  }, [camera.error, armed, cam.kind, layer]);
  async function loadImage(file?: File, entered = false) {
    if (!file) return;
    if (!on && !entered) startEntry();
    setLayer(undefined);
    const { signal } = begin();
    try {
      if (file.size > LARGEST_PHOTO) throw new Refused("toobig");
      const bitmap = await createImageBitmap(file).catch(() => {
        throw new Refused("noqr");
      });
      try {
        const code = await decodeQr(bitmap, bitmap.width, bitmap.height);
        if (signal.aborted) return;
        if (!code) throw new Refused("noqr");
        await lookup(code);
      } finally {
        bitmap.close();
      }
    } catch (cause) {
      if (!signal.aborted) fail(cause);
    }
  }
  const reviewing = layer?.kind === "review";
  const body = inStack ? (
    <ScanBody
      view={cam}
      video={camera.video}
      ready={armed && camera.ready}
      lit={camera.lit}
      signal={signal}
      roster={target.kind === "event" ? roster : undefined}
      onStand={stand}
      acts={{
        again,
        light: camera.toggleLight,
        cancel: () => {
          attempt.current?.abort();
          if (armed) setCam({ kind: "idle" });
          else returnToWork();
        },
        code: () => overlay("code"),
        photo: () => image.current?.click(),
        find: () => overlay("people"),
        assign: () => overlay("assign"),
        stop: returnToWork,
        open: (code, owner) =>
          void navigate({
            to: "/s/$code",
            replace: scanning,
            params: { code },
            search: scopedSearch(search, owner),
          }),
      }}
    />
  ) : undefined;
  return (
    <>
      {children(enter, pick, { body, on: on || finding, reviewing })}
      {sided && (
        <Finding.Provider value={{ guild, roster, pick: found }}>
          <SideArea sides={grindSides} place={routePaths.scan} />
        </Finding.Provider>
      )}
      <input
        ref={image}
        type="file"
        accept="image/*"
        className="sr-only"
        // Where the page starts: after a full-height screen it would add a scroll.
        style={{ position: "fixed", insetBlockStart: 0 }}
        tabIndex={-1}
        onChange={({ target }) => {
          const file = target.files?.[0];
          target.value = "";
          void loadImage(file);
        }}
        aria-label="Scan label image"
      />
      {layer?.kind === "people" && (
        <FindTask
          title="Find player"
          guild={guild}
          roster={roster}
          onPick={(player) => {
            attempt.current?.abort();
            review(player);
          }}
          onClose={dismiss}
        />
      )}
      {layer?.kind === "assign" && cam.kind === "unassigned" && (
        <AssignTask
          key={cam.label.revision}
          guild={guild}
          label={cam.label}
          roster={roster}
          onAssigned={(player) => review(player)}
          onRefresh={() => {
            const { signal } = begin(true);
            return resolve(cam.label.label.code, guild, signal).catch(
              (cause) => {
                if (!signal.aborted) fail(cause);
              },
            );
          }}
          onClose={() => setLayer(undefined)}
        />
      )}
      {layer?.kind === "code" && (
        <CodeTask
          said={codeError}
          onChange={() => setCodeError("")}
          onSaid={setCodeError}
          onCode={(code) => lookup(code, true)}
          onClose={dismiss}
        />
      )}
      {layer?.kind === "review" && (
        <ScanReview
          key={layer.player}
          player={layer.player}
          late={layer.late}
          guild={guild}
          target={target}
          roster={roster}
          error={error}
          retry={retry}
          onDenied={() => setArmed(false)}
          onClose={dismiss}
          onSaved={(sharpened, name, undo, cut) => {
            const current = isCurrent();
            const more =
              !roster || roster.order.some((player) => player !== layer.player);
            if (current && armed && more) {
              setLayer(undefined);
              setCam({
                kind: "held",
                name,
                sharpened,
                cut,
                undo,
                player: layer.player,
              });
              return;
            }
            toast(
              `${name} · ${sharpened ? "Sharpened." : "Not sharpened."}`,
              sharpened ? "success" : "neutral",
              { undo },
            );
            if (current) returnToWork();
          }}
          onUndoFailed={({ message }, booked, again) => {
            const open = (late?: boolean) =>
              setLayer({ kind: "review", player: layer.player, late });
            if (booked && UNDO_CLOSED.test(message)) return open(true);
            toast(message, "error", {
              action: again
                ? { label: "Try again", run: again }
                : { label: "Open", run: () => open() },
            });
          }}
          onNext={armed ? dismiss : undefined}
        />
      )}
    </>
  );
}

export const SCAN_JOB = "scan";
