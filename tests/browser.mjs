import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(root, "test-results");
await mkdir(output, { recursive: true });
const mime = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
const server = http.createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    const filename = path.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!filename.startsWith(`${root}${path.sep}`)) throw new Error("invalid path");
    response.setHeader("Content-Type", mime[path.extname(filename)] || "application/octet-stream");
    response.setHeader("Cache-Control", "no-store");
    response.end(await readFile(filename));
  } catch {
    response.statusCode = 404;
    response.end("Not found");
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.CHROMIUM_PATH ||
  (existsSync("/snap/bin/chromium") ? "/snap/bin/chromium" : "/usr/bin/chromium");
const browser = await chromium.launch({
  executablePath, headless: true,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const errors = [];

function watch(page) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("favicon")) errors.push(message.text());
  });
}
async function open(context) {
  const page = await context.newPage();
  watch(page);
  await page.goto(url, { waitUntil: "networkidle", timeout: 60000 });
  await page.locator("#start").waitFor({ state: "visible" });
  await page.locator('body[data-ready="true"]').waitFor({ timeout: 30000 });
  return page;
}
async function start(page, difficulty, expected) {
  await page.locator(`[data-difficulty="${difficulty}"]`).click();
  assert.equal(await page.locator(`[data-difficulty="${difficulty}"]`).getAttribute("aria-pressed"), "true");
  await page.locator("#start").click();
  await page.locator("#hud").waitFor({ state: "visible" });
  await page.waitForFunction(
    (count) => document.querySelector("#enemies").textContent.endsWith(String(count)),
    expected, { timeout: 15000 },
  );
  assert.match(await page.locator("#enemies").innerText(), new RegExp(`${expected}$`));
  assert.equal(await page.locator(".room-row").isVisible(), false);
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const easy = await open(desktop);
  await start(easy, "easy", 3);
  await easy.mouse.click(640, 360);
  await easy.keyboard.down("Space");
  await easy.waitForTimeout(120);
  await easy.keyboard.up("Space");
  await easy.keyboard.press("KeyP");
  assert.equal(await easy.locator("#pauseScreen").isVisible(), true);
  await easy.locator("#resume").click();
  assert.equal(await easy.locator("#pauseScreen").isVisible(), false);
  await easy.keyboard.press("KeyM");
  await easy.screenshot({ path: path.join(output, "desktop-easy.png") });

  const hard = await open(desktop);
  await start(hard, "hard", 6);
  const elite = await open(desktop);
  await start(elite, "hardcore", 26);
  await elite.screenshot({ path: path.join(output, "desktop-hardcore.png") });
  await desktop.close();

  const mobile = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1,
    isMobile: true, hasTouch: true,
  });
  const phone = await open(mobile);
  assert.equal(await phone.locator(".mobile-help").isVisible(), true);
  assert.equal(await phone.locator(".desktop-help").isVisible(), false);
  await phone.screenshot({ path: path.join(output, "mobile-menu.png") });
  await phone.setViewportSize({ width: 844, height: 390 });
  const startBox = await phone.locator("#start").boundingBox();
  assert.ok(startBox.y >= 0 && startBox.y + startBox.height <= 390);
  await phone.screenshot({ path: path.join(output, "mobile-menu-landscape.png") });
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.locator('[data-difficulty="easy"]').tap();
  await phone.locator("#start").tap();
  // En portrait, le jeu demande de tourner l'appareil et se met en pause.
  await phone.locator("#rotateHint").waitFor({ state: "visible" });
  assert.equal(await phone.locator("#mobileControls").isVisible(), false);
  assert.equal(await phone.locator("#pauseScreen").isVisible(), false);
  await phone.screenshot({ path: path.join(output, "mobile-portrait.png") });
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.locator("#rotateHint").waitFor({ state: "hidden" });
  await phone.locator("#mobileControls").waitFor({ state: "visible" });
  await phone.waitForTimeout(500);
  assert.match(await phone.locator("#enemies").innerText(), /3$/);
  const before = await phone.locator("#moveStick .stick-knob").getAttribute("style");
  const cdp = await mobile.newCDPSession(phone);
  const leftBox = await phone.locator("#moveStick").boundingBox();
  const rightBox = await phone.locator("#throttleStick").boundingBox();
  const left = { x: leftBox.x + leftBox.width / 2, y: leftBox.y + leftBox.height / 2, id: 1 };
  const right = { x: rightBox.x + rightBox.width / 2, y: rightBox.y + rightBox.height / 2, id: 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [left, right] });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ ...left, x: left.x + 28, y: left.y - 30 }, { ...right, x: right.x + 20, y: right.y - 25 }],
  });
  await phone.waitForTimeout(100);
  const after = await phone.locator("#moveStick .stick-knob").getAttribute("style");
  assert.notEqual(after, before);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await phone.locator("#fireTouch").tap();
  const fireBox = await phone.locator("#fireTouch").boundingBox();
  assert.ok(fireBox.x >= 0 && fireBox.x + fireBox.width <= 844);
  assert.ok(fireBox.y >= 0 && fireBox.y + fireBox.height <= 390);
  await phone.screenshot({ path: path.join(output, "mobile-landscape.png") });
  // Retour en portrait : l'écran de rotation revient et la partie se met en pause.
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.locator("#rotateHint").waitFor({ state: "visible" });
  assert.equal(await phone.locator("#mobileControls").isVisible(), false);
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.locator("#rotateHint").waitFor({ state: "hidden" });
  await phone.locator("#pauseTouch").tap();
  assert.equal(await phone.locator("#pauseScreen").isVisible(), true);
  await mobile.close();

  assert.deepEqual(errors, [], `Erreurs navigateur : ${errors.join(" | ")}`);
  console.log("✓ Difficultés, solo, pause, son, WebGL, joysticks et orientations validés.");
  console.log(`Captures : ${output}`);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
