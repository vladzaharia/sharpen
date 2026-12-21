import { useQuery } from "@tanstack/react-query";
import { Copy, Download, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MOBILE_TEST_GROUP } from "../../src/copy";
import { APP_NAMES } from "../../src/core/app-names";
import { CANONICAL_ORIGIN } from "../../src/origin";
import type { Market, Promotion } from "../../src/promotion";
import { get } from "../client";
import { QueryFailure } from "../dashboard";
import { PrivateRead } from "../platform-read";
import {
  Button,
  PageHeading,
  Pending,
  SelectField,
  Switch,
  TextArea,
  TextField,
  toast,
} from "../ui";
import { ExternalLink } from "../workspace";
import { type Artwork, artwork } from "./artwork";
import { caption } from "./caption";
import { printPDF, sharePNG } from "./export";
import type { PrintLayout } from "./export-pdf";
import { guide } from "./guide";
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
import { type Phone, phoneScreens, steps } from "./steps";
import {
  widgetCaption,
  widgetEdition,
  widgetExample,
  widgetGuide,
} from "./widgets";

const materials = {
  guide: "Game-day guide",
  paired: "Playing and captaining",
  widgets: "Next game widgets",
  video: "Widget video",
  steps: "Game-day steps",
  poster: "App poster",
  "game-day": "Game-day poster",
  card: "Handout cards",
  square: "Square post",
  story: "Story",
  discord: "Discord posts",
} satisfies Record<
  Artwork | "guide" | "paired" | "steps" | "widgets" | "video" | "discord",
  string
>;
type Material = keyof typeof materials;
const editions: Record<Edition, string> = {
  generic: "General guides",
  available: "Available downloads",
  stores: "Public stores only",
  internal: `${MOBILE_TEST_GROUP} internal test`,
  closed: `${MOBILE_TEST_GROUP} closed test`,
};
const products: Record<Selection, string> = {
  sharpen: "Both apps",
  player: APP_NAMES.player,
  gameday: APP_NAMES.gameday,
};
const audiences = { players: "Players", captains: "Captains and alternates" };

