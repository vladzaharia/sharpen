import { prepareDiscord } from "/discord.js";

prepareDiscord().catch((error) => {
  document.querySelector("#status").textContent = error.message;
});
const grid = document.querySelector("#emoji-grid");
const search = document.querySelector("#emoji-search");
const group = document.querySelector("#emoji-group");
const state = document.querySelector("#emoji-state");
const refresh = document.querySelector("#emoji-refresh");
const status = document.querySelector("#status");
let emojis = [];
let receipt;
const pending = state.innerHTML;
function notice(text, tone) {
  const box = document.createElement("div");
  box.className = tone ? `notice notice--${tone} emoji-notice` : "empty";
  const line = document.createElement("p");
  line.textContent = text;
  box.append(line);
  const again = document.createElement("button");
  again.type = "button";
  again.className = "button";
  again.textContent = "Refresh";
  again.addEventListener("click", load);
  box.append(again);
  if (tone === "error") box.setAttribute("role", "alert");
  state.replaceChildren(box);
  refresh.hidden = true;
}
function announce(message) {
  status.textContent = message;
  clearTimeout(receipt);
  receipt = setTimeout(() => {
    status.textContent = "";
  }, 4000);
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
function render() {
  const query = search.value.trim().toLowerCase();
  const filtered = emojis.filter(
    (emoji) =>
      emoji.name.toLowerCase().includes(query) &&
      (group.value === "all" ||
        (group.value === "animated"
          ? emoji.animated
          : category(emoji.name) === group.value)),
  );
  const fragment = document.createDocumentFragment();
  for (const [index, emoji] of filtered.entries()) {
    const card = document.createElement("li");
    card.className = "emoji-card";
    const image = document.createElement("img");
    image.src = emoji.url;
    image.alt = "";
    image.width = 128;
    image.height = 128;
    image.decoding = "async";
    if (index >= 12) image.loading = "lazy";
    const name = document.createElement("code");
    name.textContent = emoji.name;
    const actions = document.createElement("div");
    actions.className = "emoji-actions";
    const download = document.createElement("a");
    const extension = emoji.animated ? "gif" : "png";
    download.className = "button button--quiet";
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
      copy.className = "button button--quiet";
      copy.textContent = "Copy";
      copy.setAttribute("aria-label", `Copy ${emoji.name} for Discord`);
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(
            `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`,
          );
          announce(`Copied ${emoji.name}.`);
        } catch {
          announce("Clipboard unavailable. Download the image instead.");
        }
      });
      actions.append(copy);
    }
    card.append(image, name, actions);
    fragment.append(card);
  }
  grid.replaceChildren(fragment);
  if (!emojis.length) notice("No emojis.");
  else if (!filtered.length)
    state.replaceChildren(
      Object.assign(document.createElement("p"), {
        className: "empty",
        textContent: "No matches.",
      }),
    );
  else state.replaceChildren();
}
async function load() {
  refresh.disabled = true;
  refresh.hidden = false;
  state.innerHTML = pending;
  grid.replaceChildren();
  try {
    const response = await fetch("/api/emojis");
    if (!response.ok) throw new Error("Unable to load emojis.");
    emojis = (await response.json()).emojis;
    render();
  } catch {
    notice("Unable to load emojis.", "error");
  } finally {
    refresh.disabled = false;
  }
}
search.addEventListener("input", render);
group.addEventListener("change", render);
refresh.addEventListener("click", load);
load();
