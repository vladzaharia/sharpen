import { Button, FrameHeader, FramePage, JerseyDisc } from "@sharpen/ui";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import {
  APP_DEFAULT_ACCENTS,
  APP_NAMES,
  type AppId,
} from "../../../src/core/app-names";
import { SegmentTime } from "../../brand/segment";
import { Emoji, linkTo, mark } from "./common";
import { Example, type ExampleName } from "./example";
import { Replay, type Story } from "./replay";

const roles = {
  player: ["stride", "Players"],
  gameday: ["rally", "Captains and Alternates"],
  sharpening: ["grind", "Sharpeners"],
  dashboard: ["front-office", "Managers and administrators"],
} as const;

// Only the stateful examples hydrate. Article copy and scene artwork ship once.
function Demo({ name }: { name: ExampleName }) {
  return <div data-example={name}>{`{{example:${name}}}`}</div>;
}
function jump(path: string, label: string) {
  return (
    <a key={path} className="learn" href={linkTo(path)}>
      {label}
      {path.startsWith("#") ? (
        <ArrowDown size={17} aria-hidden />
      ) : (
        <ArrowUpRight size={17} aria-hidden />
      )}
    </a>
  );
}
function Install() {
  return (
    <a className="button button--primary add" href="{{install}}">
      Add to Discord
    </a>
  );
}
function Header() {
  return (
    <FrameHeader>
      <a className="logotype display" href="#top">
        <svg
          className="cut"
          viewBox="0 0 16 16"
          width="32"
          height="32"
          aria-hidden="true"
        >
          {"{{mark}}"}
        </svg>
        <span>Sharpen</span>
      </a>
      <Demo name="navigation" />
      <a className="button button--quiet login" href="{{account-path}}">
        {"{{account-label}}"}
      </a>
      <Install />
    </FrameHeader>
  );
}
function Roles() {
  return (
    <nav id="apps" className="roles" aria-label="Explore the apps">
      {(Object.keys(roles) as AppId[]).map((app) => {
        const [id, label] = roles[app];
        return (
          <a
            href={`#${id}`}
            key={id}
            aria-label={APP_NAMES[app]}
            aria-describedby={`${id}-role`}
          >
            <img src={mark(app)} width="41" height="41" alt="" />
            <span>
              <b className="display">{APP_NAMES[app]}</b>
              <small id={`${id}-role`}>{label}</small>
            </span>
            <ChevronRight aria-hidden size={18} />
          </a>
        );
      })}
    </nav>
  );
}
function Opening() {
  return (
    <>
      <section
        id="top"
        className="hero"
        aria-labelledby="hero-h"
        data-replay-scene=""
        data-opening=""
      >
        <div className="intro">
          <h1 id="hero-h">
            <span>Who’s</span> <span>skating</span> <em>Thursday?</em>
          </h1>
          <p>
            <span className="summary">
              Sharpen posts hockey games in Discord. Players reply. Captains
              find subs and set lines.
            </span>{" "}
            <span className="club">
              Clubs can offer public ice and skate sharpening.
            </span>
          </p>
        </div>
        <div className="art" id="bench">
          {"{{art:bench}}"}
          <Button
            variant="quiet"
            className="replay-hero interactive"
            data-replay=""
            aria-label="Replay the bench"
            title="Replay the bench"
          >
            <RotateCcw size={19} aria-hidden />
            <span>Replay</span>
          </Button>
        </div>
        <div className="game">
          <div className="match">
            <div>
              <h2>
                Ice Owls <span>vs</span> Northshore
              </h2>
              <p>Dec 17 · Kirkland · Rink 2</p>
            </div>
            <div className="clock">
              <SegmentTime
                time="9:30"
                period="PM"
                dateTime="2026-12-17T21:30:00-08:00"
              />
              <span className="sr">Pacific time</span>
            </div>
          </div>
          <Demo name="reply" />
          <a
            className="nonscript button button--primary"
            href={linkTo("/docs/player/games")}
          >
            Answer for a game
          </a>
        </div>
        <div id="mobile-apps" data-chapter="#mobile-apps">
          <Roles />
        </div>
      </section>
      <div className="access-row">
        <div>
          <strong>Joining a team?</strong> Register in Discord with{" "}
          <strong>/profile</strong> or {jump("/docs/player", "join in Stride")}
        </div>
        <div>
          <strong>Adding Sharpen?</strong> You need Manage Server or
          Administrator in Discord. {jump("#start", "See setup")}
        </div>
        <Install />
      </div>
    </>
  );
}
type Fact = [string, ReactNode];
function Notes({ items }: { items: Fact[] }) {
  return (
    <dl className="points">
      {items.map(([title, body]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd>{body}</dd>
        </div>
      ))}
    </dl>
  );
}
function Drawing({ name }: { name: Story }) {
  return (
    <div
      className={`theatre theatre-${name}`}
      data-story={name}
      data-replay-scene=""
    >
      <div className="picture">{`{{art:${name}}}`}</div>
      <Replay name={name} />
    </div>
  );
}
function Product({
  app,
  summary,
  facts,
  links,
  flip = false,
  oldId,
}: {
  app: AppId;
  summary: string;
  facts: Fact[];
  links: [string, string][];
  flip?: boolean;
  oldId?: string;
}) {
  const id = roles[app][0];
  const name = APP_NAMES[app];
  const style = { "--product": APP_DEFAULT_ACCENTS[app] } as CSSProperties;
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      data-chapter="#mobile-apps"
      className={flip ? "feature product flip" : "feature product"}
      style={style}
    >
      {oldId && <span id={oldId} className="old-link" aria-hidden="true" />}
      <div className="copy">
        <h2 id={`${id}-h`} className="product-name">
          <img src={mark(app)} loading="lazy" alt="" width="60" height="60" />
          {name}
        </h2>
        <p className="lead">{summary}</p>
        <Notes items={facts} />
        <div className="links">
          {links.map(([path, label]) => jump(path, label))}
        </div>
      </div>
      <Demo name={app} />
    </section>
  );
}

