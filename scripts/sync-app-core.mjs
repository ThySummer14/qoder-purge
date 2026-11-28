import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plugin = path.join(root, "app", "qoder-purge");
const core = path.join(plugin, "core");

function copy(relative, destination = relative) {
  const source = path.join(root, relative);
  if (!fs.existsSync(source)) return;
  const target = path.join(core, destination);
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true });
}

fs.mkdirSync(core, { recursive: true });
copy("lib/host", "lib/host");
copy("lib/host/lifecycle.js", "lib/host/lifecycle.js");
copy("lib/redteam", "lib/redteam");
for (const name of ["config.js", "project.js", "rules.js", "util.js", "skills.js", "zip-extract.js", "net-scope.js", "drill-grant.js", "redteam-adapter.js"]) copy(`lib/${name}`, `lib/${name}`);
copy("rules", "rules");
copy("presets", "presets");
console.log("App core synchronized");