function Choice<T extends string>({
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
    <SelectField
      key={label}
      label={label}
      options={Object.entries<string | undefined>(options).flatMap(
        ([value, label]) => (label ? [{ value, label }] : []),
      )}
      value={value}
      onValueChange={(next) => {
        // Replacing the list (e.g. both phones to one) can clear the old
        // selection. Only a choice in the new list is a valid preference.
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

function Availability({
  data,
  fetching,
  refresh,
}: {
  data: Promotion;
  fetching: boolean;
  refresh: () => void;
}) {
  return (
    <div className="promotion-sources">
      <table>
        <caption className="sr-only">Download availability</caption>
        <thead>
          <tr>
            <th scope="col">Channel</th>
            {apps.map((app) => (
              <th scope="col" key={app}>
                {APP_NAMES[app]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(["appStore", "testFlight", "googlePlay", "android"] as const).map(
            (channel) => (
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
                      ) : url === false ? (
                        channel === "testFlight" ? (
                          "Closed"
                        ) : channel === "android" ? (
                          "Missing"
                        ) : (
                          "Not listed"
                        )
                      ) : (
                        "Unknown"
                      )}
                    </td>
                  );
                })}
              </tr>
            ),
          )}
        </tbody>
      </table>
      <Button variant="quiet" disabled={fetching} onClick={refresh}>
        <RefreshCw size={16} aria-hidden />
        Refresh links
      </Button>
    </div>
  );
}

type Output = {
  team: string;
  links: Channels;
  filename: string;
  disabled: boolean;
};

async function copyMessage(
  value: string,
  field: HTMLTextAreaElement | null,
  kind: "post" | "caption",
) {
  try {
    await navigator.clipboard.writeText(value);
    toast(kind === "post" ? "Post copied." : "Caption copied.");
  } catch {
    field?.focus();
    field?.select();
    toast(`Copy the selected ${kind}.`, "neutral");
  }
}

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
  choice,
  onChange,
}: Output & { choice: PostChoice; onChange: (next: PostChoice) => void }) {
  const { audience, post, hone } = choice;
  const field = useRef<HTMLTextAreaElement>(null);
  const posts = messages({
    origin: CANONICAL_ORIGIN,
    team,
    links,
    hone,
  }).filter((p) => p.audience === audience);
  const active = posts.find((p) => p.id === post) ?? posts[0];
  if (!active) return null;
  function download() {
    const body = posts
      .map((p) => `${p.title}\n\n${p.body}`)
      .join("\n\n────────────\n\n");
    save(
      new Blob([body], { type: "text/plain;charset=utf-8" }),
      `${filename}-${audience}.txt`,
    );
  }
  return (
    <div className="promotion-output">
      <Choice
        label="Audience"
        options={audiences}
        value={audience}
        onChange={(next) => {
          onChange({
            ...choice,
            audience: next,
            post: next === "players" ? "player-intro" : "captain-intro",
          });
        }}
      />
      <SelectField
        label="Post"
        options={posts.map((p) => ({ value: p.id, label: p.title }))}
        value={active.id}
        onValueChange={(post) => onChange({ ...choice, post })}
      />
      {audience === "captains" && (
        <Switch
          label="Include Hone in the lineup post"
          checked={hone}
          onCheckedChange={(hone) => onChange({ ...choice, hone })}
        />
      )}
      <div className="promotion-actions">
        <Button
          variant="primary"
          disabled={disabled}
          onClick={() => void copyMessage(active.body, field.current, "post")}
        >
          <Copy size={16} aria-hidden />
          Copy post
        </Button>
        <Button disabled={disabled} onClick={download}>
          <Download size={16} aria-hidden />
          Download {posts.length} posts
        </Button>
      </div>
      <TextArea
        ref={field}
        label="Discord message"
        hideLabel
        grow
        readOnly
        value={active.body}
        rows={8}
      />
    </div>
  );
}

const videos = {
  iPhone: { src: iphoneMovie, poster: iphonePoster },
  Android: { src: androidMovie, poster: androidPoster },
};

function WidgetVideo({
  team,
  phone,
  links,
  disabled,
}: Omit<Output, "filename"> & { phone: Phone }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const body = widgetCaption(team, links, phone);
  const edition = widgetEdition(phone);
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
  return (
    <div className="promotion-output">
      <div className="promotion-actions">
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
        <Button
          disabled={disabled}
          onClick={() => void copyMessage(body, field.current, "caption")}
        >
          <Copy size={16} aria-hidden />
          Copy caption
        </Button>
      </div>
      {movie.isError ? (
        <QueryFailure error={movie.error} retry={() => void movie.refetch()} />
      ) : (
        <video
          key={phone}
          className="promotion-video"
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
      )}
      <span className="sr-only" id="widget-sequence">
        For a 9:30 PM game{phone === "Android" && " on Rink 2 at the Iceplex"},
        Stride shows leave by 8:30, arrive by 9 and be dressed by 9:20. Rally
        goes from one missing reply to four players marked here out of twelve.
        At 9:18 the team is one short to start and the goalie is unmarked.
        During play Stride shows the scheduled end at 10:45 and Rally opens the
        team.
      </span>
      <TextArea
        label="Social caption"
        hideLabel
        rows={4}
        grow
        readOnly
        value={body}
        ref={field}
      />
    </div>
  );
}

type PhoneMaterial =
  | { material: "steps"; app: Product }
  | { material: "widgets"; app: "sharpen" };

function PhoneHandout({
  app,
  phone,
  ...output
}: Output & {
  app: Selection;
  phone: Phone;
  layout: PrintLayout;
  edition: Edition;
}) {
  const screens = useQuery({
    queryKey: ["promotion-screens", app, phone],
    queryFn: () => phoneScreens(app, phone),
    staleTime: Infinity,
  });
  if (screens.isError)
    return (
      <QueryFailure
        error={screens.error}
        retry={() => void screens.refetch()}
      />
    );
  const handout: PhoneMaterial =
    app === "sharpen"
      ? { app, material: "widgets" }
      : { app, material: "steps" };
  return (
    <PrintAndShare
      {...output}
      {...handout}
      phone={phone}
      image={screens.data}
    />
  );
}

