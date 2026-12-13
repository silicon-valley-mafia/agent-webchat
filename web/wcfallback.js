// W2 (2026-12-13): Web Chat CDN fallbacks, moved out of index.html / group.html because the Content-Security-Policy
// there blocks inline scripts. Loaded right after the pinned 4.18.0 <script>, as a normal (blocking) script, so
// document.write still inserts the next CDN in place and it runs before wccompat.js. Each one only if the previous
// failed. Order and reasons: see the comment above the pinned script in index.html.
window.WebChat || document.write('<script crossorigin="anonymous" src="https://cdn.botframework.com/botframework-webchat/latest/webchat.js"><\/script>');
window.WebChat || document.write('<script crossorigin="anonymous" src="https://unpkg.com/botframework-webchat@4.18.1/dist/webchat.js"><\/script>');
window.WebChat || document.write('<script crossorigin="anonymous" src="https://cdn.jsdelivr.net/npm/botframework-webchat@4.18.0/dist/webchat.js"><\/script>');
