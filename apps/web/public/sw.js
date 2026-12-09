// Schreibzeug's service worker (src/installable.ts), only so that browsers offer to install the app.
// On purpose without a fetch handler: every request goes to the network as without it, so nothing is
// cached (no answer of /api, no file, no engine) and a new version of the app arrives as usual.
