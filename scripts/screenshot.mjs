// Takes docs/screenshot.png from a local `npm run dev` server (sample data only).
// Usage: CHROME_PATH=/path/to/chrome BUDGET_PASSWORD=local-test node scripts/screenshot.mjs
import puppeteer from "puppeteer-core";
const BASE = process.env.BASE || "http://127.0.0.1:8787";
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
await page.goto(BASE + "/", { waitUntil: "networkidle0" });
await page.type("input[type=password]", process.env.BUDGET_PASSWORD || "local-test");
await Promise.all([page.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), page.keyboard.press("Enter")]);
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: "docs/screenshot.png" });
await browser.close();
