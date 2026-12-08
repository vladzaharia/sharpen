import { SlashCommandBuilder } from "@discordjs/builders";
import { HOLLOW_CATALOG } from "./hollows.ts";

const base = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(0)
    .setIntegrationTypes(0);
const hollowChoices = HOLLOW_CATALOG.map((hollow) => ({
  name: hollow.label,
  value: hollow.id,
}));
export const commands = [
  base("register", "Register your name, team, number, and preferred hollow"),
  base("profile", "View your profile, reservations, and sharpening history"),
  base("teams", "Configure teams, Discord roles, and logo emojis"),
  base("sharpen", "Post or schedule a skate sharpening session")
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Announcement channel")
        .addChannelTypes(0, 5),
    )
    .addStringOption((o) =>
      o
        .setName("date")
        .setDescription("Date (YYYY-MM-DD, Pacific time)")
        .setRequired(false),
    )
    .addStringOption((o) =>
      o
        .setName("time")
        .setDescription("First slot (HH:mm, 24-hour Pacific time)")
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
        .setDescription("Open to everyone (YYYY-MM-DD HH:mm, Pacific time)"),
    )
    .addIntegerOption((o) =>
      o
        .setName("post_days_before")
        .setDescription("Post this many days before sharpening")
        .setMinValue(0)
        .setMaxValue(60),
    ),
  base("sharpen-panel", "Post and pin the sharpening service panel")
    .setDefaultMemberPermissions(32n)
    .addChannelOption((o) =>
      o
        .setName("channel")
        .setDescription("Service panel channel")
        .addChannelTypes(0, 5),
    ),
  base("hollow-request", "Request a hollow for a future session"),
  base("hollows", "Manage Sparx hollows and recorded usage")
    .addSubcommand((o) =>
      o
        .setName("manage")
        .setDescription("Manage rings, remaining life, and replacement"),
    )
    .addSubcommand((o) =>
      o
        .setName("request")
        .setDescription("Request a hollow for a future session"),
    )
    .addSubcommand((o) =>
      o
        .setName("list")
        .setDescription("View available hollows and recorded uses"),
    )
    .addSubcommand((o) =>
      o
        .setName("configure")
        .setDescription("Choose the hollows available for booking"),
    )
    .addSubcommand((o) =>
      o.setName("requests").setDescription("Review hollow requests"),
    )
    .addSubcommand((o) =>
      o
        .setName("log")
        .setDescription("Record completed sharpenings outside a booking")
        .addStringOption((f) =>
          f
            .setName("hollow")
            .setDescription("Hollow used")
            .setRequired(false)
            .addChoices(...hollowChoices),
        )
        .addIntegerOption((f) =>
          f
            .setName("uses")
            .setDescription("Completed sharpenings")
            .setRequired(false)
            .setMinValue(1)
            .setMaxValue(10000),
        )
        .addIntegerOption((f) =>
          f
            .setName("cycles_per_blade")
            .setDescription("Cycles run on each blade")
            .setMinValue(1)
            .setMaxValue(20),
        ),
    ),
  base("sharpen-stats", "View sharpening, hollow, and member statistics"),
  base("sharpen-settings", "Configure who can create and operate sessions")
    .setDefaultMemberPermissions(32n)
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
].map((command) => command.toJSON());