const fragments = {
  phone: [
    "A reminder in your pocket",
    "Two days before the game, Pip still has a Maybe on the card. One private message lets Pip change it to In, even if the team channel has moved on.",
    "Players choose All, Game day or Essentials. Only All includes a nudge for Maybe or no reply. A Captain can send it sooner. Either way, each player gets one nudge for that game time.",
    "/docs/player/games#reminders-and-messages",
    "Choose reminders",
  ],
  bin: [
    "Quiet hours",
    "The Ice Owls keep 10 PM to 8 AM quiet. A Captain asks for replies at 10:05 PM on Tuesday. Sky’s reminder lands at 8 on Wednesday morning.",
    "If waiting until morning would leave less than an hour before the game, a scheduled reminder can go out before quiet hours instead. Managers can set the hours for their club.",
    "/docs/admin/messages#quiet-hours",
    "Set quiet hours",
  ],
  locker: [
    "Which room? Which jersey?",
    "At noon on game day, Sam gets the details in Discord. Kirkland. Rink 2. Locker room 3. Dark jerseys. They’re on the game page in Stride, too.",
    "The game-day message goes to players who are In and want reminders. When the Captains publish the lineup, Sam can check the line and both linemates before heading out.",
    "/docs/player/games",
    "Check game day",
  ],
  board: [
    "When the schedule changes",
    "The Wolves game moves from Monday at 9 PM to Tuesday at 10:15 PM. Sharpen updates the Discord card and asks players to answer for the new date.",
    "The game against the Lakers is cancelled. Players who answered In or Maybe can hear about either change privately, even with reminders set to Essentials.",
    "/docs/admin/games",
    "Change a game",
  ],
  napkin: [
    "Draft lines with Hone",
    "The Captains have last week’s lines on a napkin. This week Lu can play and Tay’s the spare. Who should skate together?",
    "In Rally, Hone suggests lines using position preferences, past games together and linked league game sheets. Lock in the moves you want to keep, then rebuild the rest.",
    "/docs/captain/lineups",
    "Build a draft",
  ],
  faceoff: [
    "Ready for puck drop",
    "Kim takes the opening draw. Sam and Moe have the wings. The Captains can schedule the lineup to go out before warmups.",
    "A reply tells you who expects to play. A published line gives them a position. At the rink, use Roll call to record who actually showed up. Enter the score after the buzzer, including overtime or a shootout.",
    "/docs/captain",
    "Run game day",
  ],
  sharpener: [
    "How long will the ring last?",
    "Jo books a half-inch hollow. Four passes on each blade use eight cycles. Kim’s hollow change takes 13 passes on each blade, or 26 cycles.",
    "In Front Office, check the remaining cycles before the next session. Sharpeners can review receipts and correct recorded work. A reservation alone never uses a cycle.",
    "/docs/player/sharpeners#rings-and-cycles",
    "Check ring life",
  ],
} as const;

