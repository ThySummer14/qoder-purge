#!/usr/bin/env node

import { main } from "../lib/cli.js";
import { UserError } from "../lib/util.js";

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof UserError) {
    console.error(`[qoder-purge] ${error.message}`);
    if (error.hint) console.error(`  提示：${error.hint}`);
  } else {
    console.error("[qoder-purge] 未预期错误：", error);
  }
  process.exitCode = 1;
}
