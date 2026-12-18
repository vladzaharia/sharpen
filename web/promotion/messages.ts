import { publicUrl } from "../../src/hosts.ts";
import { destinations } from "./links";

type AppLink = { label: string; url: string };
export type MessageOptions = {
  origin: string;
  team: string;
  hone: boolean;
  links: { player: readonly AppLink[]; gameday: readonly AppLink[] };
};

type Message = {
  id: string;
  title: string;
  audience: "players" | "captains";
  app: "player" | "gameday" | "sharpen";
  body: string;
};

/** A team name appears in both the artwork and a sentence in Discord.
 * Keep accents and abbreviations like St. John's, never mentions or links. */
export function promotionTeam(name: string): string {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(name))
    return "";
  const value = name.normalize("NFKC").trim().replace(/ +/g, " ");
  if (
    value.length > 80 ||
    [...value].length > 40 ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}\p{Pd} '&’()+,.]*$/u.test(value) ||
    /\.(?! |$)/u.test(value)
  )
    return "";
  return value;
}

function post(
  id: string,
  title: string,
  audience: Message["audience"],
  app: Message["app"],
  ...paragraphs: string[]
): Message {
  return {
    id,
    title,
    audience,
    app,
    body: paragraphs.filter(Boolean).join("\n\n"),
  };
}