function Beat({
  name,
  flip = false,
  id = name,
}: {
  name: keyof typeof fragments;
  flip?: boolean;
  id?: string;
}) {
  const [title, lead, body, path, label] = fragments[name];
  return (
    <section
      id={id}
      aria-labelledby={`${id}-h`}
      data-chapter={
        name === "napkin" || name === "faceoff" ? "#lineup" : undefined
      }
      className={`feature beat beat-${name}${flip ? " beat-flip" : ""}`}
    >
      <div className="copy">
        {name === "napkin" && (
          <img
            src="/app-icons/gameday/hone-mono.svg"
            loading="lazy"
            width="47"
            height="47"
            alt=""
            className="hone-logo"
          />
        )}
        <h2 id={`${id}-h`}>{title}</h2>
        <p className="lead">{lead}</p>
        <p>{body}</p>
        <div className="links">{jump(path, label)}</div>
      </div>
      <Drawing name={name} />
    </section>
  );
}

function Week() {
  return (
    <section
      className="feature discord-week"
      id="week"
      data-chapter="#week"
      aria-labelledby="week-h"
    >
      <div className="copy">
        <h2 id="week-h">Game week in Discord</h2>
        <p className="lead">
          The Ice Owls play Northshore on Thursday. A week before puck drop,
          Sharpen posts the game in their team channel. The same card stays up
          as answers come in.
        </p>
        <Notes
          items={[
            [
              "Who’s in?",
              <>
                Pick <strong>In</strong>, <strong>Maybe</strong> or{" "}
                <strong>Out</strong> on the card, in a private reminder or in
                Stride. A Maybe leaves the spot open. Captains can answer for a
                teammate who’s away from Discord.
              </>,
            ],
            [
              "What the team can see",
              "The card shows names by position, Maybes, open spots and duties. Out and No reply are counts only. Send a note to the Captains and Alternates if you need to leave early.",
            ],
            [
              "Once the lines are out",
              "The lineup replaces the reply list. Check your position, linemates and who’s in goal. A later move can reach you in a private message.",
            ],
          ]}
        />
        <div className="links">
          {jump("/docs/player/games", "Answer a game card")}
          {jump("/docs/captain/discord", "Manage a game")}
        </div>
      </div>
      <Demo name="card" />
    </section>
  );
}

function TeamWeek() {
  return (
    <section
      id="team-week"
      data-chapter="#team-week"
      aria-labelledby="team-week-h"
      className="feature plans"
    >
      <div className="plans-art">
        <Demo name="ice" />
        <div className="duties">
          <h3>Thursday’s duties</h3>
          <div>
            <Emoji id="duty_pucks" />
            Pucks <strong>Jo</strong>
          </div>
          <div>
            <Emoji id="duty_water" />
            Water <strong>Gus</strong>
          </div>
          <div>
            <Emoji id="duty_scorekeeper" />
            Scorekeeping <strong>Rae</strong>
          </div>
        </div>
      </div>
      <div className="copy">
        <h2 id="team-week-h">Team week</h2>
        <p className="lead">
          Put games, practices, public ice, sharpening bookings and the
          post-game meetup on one calendar. Stride and Rally share your plans.
        </p>
        <Notes
          items={[
            [
              "Find public ice",
              "Browse Stick and Puck or Drop-In at participating rinks around Seattle and Vancouver. Filter by rink or region. Pick Skater or Goalie to tell the club you’re going. Register separately with the rink.",
            ],
            [
              "Share the jobs",
              "Opt into duties like pucks, water and scorekeeping. If you can’t make it, hand the job on before the game starts. The card shows who has it now.",
            ],
            [
              "Catch up after the game",
              "A Captain or Alternate can post team news and add a gathering. Answer separately for the meetup. Its time and replies stay put if the game moves.",
            ],
          ]}
        />
        <div className="links">
          {jump("/docs/player/app#find-public-ice", "Find ice")}
          {jump("/docs/player/team#duties", "Choose duties")}
          {jump("/docs/player/app#calendar", "Open Calendar")}
        </div>
      </div>
    </section>
  );
}

function Stride() {
  return (
    <Product
      app="player"
      summary="Players use Stride to check the next game from the parking lot. Add it to your phone’s home screen for quick access to the rink, room, jersey and lineup."
      facts={[
        [
          "Join your team",
          "Sign in with the Discord account you use for hockey. Register once per server. Your team role, current league roster or a roster entry from the club gives you game access.",
        ],
        [
          "Tell the bench you’re late",
          "Choose Running late and pick 5, 10, 15, 20 or 30+ minutes. The team sees your delay. Check the game for last-minute directions, such as which entrance is open.",
        ],
        [
          "Save a time for your skates",
          "Pick a session, slot and hollow in Stride or Discord. Come at your booked time for a regular pair. Bring a hollow change at the start of the session.",
        ],
      ]}
      links={[
        ["/docs/player/app", "Player guide"],
        ["/docs/player/sharpening#reserve-a-slot", "Reserve a slot"],
      ]}
    />
  );
}

