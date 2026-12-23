import { prepareDiscord } from "/discord.js";

const $ = (selector) => document.querySelector(selector);
const grid = $("#emoji-grid");
const search = $("#emoji-search");
const group = $("#emoji-group");
const state = $("#emoji-state");
const count = $("#emoji-count");
const refresh = $("#emoji-refresh");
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
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "btn";
    copy.textContent = "Copy";
    copy.setAttribute("aria-label", `Copy ${emoji.name} for Discord`);
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(
          `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`,
        );
        say(`Copied ${emoji.name}`, "copy");
      } catch {
        say(
          "Copying is blocked here. Download the picture instead.",
          "circle-alert",
        );
      }
    });
    actions.append(copy);
  }
  item.append(art, name, actions);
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
  grid.replaceChildren(...found.map(card));
  count.textContent = found.length
    ? `${found.length} ${found.length === 1 ? "emoji" : "emojis"}`
    : "";
  if (!emojis.length) notice("No emojis");
  else if (!found.length)
    notice("No matches", "Clear search", () => {
      search.value = "";
      group.value = "all";
      render();
      search.focus();
    });
  else state.replaceChildren();
}

async function load() {
  refresh.disabled = true;
  emojis = [];
  count.textContent = "Loading…";
  state.replaceChildren();
  grid.setAttribute("aria-busy", "true");
  grid.replaceChildren(
    ...Array.from({ length: 12 }, () => {
      const item = document.createElement("li");
      item.className = "is-wait";
      item.append(
        parts.querySelector(".emos__art").cloneNode(),
        document.createElement("code"),
        document.createElement("div"),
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
    grid.replaceChildren();
    count.textContent = "";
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
}
search.addEventListener("input", filter);
group.addEventListener("change", filter);
refresh.addEventListener("click", load);
prepareDiscord().catch((error) => say(error.message, "circle-alert"));
load();