/** Public TestFlight links and invitation-only Play links are independent. */
export function installAdvice(
  labels: Iterable<string>,
  includeSwitch = false,
): string {
  const selected = new Set(labels);
  return [
    selected.has(destinations.testFlight)
      ? "On iPhone, install TestFlight first."
      : "",
    selected.has(destinations.internal) || selected.has(destinations.closed)
      ? "In Google Play, use the invited Google account."
      : "",
    includeSwitch && selected.has(destinations.closed)
      ? "To switch to the closed test, leave the internal test first."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Distribution choices come from the operator. Keep the browser alternative
 * once, and keep even two download links within a Discord post. */
function appLinks(
  links: readonly AppLink[],
  guide: string,
  browser?: string,
  intro = false,
) {
  const choices = new Map<string, string>();
  for (const { label, url } of links.slice(0, 2)) {
    const name = promotionTeam(label);
    if (!name || !url || url.length > 640 || /[\s\p{C}<>@]/u.test(url))
      continue;
    if (url === browser || url === guide.split("#")[0]) {
      choices.set(url === browser ? url : guide, name);
      continue;
    }
    if (!/^https:\/\//i.test(url) || !URL.canParse(url)) continue;
    const link = new URL(url);
    if (!link.username && !link.password) choices.set(url, name);
  }
  if (!choices.size) choices.set(guide, "Web guide");
  if (browser && !choices.has(browser)) choices.set(browser, "Web app");
  return [
    installAdvice(choices.values(), intro),
    ...[...choices].map(([url, label]) => `**${label}**\n${url}`),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Standalone posts for a club member to copy and paste. */
export function messages(options: MessageOptions): Message[] {
  const { origin, links, hone } = options;
  const team = promotionTeam(options.team);
  const forTeam = team ? ` for ${team}` : "";
  const named = team ? `${team} ` : "";
  const url = (path: string) => new URL(publicUrl(path, origin), origin).href;
  const stride = url("/apps/player");
  const rally = url("/apps/gameday");
  const getStride = (intro = false) =>
    appLinks(links.player, url("/docs/player/app"), stride, intro);
  const getRally = (intro = false) =>
    appLinks(links.gameday, url("/docs/captain/game-day"), rally, intro);

  return [
    post(
      "player-intro",
      "Share Stride",
      "players",
      "player",
      `Dark or light for the next ${named}game?`,
      "Sign in to **Stride** with the Discord account you use for hockey. Check your jersey and locker room, then tap **In**, **Maybe** or **Out**.",
      getStride(true),
    ),
    post(
      "captain-intro",
      "Share Rally",
      "captains",
      "gameday",
      `Captains and alternates, who’s in for the next ${named}game?`,
      "Sign in to **Rally** with the Discord account you use for hockey. Check replies and ask a sub if we’re short. At the rink, open **Roll call** to mark arrivals.",
      getRally(true),
    ),
    post(
      "weekly-ice",
      "Extra ice this week",
      "players",
      "sharpen",
      team
        ? `Hey ${team}, anyone up for some extra ice this week?`
        : "Anyone up for some extra ice this week?",
      "Look for Sharpen’s weekly **Stick and Puck** and **Drop-In** posts in Discord. Tap **I’m going** on your rink’s post and pick a session so the rest of us can join you.",
      "For drop-ins, check who’s playing goal. You’ll still need to book your spot with the rink.",
      url("/docs/discord/ice-times"),
    ),
    post(
      "rally",
      "Get Rally and check the roster",
      "captains",
      "gameday",
      `Hey Cs and As, can we get a few more eyes on the ${named}roster?`,
      "Grab **Rally**, sign in with the Discord account you use for hockey and open **Players**. Do the names, numbers and positions look right?",
      "If someone doesn’t use Discord, tap **Add player**. Give the first game in **Calendar** a quick check too, especially the rink and puck drop.",
      getRally(),
    ),
    post(
      "profile",
      "Get Stride and check your number",
      "players",
      "player",
      team
        ? `Can everyone check their jersey number on the ${team} roster?`
        : "Can everyone check their jersey number?",
      "Type `/profile` here to check your name, team and number. Only you see the reply. First time? Tap **Register**.",
      "Grab **Stride** for your schedule, jersey color and locker room. Sign in with Discord and tap your jersey. If **Is this you?** pops up, check the team and number before tapping **That’s me**.",
      "Missing your team? Give your captain a heads-up.",
      getStride(),
    ),
    post(
      "first-game",
      "Who’s in?",
      "players",
      "player",
      `Who’s in for the next ${named}game?`,
      "Find Sharpen’s **Who’s in** post in your team channel. Tap **In**, **Maybe** or **Out**. Even an **Out** helps us figure out if we need subs.",
      "If you’re in, check your private reply to see if you’ve got a spot or you’re on the waitlist.",
      "Plans changed? Tap a different answer before puck drop. Can’t find the post? Type `/team`.",
      url("/docs/player/games#press-an-answer"),
    ),
    post(
      "replies",
      "Nudge players for a reply",
      "captains",
      "gameday",
      `Still waiting on a couple of replies${forTeam}?`,
      "Sharpen can DM the maybes and anyone who hasn’t answered yet. Once the season starts, answer the game post yourself and tap **Manage game** in your private reply.",
      "Under **Answers**, check the names in **Nudge**, then tap **Send nudge**.",
      "Players need DMs open and reminders set to **All**. They’ll get at most one nudge per start time, including automatic nudges.",
      url("/docs/captain/discord#nudge-players"),
    ),
    post(
      "lineup",
      "Build and publish lines",
      "captains",
      "gameday",
      "Got two people who play well together?",
      `Open **Lineup** for the next ${named}game in Rally. Tap each player and use **Slot** to put them together. Under **Options**, choose **Rebuild**. The spots you moved stay put while Rally sorts out the rest.`,
      hone
        ? "If your team has **Hone**, it learns from past games and league records. **Traditional** puts the strongest line first. Your choice applies to the whole team."
        : "",
      "Happy with the lines? Tap **Publish lineup** to share them in Discord. Made a swap? Tap **Update lineup** before puck drop.",
      rally,
    ),
    post(
      "roll-call",
      "Take roll call at the rink",
      "captains",
      "gameday",
      `Who’s got roll call${forTeam} tonight?`,
      "One of us is plenty. **Game day** in Rally switches to **Roll call** 90 minutes before puck drop.",
      "Check for your goalie first. Tap **Mark here** as folks arrive. If someone gets there late, open **More** and tap **Late**. A delay message leaves them unmarked.",
      "After puck drop, check **Not marked** for anyone you missed. Once everyone has a mark, tap **Confirm roll call**.",
      url("/docs/captain/game-day#roll-call"),
    ),
    post(
      "wrap-up",
      "Award the game puck",
      "captains",
      "gameday",
      `Who gets the ${named}game puck?`,
      "Open **Wrap-up** in Rally and check who played under **Attendance**. Tap **Choose MVP**, pick your player and tap **Save MVP**.",
      "Score missing? Tap **Enter result** and save the score. It’ll show as unofficial until a league result comes in.",
      "While you’re there, tap **Next game** to see who we’re playing next and when.",
      rally,
    ),
    post(
      "results",
      "Find scores and stats",
      "players",
      "player",
      "Did you get that assist?",
      `Check the score in the ${named}team channel. Tap **Game stats** on the Discord card for the box score when it’s available. For your totals, open **My stats** on your profile.`,
      "In Stride, open **Games** and tap **Results** for the recap. Curious who’s leading the team in points? Take a peek at **Leaders**.",
      stride,
    ),
    post(
      "player-tips",
      "Player shortcuts",
      "players",
      "player",
      "Three ways to save a few texts",
      `**Dark or light?** Open the next ${named}game in Stride. Check **Game details** for the jersey and locker room.`,
      "**Held up at work?** If you’re in, tap **Running late** in Stride on game day before puck drop. You’ll keep your spot and the team will see your delay.",
      "**Out of town?** Type `/profile`, open **My games** and tap **Skip games** to mark yourself **Out** for several games at once.",
      url("/docs/player/games#my-games"),
    ),
    post(
      "captain-tips",
      "Team events and announcements",
      "captains",
      "gameday",
      `Anyone sticking around for food after the next ${named}game?`,
      "In Rally, open **Calendar**, tap **Add** and pick **Add event**. Everyone can answer separately from the game, so you’ll know how big a table to grab.",
      "Locker room change? On the Discord game post, open **Announcements & events** and tap **Post announcement**. It’ll show up in Stride too.",
      "Text any guest subs directly. They won’t see team announcements.",
      url("/docs/captain/game-day#announcements"),
    ),
    post(
      "find-ice",
      "Find ice between games",
      "players",
      "player",
      `Got time for a skate between ${named}games?`,
      "Open **Calendar** in Stride, pick **All events** and filter for **Stick and Puck** or **Drop-In** at your favorite rinks.",
      "Need to be home by dinner? Pick a day, tap **Find ice** and use **Set hours**. Stride allows time for the drive and changing both ways.",
      "Tap **Choose** beside a session and pick **I’m going**, **Skater** or **Goalie**. It’ll show up in **My plans**. Book your spot with the rink too.",
      url("/docs/player/app#find-ice"),
    ),
    post(
      "available-to-sub",
      "Offer to sub",
      "players",
      "player",
      "Feel like playing an extra game?",
      (team ? `If you’d skate for ${team}, ` : "If you’d like to sub, ") +
        "type `/profile`, open **My games** and tap **Sub requests**.",
      "Pick who can ask and which positions you play. **Any team** opens it up to the whole server. Set **Puck drop before** so captains know how late you can start.",
      "Keep DMs open. You still get to say yes or no to each invite.",
      url("/docs/player/team#who-may-ask-me-to-sub"),
    ),
    post(
      "short-bench",
      "Find a sub",
      "captains",
      "gameday",
      team
        ? `Short a goalie or a skater for the next ${team} game?`
        : "Short a goalie or a skater?",
      "In Rally, tap **Find goalie** on the **Goalie out** alert. For a skater, tap an empty spot in **Lineup** and choose **Find sub**. If team lineups or positions are off, open **Options** and tap **Find skater**.",
      "Go one at a time with **Ask in order** or try everyone at once with **Ask all**. Check the names and tap **Start asking**.",
      "Requests close **30 minutes before puck drop**. When someone says yes, check their spot and update any published lineup.",
      url("/docs/captain/subs#find-sub"),
    ),

    post(
      "stride-trip",
      "Follow the trip in Stride",
      "players",
      "player",
      "Puck drop at 8. When do you leave?",
      "To be dressed by 7:50 with 20 minutes to change, 5 to park and 25 to drive, leave at 7.",
      `In the **Stride** app, open a ${named}game you’re in. Set **Travel times** in **Trip**, then tap **Follow trip**.`,
      "Your iPhone Lock Screen or Android notification shows when to pack and leave. At the rink, tap **Rink details** for your jersey and room.",
      "Following a trip doesn’t track your location or check you in.",
      appLinks(links.player, url("/docs/player/app#follow-trip")),
    ),
    post(
      "rally-trip",
      "Follow the trip in Rally",
      "captains",
      "gameday",
      `Taking the head count${forTeam} tonight?`,
      "Open the game in the **Rally** app and tap **Follow trip**. Check your Lock Screen on iPhone or your notifications on Android to see when to leave.",
      "At the rink, open **Roll call** for the latest head count and goalie coverage. Tap **Mark here** as players arrive, even if they scanned a rink tag.",
      "After the game, jump to **Wrap-up** to check attendance and save the result. You can keep following for the ride home.",
      appLinks(links.gameday, url("/docs/captain/game-day#phone")),
    ),
    post(
      "club-intro",
      "Introduce Sharpen to the club",
      "players",
      "sharpen",
      `We’re trying **Sharpen**${forTeam}. Let’s start with the next game.`,
      "Type `/team` here and tell us if you’re **In**, **Maybe** or **Out**. A quick answer helps the captains sort out lines and gives us time to find a goalie if we need one.",
      "You can keep answering right here in Discord. Want your schedule on your phone? Players use **Stride**. Captains and Alternates can run the bench in **Rally**.",
      url("/docs/start/apps#what-each-app-is-for"),
    ),
    post(
      "invite",
      "Invite another club to Sharpen",
      "captains",
      "sharpen",
      team
        ? `Want to try **Sharpen** with ${team}?`
        : "Know a team still counting reactions in a group chat to see who’s in?",
      "**Sharpen** puts a game card in Discord. Players pick **In**, **Maybe** or **Out**, and the captains can see who’s missing and ask for subs.",
      "Send this link to someone with **Manage Server** in the club’s Discord. They can check the permissions, choose **Add to Discord** and start with one team.",
      url("/docs/start#open-the-install-link"),
    ),
  ];
}
