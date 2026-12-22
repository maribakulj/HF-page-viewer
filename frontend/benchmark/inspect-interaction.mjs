import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "benchmark-results/inspection");
const url = process.env.INSPECTION_URL || "http://127.0.0.1:4175";
const delay = (ms) => new Promise((done) => setTimeout(done, ms));
const xml = `<?xml version="1.0"?>
<alto xmlns="http://www.loc.gov/standards/alto/ns-v3#">
  <Description><MeasurementUnit>pixel</MeasurementUnit></Description>
  <Layout><Page ID="p1" WIDTH="1200" HEIGHT="1600"><PrintSpace HPOS="0" VPOS="0" WIDTH="1200" HEIGHT="1600">
    <TextBlock ID="b1" HPOS="120" VPOS="300" WIDTH="900" HEIGHT="180">
      <TextLine ID="l1" HPOS="160" VPOS="340" WIDTH="700" HEIGHT="60">
        <String ID="w1" CONTENT="Alpha" HPOS="180" VPOS="350" WIDTH="140" HEIGHT="40"/>
        <String ID="w2" CONTENT="Beta" HPOS="380" VPOS="350" WIDTH="140" HEIGHT="40"/>
      </TextLine>
    </TextBlock>
    <TextBlock ID="b2" HPOS="120" VPOS="650" WIDTH="900" HEIGHT="180">
      <TextLine ID="l2" HPOS="160" VPOS="680" WIDTH="700" HEIGHT="60">
        <String ID="w3" CONTENT="Gamma" HPOS="180" VPOS="690" WIDTH="140" HEIGHT="40"/>
      </TextLine>
    </TextBlock>
  </PrintSpace></Page></Layout>
</alto>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="white"/><g font-size="32"><text x="180" y="383">Alpha</text><text x="380" y="383">Beta</text><text x="180" y="723">Gamma</text></g></svg>`;
const results = [];
let server;
let browser;
let page;
let serverLog = "";

async function point(x, y) {
  return page.locator(".page-overlay").evaluate((element, p) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + p.x / 1200 * rect.width, y: rect.top + p.y / 1600 * rect.height };
  }, { x, y });
}
async function move(x, y) {
  const p = await point(x, y);
  await page.mouse.move(p.x, p.y);
  return p;
}
async function click(x, y, count = 1) {
  const p = await move(x, y);
  await page.mouse.click(p.x, p.y, { clickCount: count, delay: 50 });
}
async function label(selector) {
  return page.locator(selector).evaluateAll((elements) => elements.map((element) => element.getAttribute("aria-label")));
}
async function expectTarget(prefix, selected = false) {
  const selector = selected ? ".overlay-node.is-selected" : ".overlay-node.is-inspect-target";
  await page.waitForFunction(({ selector, prefix }) => [...document.querySelectorAll(selector)].some((el) => el.getAttribute("aria-label")?.startsWith(prefix)), { selector, prefix }, { timeout: 2000 }).catch(async () => {
    throw new Error(`Expected ${selector} ${prefix}; found ${JSON.stringify(await label(selector))}`);
  });
}
async function setup() {
  await page.goto(url);
  await page.locator('input[type="file"]').nth(0).setInputFiles({ name: "inspection.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await page.locator('input[type="file"]').nth(1).setInputFiles({ name: "inspection.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.waitForFunction(() => {
    const overlay = document.querySelector(".page-overlay");
    return overlay && Number(overlay.getAttribute("data-render-relative-zoom")) > 0 && overlay.getBoundingClientRect().height > 0;
  });
  assert.equal(await page.locator(".page-overlay").getAttribute("data-render-lod"), "overview");
  await page.getByRole("button", { name: "Toggle overlap inspection mode" }).click();
}
async function scenario(name, run) {
  try {
    await setup();
    await run();
    results.push({ name, status: "passed" });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, status: "failed", error: String(error) });
    console.error(`FAIL ${name}: ${error}`);
    await page.screenshot({ path: resolve(output, `${results.length}-failure.png`), fullPage: true }).catch(() => {});
  }
}

