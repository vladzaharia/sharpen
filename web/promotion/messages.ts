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
      "Sign in to **Stride** with the Discord account you use for hockey. Check your jersey color and locker room, then tap **In**, **Maybe** or **Out**.",
      getStride(true),
    ),
    post(
      "captain-intro",
      "Share Rally",
      "captains",
      "gameday",
      `Who’s in for the next ${named}game?`,
      "Captains and alternates, sign in to **Rally** with the Discord account you use for hockey. Check replies and goalie coverage. If we’re short, ask a sub. Requests close 30 minutes before puck drop.",
      "At the rink, open **Roll call** and tap **Mark here** as players arrive.",
      getRally(true),
    ),
    post(
      "weekly-ice",
      "Extra ice this week",
      "players",
      "sharpen",
      team
        ? `Anyone from ${team} skating this week?`
        : "Anyone skating this week?",
      "Check the weekly **Stick and Puck** and **Drop-In** posts in Discord. Tap **I’m going** and pick a session so teammates can join you.",
      "For drop-ins, check who’s playing goal. Remember to book your spot with the rink.",
      url("/docs/discord/ice-times"),
    ),
    post(
      "rally",
      "Check the roster in Rally",
      "captains",
      "gameday",
      `Is anyone missing from the ${named}roster?`,
      "Sign in to **Rally** with your hockey Discord account. Open **Players** and check names, numbers and positions.",
      "If someone plays without Discord, tap **Add player**. Check the next game in **Calendar** for the rink and puck drop.",
      getRally(),
    ),
    post(
      "profile",
      "Check your jersey number",
      "players",
      "player",
      `Is your number right on the ${named}roster?`,
      "Type `/profile` in Discord to check your name, team and number privately. First time? Tap **Register**.",
      "In **Stride**, sign in with Discord and tap your jersey. Under **Is this you?** check the team and number before tapping **That’s me**.",
      "Missing your team? Tell your captain.",
      getStride(),
    ),
    post(
      "first-game",
      "Answer the game post",
      "players",
      "player",
      `Can you play in the next ${named}game?`,
      "Open the game post in our team channel or type `/team`. Tap **In**, **Maybe** or **Out**. Even an **Out** helps us plan for subs.",
      "If you tap **In**, check your private reply for a confirmed spot or a place on the waitlist. Plans changed? Update your answer before puck drop.",
      url("/docs/player/games#press-an-answer"),
    ),
    post(
      "replies",
      "Nudge players for a reply",
      "captains",
      "gameday",
      `Still waiting on replies for the next ${named}game?`,
      "Once the season starts, answer the game post and tap **Manage game** in your private reply. Open **Answers** and check who’s listed under **Nudge**. Tap **Send nudge** to remind players who picked **Maybe** or haven’t replied.",
      "Players need DMs open and reminders set to **Everything**. Each player gets at most one nudge per start time, including automatic nudges.",
      url("/docs/captain/discord#nudge-players"),
    ),
    post(
      "lineup",
      "Build and publish lines",
      "captains",
      "gameday",
      team ? `Who plays well together on ${team}?` : "Who plays well together?",
      "If your team uses lineups, open **Lineup** in Rally. Tap each player and use **Slot** to put them on the same line. In **Options**, tap **Rebuild**. The spots you moved stay put.",
      hone
        ? "**Hone** learns from past games and league records. **Traditional** puts the strongest line first. Your choice applies to the whole team."
        : "",
      "Tap **Publish lineup** to share the lines in Discord. Made a change? Tap **Update lineup** before puck drop.",
      rally,
    ),
    post(
      "roll-call",
      "Take roll call at the rink",
      "captains",
      "gameday",
      `Who’s at the rink${forTeam}?`,
      "In Rally, **Game day** switches to **Roll call** 90 minutes before puck drop. **In** means they plan to play. Check their spot and eligibility. If your goalie is under **Expected**, no one has marked their arrival yet.",
      "Tap **Mark here** as each player arrives. A delay report leaves the player unmarked. When they arrive late, open **More** and tap **Late**.",
      "Once everyone has a mark, tap **Confirm roll call**. After puck drop, check **Not marked** for anyone you missed.",
      url("/docs/captain/game-day#roll-call"),
    ),
    post(
      "wrap-up",
      "Award the game puck",
      "captains",
      "gameday",
      `Who gets the ${named}game puck?`,
      "Open **Wrap-up** in Rally. Check **Attendance** and mark anyone you missed. Tap **Confirm attendance** if asked.",
      "Tap **Choose MVP**, pick a player and tap **Save MVP**. Score missing? Tap **Enter result** and save the score. It stays unofficial until the league posts a result.",
      rally,
    ),
    post(
      "results",
      "Find scores and stats",
      "players",
      "player",
      "Did you get that assist?",
      `Check the ${named}game post in Discord. When the box score is available, tap **Game stats**. For your totals, type \`/profile\` and tap **My stats**.`,
      "In Stride, open **Games** and tap **Results** for the recap or **Leaders** for team rankings.",
      stride,
    ),
    post(
      "player-tips",
      "Report a delay or skip games",
      "players",
      "player",
      `Running late for the ${named}game?`,
      "If you’re **In**, tap **Running late** in Stride and pick your delay. You can do this from 6 AM on game day (rink time) until puck drop. You keep your spot and teammates see your delay.",
      "Missing several games? Type `/profile` in Discord, open **My games** and tap **Skip games** to mark yourself **Out** for those dates.",
      url("/docs/player/games#running-late"),
    ),
    post(
      "captain-tips",
      "Team events and announcements",
      "captains",
      "gameday",
      `Who’s staying for food after the next ${named}game?`,
      "Open the game in Rally. Under **Team events**, tap **Add**, then **New event**. Check the time and tap **Add event**. Everyone can reply separately from the game.",
      "Locker room change? On the Discord game post, open **Announcements & events** and tap **Post announcement**. The team sees it in Stride too. Text guest subs directly.",
      url("/docs/captain/game-day#team-events"),
    ),
    post(
      "find-ice",
      "Find ice between games",
      "players",
      "player",
      "Can you skate and still get home by dinner?",
      `Between ${named}games, open **Calendar** in Stride. Pick **All events**, choose a day and tap **Find ice**. Use **Set hours** to say when you can leave and when you need to be home.`,
      "Stride allows time to drive, park and change both ways. Tap **Choose** on a session and pick **I’m going**, **Skater** or **Goalie**. Book your spot with the rink separately.",
      url("/docs/player/app#find-ice"),
    ),
    post(
      "available-to-sub",
      "Offer to sub",
      "players",
      "player",
      `Free to sub${forTeam} tonight?`,
      "Type `/profile` in Discord and open **My games**, then **Sub requests**. Choose who can ask and which positions you play. **Any team** lets every team on this server ask.",
      "Set a cutoff for puck drop so captains and alternates can see when you’re available. Keep DMs open. You decide whether to accept each invite.",
      url("/docs/player/team#who-may-ask-me-to-sub"),
    ),
    post(
      "short-bench",
      "Ask a sub",
      "captains",
      "gameday",
      `Short a skater or goalie for the next ${named}game?`,
      "Check your league’s sub rules. Requests close **30 minutes before puck drop**. In Rally, tap **Find goalie** on **No goalie** or **Goalie out**.",
      "For a skater, open an empty spot in **Lineup** and choose **Find sub**. If lineups or position matching are off, open **Options** and tap **Find skater**.",
      "Choose **Ask in order** or **Ask all**. Check the names and tap **Start asking**. When someone accepts, check their spot and update any published lineup.",
      url("/docs/captain/subs#find-sub"),
    ),
    post(
      "stride-trip",
      "Follow your trip in Stride",
      "players",
      "player",
      "Puck drop at 7:15 PM. When do I leave?",
      "To be dressed by 7:05, allow 20 minutes to change, 5 to park and 25 to drive. Leave at 6:15.",
      `In the **Stride** app, open the next ${named}game you’re in. Set **Travel times** in **Trip**, then tap **Follow trip**.`,
      "Check your iPhone Lock Screen or Android notification for when to pack and leave. At the rink, tap **Rink details** for your jersey and room. Following a trip doesn’t track your location or check you in.",
      appLinks(links.player, url("/docs/player/app#follow-trip")),
    ),
    post(
      "rally-trip",
      "Follow your team in Rally",
      "captains",
      "gameday",
      `Who’s on the bench${forTeam}?`,
      "Open the game in the **Rally** app and tap **Follow team**. Check replies and goalie coverage. On older versions, go straight to **Roll call**.",
      "At the rink, tap **Mark here** as players arrive. If someone already confirmed roll call, open **Team**. After play, open **Wrap-up**. Confirm attendance if asked. Enter the result if it’s missing.",
      "Playing too? Follow your own trip in Stride.",
      appLinks(links.gameday, url("/docs/captain/game-day#phone")),
    ),
    post(
      "stride-widget",
      "Add the Stride widget",
      "players",
      "player",
      `When should I leave for the next ${named}game?`,
      "Open the game in **Stride**. Set **Travel times** in **Trip**, then add **Next game** to your Home Screen.",
      "In the new layout, check **Leave by** as you pack. At the rink, check **Dressed by** and tap **Rink details** for your room.",
      url("/docs/start/shortcuts#next-game"),
      appLinks(links.player, url("/docs/player/app#phone-alerts")),
    ),
    post(
      "rally-widget",
      "Add the Rally widget",
      "captains",
      "gameday",
      `Who’s made it to the rink${forTeam}?`,
      "Add **Next game** from **Rally** to your Home Screen. Check replies and goalie coverage before you leave.",
      "Check **As of** and open **Roll call** to mark arrivals. **In** is a reply. **Here** means someone marked the player present.",
      "Playing too? Add the Stride widget for your own trip.",
      url("/docs/start/shortcuts#next-game"),
      appLinks(links.gameday, url("/docs/captain/game-day#short-to-start")),
    ),
    post(
      "club-intro",
      "Introduce Sharpen to the club",
      "players",
      "sharpen",
      `Who’s in for the next ${named}game?`,
      "Type `/team` in Discord and tell us if you’re **In**, **Maybe** or **Out**. If you tap **In**, check Sharpen’s private reply for your spot or waitlist position.",
      "You can keep answering here in Discord. Use **Stride** to plan your trip. Captains and alternates can use **Rally** to check replies and mark arrivals.",
      url("/docs/start/apps#what-each-app-is-for"),
    ),
    post(
      "invite",
      "Invite another club to Sharpen",
      "captains",
      "sharpen",
      `Still counting reactions to see who’s in${forTeam}?`,
      "**Sharpen** posts each game in Discord. Players tap **In**, **Maybe** or **Out**. Captains and alternates can check replies and see if they need a goalie.",
      "Send this link to someone with **Manage Server** in the club’s Discord. They can review permissions and choose **Add to Discord**.",
      url("/docs/start#open-the-install-link"),
    ),
  ];
}
