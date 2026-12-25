/** The whistle that ends a drill. Two tones a little apart make the pea roll.
 * A browser that refuses sound stays quiet, and nothing is ever blown late. */
let sound: AudioContext | undefined;

/** Safari allows sound from inside a press only: call it in the press. */
export async function wakeWhistle() {
  try {
    sound ??= new AudioContext();
    if (sound.state !== "running") await sound.resume();
  } catch {
    // It stays quiet.
  }
}

export function restWhistle() {
  void sound?.suspend().catch(() => undefined);
}

export function blowWhistle() {
  if (sound?.state !== "running") return;
  try {
    const at = sound.currentTime;
    const volume = sound.createGain();
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.16, at + 0.03);
    volume.gain.setValueAtTime(0.16, at + 0.55);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.75);
    volume.connect(sound.destination);
    for (const pitch of [2350, 2420]) {
      const tone = sound.createOscillator();
      tone.type = "square";
      tone.frequency.value = pitch;
      tone.connect(volume);
      tone.start(at);
      tone.stop(at + 0.8);
    }
  } catch {
    // It stays quiet.
  }
}
