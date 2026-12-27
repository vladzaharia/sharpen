import { prepareDiscord } from "/discord.js";

const $ = (selector) => document.querySelector(selector);
const grid = $("#emoji-grid");
const search = $("#emoji-search");
const group = $("#emoji-group");
const state = $("#emoji-state");
const status = $("#emoji-status");
const clear = $("#emoji-clear");
const sections = [...grid.querySelectorAll("section")];
const toast = $("#emoji-toast");
const parts = $("#emoji-parts").content;
let emojis = [];
let receipt;

const icon = (name) =>
  parts
    .querySelector(`[data-icon="${name}"]`)
    .firstElementChild.cloneNode(true);
function say(message, name) {
  toast.querySelector("i").replaceChildren(icon(name));
  toast.querySelector("span").textContent = message;
  if (!toast.matches(":popover-open")) toast.showPopover?.();
  clearTimeout(receipt);
  receipt = setTimeout(() => toast.hidePopover?.(), 4000);
}
function notice(text, label, act) {
  const box = parts.querySelector(".nohits").cloneNode(true);
  const button = box.querySelector("button");
  box.querySelector("p").append(text);
  if (label) {
    button.textContent = label;
    button.addEventListener("click", act);
  } else button.remove();
  state.replaceChildren(box);
  return box;
}

const category = (name) => {
  if (/^hollow_\d/.test(name)) return "hollows";
  if (name.startsWith("number_")) return "numbers";
  if (name.startsWith("jersey_")) return "jerseys";
  if (
    /^(pos|rank|answer|roll|result|line|pair|link|pen|susp|elig|duty|stat)_|^(team|game|lineup|roster|goalie|mvp|rink|locker|league|sync|reminder|quiet|dm|note|positions|rules|appeal)/.test(
      name,
    )
  )
    return "teams";
  if (name.endsWith("_ring")) return "rings";
  return "service";
};

/** The section of a group, which shows only with emojis in it. */
function fill(section, items) {
  section.hidden = !items.length;
  section.querySelector("ul").replaceChildren(...items);
}

/** One card at a time shows its buttons after a tap; a pointer and the keyboard need no tap. */
function open(item) {
  for (const other of grid.querySelectorAll(".is-open"))
    if (other !== item) other.classList.remove("is-open");
  item?.classList.add("is-open");
}

function card(emoji, index) {
  const item = document.createElement("li");
  const art = parts.querySelector(".emos__art").cloneNode();
  const image = document.createElement("img");
  image.alt = "";
  image.width = 56;
  image.height = 56;
  image.decoding = "async";
  if (index >= 24) image.loading = "lazy";
  image.addEventListener("error", () => {
    art.classList.add("is-lost");
    art.replaceChildren(icon("image"));
  });
  image.src = emoji.url;
  art.append(image);
  const name = document.createElement("p");
  name.textContent = emoji.title;
  const actions = document.createElement("div");
  const download = document.createElement("a");
  download.className = "btn";
  download.href = emoji.url;
  download.download = `${emoji.name}.png`;
  download.textContent = "PNG";
  download.setAttribute("aria-label", `Download ${emoji.title} PNG`);
  actions.append(download);
  if (navigator.clipboard) {
    const copy = parts.querySelector(".emos__copy").cloneNode(true);
    let done;
    copy.setAttribute("aria-label", `Copy ${emoji.title} for Discord`);
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(emoji.mention);
        copy.classList.add("is-done");
        status.textContent = `Copied ${emoji.title}`;
        clearTimeout(done);
        done = setTimeout(() => copy.classList.remove("is-done"), 2000);
      } catch {
        say(
          "Copying is blocked here. Download the picture instead.",
          "circle-alert",
        );
      }
    });
    actions.append(copy);
  }
  item.append(art, actions, name);
  return item;
}

function render() {
  // The words under a picture find it, and so does the code that Copy takes.
  const query = search.value.trim().toLowerCase();
  const code = query.replaceAll(" ", "_");
  const found = emojis.filter(
    (emoji) =>
      (emoji.title.toLowerCase().includes(query) ||
        emoji.name.includes(code)) &&
      (group.value === "all" || category(emoji.name) === group.value),
  );
  let index = 0;
  for (const section of sections)
    fill(
      section,
      found
        .filter((emoji) => category(emoji.name) === section.dataset.group)
        .map((emoji) => card(emoji, index++)),
    );
  clear.hidden = !search.value;
  status.textContent = found.length
    ? `${found.length} ${found.length === 1 ? "emoji" : "emojis"}`
    : "";
  if (!emojis.length) notice("No emojis");
  else if (!found.length)
    notice("No emojis found", "Clear search", () => {
      group.value = "all";
      empty();
    });
  else state.replaceChildren();
}

/** Back to every emoji, with the field ready for another word. */
function empty() {
  search.value = "";
  render();
  search.focus();
}

async function load() {
  emojis = [];
  status.textContent = "Loading…";
  state.replaceChildren();
  grid.setAttribute("aria-busy", "true");
  for (const section of sections) fill(section, []);
  fill(
    sections[0],
    Array.from({ length: 24 }, () => {
      const item = document.createElement("li");
      item.className = "is-wait";
      item.append(
        parts.querySelector(".emos__art").cloneNode(),
        document.createElement("p"),
      );
      return item;
    }),
  );
  try {
    const response = await fetch("/api/emojis");
    if (!response.ok) throw new Error();
    emojis = (await response.json()).emojis;
    render();
  } catch {
    for (const section of sections) fill(section, []);
    status.textContent = "";
    const box = notice("", "Try again", load);
    box.classList.add("nohits--bad");
    box.setAttribute("role", "alert");
    box.querySelector("p").append(icon("circle-alert"), "Emojis did not load");
  } finally {
    grid.removeAttribute("aria-busy");
  }
}
function filter() {
  if (emojis.length) render();
  else clear.hidden = !search.value;
}
search.addEventListener("input", filter);
group.addEventListener("change", filter);
clear.addEventListener("click", () => {
  search.value = "";
  filter();
  search.focus();
});
// Where nothing hovers, a tap on an emoji shows its two buttons and a tap elsewhere puts them away.
document.addEventListener("click", ({ target }) =>
  open(target.closest?.(".emos li:not(.is-wait)")),
);
// A section named in the page's contents is there again, whatever the list was narrowed to.
document.addEventListener("click", ({ target }) => {
  const link = target.closest?.('a[href^="#emos-"]');
  if (!link || !emojis.length || !$(link.hash).closest("[hidden]")) return;
  search.value = "";
  group.value = "all";
  render();
});
prepareDiscord().catch((error) => say(error.message, "circle-alert"));
load();
