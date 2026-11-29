// One-shot patch77 (2026-11-29 batch: #62 verify, #69 feedback, #3 thinking, #24 retry, group header): exact replacements; each "find" must occur exactly once, else the run fails.
import fs from "node:fs";
const R = JSON.parse(fs.readFileSync(".github/p77/replacements.json", "utf8"));
for (const r of R) {
  const s = fs.readFileSync(r.file, "utf8");
  const n = s.split(r.find).length - 1;
  if (n !== 1) {
    console.error(r.file + ": expected exactly 1 match, found " + n + " for: " + JSON.stringify(r.find.slice(0, 100)));
    process.exit(1);
  }
  fs.writeFileSync(r.file, s.replace(r.find, () => r.replace));
  console.log("ok " + r.file + " <- " + JSON.stringify(r.find.slice(0, 60)));
}
