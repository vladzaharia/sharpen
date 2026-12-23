import { useEffect, useState } from "react";
import type { Pictures } from "./card-parts";

const read = new Map<string, Promise<string | null>>();
/** The file as part of the page, so a picture made of it can be saved. */
export function inlined(address: string): Promise<string | null> {
  const before = read.get(address);
  if (before) return before;
  const reading = fetch(address)
    .then(async (response) => {
      if (!response.ok) return null;
      const blob = await response.blob();
      return new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    })
    .catch(() => null);
  read.set(address, reading);
  // A file that could not be read is asked for again the next time.
  void reading.then((file) => file ?? read.delete(address));
  return reading;
}

/** The logos and the font. Null until each is here or known to be missing. */
export function usePictures(addresses: string[]): Pictures | null {
  const [ready, setReady] = useState<Pictures | null>(null);
  const key = addresses.join(" ");
  useEffect(() => {
    let gone = false;
    const wanted = key.split(" ");
    void Promise.all([
      Promise.all(wanted.map(inlined)),
      ...["900 100px Archivo", '100px "Sharpen Clock Plain"'].map((font) =>
        document.fonts?.load(font).catch(() => []),
      ),
    ]).then(([files]) => {
      if (!gone)
        setReady(
          new Map(
            files.flatMap((file, index) =>
              file ? [[wanted[index] ?? "", file] as const] : [],
            ),
          ),
        );
    });
    return () => {
      gone = true;
    };
  }, [key]);
  return ready;
}
