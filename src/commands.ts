import {
  ContextMenuCommandBuilder,
  SlashCommandBuilder,
} from "@discordjs/builders";

const base = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(0)
    .setIntegrationTypes(0);
/** A long press on a person (2) or a message (3), under Apps. */
const held = (name: string, type: 2 | 3) =>
  new ContextMenuCommandBuilder()
    .setName(name)
    .setType(type)
    .setContexts(0)
    .setIntegrationTypes(0);
export const commands = [
  base("profile", "Open your profile"),
  base("sharpen", "Create a sharpening session")
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Announcement channel")
        .addChannelTypes(0, 5),
    )
    .addStringOption((o) =>
      o
        .setName("date")
        .setDescription("Date (YYYY-MM-DD, server time)")
        .setRequired(false),
    )
    .addStringOption((o) =>
      o
        .setName("time")
        .setDescription("First slot (HH:mm, 24-hour server time)")
        .setRequired(false),
    )
    .addStringOption((o) =>
      o
        .setName("description")
        .setDescription("Game, team, or class")
        .setRequired(false)
        .setMinLength(1)
        .setMaxLength(200),
    )
    .addIntegerOption((o) =>
      o
        .setName("slots")
        .setDescription("Number of slots")
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(20),
    )
    .addRoleOption((o) =>
      o
        .setName("priority_role")
        .setDescription("Role with early booking access"),
    )
    .addStringOption((o) =>
      o
        .setName("public_at")
        .setDescription("Open to everyone (YYYY-MM-DD HH:mm, server time)"),
    )
    .addIntegerOption((o) =>
      o
        .setName("post_days_before")
        .setDescription("Post this many days before sharpening")
        .setMinValue(0)
        .setMaxValue(60),
    ),
  base("team", "Your team and next game"),
  base("next", "Your next game"),
  base("calendar", "Your nights ahead"),
  base("everything", "Everything of yours"),
  base("rules", "Look up a league or USA Hockey rule").addStringOption((o) =>
    o
      .setName("search")
      .setDescription("Rule or word")
      .setAutocomplete(true)
      .setMaxLength(100),
  ),
  held("Stats", 2),
  held("Ask to sub", 2),
  held("Answer for them", 2),
  held("Take as an answer", 3),
].map((command) => command.toJSON());
