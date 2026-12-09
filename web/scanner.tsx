import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { Camera, Check, Keyboard, ScanLine, X } from "lucide-react";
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
  embedded,
  get,
  type LabelDetails,
  type ProfileContext,
  rememberedServer,
  serversQuery,
} from "./client";
import { HollowReadout, Identity, PlayerPicker, SharpenForm } from "./player";
import {
  Badge,
  Button,
  Field,
  formData,
  IconButton,
  Notice,
  Options,
  Pending,
  Sheet,
} from "./ui";
import { ExternalLink, SignIn, scopedSearch, useWorkspace } from "./workspace";

type ScannerView =
  | { kind: "options" | "people" | "code" | "idle" | "loading" }
  | { kind: "invalid"; message: string; status?: number }
  | { kind: "switch"; code: string; guild: string; name: string }
  | { kind: "unassigned"; code: string; guild: string }
  | { kind: "review"; context: ProfileContext; label?: string };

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

export function Scanner() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname } = useLocation();
  const code = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(pathname)?.[1];
  return (
    <ScannerExperience
      key={code || "scanner"}
      requestedGuild={guild || search.guild}
      directCode={code}
    />
  );
}

function ScannerExperience({
  requestedGuild,
  directCode,
}: {
  requestedGuild?: string;
  directCode?: string;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const operator = useQuery({ ...serversQuery(), enabled: !embedded });
  const servers = operator.data?.servers ?? [];
  const [guildOverride, setGuildOverride] = useState<string>();
  const requested = [guildOverride, requestedGuild, rememberedServer()].find(
    (id) => servers.some((server) => server.id === id),
  );
  const guild = requested ?? servers[0]?.id ?? "";
  const server = servers.find((entry) => entry.id === guild);
  const [view, setView] = useState<ScannerView>({
    kind: directCode ? "loading" : "options",
  });
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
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
    if (embedded || (!armed && view.kind === "options")) {
      void navigate({ to: "/dashboard", search: scopedSearch(search, guild) });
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
      if (!signal.aborted)
        setView({ kind: "review", context, label: data.label.label });
    }
  }
  async function lookup(value: string, direct = false) {
    const { signal } = begin();
    try {
      const code = parseCode(value);
      const owner = await get<{ guildId: string }>("/api/label", {
        values: { code },
        signal,
      });
      if (signal.aborted) return;
      if (owner.guildId !== guild && guild && !direct) {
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
      if (direct) setGuildOverride(owner.guildId);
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
        busy ||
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
  }, [guild, busy, view.kind]);
  useEffect(() => {
    if (directCode && !startedDirect && !embedded && operator.isSuccess) {
      setStartedDirect(true);
      void lookup(directCode, true);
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
  const returnSearch = scopedSearch(search, guild);
  const exit = (
    <Link
      className="button button--quiet"
      to="/dashboard"
      search={returnSearch}
    >
      Exit scanner
    </Link>
  );
  const options = (
    <>
      {servers.length > 1 && (
        <Field label="Server">
          <Options
            options={servers}
            value={guild}
            onChange={(e) => setGuildOverride(e.target.value)}
          />
        </Field>
      )}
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
      {exit}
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
      {embedded && (
        <Sheet title="Scan skates" onClose={dismiss}>
          <ExternalLink
            className="button button--primary"
            href={`https://sharpen.vlad.gg/scan${guild ? `?guild=${guild}` : ""}`}
          >
            Open scanner in browser
          </ExternalLink>
          {exit}
        </Sheet>
      )}
      {!embedded && (operator.isPending || operator.error || !guild) && (
        <Sheet title="Scan skates" onClose={dismiss}>
          {operator.isPending ? (
            <Pending />
          ) : operator.error instanceof ApiError &&
            operator.error.status === 401 ? (
            <SignIn />
          ) : (
            <Notice tone="error">
              {operator.error?.message || "Operator access required."}
            </Notice>
          )}
          {exit}
        </Sheet>
      )}
      {!embedded && guild && view.kind === "idle" && (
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
          <Button variant="quiet" onClick={() => setView({ kind: "people" })}>
            Find player
          </Button>
          <Button variant="quiet" onClick={() => setView({ kind: "options" })}>
            Options
          </Button>
        </div>
      )}
      {!embedded && guild && view.kind === "options" && (
        <Sheet title="Scan skates" onClose={dismiss}>
          {options}
        </Sheet>
      )}
      {!embedded && guild && view.kind === "people" && (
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
      {!embedded && guild && view.kind === "code" && (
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
      {!embedded && guild && view.kind === "loading" && (
        <Sheet title="Looking up label" onClose={dismiss}>
          <Pending />
        </Sheet>
      )}
      {!embedded && guild && view.kind === "invalid" && (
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
      {!embedded && guild && view.kind === "switch" && (
        <Sheet title={view.name} onClose={dismiss}>
          <Notice tone="warning">This label uses a different server.</Notice>
          <div className="actions">
            <Button
              variant="primary"
              onClick={() => {
                setGuildOverride(view.guild);
                const { signal } = begin();
                void resolve(view.code, view.guild, signal).catch((error) => {
                  if (!signal.aborted) fail(error);
                });
              }}
            >
              Open result
            </Button>
            <Button onClick={dismiss}>Scan next</Button>
          </div>
        </Sheet>
      )}
      {!embedded && guild && view.kind === "unassigned" && (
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
      {!embedded && guild && view.kind === "review" && (
        <Sheet
          title={
            view.context.profile.person.name ||
            view.context.profile.discord_name
          }
          onClose={dismiss}
          busy={busy}
          titleContent={
            <div className="scan-identity">
              <Identity profile={view.context.profile} />
              {view.label && <Badge tone="neutral">{view.label}</Badge>}
              {server && <span className="sr-only">{server.name}</span>}
            </div>
          }
        >
          <HollowReadout
            profile={view.context.profile}
            catalog={view.context.hollows}
          />
          <SharpenForm
            context={view.context}
            onSaved={(message) => {
              setReceipt(message);
              setView({ kind: armed ? "idle" : "options" });
            }}
            busyChange={setBusy}
          />
          <div className="actions spread">
            <Link
              className="button button--quiet"
              to="/profile"
              search={scopedSearch(search, view.context.guildId, {
                id: view.context.profile.discord_id,
              })}
            >
              Profile
            </Link>
            {!armed && (
              <Button onClick={start} disabled={busy}>
                <ScanLine size={16} aria-hidden /> Scan next
              </Button>
            )}
          </div>
        </Sheet>
      )}
      {receipt && !armed && view.kind === "options" && (
        <div className="sr-only" role="status">
          {receipt}
        </div>
      )}
      {!guild && armed && (
        <IconButton label="Stop camera" onClick={() => setArmed(false)}>
          <X size={17} aria-hidden />
        </IconButton>
      )}
    </main>
  );
}
