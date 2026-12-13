import { Dial, RangeSlider } from "@sharpen/ui";
import { useState } from "react";

export default function CameraSettings() {
  const [locked, setLocked] = useState(false);
  const [clip, setClip] = useState<[number, number]>([10, 40]);
  const [angle, setAngle] = useState(45);
  const [zoom, setZoom] = useState(1.5);
  return (
    <div className="stack">
      <RangeSlider
        label="Clip time"
        disabled={locked}
        value={clip}
        onValueChange={setClip}
        max={60}
        format={(n) => `${n} s`}
      />
      <div className="actions">
        <Dial
          label="Angle"
          disabled={locked}
          mode="angle"
          step={5}
          value={angle}
          onValueChange={setAngle}
        />
        <Dial
          label="Zoom"
          disabled={locked}
          min={1}
          max={3}
          step={0.1}
          format={(n) => `${n}×`}
          value={zoom}
          onValueChange={setZoom}
        />
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={locked}
          onChange={(event) => setLocked(event.target.checked)}
        />
        Lock settings
      </label>
    </div>
  );
}
