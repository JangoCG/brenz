// Apply the system theme before React mounts to avoid a white flash in dark mode.
const media = window.matchMedia("(prefers-color-scheme: dark)");
const apply = () => document.documentElement.classList.toggle("dark", media.matches);
apply();
media.addEventListener("change", apply);
