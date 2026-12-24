import { readFileSync } from "node:fs";
import {
  APP_ACCENT,
  APP_SNOW,
  interfaceMarkPath,
} from "../../src/core/app-names.ts";
import { MARK_BOX, markPaths } from "./mark.mjs";

const source = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const originalBench = source("bench.html");
export const benchStyles = source("bench.css");
export const sharedRinkStyles = source("rinkside.css");
export const rinkStyles = [sharedRinkStyles, source("rinkside/quiet.css")].join(
  "\n",
);
export const playback = source("playback.js");

// The original motion studies share their drawings with the homepage.
export function rinkArt(key, { name = "Conway", icon } = {}) {
  const drawing = source(`rinkside/${key}.html`);
  if (key === "bin")
    return drawing.replace(
      "{{avatar}}",
      icon ?? interfaceMarkPath("launcher", "snow"),
    );
  if (key === "phone") {
    const notification = icon
      ? `<image href="${icon}" x="19" y="98" width="12" height="12"/>`
      : `<svg aria-hidden="true" focusable="false" x="19" y="98" width="12" height="12" viewBox="${MARK_BOX}" color="${APP_SNOW}">${markPaths(APP_ACCENT)}</svg>`;
    return drawing
      .replace("{{name}}", name)
      .replace("{{notification}}", notification);
  }
  return drawing;
}

const change = (before, after) =>
  `<span class="change"><span class="was">${before}</span><span class="now">${after}</span></span>`;
const roster = [
  [24, "Hollander"],
  ["00", "Germaine"],
  [96, "Conway"],
  [7, "Dunlop"],
  [69, "Shoresy"],
  [18, "Moreau"],
  [74, "Jonesy"],
  [10, "Braden"],
  [3, "Dolo"],
  [14, "Hitch"],
  [44, "Reed"],
  [33, "Goldberg"],
];
const dial = Array.from(
  { length: 12 },
  (_, i) => `<i style="--i:${i}"></i>`,
).join("");
const wings = [
  [7, "Dunlop"],
  [24, "Hollander"],
  [69, "Shoresy"],
];

