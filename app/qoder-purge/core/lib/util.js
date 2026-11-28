import fs from "node:fs";
import path from "node:path";

export class UserError extends Error {
  constructor(message, hint = "") {
    super(message);
    this.name = "UserError";
    this.hint = hint;
  }
}

export function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function atomicWrite(filePath, content, options = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, content, {
      encoding: options.encoding || "utf8",
      mode: options.mode || 0o600,
    });
    fs.renameSync(temp, filePath);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      // Preserve the original error.
    }
    throw error;
  }
}

export function writeJson(filePath, value) {
  atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function requiredValue(args, index, option) {
  const value = args[index + 1];
  if (value === undefined || value === "" || value === "--") {
    throw new UserError(`${option} 需要一个值`);
  }
  return value;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function timestampForFile() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}
