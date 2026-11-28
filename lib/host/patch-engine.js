// Patch replacement primitives adapted from YuJunZhiXue/dsh-purge (MIT).
// https://github.com/YuJunZhiXue/dsh-purge

function asLf(value) {
  return String(value).replace(/\r\n/g, "\n");
}

function cloneRegExp(pattern, global) {
  let flags = String(pattern.flags || "").replace("g", "");
  if (global) flags += "g";
  return new RegExp(pattern.source, flags);
}

function matchesPattern(text, pattern) {
  if (pattern instanceof RegExp) return cloneRegExp(pattern, false).test(text);
  return text.includes(asLf(pattern));
}

export function applyReplacementsToText(text, replacements) {
  const crlf = text.includes("\r\n");
  let out = asLf(text);
  let changed = false;
  for (const { pattern, replace } of replacements) {
    if (!pattern || typeof replace !== "string") continue;
    const written = asLf(replace);
    if (pattern instanceof RegExp) {
      const regex = cloneRegExp(pattern, true);
      if (!regex.test(out)) continue;
      regex.lastIndex = 0;
      const next = out.replace(regex, written);
      if (next === out) continue;
      out = next;
      changed = true;
    } else {
      const needle = asLf(pattern);
      if (!out.includes(needle)) continue;
      const next = out.split(needle).join(written);
      if (next === out) continue;
      out = next;
      changed = true;
    }
  }
  if (crlf) out = out.replace(/\n/g, "\r\n");
  return { text: out, changed };
}

function applyRegion(text, region) {
  if (region.marker && text.includes(region.marker)) return { text, changed: false, already: true };
  const start = text.indexOf(region.start);
  if (start < 0 || text.indexOf(region.start, start + 1) >= 0) {
    throw new Error(`region start missing or ambiguous: ${region.start}`);
  }
  const end = text.indexOf(region.end, start + region.start.length);
  if (end < 0) throw new Error(`region end missing: ${region.end}`);
  return {
    text: `${text.slice(0, start)}${region.replace}\n${text.slice(end)}`,
    changed: true,
    already: false,
  };
}

function patchRegions(patch) {
  return patch.regions || [];
}

export function patchStatus(text, patch) {
  const markers = [
    ...patchRegions(patch).map((region) => region.marker),
    ...(patch.replacements || []).map((replacement) => replacement.marker),
  ].filter(Boolean);
  const applied = markers.length > 0 && markers.every((marker) => text.includes(marker));
  const pending = markers.some((marker) => !text.includes(marker));
  return applied ? "applied" : pending ? "pending" : "skipped";
}

export function applyPatchSet(text, patches) {
  let out = text;
  const report = [];
  for (const patch of patches) {
    let status = "pending";
    try {
      if (patchStatus(out, patch) === "applied") {
        report.push({ id: patch.id, name: patch.name, status: "already" });
        continue;
      }
      for (const region of patchRegions(patch)) {
        const result = applyRegion(out, region);
        out = result.text;
      }
      if (patch.replacements) {
        const remaining = patch.replacements.filter((replacement) => !replacement.marker || !out.includes(replacement.marker));
        const replaced = applyReplacementsToText(out, remaining);
        if (remaining.length > 0 && !replaced.changed && patch.replacementsRequired !== false) {
          throw new Error("replacement patterns not found");
        }
        out = replaced.text;
      }
      if (patchStatus(out, patch) !== "applied") throw new Error("applied marker missing");
      status = "applied";
      report.push({ id: patch.id, name: patch.name, status });
    } catch (error) {
      report.push({ id: patch.id, name: patch.name, status: "pattern_not_found", error: error.message });
      return { text, report, ok: false };
    }
  }
  return { text: out, report, ok: true };
}