function Rally() {
  return (
    <Product
      app="gameday"
      summary="Captains and Alternates use Rally on game day. With Teams on, open it from My apps or run the game privately in Discord."
      facts={[
        [
          "Check the headcount",
          "See who can play, who’s unsure and who still owes an answer. A free place goes to the next skater or goalie on the matching waitlist while replies are open.",
        ],
        [
          "Fill the open spot",
          "Ask eligible subs together or give them turns. The first acceptance fills the spot. If the lineup is already out, a waitlisted player who moves up joins as a spare.",
        ],
        [
          "Take roll call",
          "Mark who made it to the rink. An In reply and a spot in the lineup are plans. Roll call records attendance. After the buzzer, enter the score and mark overtime or a shootout.",
        ],
      ]}
      links={[
        ["/docs/captain/game-day", "Captain guide"],
        ["#hone", "Draft with Hone"],
        ["#goalie", "Find a goalie"],
      ]}
    />
  );
}

function Grind() {
  return (
    <Product
      app="sharpening"
      oldId="sharpening"
      flip
      summary="Sharpeners use Grind to match a pair of skates to the right player and hollow. Start with a booked session or take a Walk-in."
      facts={[
        [
          "Find the pair",
          "Scan the QR label with your phone. No label? Search by name or jersey number. Check the team before opening the reservation.",
        ],
        [
          "Check the hollow",
          "Compare the request with the last hollow on the skates. Kim booked 1/2″ but asks for 5/8″ at the bench. Enter what you actually used and confirm the change.",
        ],
        [
          "Record completed work",
          "Save the result and passes per blade. The player gets a receipt. A reservation uses no ring cycles, and a pair marked Not sharpened uses none either.",
        ],
      ]}
      links={[
        ["/docs/player/sharpeners", "Sharpener guide"],
        ["/docs/player/sharpeners#walk-ins", "Take a Walk-in"],
      ]}
    />
  );
}

function Office() {
  return (
    <Product
      app="dashboard"
      oldId="web"
      summary="Managers and administrators run the club in a browser. Front Office brings the teams, league schedule, sharpening room and server settings together."
      facts={[
        [
          "Connect a schedule",
          "Add games and practices by hand or connect a supported league. Match roster entries to Discord members. Review the rink, opponent and game time across teams.",
        ],
        [
          "Set each team’s routine",
          "Link the Discord role, choose a game channel and name Captains and Alternates. Decide when cards open, whether to mention the team and when reminders go out.",
        ],
        [
          "Handle changes",
          "Check who’s coming, a moved start time or a cancelled game. The shared card reflects changes. If league data stops updating, open Sync history to see what failed.",
        ],
        [
          "Schedule a sharpening",
          "Assign Sharpeners and set up sessions. A dedicated Organizer can have access to Sessions alone. Administrators decide which features the server uses.",
        ],
      ]}
      links={[
        ["/docs/admin", "Administration guide"],
        ["/docs/admin/games", "Add a game"],
        ["/docs/admin/ice-times", "Set up ice times"],
      ]}
    />
  );
}

function PositionStory() {
  return (
    <section
      id="positions"
      aria-labelledby="positions-h"
      data-chapter="#lineup"
      className="feature positions beat-flip"
    >
      <div className="copy">
        <h2 id="positions-h">
          <span id="skater-h">Where do you play?</span>
        </h2>
        <p className="lead">
          Lu prefers center. With Kim and Rae already there, Lu’s second choice
          gives the Captains another option on defense.
        </p>
        <p>
          Choose Skater to rank Center, Wing and Defense. Pick No for a position
          you don’t play. Goalie saves immediately. Your preferences for sub
          requests are separate.
        </p>
        <div className="links">
          {jump("/docs/player/team#press-positions", "Choose positions")}
        </div>
      </div>
      <Demo name="positions" />
    </section>
  );
}

