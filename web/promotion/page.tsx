import { useQuery } from "@tanstack/react-query";
import { Copy, Download, RefreshCw } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Segmented } from "../../packages/ui/src";
import { MOBILE_TEST_GROUP } from "../../src/copy";
import { APP_NAMES } from "../../src/core/app-names";
import { CANONICAL_ORIGIN } from "../../src/origin";
import type { Market, Promotion } from "../../src/promotion";
import { Screen } from "../apps/office/platform/parts";
import { get } from "../client";
import { QueryFailure } from "../dashboard";
import { PrivateRead } from "../platform-read";
import { Sign } from "../shell/sign";
import { Styles } from "../shell/styles";
import {
  Button,
  Pending,
  SelectField,
  Switch,
  TextArea,
  TextField,
  toast,
} from "../ui";
import { ExternalLink } from "../workspace";
import type { Artwork } from "./artwork";
import { caption } from "./caption";
import { printPDF, sharePNG } from "./export";
import {
  apps,
  artworkLinks,
  type Channels,
  channels,
  type Device,
  destinations,
  type Edition,
  type Product,
  type Selection,
} from "./links";
import androidMovie from "./media/widget-video-android.mp4";
import androidPoster from "./media/widget-video-android.webp";
import iphoneMovie from "./media/widget-video-iphone.mp4";
import iphonePoster from "./media/widget-video-iphone.webp";
import { messages, promotionTeam } from "./messages";
import styles from "./page.css?url";
import type { Phone } from "./steps";

const materials = {
  poster: "App poster",
  "game-day": "Game-day poster",
  guide: "Game-day guide",
  paired: "Playing and captaining",
  steps: "Game-day steps",
  widgets: "Next game widgets",
  card: "Handout cards",
  square: "Square post",
  story: "Story",
  video: "Widget video",
  discord: "Discord posts",
};
type Material = keyof typeof materials;
type Drawn = Artwork | "guide" | "paired" | "steps" | "widgets";
const PRINT: Material[] = [
  "poster",
  "game-day",
  "guide",
  "paired",
  "steps",
  "widgets",
  "card",
];
const SHARE: Material[] = ["square", "story", "video", "discord"];

const editions: Record<Edition, string> = {
  generic: "General guides",
  available: "Available downloads",
  stores: "Public stores only",
  internal: `${MOBILE_TEST_GROUP} internal test`,
  closed: `${MOBILE_TEST_GROUP} closed test`,
};
const products: Record<Selection, string> = {
  sharpen: "Both",
  player: APP_NAMES.player,
  gameday: APP_NAMES.gameday,
};
const audiences = { players: "Players", captains: "Captains and Alternates" };
const papers = { letter: "Letter", a4: "A4" };
const cardSizes = {
  "cards-letter": "Letter, 10 cards",
  "cards-a4": "A4, 10 cards",
  card: "One card, 3.5 × 2 in",
  "card-bleed": "Print shop, ⅛ in bleed",
};
const videos = {
  iPhone: { src: iphoneMovie, poster: iphonePoster },
  Android: { src: androidMovie, poster: androidPoster },
};

/** On the shelf every piece shows its own side, and opens as it was shown. */
const SHOWN: Partial<Record<Material, Selection>> = {
  poster: "gameday",
  "game-day": "sharpen",
  card: "player",
  steps: "player",
  square: "player",
  story: "sharpen",
};
const RATIO: Partial<Record<Material, number>> = {
  card: 1.75,
  square: 1,
  story: 0.5625,
  video: 0.5625,
};

const byRole = (material: Material) =>
  material === "card" || material === "steps";
const illustrated = (material: Material) =>
  material === "poster" ||
  material === "game-day" ||
  material === "square" ||
  material === "story";
