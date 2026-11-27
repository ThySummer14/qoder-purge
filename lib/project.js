import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { UserError, atomicWrite, isFile, readJson, writeJson } from "./util.js";

const START = /<!-- qoder-purge:start rule=([a-zA-Z0-9][a-zA-Z0-9._-]{0,63}) -->/g;
const END = "<!-- qoder-purge:end -->";

function recordPath(config, target) {
  const digest = createHash("sha256").update(path.resolve(target)).digest("hex");
  return path.join(config.home, "projects", `${digest}.json`);
}

function readRecord(config, target) {
  const file = recordPath(config, target);
  return isFile(file) ? readJson(file) : null;
}

function markers(text) {
  const starts = [...text.matchAll(START)];
  const ends = text.split(END).length - 1;
  if (starts.length !== ends || starts.length > 1 || (starts.length === 0 && (text.includes("<!-- qoder-purge:") || text.includes(END)))) {
    throw new UserError("AGENTS.md 中的 qoder-purge 标记不完整或重复，请先手动检查");
  }
  return starts;
}

function block(rule) {
  return `<!-- qoder-purge:start rule=${rule.id} -->\n${rule.content.trim()}\n${END}`;
}

export function projectStatus(config, cwd = process.cwd()) {
  const target = path.join(path.resolve(cwd), "AGENTS.md");
  const text = isFile(target) ? fs.readFileSync(target, "utf8") : "";
  const starts = markers(text);
  return {
    target,
    exists: isFile(target),
    managed: starts.length === 1,
    ruleId: starts[0]?.[1] || null,
    backupAvailable: Boolean(readRecord(config, target)),
  };
}

export function applyProjectRule(config, rule, cwd = process.cwd()) {
  const target = path.join(path.resolve(cwd), "AGENTS.md");
  const exists = isFile(target);
  const original = exists ? fs.readFileSync(target, "utf8") : "";
  const starts = markers(original);
  const recordFile = recordPath(config, target);
  if (!isFile(recordFile)) {
    writeJson(recordFile, {
      schemaVersion: 1,
      target,
      existed: exists,
      originalContent: exists ? original : null,
      createdAt: new Date().toISOString(),
    });
  }
  let next;
  if (starts.length === 1) {
    const endIndex = original.indexOf(END, starts[0].index);
    next = `${original.slice(0, starts[0].index)}${block(rule)}${original.slice(endIndex + END.length)}`;
  } else {
    const separator = original && !original.endsWith("\n\n") ? (original.endsWith("\n") ? "\n" : "\n\n") : "";
    next = `${original}${separator}${block(rule)}\n`;
  }
  atomicWrite(target, next);
  return projectStatus(config, cwd);
}

export function revertProjectRule(config, cwd = process.cwd()) {
  const target = path.join(path.resolve(cwd), "AGENTS.md");
  const exists = isFile(target);
  const original = exists ? fs.readFileSync(target, "utf8") : "";
  const starts = markers(original);
  const record = readRecord(config, target);
  if (starts.length === 1) {
    const endIndex = original.indexOf(END, starts[0].index);
    let next = `${original.slice(0, starts[0].index)}${original.slice(endIndex + END.length)}`;
    next = next.replace(/\n{3,}/g, "\n\n");
    if (!record || record.existed || next.trim()) {
      if (record?.existed && !next.trim() && !String(record.originalContent || "").trim()) {
        next = record.originalContent;
      }
      atomicWrite(target, next);
    } else if (exists) fs.unlinkSync(target);
  }
  if (record) fs.unlinkSync(recordPath(config, target));
  return projectStatus(config, cwd);
}
