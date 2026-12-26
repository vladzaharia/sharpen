import { prepareDiscord } from "/discord.js";

const $ = (selector) => document.querySelector(selector);
const grid = $("#emoji-grid");
const search = $("#emoji-search");
const group = $("#emoji-group");
const state = $("#emoji-state");
const status = $("#emoji-status");
const clear = $("#emoji-clear");
const refresh = $("#emoji-refresh");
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
  if (/(^|_)hollow_\d/.test(name)) return "hollows";
  if (/(^|_)number_/.test(name)) return "numbers";
  if (/^jersey_/.test(name)) return "jerseys";
  if (
    /(^|_)team_/.test(name) ||
    /^(pos|rank|answer|roll|result|line|pair|link|pen|susp|elig)_|^(sharpen_)?(game|lineup|roster|stat_|goalie|mvp|rink|locker|league|sync|reminder|quiet|dm|note|positions|rules|appeal|ejected)/.test(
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
  image.width = 64;
  image.height = 64;
  image.decoding = "async";
  if (index >= 24) image.loading = "lazy";
  image.addEventListener("error", () => {
    art.classList.add("is-lost");
    art.replaceChildren(icon("image"));
  });
  image.src = emoji.url;
  art.append(image);
  const name = document.createElement("code");
  name.textContent = emoji.name;
  const actions = document.createElement("div");
  const extension = emoji.animated ? "gif" : "png";
  const download = document.createElement("a");
  download.className = "btn";
  download.href = emoji.url;
  download.download = `${emoji.name}.${extension}`;
  download.textContent = extension.toUpperCase();
  download.setAttribute(
    "aria-label",
    `Download ${emoji.name} ${extension.toUpperCase()}`,
  );
  actions.append(download);
  if (emoji.id && navigator.clipboard) {
    const copy = parts.querySelector(".emos__copy").cloneNode(true);
    let done;
    copy.setAttribute("aria-label", `Copy ${emoji.name} for Discord`);
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`,
        );
        copy.classList.add("is-done");
        status.textContent = `Copied ${emoji.name}`;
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
  const query = search.value.trim().toLowerCase().replaceAll(" ", "_");
  const found = emojis.filter(
    (emoji) =>
      emoji.name.toLowerCase().includes(query) &&
      (group.value === "all" ||
        (group.value === "animated"
          ? emoji.animated
          : category(emoji.name) === group.value)),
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
  refresh.disabled = true;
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
        document.createElement("code"),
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
    refresh.disabled = false;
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
refresh.addEventListener("click", load);
// Where nothing hovers, a tap on an emoji shows its two buttons and a tap elsewhere puts them away.
document.addEventListener("click", ({ target }) =>
  open(target.closest?.(".emos li:not(.is-wait)")),
);
prepareDiscord().catch((error) => say(error.message, "circle-alert"));
load();
