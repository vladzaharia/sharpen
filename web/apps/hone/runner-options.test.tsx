import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OptionRows, readOptions } from "./runner-options";

vi.mock("./runner-options.css?url", () => ({
  default: "/runner-options.css",
}));

const usual = { whistle: false, vibrate: true, awake: true };
const keeps = (value: string | null) =>
  vi.stubGlobal("localStorage", { getItem: () => value });
const device = (nav: object, coarse: boolean) => {
  vi.stubGlobal("navigator", nav);
  vi.stubGlobal("matchMedia", () => ({ matches: coarse }));
  return renderToStaticMarkup(<OptionRows options={usual} change={() => {}} />);
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("What a device does during a session", () => {
  it("starts quiet, vibrating and lit, and keeps what was chosen", () => {
    keeps(null);
    expect(readOptions()).toEqual(usual);
    keeps('{"whistle":true,"awake":false}');
    expect(readOptions()).toEqual({
      whistle: true,
      vibrate: true,
      awake: false,
    });
  });

  it("reads anything unreadable as the usual", () => {
    for (const value of ["no", "null", '{"vibrate":"yes"}']) {
      keeps(value);
      expect(readOptions()).toEqual(usual);
    }
    vi.stubGlobal("localStorage", undefined);
    expect(readOptions()).toEqual(usual);
  });

  it("offers Vibrate only on a device that moves", () => {
    const vibrate = () => true;
    expect(device({ vibrate }, true)).toContain("Vibrate");
    for (const html of [device({ vibrate }, false), device({}, true)]) {
      expect(html).not.toContain("Vibrate");
      expect(html).toContain("Whistle at the end");
      expect(html).toContain("Keep the screen on");
    }
  });
});

describe("The whistle", () => {
  function audio(resume: (at: { state: string }) => Promise<void>) {
    const blown: number[] = [];
    const ramp = {
      setValueAtTime() {},
      exponentialRampToValueAtTime() {},
    };
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "suspended";
        currentTime = 0;
        destination = {};
        resume = () => resume(this);
        createGain = () => ({ gain: ramp, connect() {} });
        createOscillator = () => ({
          type: "",
          frequency: { value: 0 },
          connect() {},
          stop() {},
          start: (at: number) => blown.push(at),
        });
      },
    );
    return blown;
  }

  it("is heard once a press has woken it", async () => {
    const blown = audio(async (at) => {
      at.state = "running";
    });
    const whistle = await import("./runner-whistle");
    whistle.blowWhistle();
    expect(blown).toHaveLength(0);
    await whistle.wakeWhistle();
    whistle.blowWhistle();
    expect(blown).toHaveLength(2);
  });

  it("stays silent without an error where sound is refused", async () => {
    const blown = audio(() => Promise.reject(new Error("refused")));
    const refused = await import("./runner-whistle");
    await refused.wakeWhistle();
    refused.blowWhistle();
    expect(blown).toHaveLength(0);

    vi.resetModules();
    vi.stubGlobal("AudioContext", undefined);
    const none = await import("./runner-whistle");
    await none.wakeWhistle();
    none.blowWhistle();
    none.restWhistle();
  });
});
