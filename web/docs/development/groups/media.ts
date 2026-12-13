import type { Example } from "../catalog";

export const examples = [
  {
    id: "breakout-frames",
    title: "Breakout frames",
    file: "BreakoutFrames.tsx",
    usage:
      "Swipe, use the arrow buttons or choose a thumbnail. Open a frame to zoom, position and save a square crop.",
    api: {
      Carousel:
        "Pass a label, slides, a one-based current number and onChange. Use equally sized content. Supply every thumbnail to add direct choices. The arrows, Home and End work on the controls.",
      Image:
        "Set src, alt, width and height. The image keeps its space and shows fallback or alt if unavailable. Use fit of contain or cover. Native loading, decoding, srcSet and sizes are supported.",
      ImageCropper:
        "Supply an image and output width and height of 1 to 4096 pixels. Choose a canvas-readable source. Drag or use the sliders to frame the image. Applying calls onCrop with a PNG data URL.",
    },
    types: {
      MediaSlide:
        "Give each slide a unique label, content and optionally a thumbnail URL.",
    },
  },
  {
    id: "passing-lanes",
    title: "Passing lanes",
    file: "PassingLanes.tsx",
    usage:
      "Compare the planned route with the shot. Tap the image, drag the split or adjust the slider.",
    api: {
      ImageCompare:
        "Supply before and after images with the same aspect ratio. Set a label, value and onValueChange for the percentage of the first image revealed from the left.",
    },
    types: {
      ImageAsset:
        "Supply src, descriptive alt text, width and height in pixels.",
    },
  },
  {
    id: "practice-replay",
    title: "Practice replay",
    file: "PracticeReplay.tsx",
    usage:
      "Native controls start playback. The video includes English captions. The audio track has a waveform for seeking.",
    api: {
      MediaPlayer:
        "Set kind to video or audio. Provide a label, ordered sources and a transcript. Video needs captions and can take a poster. Audio accepts peaks for a seekable waveform.",
      Waveform:
        "Supply label, peaks as equally spaced amplitudes from 0 to 100, duration and time in seconds. onSeek receives seconds. The audio player binds these automatically.",
    },
    types: {
      PlaybackSource:
        "Set src and the MIME type for each encoding. Put the preferred one first.",
      CaptionTrack:
        "Set src to a WebVTT file. Supply a language tag and a label. The first caption track is the default.",
    },
  },
  {
    id: "rally-preview",
    title: "Rally preview",
    file: "RallyPreview.tsx",
    usage:
      "Compare phone, browser and window layouts with local screenshots. Use your own images in place of the Guide files.",
    api: {
      ImageZoom:
        "Pass title, image and onClose. Zoom up to four times, then focus the image detail to scroll with the arrow keys.",
      PreviewFrame:
        "Choose phone, browser or window for device. Supply a title and place the preview in children.",
    },
  },
  {
    id: "bag-label",
    title: "Bag label",
    file: "BagLabel.tsx",
    usage:
      "Choose a jersey. Scan the label or copy its printed code. This example uses the uqr encoder.",
    api: {
      AccessibleIcon:
        "Pass a Lucide icon and an optional size. Give a standalone symbol a label and omit the label for a decorative icon.",
      QRCode:
        "Supply a label and a square matrix of booleans from a trusted encoder with no border. True marks a dark module. The renderer adds a four-module quiet zone. Set size in pixels.",
    },
  },
] as const satisfies readonly Example[];
