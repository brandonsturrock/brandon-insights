// Bundle the viewer (plain DOM, no framework: the Pages sandbox allows no libraries) + the shared lib/ logic into dist/viewer.js + dist/viewer.css.
// The bundle ships prebuilt with the skill; users only run scripts/build-html.mjs.
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [path.join(here, "src/main.ts")],
  outfile: path.join(here, "dist/viewer.js"),
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2020",
  legalComments: "none",
  logLevel: "info",
});

// Node side (digest + suggestion check) for scripts/digest-views.mjs and build-html.mjs.
await build({
  entryPoints: [path.join(here, "src/node.ts")],
  outfile: path.join(here, "dist/lib.mjs"),
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  legalComments: "none",
  logLevel: "info",
});
