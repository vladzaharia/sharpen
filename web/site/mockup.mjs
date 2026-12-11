import { renderScene, scenes } from "./scenes.mjs";

const scene = (key) => scenes.find((item) => item.key === key);
const week = [
  ["phone", "Player reminders", "Two days out"],
  ["bin", "Quiet hours", "Overnight"],
  ["locker", "Locker room", "Game day"],
  ["faceoff", "Puck drop", "9:30 PM"],
];

export function marketingMockup() {
  const chapters = week
    .map(([key, title, time]) => {
      const item = scene(key);
      return `<details name="game-week" id="${key}" ${key === "phone" ? "open" : ""}>
      <summary><b>${title}</b><span>${time}</span></summary>
      <div class="week-feature">${renderScene(item, "rinkside")}<p>${item.rinkside.copy}</p></div>
    </details>`;
    })
    .join("");
  return `<section class="home-hero" id="bench" aria-labelledby="headline">
    <div class="hero-words"><h1 id="headline">Who’s in for <em>Thursday?</em></h1>
      <p>Take attendance in Discord, fill the open spots and get everyone to the right rink.</p>
      <div class="home-actions"><a class="primary" href="{{install}}">Add to Discord</a><a class="text-link" href="#game-week">See game week</a></div>
    </div>
    <div class="home-game" role="group" aria-label="Example game">
      <div class="game-heading"><strong>Ice Owls <span>vs</span> Northshore</strong><span>Thu, Dec 17 · 9:30 PM</span></div>
      ${renderScene(scene("bench"), "rinkside")}
      <div class="game-response" hidden>
        <fieldset class="reply"><legend>Dee’s reply</legend><div>${["In", "Maybe", "Out"].map((value) => `<label><input type="radio" name="goalie" value="${value}" ${value === "In" ? "checked" : ""}><span class="reply-option">${value}</span></label>`).join("")}</div></fieldset>
        <button class="replay-bench" type="button" data-replay-scene="bench">Replay</button>
        <span class="sr" role="status" data-reply-status></span>
      </div>
    </div>
  </section>
  <section class="game-week" id="game-week" aria-labelledby="week-heading">
    <div class="week-layout"><div class="week-menu"><h2 id="week-heading">Game week</h2>
      ${chapters}
    </div></div>
  </section>
  <section class="lineup-changes" id="lineup" aria-labelledby="changes-heading">
    <h2 id="changes-heading">When the lineup changes</h2>
    <div class="change-spread">
      <article id="net">${renderScene(scene("net"), "rinkside")}<h3>A goalie drops out</h3><p>${scene("net").rinkside.copy}</p></article>
      <article id="board">${renderScene(scene("board"), "sheet")}<h3>A game moves</h3><p>${scene("board").sheet.copy}</p></article>
    </div>
  </section>
  <section class="home-sharpening" id="sharpener" aria-labelledby="skates-heading">
    <div><h2 id="skates-heading">Skate sharpening</h2><p>Players pick a hollow and book a pair in Discord. At the bench, scan the skate label and record the passes.</p></div>
    ${renderScene(scene("sharpener"), "rinkside")}
  </section>
  <section class="home-install" aria-labelledby="install-heading"><div><h2 id="install-heading">Start with your next game</h2><p>Free for your team. You’ll need Manage Server to add Sharpen.</p></div><a class="primary" href="{{install}}">Add to Discord</a></section>`;
}
