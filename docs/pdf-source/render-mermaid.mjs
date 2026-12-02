/**
 * Renders one Mermaid figure of the PDF (docs/pdf-source/figures/*.mmd) to a PNG next to it, with
 * the settings of scripts/render-diagrams.mjs and the PDF's font, so Vietnamese labels are measured
 * and drawn in Be Vietnam Pro.
 *
 *   node docs/pdf-source/render-mermaid.mjs <figure.mmd> <path to mermaid/dist/mermaid.min.js>
 *
 * Mermaid is not a project dependency: install mermaid@11 in a scratch folder outside the project
 * (AGENTS.md, "Diagrams"). Rendering runs in Playwright's Chromium and makes no network requests.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const [figure, bundle] = process.argv.slice(2);
if (!figure?.endsWith(".mmd") || !bundle) {
  console.error("Usage: node docs/pdf-source/render-mermaid.mjs <figure.mmd> <mermaid.min.js>");
  process.exit(1);
}

const FONT = '"Be Vietnam Pro", "Artikin Symbols", sans-serif';
const MERMAID_CONFIG = {
  startOnLoad: false,
  theme: "default",
  securityLevel: "strict",
  fontFamily: FONT,
  themeVariables: { fontFamily: FONT },
  flowchart: { useMaxWidth: false, htmlLabels: true },
  sequence: { useMaxWidth: false },
};

const source = readFileSync(figure, "utf8");
const output = figure.replace(/\.mmd$/, ".png");
// A page next to fonts/, so the stylesheet and its woff2 files load from file:// URLs.
const pagePath = path.join(here, ".render-mermaid.html");
writeFileSync(
  pagePath,
  '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fonts/fonts.css"></head>' +
    '<body style="margin:0;background:#fff">' +
    '<div id="host" style="display:inline-block;padding:24px;background:#fff"></div></body></html>',
);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(pagePath).href, { waitUntil: "load" });
  // Load every font subset the labels need before Mermaid measures the text.
  await page.evaluate(async (text) => {
    await document.fonts.load('16px "Be Vietnam Pro"', text);
    await document.fonts.ready;
  }, source.replace(/<br\s*\/?>/g, " "));
  await page.addScriptTag({ path: path.resolve(bundle) });
  await page.evaluate((config) => window.mermaid.initialize(config), MERMAID_CONFIG);
  await page.evaluate(async (text) => {
    const { svg } = await window.mermaid.render("figure", text);
    document.getElementById("host").innerHTML = svg;
  }, source);
  await page.locator("#host").screenshot({ path: output });
  console.log(`${path.relative(process.cwd(), output)} written`);
} finally {
  await browser.close();
  rmSync(pagePath, { force: true });
}