const ratio = (value: number) => ({ "--ratio": value }) as CSSProperties;
const picture = (svg: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

type Art = typeof import("./art");
const useArt = () =>
  useQuery({
    queryKey: ["promotion-art"],
    queryFn: async (): Promise<Art> => {
      try {
        return await import("./art");
      } catch {
        throw new Error("Couldn’t load the artwork.");
      }
    },
    staleTime: Infinity,
  });

type Sheet = {
  app: Selection;
  team: string;
  links: Channels;
  edition: Edition;
  phone: Phone;
  paper: keyof typeof papers;
};

function draw(
  art: Art,
  material: Drawn,
  { app, team, links, edition, phone, paper }: Sheet,
) {
  if (material === "guide") return art.guide(team, links, edition, paper);
  if (material === "paired") return art.pairedGuide(team, links, paper);
  if (material === "widgets")
    return art.widgetGuide(team, links, { phone, paper });
  if (material === "steps")
    return art.steps(app as Product, team, links, { phone, paper });
  const chosen = artworkLinks(app, links);
  return {
    svg: art.artwork(material, { app, team, paper, links: chosen }),
    links: chosen,
  };
}

/** Two to four choices, all in view. */
function Slab<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Partial<Record<T, string>>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <Segmented
      label={label}
      options={Object.entries<string | undefined>(options).flatMap(
        ([value, label]) => (label ? [{ value, label }] : []),
      )}
      value={value}
      onValueChange={(next) => onChange(next as T)}
    />
  );
}

function Select<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <SelectField
      label={label}
      options={Object.entries<string>(options).map(([value, label]) => ({
        value,
        label,
      }))}
      value={value}
      onValueChange={(next) => {
        if (Object.hasOwn(options, next)) onChange(next as T);
      }}
    />
  );
}

function save(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.download = name;
  link.href = URL.createObjectURL(blob);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

async function copy(value: string, kind: "post" | "caption") {
  try {
    await navigator.clipboard.writeText(value);
    toast(kind === "post" ? "Post copied" : "Caption copied");
    return true;
  } catch {
    toast(`Copy the selected ${kind}`, "neutral");
    return false;
  }
}

function Words({
  label,
  value,
  field,
}: {
  label: string;
  value: string;
  field: React.RefObject<HTMLTextAreaElement | null>;
}) {
  return (
    <div className="promotion-page__words">
      <TextArea
        label={label}
        rows={5}
        grow
        readOnly
        value={value}
        ref={field}
      />
    </div>
  );
}

function CopyCaption({
  body,
  disabled,
  field,
}: {
  body: string;
  disabled: boolean;
  field: React.RefObject<HTMLTextAreaElement | null>;
}) {
  return (
    <Button
      disabled={disabled}
      onClick={() =>
        void copy(body, "caption").then((copied) => {
          if (copied) return;
          field.current?.focus();
          field.current?.select();
        })
      }
    >
      <Copy size={16} aria-hidden />
      Copy caption
    </Button>
  );
}

/** A post as Discord shows it: bold, code and links. */
function Said({ body }: { body: string }) {
  return body
    .split(/(\*\*[^*]+\*\*|`[^`]+`|https:\/\/[^\s<>)]+)/g)
    .map((part, index) => {
      const key = `${index} ${part}`;
      if (part.startsWith("**") && part.length > 4)
        return <strong key={key}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("`") && part.length > 2)
        return <code key={key}>{part.slice(1, -1)}</code>;
      if (part.startsWith("https://")) return <u key={key}>{part}</u>;
      return part;
    });
}

