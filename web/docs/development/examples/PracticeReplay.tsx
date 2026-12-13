import {
  type CaptionTrack,
  MediaPlayer,
  type PlaybackSource,
  Stack,
} from "@sharpen/ui";
import {
  cues,
  english,
  opening,
  videoMp4,
  videoWebm,
} from "@sharpen/ui/example-media";

const clip: [PlaybackSource, PlaybackSource] = [
  { src: videoMp4, type: "video/mp4" },
  { src: videoWebm, type: "video/webm" },
];
const captions: [CaptionTrack] = [
  { src: english, language: "en", label: "English" },
];
const peaks = [
  0, 87, 77, 50, 32, 21, 13, 9, 6, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 87, 60, 39, 25,
  16, 10, 7, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 87, 72, 46, 30, 19, 12, 8, 5, 3,
  0, 0, 0, 0, 0, 0, 0, 0, 87, 87, 56, 36, 23, 15, 10, 6, 4, 0,
];

export default function PracticeReplay() {
  return (
    <Stack>
      <MediaPlayer
        label="Breakout drill"
        kind="video"
        sources={clip}
        captions={captions}
        poster={opening}
        transcript="Four rising tones mark the passes from 12 to 8 and on to 27, the shot and the goal."
      />
      <h3>Timing cues</h3>
      <MediaPlayer
        label="Timing cues"
        kind="audio"
        peaks={peaks}
        sources={[{ src: cues, type: "audio/mpeg" }]}
        transcript="Four short tones rise in pitch, about one second apart."
      />
    </Stack>
  );
}