export const scenes = [
  {
    key: "bench",
    name: "Opening bench",
    rinkside: {
      title: "Stop chasing your team for answers",
      copy: "One card in Discord keeps the count for game night. When your goalie taps In, the whole bench knows.",
      description:
        "Eleven skaters sit on the bench. Goalie Goldberg pushes through the gate and takes the last seat as the board changes to twelve in.",
    },
    sheet: {
      title: "Who’s dressing Thursday?",
      copy: "Eleven skaters have answered. Goldberg takes the last spot in net. Everyone can see the same count in Discord.",
      description:
        "The Ice Owls roster changes from eleven to twelve when number 33 Goldberg is added and circled.",
      art: `<div class="paper-head"><b>Ice Owls</b><span>Attendance</span></div>
        <div class="roll-call"><div class="big-count">${change("11", "12")}<small>players in</small></div>
        <div class="names">${roster.map(([n, name], i) => `<span class="${i === 11 ? "last-name late" : ""}"><b>${n}</b> ${name}</span>`).join("")}</div></div>
        <div class="paper-foot"><span>11 skaters</span><b class="late">1 goalie</b></div>`,
    },
  },
  {
    key: "phone",
    name: "Reminder phone",
    rinkside: {
      title: "Nudges by DM",
      copy: "Two days out, players who picked Maybe or haven’t answered get a private reminder when reminders are on. A Captain can send it sooner.",
      description:
        "Conway’s phone rocks on the shelf. A Thursday reminder slides in, a finger taps In and the game reply changes from Maybe.",
    },
    sheet: {
      title: "Get the last answer",
      copy: "Conway was a Maybe. One private reminder gives them the same three replies as the game card. Their answer updates the headcount.",
      description:
        "Conway’s reply slip for Thursday changes from Maybe to In. The mark travels across the slip and lands beside In.",
      art: `<div class="paper-head"><b>Reply slip</b><span>Thu · 9:30 PM</span></div>
        <div class="reply-person"><span class="player-no">96</span><b>Conway</b><span>vs Northshore</span></div>
        <div class="ballot"><span>In</span><span>Maybe</span><span>Out</span><i class="pencil-ring"></i></div>
        <div class="paper-foot"><span>Private reminder</span><b>${change("Awaiting reply", "Answer saved")}</b></div>`,
    },
  },
  {
    key: "bin",
    name: "Quiet hours",
    rinkside: {
      title: "Quiet hours",
      copy: "A Captain asks for replies after 10 PM. The Ice Owls’ quiet hours hold Conway’s reminder until 8 AM.",
      description:
        "Conway’s Discord thread is quiet at 7:59 AM. At 8 AM a private game reminder arrives with their current reply, Maybe.",
    },
    sheet: {
      title: "Let the room sleep",
      copy: "A routine DM comes due after lights out. The team’s quiet hours hold it overnight and release it at eight.",
      description:
        "An analog clock moves overnight from ten to eight. The morning delivery time is underlined.",
      art: `<div class="paper-head"><b>Quiet hours</b><span>Ice Owls</span></div>
        <div class="clock-ledger"><div class="paper-clock">${dial}<span class="minute-hand"></span><span class="hour-hand"></span></div>
        <div><span>Hold from</span><b>10 PM</b><span>Deliver at</span><b class="underline">8 AM</b></div></div>`,
    },
  },
  {
    key: "locker",
    name: "Locker room",
    rinkside: {
      title: "Game day",
      copy: "At noon, players who are In get the rink, room and jersey by DM. Once the lineup is published, they get their spot too.",
      description:
        "The illustration shows a Rink 2 sign. The door marked Room 3 swings open to reveal Dunlop’s teal number 7 sweater.",
    },
    sheet: {
      title: "Give Dunlop the room number",
      copy: "Rink, room, sweater. Dunlop gets the details at noon. Their line assignment follows when the Captains publish it.",
      description:
        "Dunlop’s game-day ticket unfolds to show Iceplex, Rink 2, locker room 3 and their dark number 7 jersey.",
      art: `<div class="paper-head"><b>Game-day pass</b><span>Thu, Dec 17</span></div>
        <div class="admit"><div><span>Iceplex</span><b>Rink 2</b><small>Dunlop · Dark jersey 7</small></div>
        <div class="ticket-stub"><span>Room</span><b>3</b></div></div>`,
    },
  },
  {
    key: "faceoff",
    name: "Puck drop",
    rinkside: {
      title: "Puck drop",
      copy: "Captains can schedule the lineup to publish before warmups. By the opening draw, everyone knows their line.",
      description:
        "The puck drops between two centers. Hollander pulls it to the defenseman, who sends it up the boards to a winger.",
    },
    sheet: {
      title: "Put the first line on paper",
      copy: "The Captains set a publish time. Dunlop and Shoresy take the wings with Hollander at center, and their teammates can see the line before puck drop.",
      description:
        "Three magnets move onto a coach’s rink diagram. The published first line is 7 Dunlop, 24 Hollander and 69 Shoresy.",
      art: `<div class="paper-head"><b>Line 1</b><span>Ice Owls</span></div>
        <div class="tactics"><div class="ice-circle"></div>${wings.map(([n, name], i) => `<div class="magnet magnet-${i + 1}"><b>${n}</b><span>${name}</span></div>`).join("")}</div>
        <div class="paper-foot"><span>Opening draw</span><b class="late">Lineup published</b></div>`,
    },
  },
  {
    key: "net",
    name: "Goalie out and spares",
    rinkside: {
      title: "Goalie out",
      copy: "If the last goalie drops out within 72 hours of the game, the Captains get a private alert with the player’s name.",
      description:
        "Warmup pucks slide into an empty net. A private Captain alert names the missing goalie, number 33 Goldberg.",
    },
    sheet: {
      title: "Fill a late scratch",
      copy: "Jonesy drops out after the lineup goes up. A Captain moves Braden off the spare list and into the open wing spot. Braden gets the new assignment by DM.",
      description:
        "Jonesy is crossed off the line sheet. Number 10 Braden moves from spare to wing on line two after the Captain makes the change.",
      art: `<div class="paper-head"><b>Line change</b><span>Captain’s sheet</span></div>
        <div class="scratch-list"><div><span>Line 2 · Wing</span><b class="crossed">74 Jonesy</b></div>
        <div><span>Spare</span><b class="moved-player">10 Braden</b></div></div>
        <div class="paper-foot"><span>Braden’s DM</span><b class="late">Line 2 · Wing</b></div>`,
    },
  },
  {
    key: "board",
    name: "Schedule change",
    rinkside: {
      title: "Moved and cancelled games",
      copy: "When a game moves, the card updates and players who were In or Maybe get a DM. A new date asks them to answer again. A cancellation reaches them too.",
      description:
        "The Wolves game flips from Monday at 9 PM to Tuesday at 10:15 PM. The Lakers game then flips to Cancelled.",
    },
    sheet: {
      title: "Move the game with the team",
      copy: "The Wolves game moves to Tuesday. The game card gets the new date, and players who were In or Maybe hear about the change.",
      description:
        "Monday the 21st remains crossed out as Tuesday the 22nd slides onto the game sheet at 10:15 PM.",
      art: `<div class="paper-head"><b>vs Wolves</b><span>December</span></div>
        <div class="date-pair"><div><span>Monday</span><b class="crossed">21</b><small>9 PM</small></div>
        <div class="new-date"><span>Tuesday</span><b>22</b><small>10:15 PM</small></div></div>`,
    },
  },
  {
    key: "sharpener",
    name: "Skate sharpening",
    rinkside: {
      title: "Skate sharpening",
      copy: "Book a slot and pick your hollow in Stride or Discord. At the rink, the sharpener scans your label in Grind and logs the passes.",
      description:
        "The wheel spins up under Braden’s skate, travels along the blade and back four times, then parks. Each completed pass lights one mark.",
    },
    sheet: {
      title: "Hand the right pair back",
      copy: "Braden books a half-inch hollow. The sharpener scans the skate label and records the passes after finishing the pair.",
      description:
        "Braden’s skate work ticket shows a half-inch radius and four passes per blade. The operator marks the pair sharpened.",
      art: `<div class="paper-head"><b>Work ticket</b><span>Braden · 14</span></div>
        <div class="work-spec"><div><b>½″</b><span>Radius hollow</span></div><div><b>4</b><span>Passes per blade</span></div></div>
        <div class="paper-foot"><span>One pair</span><b class="ink-stamp">Sharpened</b></div>`,
    },
  },
];

export function renderScene(scene, edition, { anchor = false } = {}) {
  if (edition === "current" && scene.key === "bench") return originalBench;
  const rink = edition !== "sheet";
  const data = rink ? scene.rinkside : scene.sheet;
  const art = rink ? rinkArt(scene.key) : data.art;
  return `<figure ${anchor ? `id="${scene.key}" ` : ""}class="fig scene ${rink ? "rinkside-art" : "paper-art"}" data-scene="${scene.key}" role="img" aria-label="${data.description}">
    <div class="art-frame" aria-hidden="true">${art}</div></figure>`;
}