function LineupStory() {
  return (
    <section
      id="lineup"
      aria-labelledby="lineup-h"
      data-chapter="#lineup"
      className="feature lines"
    >
      <div className="copy">
        <h2 id="lineup-h">Put a line on the ice</h2>
        <p className="lead">
          Moe moves up from Line 2 to play on Kim’s right. A Captain can swap
          Sam and Bo on the left before publishing the lineup.{" "}
          <span className="interactive">Try it in this sample.</span>
        </p>
        <p>
          Only a Captain or Alternate can publish or change a lineup for the
          team. Players see their assignments in Discord and Stride. A later
          change can reach the affected player privately.
        </p>
        <div className="links">
          {jump("/docs/captain/lineups#move-players", "Move players")}
          {jump("/docs/captain/lineups#publish", "Publish the lineup")}
        </div>
      </div>
      <Demo name="lineup" />
    </section>
  );
}

function Setup() {
  const faq = [
    [
      "Do players have to install an app?",
      "Players can answer games, update their profile, change reminders and reserve sharpening in Discord. To use Stride, sign in with the same Discord account. The club adds Sharpen once to its server.",
      "/docs/player",
      "Join a team",
    ],
    [
      "Can I add the apps to my phone?",
      "Open Stride, Rally or Grind in your phone’s browser and choose Add to Home Screen. Repeat for each app you use. Front Office stays in your browser.",
      "/docs/start/apps#add-an-app-to-your-phone",
      "Choose your apps",
    ],
    [
      "What if I play for more than one club?",
      "Choose the app name to switch apps or servers. Each server keeps its own roles, teams, registrations and jersey numbers. The apps available to you can change between clubs.",
      "/docs/start/roles",
      "Check your roles",
    ],
    [
      "Can a teammate play without Discord?",
      "A manager can add a player to the roster. A Captain or Alternate can answer and place them in the lineup. Share late changes with them directly if they can’t receive Discord messages.",
      "/docs/captain/discord",
      "Answer for a teammate",
    ],
    [
      "What does a guest sub see?",
      "After accepting, a guest can check the game, headcount and result. Team announcements, gatherings and the team roster stay private. Share special directions with the guest directly.",
      "/docs/player/team#sub",
      "Answer a sub request",
    ],
    [
      "Can I turn down the reminders?",
      "In My games on Discord or Settings in Stride, choose All, Game day or Essentials. You can still hear about changes to a game you expect to play. Set Sub requests separately to Off, My teams or Any team.",
      "/docs/player/games#reminders-and-messages",
      "Manage reminders",
    ],
    [
      "Do we need a league connection?",
      "Add games, practices and players by hand, or connect a supported league for the teams that use one. Each team can follow the server’s league setting or have its own.",
      "/docs/admin/games#the-league-page",
      "Update a schedule",
    ],
    [
      "Which Discord permissions does Sharpen need?",
      "Sharpen asks for View Channels, Send Messages, Embed Links, Pin Messages, Create Private Threads and Send Messages in Threads. Give it access to the channels your club chooses.",
      "/docs/start",
      "Review setup",
    ],
  ] as const;
  return (
    <>
      <section
        id="start"
        aria-labelledby="start-h"
        data-chapter=""
        className="getting-started feature"
      >
        <div className="copy">
          <h2 id="start-h">Start with your next game</h2>
          <p className="lead">
            You need Manage Server or Administrator in your club’s Discord
            server. A player joining an existing club can go straight to
            registration.
          </p>
          <div className="links">
            {jump("/docs/start", "Setup guide")}
            {jump("/docs/player#register", "Register as a player")}
          </div>
          <Install />
        </div>
        <HowToStart
          steps={[
            [
              "Add Sharpen to Discord",
              "Choose your club’s server and review the permissions for game cards, the booking panel and private threads.",
            ],
            [
              "Open Front Office",
              "Return here and sign in with the same Discord account. Choose your club and Front Office in My apps.",
            ],
            [
              "Choose what to run",
              "Keep Teams, Sharpening or Ice times for the features your club uses. Set the time zone, assign roles and choose the Discord channels.",
            ],
            [
              "Check the first post",
              "Review the channel checks and finish setup. For Teams, connect a league or add a game. Replies usually open seven days before puck drop. Only the first post can notify the team role.",
            ],
          ]}
        />
      </section>
      <section id="questions" className="questions">
        <h2>Questions</h2>
        <div>
          {faq.map(([question, copy, path, label]) => (
            <details key={question}>
              <summary>
                {question}
                <ChevronDown size={20} aria-hidden />
              </summary>
              <p>{copy}</p>
              {jump(path, label)}
            </details>
          ))}
        </div>
      </section>
      <section className="finale" id="ice" aria-label="The closing play">
        <Drawing name="rink" />
      </section>
    </>
  );
}

