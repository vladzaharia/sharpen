// "Claude" among the views of the Replay tab: the film's moment rebuilt with our
// figures and rink. Added from outside: the page itself stays as it is, on Film,
// and its video, buttons and player list lead ours. The heavy part loads on the
// first choice.
(() => {
  const here = new URL(".", document.currentScript.src).href;
  const seg = document.querySelector(".seg");
  const stage = document.getElementById("stage");
  if (!seg || !stage) return;
  const input = Object.assign(document.createElement("input"), { type: "radio", name: "claude", value: "claude", disabled: true });
  const text = Object.assign(document.createElement("span"), { textContent: "Claude" });
  const label = document.createElement("label");
  label.append(input, text);
  // Always the last one, whoever adds a view before or after us; and all of them fit on a phone.
  label.dataset.view = "claude";
  const look = Object.assign(document.createElement("style"), {
    textContent: `.seg { width: min(100%, 540px); }
      .seg label { flex: 1 1 auto; }
      .seg label span { white-space: nowrap; padding: 0 4px; }
      .seg label[data-view="claude"] { order: 9; }
      @media (max-width: 480px) { .seg { font-size: 12px; } .seg label span { padding: 0 2px; letter-spacing: -0.01em; } }`,
  });
  document.head.append(look);
  seg.append(label);
  const name = () => new URLSearchParams(location.search).get("record") ?? window.HL_LIST?.[0]?.name;
  let view = null;
  let layer = null;

  /** The page has read its record: from now on the choice is one of its own kind. */
  function ready() {
    input.name = "view";
    input.disabled = !window.HL_DATA?.shifts || !["minute", "five", "scrimmage"].includes(name());
  }
  const open = () =>
    new Promise((done, fail) => {
      const script = document.createElement("script");
      script.src = `${here}recreation.js?__STAMP__`;
      script.onload = () =>
        done(
          window.openRecreation(layer, {
            name: name(),
            data: window.HL_DATA,
            video: document.querySelector("#film video"),
            roster: document.getElementById("roster"),
            style: `${here}app.css?__STAMP__`,
          }),
        );
      script.onerror = fail;
      document.head.append(script);
    });
  async function show() {
    const film = seg.querySelector('input[value="film"]');
    film.checked = true;
    film.dispatchEvent(new Event("change"));
    input.checked = true;
    if (!layer) {
      layer = document.createElement("div");
      layer.style.cssText = "position:absolute;inset:0;z-index:5;background:#05080a;touch-action:none;cursor:default";
      stage.append(layer);
    }
    layer.style.display = "";
    view ??= open();
    try {
      const made = await view;
      if (input.checked) made.enter();
    } catch (why) {
      console.error(why);
      view = null;
    }
  }
  async function hide() {
    if (!layer || layer.style.display === "none") return;
    layer.style.display = "none";
    (await view)?.leave();
  }
  input.addEventListener("change", show);
  seg.addEventListener("change", (e) => e.target !== input && !input.checked && hide());
  // The length of the record stands on the page as soon as it runs.
  const length = document.getElementById("length");
  if (length.textContent) ready();
  else
    new MutationObserver((_, eye) => {
      eye.disconnect();
      ready();
    }).observe(length, { childList: true, characterData: true, subtree: true });
})();
