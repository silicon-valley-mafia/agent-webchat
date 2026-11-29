def edit(path, old, new):
    s = open(path, encoding="utf-8").read()
    assert s.count(old) == 1, (path, old)
    s = s.replace(old, new)
    open(path, "w", encoding="utf-8").write(s)

edit("worker/test/pin.test.js",
     'import "./resend28.test.js"; // #28 resend / regenerate + #33 step 3 other devices\n',
     'import "./resend28.test.js"; // #28 resend / regenerate + #33 step 3 other devices\n'
     'import "./thinkpref75.test.js"; // #75 owner-only 💭 Show thinking switch\n')
edit("web/index.html",
     '  <script src="thinking.js"></script>\n',
     '  <script src="thinking.js"></script>\n'
     '  <script src="thinkpref.js"></script><!-- #75: owner-only 💭 switch, default off -->\n')
edit("web/config.js",
     '  showThinking: true,         // web/thinking.js - 💭 reasoning text of Anthropic agents, kept per chat (TODO #3)\n',
     '  showThinking: true,         // web/thinking.js - 💭 reasoning text of Anthropic agents, kept per chat (TODO #3)\n'
     '  thinkingToggle: true,       // web/thinkpref.js - owner only: 💭 header switch, default off = box hidden (still logged) (#75)\n')
print("patched")
