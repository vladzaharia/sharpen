import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AngleContext } from "../replay/context";
import { Undecodable } from "./playhead";

type Load = (id: string, signal: AbortSignal) => Promise<Blob>;

/** How long a clip runs, from the clip itself. */
function lengthOf(clip: Blob) {
  return new Promise<number>((found, failed) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(clip);
    const done = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    };
    video.onloadedmetadata = () => {
      const { duration } = video;
      done();
      if (Number.isFinite(duration) && duration > 0) found(duration);
      else failed(new Undecodable());
    };
    video.onerror = () => {
      done();
      failed(new Undecodable());
    };
    video.preload = "metadata";
    video.muted = true;
    video.src = url;
    video.load();
  });
}

/** Clips that are a file of their own, without the recording around them. Each
 * is asked for once, when it is to be seen, and its length is known with it. */
export function usePlainClips(load: Load) {
  const angles = useContext(AngleContext);
  const [lengths, learn] = useState<Record<string, number>>({});
  const kept = useRef(new Map<string, Promise<Blob>>());
  const leaving = useRef<AbortController>(undefined);
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => () => leaving.current?.abort(), []);
  const clip = useCallback((id: string) => {
    const before = kept.current.get(id);
    if (before) return before;
    if (!leaving.current || leaving.current.signal.aborted)
      leaving.current = new AbortController();
    const { signal } = leaving.current;
    const next = latest.current(id, signal).then(async (blob) => {
      if (!blob.size) throw new Error("Empty clip");
      const seconds = await lengthOf(blob);
      learn((all) => ({ ...all, [id]: seconds }));
      return blob;
    });
    kept.current.set(id, next);
    next.catch(() => kept.current.delete(id));
    return next;
  }, []);
  const { replays, tracks } = angles ?? {};
  const value = useMemo(
    () => ({ replays, tracks: tracks ?? new Map(), clip }),
    [replays, tracks, clip],
  );
  return { lengths, angles: value };
}
