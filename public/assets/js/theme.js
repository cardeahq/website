// Apply a saved theme choice before first paint.
// Loaded synchronously (no defer) from <head> so it runs before the page renders.
try {
  const t = localStorage.getItem("cardea-theme");
  if (t === "light" || t === "dark")
    document.documentElement.dataset.theme = t;
} catch {}
