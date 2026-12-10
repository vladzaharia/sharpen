// A hashed file that 404s means the page and the files came from different builds; one reload loads a matching page.
(() => {
  const reload = () => {
    try {
      const last = Number(sessionStorage.getItem("asset-reload"));
      if (last && Date.now() - last < 60000) return false;
      sessionStorage.setItem("asset-reload", String(Date.now()));
    } catch {
      return false;
    }
    location.reload();
    return true;
  };
  addEventListener(
    "error",
    (event) => {
      const element = event.target;
      if (
        !element ||
        (element.tagName !== "SCRIPT" && element.tagName !== "LINK")
      )
        return;
      const url = new URL(element.src || element.href, location.href);
      if (url.origin === location.origin && url.pathname.startsWith("/assets/"))
        reload();
    },
    true,
  );
  // Only a reload takes the import's place; otherwise the router's own recovery runs.
  addEventListener("vite:preloadError", (event) => {
    if (reload()) event.preventDefault();
  });
})();
