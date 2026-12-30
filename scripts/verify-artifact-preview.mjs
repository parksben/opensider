#!/usr/bin/env node
// Verifies the artifact list actions and the browser markdown preview page:
//
//   - the artifact header gets an "open artifacts folder" button left of the chevron
//   - a markdown artifact gets a "preview" button left of the reveal button
//   - clicking preview opens the extension preview page and renders the markdown
//     with the document typography (heading ladder / quote rule / no code backticks)
//
//   node scripts/verify-artifact-preview.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { check, createSandbox, launchSandbox, loadPlaywright, waitForWorker } from "./lib/sandbox.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "packages", "extension", "dist");
const results = [];
const ok = (name, value, detail = "") => check(name, value, detail, results);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sandbox = createSandbox({ root, prefix: "opensider-artifact-", dist });
const { chromium } = loadPlaywright();
const context = await launchSandbox(chromium, { dist, sandbox });
try {
  const worker = await waitForWorker(context, 60_000);
  for (let i = 0; i < 40; i += 1) {
    if (await worker.evaluate(() => Boolean(globalThis.chrome?.storage?.local)).catch(() => false)) break;
    await sleep(250);
  }

  const artifact = join(sandbox.workspace, "outputs", "plan.md");
  mkdirSync(dirname(artifact), { recursive: true });
  // 预览页是「读文档」：标题要有层级，所以这里塞一份带 h1/h2/h3、引用与行内代码的稿子。
  writeFileSync(
    artifact,
    [
      "# Artifact preview",
      "",
      "This markdown came from the artifact list. Batch A takes 2~3 working days, batch B another 2~3.",
      "",
      "## Section one",
      "",
      "### Detail",
      "",
      "> A quoted constraint.",
      "",
      "Inline `reportArtifacts` code.",
    ].join("\n"),
    { flag: "w" },
  );

  const now = new Date().toISOString();
  await worker.evaluate((payload) => chrome.storage.local.set({ "opensider/state": payload }), {
    version: 1, savedAt: now, locale: "en", theme: "dark", selectedId: "s1",
    selectedModelId: "", selectedModelByProvider: {}, agentMode: "ask",
    selectedProviderId: "copilot", onboardingCompleted: true, sessionsOpen: false,
    sessionDrawerWidth: 248,
    sessions: [{
      id: "s1", title: "artifact", createdAt: now, updatedAt: now, todos: [],
      artifacts: [{ path: artifact, name: "plan.md", kind: "file" }],
      messages: [],
    }],
  });

  const panel = await context.newPage();
  panel.on("pageerror", (error) => console.log(`[panel] ${error.message}`));
  await panel.setViewportSize({ width: 420, height: 820 });
  await panel.goto(`chrome-extension://${sandbox.extensionId}/src/sidepanel/index.html`);
  await panel.locator('[contenteditable="true"]').waitFor({ state: "visible", timeout: 40_000 });

  const folder = panel.getByRole("button", { name: "Open artifacts folder" });
  await folder.waitFor({ state: "visible", timeout: 20_000 });
  ok("the artifact header has an open-folder button", (await folder.count()) === 1);
  ok("the open-folder button has the requested tooltip", (await folder.getAttribute("aria-label")) === "Open artifacts folder");

  const section = panel.locator("section").filter({ hasText: "Artifacts" }).first();
  const header = section.locator("button[aria-expanded]").first();
  const geometry = await section.evaluate((element) => {
    const sectionRect = element.getBoundingClientRect();
    const button = element.querySelector("button[aria-expanded]");
    const buttonRect = button?.getBoundingClientRect();
    return buttonRect
      ? { sectionWidth: sectionRect.width, buttonWidth: buttonRect.width, buttonHeight: buttonRect.height }
      : null;
  });
  ok(
    "the artifact header toggle spans the whole header",
    Boolean(geometry) && geometry.buttonWidth >= geometry.sectionWidth - 3,
    geometry ? `button=${geometry.buttonWidth} section=${geometry.sectionWidth}` : "not found",
  );
  await header.click({ position: { x: 6, y: Math.max(1, (geometry?.buttonHeight ?? 28) / 2) } });
  await panel.locator("li.group").first().waitFor({ state: "detached", timeout: 10_000 });
  ok("clicking the header padding collapses the artifact list", true);
  await header.click();
  await panel.locator("li.group").first().waitFor({ state: "visible", timeout: 10_000 });

  const row = panel.locator("li.group").first();
  await row.waitFor({ state: "visible", timeout: 20_000 });
  await row.hover();
  const preview = panel.getByRole("button", { name: "Preview" });
  ok("the artifact row has a preview button", (await preview.count()) === 1);

  const [viewer] = await Promise.all([
    context.waitForEvent("page", { timeout: 20_000 }),
    preview.click(),
  ]);
  viewer.on("pageerror", (error) => console.log(`[viewer] ${error.message}`));
  await viewer.waitForLoadState("domcontentloaded");
  await viewer.locator(".preview-doc").waitFor({ state: "visible", timeout: 20_000 });
  const heading = await viewer.locator(".preview-doc h1").innerText();
  ok("the markdown preview renders the file", heading.includes("Artifact preview"), heading);

  const doc = await viewer.evaluate(() => {
    const root = document.querySelector(".preview-doc .markdown");
    const px = (el, prop = "fontSize") => Number.parseFloat(getComputedStyle(el)[prop]);
    const h1 = root.querySelector("h1");
    const h2 = root.querySelector("h2");
    const h3 = root.querySelector("h3");
    const body = root.querySelector("p");
    return {
      prose: root.classList.contains("prose") && root.classList.contains("md-doc"),
      sizes: { h1: px(h1), h2: px(h2), h3: px(h3), body: px(body) },
      h1Weight: px(h1, "fontWeight"),
      h1Border: getComputedStyle(h1).borderBottomWidth,
      h1Shadow: getComputedStyle(h1).boxShadow,
      quoteBorder: getComputedStyle(root.querySelector("blockquote")).borderLeftWidth,
      quoteShadow: getComputedStyle(root.querySelector("blockquote")).boxShadow,
      codeBefore: getComputedStyle(root.querySelector("p code"), "::before").content,
      dels: [...root.querySelectorAll("del")].length,
    };
  });
  ok("the preview opts into the document typography", doc.prose, JSON.stringify(doc));
  ok(
    "the preview heading ladder descends: h1 > h2 > h3 > body",
    doc.sizes.h1 > doc.sizes.h2 && doc.sizes.h2 > doc.sizes.h3 && doc.sizes.h3 > doc.sizes.body,
    JSON.stringify(doc.sizes),
  );
  ok(
    "the document title is semibold with a 0.5px shadow hairline",
    doc.h1Weight >= 600 && doc.h1Border === "0px" && doc.h1Shadow !== "none" && doc.h1Shadow.includes("0.5px"),
    `weight=${doc.h1Weight} border=${doc.h1Border} shadow=${doc.h1Shadow}`,
  );
  ok(
    "the document quotes keep their left rule as a shadow",
    doc.quoteBorder === "0px" && doc.quoteShadow !== "none" && doc.quoteShadow.includes("3px"),
    `border=${doc.quoteBorder} shadow=${doc.quoteShadow}`,
  );
  ok(
    "the document inline code has no backticks",
    doc.codeBefore === "none" || doc.codeBefore === '""',
    `content=${doc.codeBefore}`,
  );
  ok("single tildes do not strike in the preview either", doc.dels === 0, `del=${doc.dels}`);
  ok("the preview page is an extension page", viewer.url().startsWith(`chrome-extension://${sandbox.extensionId}/src/preview/index.html`), viewer.url());
  const hostLog = join(sandbox.home, ".opensider", "host.log");
  for (let i = 0; i < 40 && !(existsSync(hostLog) && readFileSync(hostLog, "utf8").includes("fs.read")); i += 1) await sleep(200);
  ok("the host served the file over fs.read", existsSync(hostLog) && readFileSync(hostLog, "utf8").includes("fs.read"));

  const textPath = join(sandbox.workspace, "outputs", "notes.txt");
  writeFileSync(textPath, "plain text preview\nsecond line\n");
  const imagePath = join(sandbox.workspace, "outputs", "dot.png");
  writeFileSync(imagePath, Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ));
  const previewUrl = `chrome-extension://${sandbox.extensionId}/src/preview/index.html`;
  const textViewer = await context.newPage();
  await textViewer.goto(`${previewUrl}?path=${encodeURIComponent(textPath)}&name=notes.txt`);
  await textViewer.locator(".preview-text").waitFor({ state: "visible", timeout: 20_000 });
  ok("the text preview renders plain files", (await textViewer.locator(".preview-text").innerText()).includes("second line"));

  const imageViewer = await context.newPage();
  await imageViewer.goto(`${previewUrl}?path=${encodeURIComponent(imagePath)}&name=dot.png`);
  const image = imageViewer.locator("[data-preview-image]");
  await image.waitFor({ state: "visible", timeout: 20_000 });
  ok("the image preview loads the blob", (await image.evaluate((el) => el.naturalWidth)) === 1);
  ok(
    "artifact image preview keeps the page header and omits the modal close button",
    (await imageViewer.locator(".preview-title").innerText()) === "dot.png" &&
      (await imageViewer.getByRole("button", { name: "Close" }).count()) === 0,
  );

  const scaleOf = () =>
    imageViewer.locator(".cs-preview-image").evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
  const scale0 = await scaleOf();
  await imageViewer.getByRole("button", { name: "Zoom in" }).click();
  await imageViewer.waitForTimeout(350);
  const scale1 = await scaleOf();
  ok("artifact image preview uses the shared zoom toolbar", scale1 > scale0 + 0.05, `${scale0} -> ${scale1}`);
  await imageViewer.getByRole("button", { name: "Reset" }).click();
  await imageViewer.waitForTimeout(350);
  const scale2 = await scaleOf();
  ok("reset restores the artifact image scale", Math.abs(scale2 - scale0) < 0.01, `${scale0} -> ${scale2}`);

  // 平移：适应窗口的初始比例也要能拖，放大后立即拖拽不能被残留缩放动画吞掉
  const panPath = join(sandbox.workspace, "outputs", "pan.svg");
  writeFileSync(
    panPath,
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#123456"/></svg>',
  );
  const panViewer = await context.newPage();
  await panViewer.setViewportSize({ width: 1000, height: 800 });
  await panViewer.goto(`${previewUrl}?path=${encodeURIComponent(panPath)}&name=pan.svg`);
  await panViewer.locator("[data-preview-image]").waitFor({ state: "visible", timeout: 20_000 });
  await panViewer.waitForFunction(
    () => document.querySelector("[data-preview-image]")?.naturalWidth === 1200,
    undefined,
    { timeout: 10_000 },
  );
  await panViewer.waitForTimeout(300);
  const transformOf = () =>
    panViewer.locator(".cs-preview-image").evaluate((el) => {
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return { scale: matrix.a, x: matrix.e, y: matrix.f };
    });
  const panStage = await panViewer.locator(".cs-preview-stage").boundingBox();
  const panCenter = { x: panStage.x + panStage.width / 2, y: panStage.y + panStage.height / 2 };
  const dragPreview = async (dx, dy) => {
    await panViewer.mouse.move(panCenter.x, panCenter.y);
    await panViewer.mouse.down();
    await panViewer.mouse.move(panCenter.x + dx, panCenter.y + dy, { steps: 8 });
    await panViewer.mouse.up();
    await panViewer.waitForTimeout(60);
  };
  const fitStart = await transformOf();
  await dragPreview(-120, -80);
  const fitPanned = await transformOf();
  ok(
    "artifact image can be dragged at the fit scale",
    fitPanned.x < fitStart.x - 5 && fitPanned.y < fitStart.y - 5,
    `${JSON.stringify(fitStart)} -> ${JSON.stringify(fitPanned)}`,
  );
  const fitBounds = await panViewer.evaluate(() => {
    const stage = document.querySelector(".cs-preview-stage").getBoundingClientRect();
    const img = document.querySelector("[data-preview-image]").getBoundingClientRect();
    return { left: img.left >= stage.left - 1, top: img.top >= stage.top - 1 };
  });
  ok("fit-scale panning stays inside the preview stage", fitBounds.left && fitBounds.top, JSON.stringify(fitBounds));

  await panViewer.locator("[data-preview-chrome] button").nth(2).click();
  const fitReset = await transformOf();
  ok(
    "reset recenters the image even after panning it to the edge",
    Math.abs(fitReset.scale - fitStart.scale) < 0.01 &&
      Math.abs(fitReset.x - fitStart.x) < 1 &&
      Math.abs(fitReset.y - fitStart.y) < 1,
    `${JSON.stringify(fitReset)} vs ${JSON.stringify(fitStart)}`,
  );

  await panViewer.locator("[data-preview-chrome] button").nth(0).click();
  const zoomedStart = await transformOf();
  await dragPreview(-100, -60);
  const zoomedPanned = await transformOf();
  ok(
    "dragging immediately after zoom pans the zoomed image",
    zoomedPanned.scale > fitStart.scale + 0.05 &&
      zoomedPanned.x < zoomedStart.x - 50 &&
      zoomedPanned.y < zoomedStart.y - 30,
    `${JSON.stringify(zoomedStart)} -> ${JSON.stringify(zoomedPanned)}`,
  );

  // 图片预览右键「复制图片」：只在写入前记一笔载荷（类型 / 字节数），真实写入照旧执行
  // ——扩展页是不透明来源，CDP 不给它发剪贴板读权限，读回来这条路走不通。
  await imageViewer.evaluate(() => {
    window.__copied = null;
    const original = navigator.clipboard.write.bind(navigator.clipboard);
    navigator.clipboard.write = async (items) => {
      const blob = await items[0].getType("image/png");
      window.__copied = { types: items.flatMap((item) => item.types), size: blob.size };
      return original(items);
    };
  });
  await imageViewer.locator(".cs-preview-image").click({ button: "right" });
  const copyImage = imageViewer.getByRole("menuitem", { name: "Copy image" });
  const menuShown = await copyImage
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  ok("right-clicking the preview image offers Copy image", menuShown);
  if (menuShown) {
    await copyImage.click();
    await imageViewer.waitForTimeout(500);
    const copied = await imageViewer.evaluate(() => window.__copied);
    ok(
      "an image/png is written to the clipboard",
      Boolean(copied) && copied.types.includes("image/png") && copied.size > 0,
      JSON.stringify(copied),
    );
    const flash = await imageViewer
      .locator('[data-image-viewer] [role="status"]')
      .innerText()
      .catch(() => "");
    ok("the preview confirms the copy", flash.toLowerCase().includes("copied"), flash);
  }

  const composer = panel.locator('[contenteditable="true"]');
  await composer.click();
  await panel.keyboard.type("start the next turn");
  await panel.keyboard.press("Enter");
  let hidden = true;
  try {
    await section.waitFor({ state: "detached", timeout: 30_000 });
  } catch {
    hidden = false;
  }
  ok("starting a new turn hides the previous artifact list", hidden);
} finally {
  await context.close().catch(() => undefined);
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
