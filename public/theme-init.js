/* Runs before the page is drawn. The theme is dark unless the person explicitly chose light (stored by next-themes under "contrivers-theme").
   Anything else - nothing stored, "system", a broken value - becomes dark, and the operating system's preference is never read. */
(function () {
  var theme = "dark";
  try {
    var saved = localStorage.getItem("contrivers-theme");
    if (saved === "light") theme = "light";
    else if (saved !== "dark") localStorage.setItem("contrivers-theme", "dark");
  } catch (e) { /* storage blocked: the default (dark) applies */ }
  var root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
  root.style.colorScheme = theme;
})();