try {
  await mkdir(output, { recursive: true });
  if (!process.env.INSPECTION_URL) {
    server = spawn(process.execPath, [resolve(root, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", "4175", "--strictPort"], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    server.stdout.on("data", (chunk) => { serverLog += chunk; });
    server.stderr.on("data", (chunk) => { serverLog += chunk; });
  }
  for (let attempt = 0; ; attempt += 1) {
    const ready = await fetch(url).then((response) => response.ok).catch(() => false);
    if (ready) break;
    if (attempt >= 80) throw new Error(`Viewer did not start. ${serverLog}`);
    await delay(250);
  }
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));

  await scenario("hover follows individual words at overview zoom", async () => {
    await move(250, 370);
    await expectTarget("word w1");
    const fill = await page.locator(".is-inspect-target").first().evaluate((el) => getComputedStyle(el).fill);
    assert.notEqual(fill, "rgba(0, 0, 0, 0)");
    assert.notEqual(fill, "none");
    await move(450, 370);
    await expectTarget("word w2");
    assert.equal((await label(".is-selected.overlay-node")).length, 0, "Hover must not change the inspector selection");
  });
  await scenario("clicking another word or block never leaves selection stuck", async () => {
    await click(250, 370); await expectTarget("word w1", true);
    await click(450, 370); await expectTarget("word w2", true);
    await click(250, 710); await expectTarget("word w3", true);
    await click(250, 370); await expectTarget("word w1", true);
  });
  await scenario("repeated clicks cycle overlaps without a timing requirement", async () => {
    await click(250, 370); await expectTarget("word w1", true);
    await delay(600);
    await click(250, 370); await expectTarget("line l1", true);
    await delay(600);
    await click(250, 370); await expectTarget("region b1", true);
    // The ALTO parser deliberately preserves the enclosing PrintSpace region.
    await click(250, 370); await expectTarget("region anon:/alto/Layout/Page/PrintSpace", true);
    await click(250, 370); await expectTarget("word w1", true);
  });
  await scenario("native double and triple clicks select broader elements", async () => {
    await click(250, 370, 2); await expectTarget("line l1", true);
    await click(250, 710, 3); await expectTarget("region b2", true);
  });
  await scenario("wheel zoom and dragging still work while inspecting", async () => {
    await click(250, 370);
    const before = await page.locator(".page-overlay").boundingBox();
    await move(600, 800); await page.mouse.wheel(0, -650);
    await page.waitForFunction((width) => document.querySelector(".page-overlay").getBoundingClientRect().width > width * 1.05, before.width, { timeout: 2500 });
    await delay(400);
    const afterZoom = await page.locator(".page-overlay").boundingBox();
    const selected = await label(".overlay-node.is-selected");
    const frame = await page.locator(".viewer-frame").boundingBox();
    const start = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 };
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 80, start.y + 50, { steps: 10 }); await page.mouse.up();
    await delay(500);
    const afterDrag = await page.locator(".page-overlay").boundingBox();
    assert.ok(Math.abs(afterDrag.x - afterZoom.x) > 10 || Math.abs(afterDrag.y - afterZoom.y) > 10, "Drag must pan the image");
    assert.deepEqual(await label(".overlay-node.is-selected"), selected, "A pan is not a selection click");
  });
  await scenario("picking remains aligned after zooming", async () => {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await delay(500);
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await delay(500);
    await move(250, 710); await expectTarget("word w3");
    await click(250, 710); await expectTarget("word w3", true);
    await page.getByRole("button", { name: "Fit page", exact: true }).click();
    await delay(500);
    await click(450, 370); await expectTarget("word w2", true);
  });
  await scenario("layer switches are respected by hit testing", async () => {
    await page.getByRole("checkbox", { name: "Words", exact: true }).uncheck();
    await move(250, 370); await expectTarget("line l1");
    await page.getByRole("checkbox", { name: "Words", exact: true }).check();
    await move(450, 370); await expectTarget("word w2");
  });
  await scenario("replacement XML clears old hover and click state", async () => {
    await click(250, 370, 2); await expectTarget("line l1", true);
    await page.locator('input[type="file"]').nth(1).setInputFiles({ name: "replacement.xml", mimeType: "application/xml", buffer: Buffer.from(xml.replace('CONTENT="Alpha"', 'CONTENT="AlphaNew"')) });
    await page.locator('.overlay-line[aria-label*="AlphaNew"]').waitFor({ state: "attached" });
    await click(250, 370); await expectTarget("word w1", true);
    await move(450, 370); await expectTarget("word w2");
  });
  await scenario("hover clears on leaving and Escape exits inspection", async () => {
    await move(250, 370); await expectTarget("word w1");
    await page.mouse.move(10, 10); await delay(100);
    assert.equal((await label(".is-inspect-target")).length, 0);
    await move(250, 370); await expectTarget("word w1");
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("button", { name: "Toggle overlap inspection mode" }).getAttribute("aria-pressed"), "false");
    assert.equal((await label(".is-inspect-target")).length, 0);
  });
  const upload = (index, name, mimeType, content) => page.locator('input[type="file"]').nth(index).setInputFiles({ name, mimeType, buffer: Buffer.from(content, "latin1") });
  const relativeZoom = () => page.locator(".page-overlay").getAttribute("data-render-relative-zoom").then(Number);
  const sheetPixel = async (x, y) => {
    const p = await point(x, y);
    return page.locator(".sheet-canvas").evaluate((canvas, p) => {
      const rect = canvas.getBoundingClientRect();
      const ratio = canvas.width / rect.width;
      return [...canvas.getContext("2d").getImageData((p.x - rect.left) * ratio, (p.y - rect.top) * ratio, 1, 1).data];
    }, p);
  };
  const waitForSheet = () => page.waitForFunction(() => Number(document.querySelector(".page-overlay")?.getAttribute("data-render-relative-zoom")) > 0 && document.querySelector(".sheet-canvas"));
  const background = (name) => page.getByRole("button", { name, exact: true });

  await scenario("XML opens on a blank sheet without any image", async () => {
    await page.goto(url);
    await upload(1, "alone.xml", "application/xml", xml);
    await waitForSheet();
    assert.equal(await page.locator(".viewer-frame").getAttribute("data-viewer-source-kind"), "sheet");
    assert.equal(await background("Scan").isDisabled(), true);
    assert.deepEqual(await sheetPixel(600, 1200), [255, 255, 255, 255]);
    assert.notDeepEqual(await sheetPixel(185, 352), [255, 255, 255, 255], "Word boxes are visible at overview zoom");
    await page.getByRole("button", { name: "Toggle overlap inspection mode" }).click();
    await click(450, 370); await expectTarget("word w2", true);
  });
  await scenario("switching background keeps zoom and hides or dims the scan", async () => {
    await page.getByRole("button", { name: "Zoom in", exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector(".page-overlay").getAttribute("data-render-relative-zoom")) > 1.39);
    const before = await relativeZoom();
    await background("Blank").click();
    assert.equal(await page.locator(".viewer-frame").getAttribute("data-viewer-source-kind"), "raster");
    assert.equal((await sheetPixel(600, 600))[3], 255);
    await background("Faded").click();
    const veil = (await sheetPixel(600, 600))[3];
    assert.ok(veil > 0 && veil < 255);
    assert.equal(await relativeZoom(), before);
    await background("Scan").click();
    assert.equal(await page.locator(".sheet-canvas").count(), 0);
  });
  await scenario("mm10 coordinates line up with a scan of the same proportions", async () => {
    const tenths = xml.replace(">pixel<", ">mm10<").replace(/(HPOS|VPOS|WIDTH|HEIGHT)="(\d+)"/g, (_, name, value) => `${name}="${Number(value) / 2}"`);
    await upload(1, "mm10.xml", "application/xml", tenths);
    await page.locator(".alignment-strip.alignment-scaled", { hasText: "mm10" }).waitFor();
    await click(450, 370); await expectTarget("word w2", true);
    await click(250, 710); await expectTarget("word w3", true);
  });
  await scenario("blank sheet shows XML that cannot be aligned with the scan", async () => {
    await upload(1, "unsized.xml", "application/xml", xml.replace('ID="p1" WIDTH="1200" HEIGHT="1600"', 'ID="p1"'));
    await page.locator(".alignment-blocked").first().waitFor();
    assert.equal(await page.locator(".page-overlay").count(), 0);
    await background("Blank").click();
    await waitForSheet();
    assert.equal(await page.locator(".viewer-frame").getAttribute("data-viewer-source-kind"), "sheet");
  });
  await scenario("corrected export keeps accents and edits the selected duplicate ID", async () => {
    const source = xml.replace("<?xml version=\"1.0\"?>", "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?>").replace("Alpha", "\u00e9t\u00e9").replace('ID="w2"', 'ID="w1"');
    await upload(1, "latin1.xml", "application/xml", source);
    await page.locator('.overlay-line[aria-label*="\u00e9t\u00e9"]').waitFor({ state: "attached" });
    await click(450, 370); await expectTarget("word w1 \u00b7 Beta", true);
    await page.getByLabel("Edit selected word").getByRole("textbox").fill("B\u00eata");
    await page.getByRole("button", { name: "Apply text edit" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download XML" }).click()]);
    const exported = await readFile(await download.path(), "utf8");
    assert.match(exported, /encoding="UTF-8"/);
    assert.deepEqual(exported.match(/CONTENT="[^"]*"/g), ['CONTENT="\u00e9t\u00e9"', 'CONTENT="B\u00eata"', 'CONTENT="Gamma"']);
  });
  const viewBounds = () => page.locator(".page-overlay").boundingBox();
  const settle = async () => {
    for (let last = null; ;) {
      const next = JSON.stringify(await viewBounds());
      if (next === last) return JSON.parse(next);
      last = next;
      await delay(250);
    }
  };
  const editWord = async (value) => {
    await page.getByLabel("Edit selected word").getByRole("textbox").fill(value);
    await page.getByRole("button", { name: "Apply text edit" }).click();
  };
  const search = () => page.getByLabel("Word search", { exact: true });
  await scenario("search keeps its place through edits and page changes", async () => {
    const first = xml.replace(/CONTENT="(Alpha|Beta|Gamma)"/g, 'CONTENT="armes"').match(/<Page [\s\S]*<\/Page>/)[0];
    const second = first.replace(/ID="(\w+)"/g, 'ID="$1b"');
    await upload(1, "two-pages.xml", "application/xml", xml.replace(/<Page [\s\S]*<\/Page>/, first + second));
    await search().getByRole("searchbox").fill("armes");
    await search().getByText("1 of 6 \u00b7 page 1").waitFor();
    await page.getByLabel("Next word match").click();
    await page.getByLabel("Next word match").click();
    await search().getByText("3 of 6 \u00b7 page 1").waitFor();
    await expectTarget("word w3 ", true);
    const before = await settle();
    await editWord("arm\u00e9es");
    await search().getByText("5 matches").waitFor();
    await expectTarget("word w3 \u00b7 arm\u00e9es", true);
    assert.deepEqual(await settle(), before, "An edit must not move the view");
    await page.getByLabel("Next word match").click();
    await search().getByText("3 of 5 \u00b7 page 2").waitFor();
    await page.getByLabel("XML page").selectOption("0");
    await delay(400);
    assert.equal(await page.getByLabel("XML page").inputValue(), "0", "An active search must not pull the page back");
  });
  await scenario("the view moves only on request", async () => {
    await page.getByRole("button", { name: "Toggle overlap inspection mode" }).click();
    await search().getByRole("searchbox").fill("Gamma");
    await expectTarget("word w3 ", true);
    const focused = await settle();
    await page.getByRole("button", { name: "Fit page", exact: true }).click();
    const fitted = await settle();
    assert.ok(focused.width > fitted.width * 1.2, "Search zooms to its match");
    const box = page.getByLabel("Edit selected bounding box");
    await box.getByLabel("X", { exact: true }).fill("190");
    await box.getByRole("button", { name: /apply/i }).click();
    await page.getByText("Working copy \u00b7 1 edit").waitFor();
    assert.deepEqual(await settle(), fitted, "A geometry edit must not move the view");
    await page.getByLabel("Next word match").click();
    assert.ok((await settle()).width > fitted.width * 1.2, "Asking again for the same word recentres it");
  });
  const markAt = async (x, y) => {
    const p = await point(x, y);
    return page.locator(".marks-canvas").evaluate((canvas, p) => {
      const rect = canvas.getBoundingClientRect();
      const ratio = canvas.width / rect.width;
      return [...canvas.getContext("2d").getImageData((p.x - rect.left) * ratio, (p.y - rect.top) * ratio, 1, 1).data];
    }, p);
  };
  await scenario("findings are triaged by rule, marked on the page and stepped through", async () => {
    const unsure = xml.replace('CONTENT="Beta"', 'CONTENT="Beta" WC="0.2"').replace('CONTENT="Gamma"', 'CONTENT="Gamma" WC="0.3"').replace('CONTENT="Alpha" HPOS="180"', 'CONTENT="Alpha" HPOS="300"');
    await upload(1, "defects.xml", "application/xml", unsure);
    await page.locator('.overlay-line[aria-label*="Alpha"]').waitFor({ state: "attached" });
    await page.getByRole("button", { name: /^Validation \d/ }).click();
    await page.getByRole("button", { name: /OCR\.WORD_OVERLAP 1$/ }).waitFor();
    await page.getByRole("button", { name: /OCR\.LOW_CONFIDENCE 2$/ }).click();
    await page.locator('.marks-canvas[data-marks="2"]').waitFor();
    await settle();
    const [r, , b, alpha] = await markAt(500, 385);
    assert.ok(alpha > 0 && b > r, "Information marks are blue");
    assert.equal((await markAt(600, 1200))[3], 0);
    await page.getByRole("button", { name: "Next in OCR.LOW_CONFIDENCE" }).click();
    await expectTarget("word w2 ", true);
    await page.getByRole("button", { name: "Next in OCR.LOW_CONFIDENCE" }).click();
    await expectTarget("word w3 ", true);
    await page.getByText("2 of 2", { exact: true }).waitFor();
    await page.getByRole("group", { name: "Severities shown" }).getByRole("button", { name: /info/ }).click();
    assert.equal(await page.getByRole("button", { name: /OCR\.LOW_CONFIDENCE/ }).count(), 0);
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    // Marks leave with their panel.
    await page.locator(".marks-canvas").waitFor({ state: "detached" });
  });
  await scenario("a schema error leads to its element", async () => {
    const strict = xml.replace("ns-v3#\">", "ns-v4#\" SCHEMAVERSION=\"4.4\">").replace('ID="w3" CONTENT="Gamma"', 'ID="w3"').replace('ID="p1"', 'ID="p1" PHYSICAL_IMG_NR="1"');
    await upload(1, "schema.xml", "application/xml", strict);
    await page.getByRole("button", { name: /^Validation \d/ }).click();
    await page.getByRole("button", { name: /XML\.SCHEMA_INVALID/ }).click();
    await page.getByRole("button", { name: "Next in XML.SCHEMA_INVALID" }).click();
    await expectTarget("word w3", true);
    await upload(1, "schema-valid.xml", "application/xml", strict.replace('ID="w3"', 'ID="w3" CONTENT="Gamma"'));
    await page.getByText("XSD valid · ALTO 4.4").waitFor();
  });
  await scenario("two OCR results of one page are compared by position", async () => {
    const other = `<?xml version="1.0"?><PcGts xmlns="http://schema.primaresearch.org/PAGE/gts/pagecontent/2019-07-15"><Page imageWidth="2400" imageHeight="3200"><TextRegion id="r"><TextLine id="l">${[
      ["AI", 360, 130], ["pha", 492, 148], ["Beta", 760, 280], ["Delta", 1400, 280],
    ].map(([text, x, width], index) => `<Word id="c${index}"><Coords points="${x},700 ${x + width},700 ${x + width},780 ${x},780"/><TextEquiv><Unicode>${text}</Unicode></TextEquiv></Word>`).join("")}</TextLine></TextRegion></Page></PcGts>`;
    await upload(2, "other.xml", "application/xml", other);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    const kinds = page.getByRole("group", { name: "Differences shown" });
    for (const name of ["1different", "1missing", "1added", "0cut differently"]) await kinds.getByRole("button", { name: new RegExp(name.replace(/(\d)/, "$1\\s*")) }).waitFor();
    await page.getByText("1 of 4 words are identical").waitFor();
    await page.locator('.marks-canvas[data-marks="3"]').waitFor();
    const next = page.getByRole("button", { name: "Next in differences" });
    await next.click();
    await expectTarget("word w1 ", true);
    assert.match(await page.locator(".review-row.is-active").innerText(), /Alpha[\s\S]*AI pha/);
    const before = await settle();
    await next.click();
    assert.match(await page.locator(".review-row.is-active").innerText(), /added\s+Delta/);
    assert.notDeepEqual(await settle(), before, "An element absent from the loaded XML is still shown");
    await page.getByRole("button", { name: "Remove comparison" }).click();
    await page.getByText("Load an XML file, then a second reading").waitFor();
    await page.locator(".marks-canvas").waitFor({ state: "detached" });
  });
  assert.deepEqual(errors, [], "No uncaught browser exceptions");
  await writeFile(resolve(output, "results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  if (results.some((result) => result.status === "failed")) process.exitCode = 1;
} finally {
  await writeFile(resolve(output, "vite.log"), serverLog).catch(() => {});
  await browser?.close();
  server?.kill();
}
