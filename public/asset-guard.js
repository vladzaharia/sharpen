// A hashed file that 404s means the page and the files came from different builds; one reload loads a matching page.
(() => {
  const reload = () => {
    try {
      const last = Number(sessionStorage.getItem("asset-reload"));
      if (last && Date.now() - last < 60000) return;
      sessionStorage.setItem("asset-reload", String(Date.now()));
    } catch {
      return;
    }
    location.reload();
  };
  addEventListener(
    "error",
    (event) => {
      const element = event.target;
      const link = element && (element.src || element.href);
      if (
        typeof link === "string" &&
        new URL(link, location.href).pathname.startsWith("/assets/")
      )
        reload();
    },
    true,
  );
  addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    reload();
  });
})();
