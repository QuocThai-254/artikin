/**
 * Renders docs/pdf-source/artikin-kien-truc.html (the owner's Vietnamese architecture explainer) to
 * docs/Artikin-Kien-truc.pdf with Playwright's bundled Chromium. The HTML loads local files only
 * (figures/, ../diagrams/, ../screenshots/ and fonts/), so rendering makes no network requests.
 *
 *   node docs/pdf-source/render-pdf.mjs [output.pdf]
 *
 * Fails when an image or the PDF's font doesn't load, then prints the page count. Run the
 * compliance project afterwards: CMP-12 checks the fonts, local paths and workplace markers of
 * committed PDFs.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(here, "artikin-kien-truc.html");
const pdfPath = path.resolve(process.argv[2] ?? path.join(here, "..", "Artikin-Kien-truc.pdf"));

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);

  const images = await page.$$eval("img", (elements) =>
    elements.map((img) => ({ src: img.getAttribute("src"), ok: img.complete && img.naturalWidth > 0 })),
  );
  const broken = images.filter((image) => !image.ok).map((image) => image.src);
  if (broken.length > 0) throw new Error(`Images that did not load: ${broken.join(", ")}`);

  const families = await page.evaluate(() =>
    [...new Set([...document.fonts].filter((face) => face.status === "loaded").map((face) => face.family))],
  );
  if (!families.some((family) => family.replace(/["']/g, "") === "Be Vietnam Pro")) {
    throw new Error("Be Vietnam Pro did not load: check fonts/fonts.css");
  }

  await page.emulateMedia({ media: "print" });
  // The footer and page numbers come from the @page margin boxes in the HTML (web fonts only).
  await page.pdf({
    path: pdfPath,
    format: "A4",
    printBackground: true,
    preferCSSPageSize: true,
    outline: true,
    tagged: true,
  });

  const pages = (readFileSync(pdfPath).toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  console.log(`${path.relative(process.cwd(), pdfPath)}: ${pages} pages, ${images.length} images`);
  console.log(`Fonts loaded: ${families.join(", ")}`);
} finally {
  await browser.close();
}
