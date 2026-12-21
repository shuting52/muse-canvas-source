#!/usr/bin/env bun
// Muse space deployments ship the platform SDK as a local tarball at
// /opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz (kept out of
// package.json so standalone checkouts can run `bun install` without it).
//
// This postinstall hook installs the real SDK into node_modules when the
// tarball exists (Muse space builder); in a standalone checkout it is a
// no-op — the standalone client build uses client/src/standalone/* and
// TypeScript uses types/hatch-space-sdk.d.ts.

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const defaultTgz =
  "/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz";
const tgz = process.env.HATCH_SPACE_SDK_TGZ || defaultTgz;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const target = path.join(root, "node_modules", "@hatch", "space-sdk");

if (!existsSync(tgz)) {
  console.log(
    "[install-muse-sdk] 未找到 Muse 空间 SDK（独立环境跳过）：" + tgz,
  );
  process.exit(0);
}

if (existsSync(path.join(target, "package.json"))) {
  console.log("[install-muse-sdk] Muse 空间 SDK 已存在：" + target);
  process.exit(0);
}

const temp = mkdtempSync(path.join(tmpdir(), "muse-sdk-"));
try {
  const result = spawnSync("tar", ["-xzf", tgz, "-C", temp], {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.error("[install-muse-sdk] 解压 SDK 失败：" + tgz);
    process.exit(1);
  }
  const entries = readdirSync(temp);
  let src = temp;
  if (entries.length === 1) {
    const single = path.join(temp, entries[0] ?? "");
    if (existsSync(path.join(single, "package.json"))) src = single;
  }
  if (!existsSync(path.join(src, "package.json"))) {
    console.error("[install-muse-sdk] tarball 里没有 package.json：" + tgz);
    process.exit(1);
  }
  mkdirSync(target, { recursive: true });
  cpSync(src, target, { recursive: true });
  console.log("[install-muse-sdk] 已安装 Muse 空间 SDK → " + target);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
