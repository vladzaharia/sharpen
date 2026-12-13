import {
  Field,
  IconButton,
  Image,
  ImageZoom,
  Inline,
  Options,
  PreviewFrame,
  Stack,
} from "@sharpen/ui";
import {
  rallyDesktop,
  rallyLineup,
  rallyPhone,
} from "@sharpen/ui/example-media";
import { ZoomIn } from "lucide-react";
import { useState } from "react";

const screens = [
  {
    value: "phone",
    label: "Phone",
    src: rallyPhone,
    title: "Game day",
    alt: "Next game and attendance on a phone",
  },
  {
    value: "browser",
    label: "Browser",
    src: rallyDesktop,
    title: "Game day",
    alt: "Next game and attendance on a wide screen",
  },
  {
    value: "window",
    label: "Window",
    src: rallyLineup,
    title: "Lineup",
    alt: "Rink positions beside the player list",
  },
] as const;

export default function RallyPreview() {
  const [view, select] = useState("browser");
  const [open, setOpen] = useState(false);
  const screen = screens.find((item) => item.value === view);
  if (!screen) return null;
  const phone = screen.value === "phone";
  const image = {
    src: screen.src,
    alt: screen.alt,
    width: phone ? 780 : 2880,
    height: phone ? 1688 : 1800,
  };
  return (
    <Stack>
      <Inline align="end">
        <Field label="Frame">
          <Options
            options={screens.map(({ label, value }) => ({
              id: value,
              name: label,
            }))}
            value={view}
            onChange={(event) => select(event.target.value)}
          />
        </Field>
        <IconButton label="Enlarge preview" onClick={() => setOpen(true)}>
          <ZoomIn aria-hidden size={20} />
        </IconButton>
      </Inline>
      <PreviewFrame device={screen.value} title={screen.title}>
        <Image {...image} />
      </PreviewFrame>
      {open && (
        <ImageZoom
          title={screen.title}
          image={image}
          onClose={() => setOpen(false)}
        />
      )}
    </Stack>
  );
}
