// Client bundle for the space.
//
// Inside a Muse space, bundling is owned by the SDK so every space produces an
// identical production-mode React bundle (see @hatch/space-sdk/build for the
// canonical Bun.build() configuration). In a standalone checkout the SDK
// tarball is not present, so we fall back to the local standalone bundler in
// `client/build-standalone.mjs` (same entrypoint/output layout, direct
// Bun.build + bun-plugin-tailwind).

let buildClient = null;
try {
  ({ buildClient } = await import("@hatch/space-sdk/build"));
} catch {
  buildClient = null;
}

if (buildClient) {
  await buildClient();
} else {
  await import("./build-standalone.mjs");
}
