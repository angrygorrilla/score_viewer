import { expect, test, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";

export const button = (p: Page, name: string | RegExp) => p.getByRole("button", { name, exact: typeof name === "string" });
export const ink = (p: Page) => p.locator(".sheet .ink .mark, .sheet .highlights .mark");

// everyone in one test is in one group, which no other test or repeat of it uses
const contexts: BrowserContext[] = [];
let group = "";
test.beforeEach(() => { group = `T${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase(); });
// for a test whose group starts with no scores, and keeps its own
export const ownScores = () => { group = `OWN${group}`; };
test.afterEach(async () => { for (const c of contexts.splice(0)) await c.close(); });

export async function visit(browser: Browser, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options);
  contexts.push(context);
  const page = await context.newPage();
  page.on("pageerror", (e) => { throw e; });
  await page.goto("/");
  return page;
}
export async function player(browser: Browser, name: string, options: BrowserContextOptions = {}, leader = false) {
  const page = await visit(browser, options);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Group code").fill(group.toLowerCase() + (leader ? "-leader" : ""));
  await button(page, "Join").click();
  await expect(page.getByRole("heading", { name: "Ceilidh Band" })).toBeVisible();
  return page;
}
export async function open(p: Page, title: string) {
  await p.getByRole("link", { name: title }).click();
  await expect(p.locator(".sheet canvas").first()).toBeVisible();
}
export async function at(p: Page, x: number, y: number, n = 0): Promise<[number, number]> {
  const b = (await p.locator(`.sheet[data-page="${n}"]`).boundingBox())!;
  return [b.x + x * b.width, b.y + y * b.width];
}
export async function draw(p: Page, points: [number, number][], n = 0) {
  await p.mouse.move(...(await at(p, ...points[0], n)));
  await p.mouse.down();
  for (const q of points.slice(1)) await p.mouse.move(...(await at(p, ...q, n)), { steps: 5 });
  await p.mouse.up();
}
export const tap = async (p: Page, x: number, y: number, n = 0) => p.mouse.click(...(await at(p, x, y, n)));
export const where = (p: Page) => p.locator(".where").innerText();
export const playing = async (p: Page, title: string) => { await expect(p.locator(".bar h1")).toHaveText(title); await expect(p.locator(".sheet canvas").first()).toBeVisible(); };
// Where a mark is on the screen, as the browser says. Playwright's boundingBox is wrong for SVG text in WebKit
export const box = (l: Locator) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
