import { describe, expect, it } from "vitest";
import { discordValue } from "../web/settings/controls";

/** An empty choice of a channel says which channel stands in for it. */
describe("an empty channel", () => {
  const blank = (id: string) =>
    discordValue({
      field: { id, kind: "channel" },
      draft: "",
      env: { channels: [], roles: [] },
    } as never);

  it("says what it follows", () => {
    expect(blank("announcementChannelId")).toBe("Same as announcements");
    expect(blank("gamesChannelId")).toBe("Same as announcements");
    expect(blank("panelChannelId")).toBe("Same as session posts");
    expect(blank("otherChannelId")).toBe("None");
  });
});
