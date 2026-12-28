import type { RawTrack } from "./stance";
import { fitTrack } from "./track";

// No network or persistent cache in this worker. Only the currently
// authorized slice of one actor's already expanded samples is sent in.
self.onmessage = ({
  data,
}: MessageEvent<{ track: RawTrack; goalie: boolean }>) => {
  const fit = fitTrack(data.track, data.goalie);
  const transfer: ArrayBuffer[] = [];
  for (const piece of fit.pieces)
    for (const values of Object.values(piece))
      if (values instanceof Float32Array)
        transfer.push(values.buffer as ArrayBuffer);
  self.postMessage(fit, { transfer });
};