const backup = [
  [
    "8:52",
    "Dee can’t play",
    "Invited",
    "Remy has until 9 PM to answer in Discord or Stride. Invitations close 30 minutes before the game.",
    "Try Remy’s reply",
  ],
  [
    "8:54",
    "Remy accepts",
    "Not placed",
    "Remy takes the spot. The Captain still needs to place him in goal and update the published lineup.",
    "Place Remy in goal",
  ],
  [
    "8:57",
    "Remy’s in goal",
    "In goal",
    "The Captain updates the lineup in Rally. When Remy arrives, the Captain marks him present in Roll call.",
    "Replay",
  ],
] as const;
function Backup() {
  return (
    <section id="goalie" aria-labelledby="goalie-h" className="feature backup">
      <div className="goal-ice" id="net">
        <Drawing name="net" />
        <div className="ask interactive">
          <JerseyDisc size={40} number="30" />
          <strong>Remy</strong>
          <span data-invitation="">{backup[0][2]}</span>
        </div>
      </div>
      <div className="story copy">
        <h2 id="goalie-h">Goalie out</h2>
        <p className="lead">
          Dee drops out 38 minutes before puck drop. The Captains get an alert
          in their private thread. They can ask all eligible goalies at once or
          offer the spot in order.
        </p>
        <ol className="stages" aria-live="polite" aria-atomic="true">
          {backup.map(([time, title, status, detail], index) => (
            <li key={time} data-active={index === 0} data-status={status}>
              <div className="story-step">
                <SegmentTime time={time} period="PM" size="compact" />
                <strong>{title}</strong>
              </div>
              <p className="event-detail">{detail}</p>
            </li>
          ))}
        </ol>
        <div className="story-links">
          <Button className="interactive" variant="primary" data-next="">
            {backup.map((step, index) => (
              <span key={step[0]} aria-hidden={index !== 0}>
                {step[4]}
              </span>
            ))}
          </Button>
          {jump("/docs/captain/subs#find-sub", "Find a goalie")}
        </div>
      </div>
    </section>
  );
}
function HowToStart({ steps }: { steps: [string, string][] }) {
  return (
    <div className="setup-demo">
      <ol className="steps setup-route">
        {steps.map(([title, body], i) => (
          <li key={title}>
            <span aria-hidden className="step-number">
              {i + 1}
            </span>
            <h3>{title}</h3>
            <p>{body}</p>
            {i === 0 && (
              <span aria-hidden className="passing">
                {"{{art:puck}}"}
              </span>
            )}
          </li>
        ))}
      </ol>
      <Button
        variant="quiet"
        className="interactive ice-replay"
        data-setup=""
        aria-label="Replay setup"
      >
        <RotateCcw size={18} aria-hidden />
        Replay
      </Button>
    </div>
  );
}
function Page() {
  return (
    <div className="app">
      <a className="skip-link" href="#app-content">
        Skip to content
      </a>
      <Header />
      <FramePage>
        <div className="wrap">
          <main id="main" aria-label="Sharpen">
            <Opening />
            <Week />
            <Beat name="phone" flip />
            <Beat name="bin" />
            <Stride />
            <Beat name="locker" flip />
            <TeamWeek />
            <Beat name="board" />
            <Rally />
            <Drawing name="zam" />
            <PositionStory />
            <Beat name="napkin" id="hone" />
            <LineupStory />
            <Backup />
            <Beat name="faceoff" />
            <Drawing name="skate" />
            <Grind />
            <Beat name="sharpener" flip />
            <Office />
            <Setup />
          </main>
          <footer>
            <a href="#top" className="logotype display">
              <img src={mark()} loading="lazy" alt="" width="30" height="30" />
              Sharpen
            </a>
            <a href={linkTo("/docs")}>Guides</a>
            <a href={linkTo("/terms")}>Terms</a>
            <a href={linkTo("/privacy")}>Privacy</a>
            <a href="mailto:support@sharpen.here">support@sharpen.here</a>
            <a href="#top">
              Back to top <ArrowUp size={17} aria-hidden />
            </a>
          </footer>
        </div>
      </FramePage>
    </div>
  );
}
export const content = renderToStaticMarkup(<Page />).replace(
  /\{\{example:(\w+)\}\}/g,
  (_, name: ExampleName) =>
    renderToString(<Example name={name} />, {
      identifierPrefix: `show-${name}-`,
    }),
);
