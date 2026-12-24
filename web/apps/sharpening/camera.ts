import { useEffect, useRef, useState } from "react";

type Frame = HTMLVideoElement | ImageBitmap;
type Detector = { detect(frame: Frame): Promise<{ rawValue: string }[]> };
type DetectorConstructor = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

let detector: Promise<Detector | undefined> | undefined;
let decoder: Promise<typeof import("jsqr")> | undefined;

export async function decodeQr(frame: Frame, width: number, height: number) {
  if (!width || !height) return;
  detector ??= (async () => {
    const NativeDetector = (
      globalThis as typeof globalThis & {
        BarcodeDetector?: DetectorConstructor;
      }
    ).BarcodeDetector;
    if (
      NativeDetector &&
      (await NativeDetector.getSupportedFormats()).includes("qr_code")
    )
      return new NativeDetector({ formats: ["qr_code"] });
  })().catch(() => undefined);
  const native = await detector;
  if (native) {
    try {
      return (await native.detect(frame))[0]?.rawValue;
    } catch {
      // Some devices expose the API without a working QR detector.
      detector = Promise.resolve(undefined);
    }
  }
  const scale = Math.min(1, 720 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  context.drawImage(frame, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  decoder ??= import("jsqr");
  const module = await decoder;
  return module.default(pixels.data, pixels.width, pixels.height, {
    inversionAttempts: "attemptBoth",
  })?.data;
}

/** blocked: permission denied. missing: no camera, or none we can use. */
export type CameraFault = "blocked" | "missing";

function cameraFault(error: unknown): CameraFault {
  const name = error instanceof DOMException ? error.name : "";
  return name === "NotAllowedError" || name === "SecurityError"
    ? "blocked"
    : "missing";
}

export function useCamera(
  enabled: boolean,
  decoding: boolean,
  onCode: (code: string) => void,
) {
  const video = useRef<HTMLVideoElement>(null);
  const previous = useRef("");
  const [visible, setVisible] = useState(!document.hidden);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<CameraFault | undefined>();
  const track = useRef<MediaStreamTrack>(undefined);
  /** Whether the light is on; undefined where this camera has none. */
  const [lit, setLit] = useState<boolean>();
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  useEffect(() => {
    const hide = () => setVisible(false);
    const update = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", update);
    };
  }, []);
  useEffect(() => {
    const element = video.current;
    if (!enabled || !visible || !element) {
      setReady(false);
      return;
    }
    let disposed = false;
    let stream: MediaStream | undefined;
    let firstFrame: number | undefined;
    setError(undefined);
    previous.current = "";
    async function open(target: HTMLVideoElement) {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new DOMException("No camera API.", "NotFoundError");
      const granted = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (disposed) {
        for (const track of granted.getTracks()) track.stop();
        return;
      }
      stream = granted;
      target.srcObject = granted;
      const [first] = granted.getVideoTracks();
      const can = first?.getCapabilities?.() as { torch?: boolean } | undefined;
      track.current = first;
      setLit(can?.torch ? false : undefined);
      const ready = () => {
        if (!disposed) setReady(true);
      };
      if (typeof target.requestVideoFrameCallback === "function")
        firstFrame = target.requestVideoFrameCallback(ready);
      await target.play();
      if (firstFrame === undefined) ready();
    }
    void open(element).catch((cause: unknown) => {
      if (disposed) return;
      for (const track of stream?.getTracks() ?? []) track.stop();
      element.srcObject = null;
      setReady(false);
      setError(cameraFault(cause));
    });
    return () => {
      disposed = true;
      if (firstFrame !== undefined)
        element.cancelVideoFrameCallback(firstFrame);
      for (const track of stream?.getTracks() ?? []) track.stop();
      element.srcObject = null;
      // Stopping the track puts its light out.
      track.current = undefined;
      setLit(undefined);
    };
  }, [enabled, visible]);
  useEffect(() => {
    const element = video.current;
    if (!decoding || !ready || !visible || !element) return;
    let disposed = false;
    let animation = 0;
    let last = 0;
    let blanks = 0;
    const frame = async (now: number) => {
      if (now - last >= 135 && element.readyState >= 2) {
        last = now;
        const result = await decodeQr(
          element,
          element.videoWidth,
          element.videoHeight,
        ).catch(() => undefined);
        if (disposed) return;
        if (result) {
          blanks = 0;
          if (result !== previous.current) {
            previous.current = result;
            onCodeRef.current(result);
            return;
          }
        } else if (++blanks >= 2) previous.current = "";
      }
      if (!disposed)
        animation = requestAnimationFrame((time) => void frame(time));
    };
    animation = requestAnimationFrame((time) => void frame(time));
    return () => {
      disposed = true;
      cancelAnimationFrame(animation);
    };
  }, [decoding, ready, visible]);
  return {
    video,
    ready: ready && visible,
    error,
    lit: ready && visible ? lit : undefined,
    toggleLight: () => {
      const on = !lit;
      // `torch` is not in the DOM types yet. A refusal leaves the button as it was.
      void track.current
        ?.applyConstraints({ advanced: [{ torch: on } as object] })
        .then(
          () => setLit(on),
          () => {},
        );
    },
    clearError: () => setError(undefined),
  };
}
