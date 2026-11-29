// one-shot patch 86 (#28 extras): exact replacements, each must match exactly once
import fs from "node:fs";
const R = JSON.parse(fs.readFileSync(".github/p86/replacements.json", "utf8"));
let bad = 0;
for (const r of R) {
  const s = fs.readFileSync(r.file, "utf8");
  const n = s.split(r.find).length - 1;
  if (n !== 1) {
    console.error("NO MATCH x" + n + " in " + r.file + ": " + r.find.slice(0, 120));
    bad++;
    continue;
  }
  fs.writeFileSync(r.file, s.replace(r.find, () => r.replace));
  console.log("ok " + r.file + ": " + r.find.slice(0, 60).replace(/\n/g, "\\n"));
}
if (bad) process.exit(1);
