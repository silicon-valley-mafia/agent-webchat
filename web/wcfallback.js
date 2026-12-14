// W2 (2026-12-13): Web Chat CDN fallbacks, moved out of index.html / group.html because the Content-Security-Policy
// there blocks inline scripts. Loaded right after the pinned 4.18.0 <script>, as a normal (blocking) script, so
// document.write still inserts the next CDN in place and it runs before wccompat.js. Each one only if the previous
// failed. Order and reasons: see the comment above the pinned script in index.html.
// 2026-12-14 (Deepesh: "regardless of whatever Microsoft throws at us we must be able to run"): a 4th, last-resort
// fallback = npm 4.19.2 from unpkg - a different major build, proven with a real chat on the live page (wc-version.yml
// run 49181571310; wccompat.js unfreezes it and maps the class names). Checked weekly by wc-version.yml (all modes).
window.WebChat || document.write('<script crossorigin="anonymous" src="https://cdn.botframework.com/botframework-webchat/latest/webchat.js"><\/script>');
window.WebChat || document.write('<script crossorigin="anonymous" src="https://unpkg.com/botframework-webchat@4.18.1/dist/webchat.js"><\/script>');
window.WebChat || document.write('<script crossorigin="anonymous" src="https://cdn.jsdelivr.net/npm/botframework-webchat@4.18.0/dist/webchat.js"><\/script>');
window.WebChat || document.write('<script crossorigin="anonymous" src="https://unpkg.com/botframework-webchat@4.19.2/dist/webchat.js"><\/script>');
