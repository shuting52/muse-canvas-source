#!/usr/bin/env bun
// Standalone client bundle for Web / Windows / Android.
//
// Unlike `client/build.mjs` (which calls the Muse-only `@hatch/space-sdk/build`
// bundler), this script only needs the packages in package.json / bun.lock —
// no `/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`. It bundles
// `client/index.html` (React + TypeScript + Tailwind CSS v4) into a static
// directory that can be served as the web app, copied into Android assets, or
// loaded by the Electron shell.
//
// Usage:
//   bun ./client/build-standalone.mjs
//   bun ./client/build-standalone.mjs --outdir platforms/windows/web
//   bun ./client/build-standalone.mjs --outdir platforms/android/app/src/main/assets/web

import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwind from "bun-plugin-tailwind";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

let outdirArg = "";
let minify = true;
for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? "";
  if (arg === "--outdir" || arg === "-o") {
    outdirArg = args[++i] ?? "";
  } else if (arg.startsWith("--outdir=")) {
    outdirArg = arg.slice("--outdir=".length);
  } else if (arg === "--no-minify") {
    minify = false;
  } else if (arg === "--help" || arg === "-h") {
    console.log(
      "Usage: bun ./client/build-standalone.mjs [--outdir <dir>] [--no-minify]",
    );
    process.exit(0);
  }
}

const outdir = outdirArg
  ? path.resolve(root, outdirArg)
  : path.join(root, "client/dist");

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const result = await Bun.build({
  root: path.join(root, "client"),
  entrypoints: [path.join(root, "client/index.html")],
  outdir,
  target: "browser",
  format: "esm",
  splitting: false,
  minify,
  sourcemap: "none",
  publicPath: "./",
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    // Marks the standalone bundle (no Muse space host behind ./actions), so
    // the client can fall back to its localStorage canvas store when no
    // backend URL is configured. See client/src/standalone/backend.ts.
    __MUSE_STANDALONE__: "true",
  },
  naming: {
    entry: "[dir]/[name].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]",
  },
  plugins: [tailwind],
});

if (!result.success) {
  console.error("Standalone client build failed:");
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

// The bundle is also loaded from `file://` (Electron / Android WebView).
// Strip Bun's `crossorigin` attribute so local module scripts and stylesheets
// never enter CORS mode under the opaque file:// origin.
// Static brand assets referenced from index.html: favicon PNG + SVG preview
// (same artwork as the Android adaptive launcher icon / in-app BrandMark) +
// apple-touch-icon.
for (const assetName of ["favicon.png", "favicon.svg", "apple-touch-icon.png"]) {
  try {
    await copyFile(path.join(root, "client", assetName), path.join(outdir, assetName));
  } catch {
    /* optional asset: build continues without it */
  }
}

// v0.13.9: copy static files from client/public/ (the scenic Liquid Glass
// wallpaper `liquid-glass-wallpaper.jpg` etc.) to the bundle root so they load
// from `./liquid-glass-wallpaper.jpg` on web, file:// (Electron) and Android
// assets alike — zero CORS, zero extra base path.
try {
  const publicDir = path.join(root, "client", "public");
  const entries = await readdir(publicDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    await copyFile(path.join(publicDir, entry.name), path.join(outdir, entry.name));
  }
} catch {
  /* optional: build continues without public assets */
}

const htmlPath = path.join(outdir, "index.html");
try {
  const html = await readFile(htmlPath, "utf8");
  const cleaned = html.replace(/\s+crossorigin(?=[\s>])/g, "");
  if (cleaned !== html) await writeFile(htmlPath, cleaned, "utf8");
} catch {
  /* no index.html output: nothing to clean */
}

// Bun emits imported-asset URLs (images `.jpg/.png/.svg/.webp` and videos
// like `.mp4`, plus any emitted CSS) inside the JS bundle as
// `./<name>-<hash>.<ext>` while the files themselves are written under
// `assets/` (naming.asset). Every emitted file under assets/ is collected
// below — images, video (.mp4) and stylesheets alike — so all of them get
// rewritten to `./assets/<file>`.
// Relative to index.html, `./aerial-xxxx.jpg` resolved to
// `file:///android_asset/web/aerial-xxxx.jpg` (and `/aerial-xxxx.jpg` on
// the web) — 404, so every skill/plaza preview showed a broken image.
// Rewrite those references to the real `./assets/<file>` path so the
// bundle works from `file://` (Android / Windows) and any web base path.
const assetBases = result.outputs
  .map((output) => path.relative(outdir, output.path).replace(/\\/g, "/"))
  .filter((rel) => rel.startsWith("assets/"))
  .map((rel) => path.posix.basename(rel));
// One single-pass regex replace (the old per-Asset split/join allocated an
// array per image on a ~1.5 MB bundle and could push Bun out of memory).
let rewrittenRefs = 0;
if (assetBases.length > 0) {
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const assetRe = new RegExp(`\\./(${assetBases.map(escapeRe).join("|")})`, "g");
  for (const output of result.outputs) {
    const rel = path.relative(outdir, output.path).replace(/\\/g, "/");
    if (!rel.endsWith(".js") && !rel.endsWith(".css")) continue;
    const text = await readFile(output.path, "utf8");
    if (!text.includes("./")) continue;
    let count = 0;
    const fixed = text.replace(assetRe, (_m, name) => {
      count += 1;
      return `./assets/${name}`;
    });
    if (count > 0) {
      rewrittenRefs += count;
      await writeFile(output.path, fixed, "utf8");
    }
  }
}
if (rewrittenRefs > 0) {
  console.log(`Fixed ${rewrittenRefs} bundled asset URL(s) → ./assets/...`);
}

const files = result.outputs
  .map((output) => path.relative(outdir, output.path))
  .sort();
console.log(
  `Standalone client built: ${path.relative(root, outdir)} (${files.length} files)`,
);
for (const file of files.slice(0, 40)) console.log(`  ${file}`);
if (files.length > 40) console.log(`  ... and ${files.length - 40} more`);
