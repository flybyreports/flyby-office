// Where the Anthus service is, and the two things that only ever work on a developer's own machine.

const LIVE_API = "https://flyby-team.boogli.workers.dev";
// The online TEST server (its own accounts and data; it emails only a few allowed addresses).
const TEST_API = "https://anthus-staging.boogli.workers.dev";

// True only when this page itself is being served from this computer.
export const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";

// Which service a copy of the page talks to is decided by the address the page is served from, never by the address
// bar's ?… or #… on a real site:
//   LIVE_HOSTS  the public addresses. Always the live service, whatever else is in the page or the address bar.
//   TEST_HOSTS  a copy kept for trying things out (see tools/make_site.py --test). Always the test server.
// Any other address uses the live service, unless the copy was built with `make_site.py --test`, which writes
// <meta name="anthus-server" content="test"> into its pages (a built file, not something a link can change).
const LIVE_HOSTS = new Set(["app.anthusapp.com", "anthusapp.com", "www.anthusapp.com", "office.flybyreports.com", "flybyreports.com", "www.flybyreports.com"]);
const TEST_HOSTS = new Set(["app-test.anthusapp.com"]);
const builtForTest = () => document.querySelector('meta[name="anthus-server"]')?.getAttribute("content") === "test";

// A copy of the page on a developer's machine can be pointed elsewhere with ?api=http://localhost:8799, or at the
// online test server with ?api=test. Anywhere else the address bar cannot change where the page sends a sign-in.
function apiBase(host = location.hostname, search = location.search, local = isLocal, forTest = builtForTest()) {
  if (LIVE_HOSTS.has(host)) return LIVE_API;
  if (TEST_HOSTS.has(host)) return TEST_API;
  if (local) {
    const asked = new URLSearchParams(search).get("api") || "";
    if (asked === "test" || asked === "staging") return TEST_API;
    if (/^https?:\/\/[A-Za-z0-9.:-]+$/.test(asked)) return asked;
  }
  return forTest ? TEST_API : LIVE_API;
}
export const API = apiBase();
// Said on the sign-in and sign-up pages, so nobody mistakes the test server for the real one.
export const onTestServer = API !== LIVE_API;
// For tools/prove_signup.py: the same rule, asked about any address (it changes nothing).
export function serverFor(host, search = "", forTest = false) {
  const at = apiBase(host, search, host === "localhost" || host === "127.0.0.1", forTest);
  return at === LIVE_API ? "live" : at === TEST_API ? "test" : at;
}

// The apps, for the last step of signing up. Plans are chosen and paid for in the apps (billed by the app store).
export const APP_STORE = "https://apps.apple.com/app/id6835507781";
// Turn on once Apple approves the iPhone app; until then the sign-up shows "iPhone app coming soon", as the website does.
export const IOS_LIVE = false;
export const GOOGLE_PLAY = "https://play.google.com/store/apps/details?id=com.flybyreports.app";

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

// How the Photo-led report style starts page one. The owner chose "B" on 15 Dec 2026: no photo band (it cropped the
// photo and said little), a slim line of the company color instead. On localhost only, ?header=today, A or C shows the
// other versions for comparison; nothing in the app offers them.
export const photoLedHeader = (() => {
  if (!isLocal) return "B";
  const asked = new URLSearchParams(location.search).get("header") || "";
  return ["today", "A", "B", "C"].includes(asked) ? asked : "B";
})();

export const CONTACT = "support@anthusapp.com";
