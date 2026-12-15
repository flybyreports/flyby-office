// Where the Flyby Reports service is, and the two things that only ever work on a developer's own machine.

const LIVE_API = "https://flyby-team.boogli.workers.dev";

// True only when this page itself is being served from this computer.
export const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";

// A copy of the page on a developer's machine can be pointed at a test service with ?api=http://localhost:8799.
// Anywhere else the address bar cannot change where the page sends a sign-in.
function apiBase() {
  if (!isLocal) return LIVE_API;
  const asked = new URLSearchParams(location.search).get("api") || "";
  return /^https?:\/\/[A-Za-z0-9.:-]+$/.test(asked) ? asked : LIVE_API;
}
export const API = apiBase();

// Development shortcut, for taking screenshots without typing a sign-in code:
//   #dev=<token>&team=<team id>&view=<today | jobs | jobs/job/ID | reports | reports/report/ID | team>
// With &demo=<state> the page also puts itself into a state that needs typing (see demo.js), for screenshots.
// It is read ONLY when the page is on localhost. On any other host this returns null and the text after # is ignored.
export function devShortcut() {
  if (!isLocal) return null;
  const hash = location.hash.replace(/^#/, "");
  if (!hash.startsWith("dev=")) return null;
  const p = new URLSearchParams(hash);
  const token = p.get("dev") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  return { token, team: p.get("team") || "", view: (p.get("view") || "today").replace(/[^A-Za-z0-9/_-]/g, ""), demo: (p.get("demo") || "").replace(/[^a-z-]/g, "") };
}

export const CONTACT = "flybyreports@gmail.com";
