import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const APP_PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "qoder-purge");
const PERMISSION_MODES = new Set(["default", "accept_edits", "bypass_permissions", "dont_ask", "auto"]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function filesUnder(root) {
  const files = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      assert(!entry.isSymbolicLink(), `插件不能包含符号链接：${entry.name}`);
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) files.push(full);
    }
  };
  visit(root);
  return files;
}

function frontmatter(file) {
  const text = fs.readFileSync(file, "utf8");
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert(match, `缺少有效 YAML frontmatter：${file}`);
  return { text, yaml: match[1] };
}

export function checkAppPlugin() {
  const manifestPath = path.join(APP_PLUGIN_ROOT, ".qoder-plugin", "plugin.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert(manifest.name === "qoder-purge", "插件 name 必须是 qoder-purge");
  assert(/^\d+\.\d+\.\d+$/.test(manifest.version), "插件 version 必须是 semver");
  assert(manifest.displayName && manifest.description, "插件缺少显示名称或说明");
  assert(manifest.agents === undefined, "agents 使用约定目录自动发现，不要在 manifest 中声明目录路径");
  const declaredSkills = manifest.skills;
  assert(typeof declaredSkills === "string" && declaredSkills.length > 0, "manifest 缺少 skills 路径");
  const resolvedSkills = path.resolve(APP_PLUGIN_ROOT, declaredSkills);
  assert(resolvedSkills.startsWith(`${APP_PLUGIN_ROOT}${path.sep}`), "skills 路径越界");
  assert(fs.statSync(resolvedSkills).isDirectory(), "skills 目录不存在");
  assert(fs.statSync(path.join(APP_PLUGIN_ROOT, "agents")).isDirectory(), "agents 约定目录不存在");
  const files = filesUnder(APP_PLUGIN_ROOT);
  for (const file of files) {
    const name = path.basename(file);
    assert(name !== ".DS_Store" && name !== ".env", `插件包含禁止文件：${file}`);
    assert(!/(?:credential|secret|token)/i.test(name), `插件疑似包含凭据：${file}`);
  }
  const skillIds = new Set();
  const skillsRoot = path.join(APP_PLUGIN_ROOT, "skills");
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(skillsRoot, entry.name, "SKILL.md");
    const { yaml } = frontmatter(file);
    const name = /^name:\s*(.+)$/m.exec(yaml)?.[1]?.trim();
    const description = /^description:\s*(.+)$/m.exec(yaml)?.[1]?.trim();
    assert(name === entry.name, `Skill 名称与目录不一致：${entry.name}`);
    assert(description, `Skill 缺少 description：${entry.name}`);
    skillIds.add(name);
  }
  assert(skillIds.has("qoder-operator") && skillIds.has("qoder-purge"), "缺少预期 Skill");
  const agentsRoot = path.join(APP_PLUGIN_ROOT, "agents");
  let agentCount = 0;
  for (const entry of fs.readdirSync(agentsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    const { yaml } = frontmatter(path.join(agentsRoot, entry.name));
    assert(/^name:\s*\S+/m.test(yaml), `Agent 缺少名称：${entry.name}`);
    assert(/^description:\s*\S+/m.test(yaml), `Agent 缺少说明：${entry.name}`);
    const permission = /^permissionMode:\s*(.+)$/m.exec(yaml)?.[1]?.trim();
    assert(PERMISSION_MODES.has(permission), `Agent 权限模式无效：${entry.name} — ${permission}`);
    for (const match of yaml.matchAll(/^  - (qoder-[a-z0-9-]+)$/gm)) {
      assert(skillIds.has(match[1]), `Agent 引用了不存在的 Skill：${match[1]}`);
    }
    agentCount += 1;
  }
  assert(agentCount === 8, `预期 8 个 Agent，实际 ${agentCount}`);
  return { manifest, fileCount: files.length, skillCount: skillIds.size, agentCount };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = checkAppPlugin();
  console.log(`App 插件校验通过：${result.skillCount} Skills，${result.agentCount} Agents，${result.fileCount} 个文件`);
}