function PrintAndShare({
  edition,
  phone,
  image,
  material,
  app,
  team,
  links,
  layout,
  filename,
  disabled,
}: Output & {
  edition: Edition;
  layout: PrintLayout;
} & (
    | {
        material: Artwork | "guide" | "paired";
        app: Selection;
        phone?: never;
        image?: never;
      }
    | (PhoneMaterial & {
        phone: Phone;
        image: string | undefined;
      })
  )) {
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const paired = useQuery({
    queryKey: ["promotion-screens", "paired"],
    enabled: material === "paired",
    queryFn: () => import("./paired"),
    staleTime: Infinity,
  });
  const { svg, links: targets } = useMemo(() => {
    if (material === "paired")
      return paired.data?.pairedGuide(team, links) ?? { svg: null, links: [] };
    if (material === "guide") return guide(team, links, edition);
    if (material === "steps" || material === "widgets") {
      if (!image) return { svg: null, links: [] };
      return material === "widgets"
        ? widgetGuide(team, links, { phone, image })
        : steps(app, team, links, { phone, image });
    }
    const chosen = artworkLinks(app, links);
    return {
      svg: artwork(material, { app, team, links: chosen }),
      links: chosen,
    };
  }, [app, links, material, team, edition, phone, image, paired.data]);
  if (material === "paired" && paired.isError)
    return (
      <QueryFailure error={paired.error} retry={() => void paired.refetch()} />
    );
  const print = material !== "story" && material !== "square";
  const body = !print ? caption(material, app, team, links) : "";
  const title = [
    team,
    app === "sharpen" ? "Sharpen" : APP_NAMES[app],
    (material === "card" || material === "steps") &&
      (app === "player" ? audiences.players : audiences.captains),
    materials[material],
    phone,
  ]
    .filter(Boolean)
    .join(" · ");
  const alt = [
    `${title}.`,
    material === "widgets" && widgetExample,
    targets
      .map((link) =>
        link.channel ? `${link.label} · ${link.channel}` : link.label,
      )
      .join(", "),
  ]
    .filter(Boolean)
    .join(" ");
  const download = async (format: "pdf" | "png") => {
    if (!svg) return;
    setBusy(true);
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
      setBusy(false);
    }
  };
  return (
    <div className="promotion-output" aria-busy={busy || !svg}>
      <div className="promotion-actions">
        {print && (
          <Button
            variant="primary"
            disabled={disabled || busy || !svg}
            onClick={() => void download("pdf")}
          >
            <Download size={16} aria-hidden />
            Download PDF
          </Button>
        )}
        <Button
          variant={print ? "secondary" : "primary"}
          disabled={disabled || busy || !svg}
          onClick={() => void download("png")}
        >
          {!print && <Download size={16} aria-hidden />}Download PNG
        </Button>
        {body && (
          <Button
            disabled={disabled || busy || !svg}
            onClick={() => void copyMessage(body, field.current, "caption")}
          >
            <Copy size={16} aria-hidden />
            Copy caption
          </Button>
        )}
      </div>
      {svg ? (
        <img
          className="promotion-art"
          width={phone || material === "paired" ? 1020 : undefined}
          height={phone || material === "paired" ? 1320 : undefined}
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
          alt={alt}
        />
      ) : (
        <div className="promotion-art promotion-steps-loading">
          <Pending />
        </div>
      )}
      {body && (
        <TextArea
          label="Social caption"
          hideLabel
          rows={4}
          grow
          readOnly
          value={body}
          ref={field}
        />
      )}
    </div>
  );
}