function Stores({
  data,
  fetching,
  refresh,
}: {
  data: Promotion;
  fetching: boolean;
  refresh: () => void;
}) {
  return (
    <section
      className="promotion-page__stores"
      aria-labelledby="promotion-page__stores"
    >
      <h2 id="promotion-page__stores">Stores</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Store</span>
            </th>
            {apps.map((app) => (
              <th scope="col" key={app}>
                {APP_NAMES[app]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(["appStore", "testFlight", "googlePlay", "android"] as const)
            // A store that no app is in yet says nothing and takes no row.
            .filter((channel) => apps.some((app) => data[app][channel]))
            .map((channel) => (
              <tr key={channel}>
                <th scope="row">{destinations[channel]}</th>
                {apps.map((app) => {
                  const url = data[app][channel];
                  return (
                    <td key={app}>
                      {url ? (
                        <ExternalLink
                          aria-label={`Open ${APP_NAMES[app]} on ${destinations[channel]}`}
                          href={url}
                        >
                          Open
                        </ExternalLink>
                      ) : (
                        <>
                          <span aria-hidden="true">–</span>
                          <span className="sr-only">
                            {url === null
                              ? "Unknown"
                              : channel === "testFlight"
                                ? "Closed"
                                : channel === "android"
                                  ? "Missing"
                                  : "Not listed"}
                          </span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
      <Button variant="quiet" disabled={fetching} onClick={refresh}>
        <RefreshCw size={16} aria-hidden />
        Refresh links
      </Button>
    </section>
  );
}

/** One piece: what leaves the printer, what is done with it, what can be chosen on it. */
function Studio({
  list,
  stage,
  words,
  actions,
  controls,
  busy,
}: {
  list?: ReactNode;
  stage: ReactNode;
  words?: ReactNode;
  actions: ReactNode;
  controls: ReactNode;
  busy?: boolean;
}) {
  return (
    <div className="promotion-page__studio" aria-busy={busy}>
      {list}
      <div className="promotion-page__stage">
        {stage}
        {words}
      </div>
      <div className="promotion-page__side">
        <div className="promotion-page__actions">{actions}</div>
        <div className="promotion-page__controls">{controls}</div>
      </div>
    </div>
  );
}

type Output = {
  team: string;
  links: Channels;
  filename: string;
  disabled: boolean;
  controls: ReactNode;
};

type PostChoice = {
  audience: keyof typeof audiences;
  post: string;
  hone: boolean;
};

function DiscordPosts({
  team,
  links,
  filename,
  disabled,
  controls,
  choice,
  onChange,
}: Output & { choice: PostChoice; onChange: (next: PostChoice) => void }) {
  const { audience, post, hone } = choice;
  const field = useRef<HTMLTextAreaElement>(null);
  const [refused, setRefused] = useState("");
  const posts = messages({
    origin: CANONICAL_ORIGIN,
    team,
    links,
    hone,
  }).filter((p) => p.audience === audience);
  const active = posts.find((p) => p.id === post) ?? posts[0];
  const byHand = !!active && refused === active.body;
  useEffect(() => {
    if (!byHand) return;
    field.current?.focus();
    field.current?.select();
  }, [byHand]);
  if (!active) return null;
  const choose = (post: string) => onChange({ ...choice, post });
  return (
    <Studio
      list={
        <ul className="promotion-page__posts">
          {posts.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={p.id === active.id || undefined}
                onClick={() => choose(p.id)}
              >
                {p.title}
              </button>
            </li>
          ))}
        </ul>
      }
      stage={
        <div className="promotion-page__said">
          <Said body={active.body} />
        </div>
      }
      words={byHand && <Words label="Post" value={active.body} field={field} />}
      actions={
        <>
          <Button
            variant="primary"
            disabled={disabled}
            onClick={() =>
              void copy(active.body, "post").then((copied) => {
                setRefused(copied ? "" : active.body);
                field.current?.focus();
                field.current?.select();
              })
            }
          >
            <Copy size={16} aria-hidden />
            Copy post
          </Button>
          <Button
            disabled={disabled}
            onClick={() =>
              save(
                new Blob(
                  [
                    posts
                      .map((p) => `${p.title}\n\n${p.body}`)
                      .join("\n\n────────────\n\n"),
                  ],
                  { type: "text/plain;charset=utf-8" },
                ),
                `${filename}-${audience}.txt`,
              )
            }
          >
            <Download size={16} aria-hidden />
            Download {posts.length} posts
          </Button>
        </>
      }
      controls={
        <>
          <Slab
            label="For"
            options={{ players: "Players", captains: "Captains" }}
            value={audience}
            onChange={(next) =>
              onChange({
                ...choice,
                audience: next,
                post: next === "players" ? "player-intro" : "captain-intro",
              })
            }
          />
          <div className="promotion-page__post-select">
            <SelectField
              label="Post"
              options={posts.map((p) => ({ value: p.id, label: p.title }))}
              value={active.id}
              onValueChange={choose}
            />
          </div>
          {audience === "captains" && (
            <Switch
              label="Include Hone in the lineup post"
              checked={hone}
              onCheckedChange={(hone) =>
                onChange({
                  ...choice,
                  hone,
                  post: posts.find((p) => p.id.includes("lineup"))?.id ?? post,
                })
              }
            />
          )}
          {controls}
        </>
      }
    />
  );
}

function WidgetVideo({
  team,
  phone,
  links,
  disabled,
  controls,
}: Omit<Output, "filename"> & { phone: Phone }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const art = useArt();
  const body = art.data?.widgetCaption(team, links, phone) ?? "";
  const video = videos[phone];
  const player = useRef<HTMLVideoElement>(null);
  // Static assets can ignore Range. Use the same short file for a
  // seekable preview and download, even if the connection drops.
  const movie = useQuery({
    queryKey: ["promotion-video", video.src],
    queryFn: async ({ signal }) => {
      try {
        const response = await fetch(video.src, { signal, redirect: "error" });
        if (response.ok) {
          const file = await response.blob();
          if (file.size && file.type.split(";")[0] === "video/mp4") return file;
        }
      } catch (error) {
        if (signal.aborted) throw error;
      }
      throw new Error("Couldn’t load the video.");
    },
    staleTime: Infinity,
  });
  useEffect(() => {
    if (!movie.data || !player.current) return;
    const url = URL.createObjectURL(movie.data);
    player.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [movie.data]);
  const edition = art.data?.widgetEdition(phone) ?? phone;
  const failed = movie.isError ? movie : art.isError ? art : null;
  return (
    <Studio
      busy={movie.isPending}
      stage={
        failed ? (
          <QueryFailure
            error={failed.error ?? new Error("Couldn’t load the video.")}
            retry={() => void failed.refetch()}
          />
        ) : (
          <>
            <video
              key={phone}
              className="promotion-page__video"
              ref={player}
              aria-busy={movie.isPending}
              poster={video.poster}
              width={1080}
              height={1920}
              aria-label={`Next game widgets · ${edition}`}
              aria-describedby="widget-sequence"
              muted
              controls={!movie.isPending}
              playsInline
              preload="metadata"
            />
            <span className="sr-only" id="widget-sequence">
              7:30, at home: Stride says leave at 8:30, Rally has one player to
              reply. 8:50, on the way: Stride says arrive at 9:00, Rally has 4
              of 12 here. 9:18, at the rink: Stride says dressed at 9:20, Rally
              is one short to start and the goalie is not marked. Then how to
              add a widget.
            </span>
          </>
        )
      }
      words={body && <Words label="Caption" value={body} field={field} />}
      actions={
        <>
          <Button
            variant="primary"
            disabled={!movie.data}
            onClick={() => {
              if (movie.data)
                save(
                  movie.data,
                  `Sharpen-widgets-${edition.replace(" ", "-")}.mp4`,
                );
            }}
          >
            <Download size={16} aria-hidden />
            Download MP4
          </Button>
          <CopyCaption body={body} disabled={disabled || !body} field={field} />
        </>
      }
      controls={controls}
    />
  );
}

function PrintAndShare({
  material,
  layout,
  filename,
  disabled,
  controls,
  ...sheet
}: Output &
  Sheet & {
    material: Drawn;
    layout: keyof typeof papers | keyof typeof cardSizes;
  }) {
  const { app, team, links, edition, phone, paper } = sheet;
  const [busy, setBusy] = useState<"pdf" | "png" | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const art = useArt();
  const { svg, links: targets } = useMemo(
    () =>
      art.data
        ? draw(art.data, material, { app, team, links, edition, phone, paper })
        : { svg: "", links: [] },
    [art.data, material, app, team, links, edition, phone, paper],
  );
  const print = material !== "story" && material !== "square";
  const body = print ? "" : caption(material, app, team, links);
  const title = [
    team,
    app === "sharpen" ? "Sharpen" : APP_NAMES[app],
    byRole(material) &&
      (app === "player" ? audiences.players : audiences.captains),
    materials[material],
    (material === "steps" || material === "widgets") && phone,
  ]
    .filter(Boolean)
    .join(" · ");
  const alt = [
    `${title}.`,
    material === "widgets" && art.data?.widgetExample,
    targets
      .map((link) =>
        link.channel ? `${link.label} · ${link.channel}` : link.label,
      )
      .join(", "),
  ]
    .filter(Boolean)
    .join(" ");
  // Ten cards are shown as the page they are cut from.
  const shown =
    svg && art.data && layout.startsWith("cards-")
      ? art.data.cardSheet(svg, layout === "cards-a4" ? "a4" : "letter")
      : svg;
  const [, , width = 1020, height = 1320] = (
    /viewBox="([^"]+)"/.exec(shown)?.[1] ?? ""
  )
    .split(/[\s,]+/)
    .map(Number);
  const shape =
    svg || layout.startsWith("cards-")
      ? width / height
      : (RATIO[material] ?? 1020 / 1320);
  const download = async (format: "pdf" | "png") => {
    if (!svg || busy) return;
    setBusy(format);
    try {
      if (format === "pdf")
        save(
          await printPDF(svg, layout, targets, title),
          `${filename}-${layout}.pdf`,
        );
      else
        save(
          await sharePNG(
            svg,
            !print ? 1080 : material === "card" ? 1050 : 2040,
          ),
          `${filename}.png`,
        );
    } catch {
      toast("Couldn’t save the file. Try again.", "error");
    } finally {
      setBusy(null);
    }
  };
  const off = disabled || !svg;
  return (
    <Studio
      busy={!!busy || art.isPending}
      stage={
        art.isError ? (
          <QueryFailure error={art.error} retry={() => void art.refetch()} />
        ) : svg ? (
          <img
            className="promotion-page__art"
            data-wide={shape > 1.2 || undefined}
            style={ratio(shape)}
            width={Math.round(width)}
            height={Math.round(height)}
            src={picture(shown)}
            alt={alt}
          />
        ) : (
          <div
            className="promotion-page__art promotion-page__wait"
            data-wide={shape > 1.2 || undefined}
            style={ratio(shape)}
          >
            <Pending />
          </div>
        )
      }
      words={body && <Words label="Caption" value={body} field={field} />}
      actions={
        <>
          {print && (
            <Button
              variant="primary"
              disabled={off || busy === "png"}
              aria-busy={busy === "pdf"}
              onClick={() => void download("pdf")}
            >
              <Download size={16} aria-hidden />
              Download PDF
            </Button>
          )}
          <Button
            variant={print ? "secondary" : "primary"}
            disabled={off || busy === "pdf"}
            aria-busy={busy === "png"}
            onClick={() => void download("png")}
          >
            <Download size={16} aria-hidden />
            Download PNG
          </Button>
          {body && (
            <CopyCaption
              body={body}
              disabled={disabled || !!busy}
              field={field}
            />
          )}
        </>
      }
      controls={controls}
    />
  );
}

/** The whole set, each piece as it looks. */
function Shelf({ open }: { open: (material: Material) => void }) {
  const art = useArt();
  const thumbs = useMemo(() => {
    if (!art.data) return {};
    const links = channels(null, "generic", "iPhone");
    const drawn = [...PRINT, "square", "story"] as Drawn[];
    return Object.fromEntries(
      drawn.map((material) => [
        material,
        picture(
          draw(art.data, material, {
            app: SHOWN[material] ?? "sharpen",
            team: "",
            links,
            edition: "generic",
            phone: "iPhone",
            paper: "letter",
          }).svg,
        ),
      ]),
    ) as Partial<Record<Material, string>>;
  }, [art.data]);
  const post = useMemo(
    () =>
      messages({
        origin: CANONICAL_ORIGIN,
        team: "",
        links: channels(null, "generic", "both"),
        hone: false,
      })[0]?.body ?? "",
    [],
  );
  if (art.isError)
    return <QueryFailure error={art.error} retry={() => void art.refetch()} />;
  const row = (title: string, list: Material[]) => (
    <section>
      <h2>{title}</h2>
      <ul className="promotion-page__shelf">
        {list.map((material) => {
          const src = material === "video" ? iphonePoster : thumbs[material];
          return (
            <li key={material} data-material={material}>
              <button
                type="button"
                id={`promo-${material}`}
                onClick={() => open(material)}
              >
                {material === "discord" ? (
                  <span
                    className="promotion-page__said promotion-page__thumb"
                    aria-hidden
                  >
                    <Said body={post} />
                  </span>
                ) : (
                  <span
                    className="promotion-page__thumb"
                    style={ratio(RATIO[material] ?? 1020 / 1320)}
                  >
                    {src && <img src={src} alt="" />}
                  </span>
                )}
                <b>{materials[material]}</b>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
  return (
    <div className="promotion-page__shelves" aria-busy={art.isPending}>
      {row("Print", PRINT)}
      {row("Share", SHARE)}
    </div>
  );
}

const asked = (): Material | null => {
  const piece = new URLSearchParams(location.search).get("piece") ?? "";
  return Object.hasOwn(materials, piece) ? (piece as Material) : null;
};

/** The open piece is in the address: Back leaves it, and it can be opened again. */
function usePiece() {
  const [piece, setPiece] = useState(asked);
  const last = useRef(piece);
  useEffect(() => {
    const moved = () => setPiece(asked());
    window.addEventListener("popstate", moved);
    return () => window.removeEventListener("popstate", moved);
  }, []);
  useEffect(() => {
    const before = last.current;
    last.current = piece;
    if (before && !piece) document.getElementById(`promo-${before}`)?.focus();
    if (!before && piece) {
      window.scrollTo(0, 0);
      document
        .querySelector<HTMLElement>(".platform-back")
        ?.focus({ preventScroll: true });
    }
  }, [piece]);
  const go = (next: Material | null, replace = false) => {
    const url = new URL(location.href);
    if (next) url.searchParams.set("piece", next);
    else url.searchParams.delete("piece");
    history[replace ? "replaceState" : "pushState"](
      { ...history.state, promotion: !!next },
      "",
      url,
    );
    setPiece(next);
  };
  return {
    piece,
    open: (next: Material) => go(next),
    swap: (next: Material) => go(next, true),
    leave: () => (history.state?.promotion ? history.back() : go(null)),
  };
}

export default function Promotions() {
  const { piece, open, swap, leave } = usePiece();
  const [app, setApp] = useState<Selection>("sharpen");
  const [audienceApp, setAudienceApp] = useState<Product>("player");
  const [edition, setEdition] = useState<Edition>("generic");
  const [country, setCountry] = useState<Market>("US");
  const [device, setDevice] = useState<Device>("both");
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<PostChoice>({
    audience: "players",
    post: "player-intro",
    hone: false,
  });
  const [paper, setPaper] = useState<keyof typeof papers>("letter");
  const [cards, setCards] = useState<keyof typeof cardSizes>("cards-letter");
  const market = edition === "generic" ? null : country;
  const query = useQuery({
    queryKey: ["platform", "promotion", market],
    queryFn: ({ signal }) =>
      get<Promotion | null>("/api/platform/promotion", {
        values: market ? { country: market } : {},
        signal,
      }),
    refetchOnWindowFocus: "always",
  });
  const material = piece ?? "poster";
  const phoneHandout = material === "steps" || material === "widgets";
  const phoneMaterial = phoneHandout || material === "video";
  const product = byRole(material)
    ? audienceApp
    : illustrated(material)
      ? app
      : "sharpen";
  const onePhone =
    phoneMaterial || (illustrated(material) && product === "sharpen");
  const singlePhone = device === "both" ? "iPhone" : device;
  const phone = onePhone ? singlePhone : device;
  const fallback =
    edition === "internal" || edition === "closed" ? MOBILE_TEST_GROUP : "";
  const team = name.trim() ? promotionTeam(name) : fallback;
  const invalid = !!name.trim() && !team;
  const links = useMemo(
    () => channels(query.data ?? null, edition, phone),
    [query.data, edition, phone],
  );
  const filename = [
    team,
    product === "sharpen" ? "Sharpen" : APP_NAMES[product],
    byRole(material) &&
      (audienceApp === "player" ? "players" : "captains-and-alternates"),
    material,
    edition,
    market,
    (market || phoneHandout) && phone,
  ]
    .filter(Boolean)
    .join("-")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
  const show = (next: Material) => {
    const side = SHOWN[next];
    if (side && byRole(next)) setAudienceApp(side as Product);
    else if (side) setApp(side);
    open(next);
  };
  const controls = (
    <>
      {byRole(material) ? (
        <Slab
          label="For"
          options={{ player: "Players", gameday: "Captains" }}
          value={audienceApp}
          onChange={setAudienceApp}
        />
      ) : (
        illustrated(material) && (
          <Slab label="App" options={products} value={app} onChange={setApp} />
        )
      )}
      <Select
        label="Links"
        options={editions}
        value={edition}
        onChange={setEdition}
      />
      {market && (
        <Slab
          label="Country"
          options={{ US: "US", CA: "Canada" }}
          value={country}
          onChange={setCountry}
        />
      )}
      {(market || phoneMaterial) && (
        <Slab<Device>
          label="Phone"
          options={
            onePhone
              ? { iPhone: "iPhone", Android: "Android" }
              : { both: "Both", iPhone: "iPhone", Android: "Android" }
          }
          value={phone}
          onChange={setDevice}
        />
      )}
      <TextField
        label={material === "video" ? "Team in the caption" : "Team name"}
        placeholder={fallback || "None"}
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
        error={
          invalid ? "Use up to 40 letters, numbers and spaces." : undefined
        }
      />
      {material === "card" ? (
        <Select
          label="Print size"
          options={cardSizes}
          value={cards}
          onChange={setCards}
        />
      ) : (
        PRINT.includes(material) && (
          <Slab
            label="Paper"
            options={papers}
            value={paper}
            onChange={setPaper}
          />
        )
      )}
      {market && query.data && (
        <Stores
          data={query.data}
          fetching={query.isFetching}
          refresh={() => void query.refetch()}
        />
      )}
    </>
  );
  const all = (
    <>
      <Select
        label="Material"
        options={materials}
        value={material}
        onChange={swap}
      />
      {controls}
    </>
  );
  const output = {
    team,
    links,
    filename,
    disabled: invalid || query.isFetching,
    controls: all,
  };
  return (
    <Screen
      title={piece ? materials[piece] : "Promotions"}
      sign={piece ? undefined : <Sign of="announcement" />}
      back={piece ? { label: "All promotions", go: leave } : undefined}
    >
      <Styles href={styles} />
      <div className="promotion-page">
        {piece && query.isPending && market ? (
          // Another country or other links: what was chosen stays in view.
          <Studio stage={<Pending />} actions={null} controls={all} busy />
        ) : (
          <PrivateRead query={query} what="promotions">
            {() =>
              !piece ? (
                <Shelf open={show} />
              ) : piece === "discord" ? (
                <DiscordPosts
                  {...output}
                  choice={choice}
                  onChange={setChoice}
                />
              ) : piece === "video" ? (
                <WidgetVideo {...output} phone={singlePhone} />
              ) : (
                <PrintAndShare
                  {...output}
                  app={product}
                  edition={edition}
                  phone={singlePhone}
                  paper={paper}
                  material={piece}
                  layout={piece === "card" ? cards : paper}
                />
              )
            }
          </PrivateRead>
        )}
      </div>
    </Screen>
  );
}
