import { SlashCommandBuilder } from "@discordjs/builders";

const base = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(0)
    .setIntegrationTypes(0);
export const commands = [
  base("sharpen-profile", "Open your profile"),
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
  base("sharpen-setup", "Post the service panel")
    .setDefaultMemberPermissions(32n)
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Service panel channel")
        .addChannelTypes(0, 5),
    ),
  // Managers by role and sharpeners open it too; each section and field checks its own rank.
  base("sharpen-settings", "Server settings")
    .addRoleOption((o) =>
      o
        .setName("organizer_role")
        .setDescription("Restrict session creation to this role"),
    )
    .addRoleOption((o) =>
      o
        .setName("operator_role")
        .setDescription(
          "Allow this role to manage equipment and the dashboard",
        ),
    )
    .addBooleanOption((o) =>
      o
        .setName("everyone_can_create")
        .setDescription("Allow every member to create sessions"),
    ),
  base("team", "Your team and next game"),
  base("rules", "Look up a league or USA Hockey rule").addStringOption((o) =>
    o
      .setName("search")
      .setDescription("Rule or word")
      .setRequired(true)
      .setAutocomplete(true)
      .setMaxLength(100),
  ),
].map((command) => command.toJSON());
