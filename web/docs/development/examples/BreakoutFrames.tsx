import {
  ActionLink,
  Button,
  Carousel,
  Image,
  ImageCropper,
  Inline,
  type MediaSlide,
  Modal,
  Stack,
} from "@sharpen/ui";
import { finish, opening, pass } from "@sharpen/ui/example-media";
import { useState } from "react";

const frames = [
  {
    name: "Opening",
    src: opening,
    alt: "12 has the puck near the left goal.",
  },
  {
    name: "First pass",
    src: pass,
    alt: "8 receives the pass at center ice.",
  },
  { name: "Finish", src: finish, alt: "27 scores at the right goal." },
].map(({ name, src, alt }) => ({
  name,
  image: {
    src,
    alt,
    width: 960,
    height: 540,
  },
}));

const slides: MediaSlide[] = frames.map(({ name, image }) => ({
  label: name,
  thumbnail: image.src,
  content: <Image {...image} />,
}));

export default function BreakoutFrames() {
  const [current, choose] = useState(1);
  const [open, setOpen] = useState(false);
  const [crop, save] = useState<string>();
  const frame = frames[current - 1];
  if (!frame) return null;
  return (
    <Stack>
      <Carousel
        label="Breakout frames"
        slides={slides}
        current={current}
        onChange={(next) => {
          choose(next);
          save(undefined);
        }}
      />
      <Inline>
        <Button onClick={() => setOpen(true)}>Crop frame</Button>
        {crop && (
          <ActionLink
            variant="secondary"
            download="frame.png"
            href={crop}
            aria-label="Download crop"
          >
            <span style={{ width: 32 }}>
              <Image src={crop} alt="" width={320} height={320} />
            </span>
            Download
          </ActionLink>
        )}
      </Inline>
      {open && (
        <Modal title={frame.name} onClose={() => setOpen(false)}>
          <ImageCropper
            image={frame.image}
            width={320}
            height={320}
            onCrop={(png) => {
              save(png);
              setOpen(false);
            }}
          />
        </Modal>
      )}
    </Stack>
  );
}
