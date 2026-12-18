import { lessonFor } from "./drills";
import { techniqueSource, videoUrl } from "./summary";

type Reference = { url: string; source: string; topic: string; watch: string };
export type VideoResource = Reference & { video: true; seconds: number | null };
export type GuideResource = Reference & { video?: false; seconds?: never };
export type Resource = VideoResource | GuideResource;

export function cueTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function demonstration(
  id: string,
  seconds: number | null,
  demo: { channel: string; topic: string; watch: string },
): VideoResource {
  return {
    url: videoUrl(id, seconds),
    video: true,
    source: demo.channel,
    seconds,
    topic: demo.topic,
    watch: demo.watch,
  };
}

// All references are outbound links. Opening the library never contacts a video host.
export function resources(
  i: number,
  setup = `d${i}`,
): [VideoResource, ...Resource[]] {
  const ref = techniqueSource(i, setup);
  if (!("summary" in ref)) {
    return [
      demonstration(ref.video, ref.seconds, {
        channel: "iTrain Hockey",
        topic: "Set up the wrist shot",
        watch:
          "Watch how Sean sets his feet and draws the puck into one smooth sweep.",
      }),
      {
        url: ref.guide,
        source: "Hockey Canada",
        topic: "Shooting and scoring",
        watch:
          "Start with a stationary wrist shot. Add movement after you can place the puck low.",
      },
    ];
  }
  const { primary, more, resource, watch } = lessonFor(ref.id);
  const [source = "", ...topic] = resource.split(" · ");
  return [
    demonstration(ref.video, ref.seconds, primary),
    ...more.map((clip) => demonstration(clip.id, clip.seconds, clip)),
    {
      url: ref.guide,
      source,
      topic: topic.join(" · ") || ref.summary.title,
      watch,
    },
  ];
}