export default function Promotions() {
  const [material, setMaterial] = useState<Material>("guide");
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
  const [paper, setPaper] = useState<"letter" | "a4">("letter");
  const [cards, setCards] = useState<
    "card" | "card-bleed" | "cards-letter" | "cards-a4"
  >("cards-letter");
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
  const phoneHandout = material === "steps" || material === "widgets";
  const phoneMaterial = phoneHandout || material === "video";
  const handout =
    material === "guide" || material === "paired" || material === "widgets";
  const illustrated =
    !handout && material !== "discord" && material !== "video";
  const byRole = material === "card" || material === "steps";
  const product = byRole ? audienceApp : illustrated ? app : "sharpen";
  const onePhone = phoneMaterial || (illustrated && product === "sharpen");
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
    byRole &&
      (audienceApp === "player" ? "players" : "captains-and-alternates"),
    material,
    edition,
    market,
    (market || phoneHandout) && phone,
  ]
    .filter(Boolean)
    .join("-")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
  const output = {
    team,
    links,
    filename,
    disabled: invalid || query.isFetching,
  };
  return (
    <>
      <PageHeading title="Promotions" />
      <div className="promotion">
        {!query.isError && (
          <div className="promotion-controls">
            <Choice
              label="Material"
              options={materials}
              value={material}
              onChange={setMaterial}
            />
            {byRole ? (
              <Choice
                label="Audience"
                options={{
                  player: audiences.players,
                  gameday: audiences.captains,
                }}
                value={audienceApp}
                onChange={setAudienceApp}
              />
            ) : (
              illustrated && (
                <Choice
                  label="App"
                  options={products}
                  value={app}
                  onChange={setApp}
                />
              )
            )}
            <Choice
              label="Links"
              options={editions}
              value={edition}
              onChange={setEdition}
            />
            {(market || phoneMaterial) && (
              <div className="promotion-market">
                {market && (
                  <Choice
                    label="Country"
                    options={{ US: "US", CA: "Canada" }}
                    value={country}
                    onChange={setCountry}
                  />
                )}
                <Choice
                  label="Phone"
                  options={
                    onePhone
                      ? { iPhone: "iPhone", Android: "Android" }
                      : { both: "Both", iPhone: "iPhone", Android: "Android" }
                  }
                  value={phone}
                  onChange={setDevice}
                />
              </div>
            )}
            <TextField
              label={
                material === "video"
                  ? "Team in caption (optional)"
                  : "Team on materials (optional)"
              }
              placeholder={fallback}
              autoComplete="off"
              value={name}
              onChange={(e) => setName(e.target.value)}
              error={
                invalid
                  ? "Use up to 40 letters, numbers and spaces."
                  : undefined
              }
            />
            {material === "card" ? (
              <Choice
                label="Print size"
                value={cards}
                onChange={setCards}
                options={{
                  "cards-letter": "Letter · 10 cards",
                  "cards-a4": "A4 · 10 cards",
                  card: "Single card · 3.5 × 2 in",
                  "card-bleed": "Print shop · ⅛ in bleed",
                }}
              />
            ) : (
              (handout ||
                material === "steps" ||
                material === "poster" ||
                material === "game-day") && (
                <Choice
                  label="Paper"
                  options={{ letter: "Letter", a4: "A4" }}
                  value={paper}
                  onChange={setPaper}
                />
              )
            )}
          </div>
        )}
        <PrivateRead query={query}>
          {() =>
            material === "discord" ? (
              <DiscordPosts {...output} choice={choice} onChange={setChoice} />
            ) : material === "video" ? (
              <WidgetVideo {...output} phone={singlePhone} />
            ) : phoneHandout ? (
              <PhoneHandout
                {...output}
                app={product}
                edition={edition}
                phone={singlePhone}
                layout={paper}
              />
            ) : (
              <PrintAndShare
                {...output}
                app={product}
                edition={edition}
                material={material}
                layout={material === "card" ? cards : paper}
              />
            )
          }
        </PrivateRead>
        {market && !query.isError && query.data && (
          <Availability
            data={query.data}
            fetching={query.isFetching}
            refresh={() => void query.refetch()}
          />
        )}
      </div>
    </>
  );
}
