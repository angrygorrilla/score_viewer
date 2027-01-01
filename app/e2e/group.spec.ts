import { expect, test, type Page } from "@playwright/test";
import { at, box, button, draw, ink, open, player, tap, where } from "./helpers";

test("marks are sorted after playing, and only the shared ones reach the others", async ({ browser }) => {
  const ann = await player(browser, "Ann"), ben = await player(browser, "Ben");
  const heard: string[] = []; // everything the server tells Ben about marks
  ben.on("response", async (r) => { if (r.url().includes("/api/sync?")) heard.push(await r.text().catch(() => "")); });
  await open(ann, "Swallowtail Jig"); await open(ben, "Swallowtail Jig");

  await button(ann, "Pen").click();
  await draw(ann, [[0.2, 0.3], [0.25, 0.27], [0.3, 0.3]]);
  await button(ann, "Chord").click();
  await tap(ann, 0.6, 0.15);
  await ann.getByLabel("Chord", { exact: true }).last().fill("f#m7/c#");
  await ann.keyboard.press("Enter");
  await button(ann, "Text").click();
  await tap(ann, 0.6, 0.55);
  await ann.getByPlaceholder("Write on the score").fill("My secret note");
  await button(ann, "Put text").click();
  await expect(ink(ann)).toHaveCount(3);

  // nothing has been shared yet, so nothing may have left, whatever time passes
  const sent: string[] = [];
  ann.on("request", (r) => { if (r.method() === "POST") sent.push(r.postData() ?? ""); });
  await ann.waitForTimeout(2500);
  expect(sent).toEqual([]);
  await expect(ink(ben)).toHaveCount(0);

  await button(ann, "Back to scores").click();
  await expect(ann.getByRole("heading", { name: "Who should see your marks?" })).toBeVisible();
  const text = await box(ann.locator("text", { hasText: "My secret note" }));
  await ann.mouse.click(text.x + text.width / 2, text.y + text.height / 2);
  await button(ann, "Keep 1 selected private").click();
  await button(ann, "Share all 2").click();
  await expect(ann.getByRole("link", { name: "Swallowtail Jig" })).toBeVisible();

  await expect(ink(ben)).toHaveCount(2, { timeout: 15_000 });
  await expect(ben.locator("text.chord")).toHaveText("F♯m7/C♯");
  await expect(ben.getByRole("status")).toContainText("Ann added 2 marks on page 1");
  expect(sent.join()).not.toContain("secret");
  expect(heard.some((h) => h.includes(`"type":"chord"`))).toBe(true);
  expect(heard.join()).not.toContain("secret");

  // the same place on the page for both
  const place = async (p: Page) => { const s = await box(p.locator(".sheet")), c = await box(p.locator("text.chord")); return [(c.x - s.x) / s.width, (c.y - s.y) / s.width]; };
  const seen = await place(ben);
  await open(ann, "Swallowtail Jig");
  await expect(ink(ann)).toHaveCount(3);
  const made = await place(ann);
  expect(seen[0]).toBeCloseTo(made[0], 2); expect(seen[1]).toBeCloseTo(made[1], 2);

  // Ann takes the chord back: it goes for Ben and stays for her
  await button(ann, "Select and move").click();
  const chord = await box(ann.locator("text.chord"));
  await ann.mouse.click(chord.x + chord.width / 2, chord.y + chord.height / 2);
  await ann.getByRole("radio", { name: "Just me" }).click();
  await expect(ink(ben)).toHaveCount(1, { timeout: 15_000 });
  await expect(ink(ann)).toHaveCount(3);
});

test("others' marks can be hidden but not changed, and the leader can take them down", async ({ browser }) => {
  const cat = await player(browser, "Cat"), lee = await player(browser, "Lee", {}, true), dan = await player(browser, "Dan");
  for (const p of [cat, lee, dan]) await open(p, "Irish Washerwoman");
  await button(cat, "Music symbols").click();
  await cat.getByRole("radio", { name: "The group" }).click();
  await button(cat, "Solo").click();
  await button(cat, "Hide these choices").click();
  await tap(cat, 0.5, 0.2);
  await expect(ink(dan)).toHaveCount(1, { timeout: 15_000 });

  await button(dan, "Eraser").click();
  await draw(dan, [[0.45, 0.2], [0.55, 0.2]]);
  await expect(ink(dan)).toHaveCount(1);
  await button(dan, "Select and move").click();
  await tap(dan, 0.5, 0.2);
  await expect(dan.getByText("Marked by Cat")).toBeVisible();
  await expect(button(dan, "Remove for everyone")).toHaveCount(0);
  await button(dan, "Hide for me").click();
  await expect(ink(dan)).toHaveCount(0);
  await expect(ink(cat)).toHaveCount(1);

  await expect(ink(lee)).toHaveCount(1, { timeout: 15_000 });
  await button(lee, "Select and move").click();
  await tap(lee, 0.5, 0.2);
  await button(lee, "Remove for everyone").click();
  await expect(ink(cat)).toHaveCount(0, { timeout: 15_000 });
});

test("pages turn by pedal, tap and key, two at a time or one", async ({ browser }) => {
  const p = await player(browser, "Eve");
  await open(p, "Jig set");
  expect(await where(p)).toBe("1–2 of 5");
  await p.keyboard.press("PageDown"); expect(await where(p)).toBe("3–4 of 5");
  await p.keyboard.press("ArrowDown"); expect(await where(p)).toBe("5 of 5");
  await p.keyboard.press("PageDown"); expect(await where(p)).toBe("5 of 5");
  await p.keyboard.press("PageUp"); expect(await where(p)).toBe("3–4 of 5");

  // a pedal held down
  await p.keyboard.down("PageUp"); await p.keyboard.down("PageUp"); await p.keyboard.up("PageUp");
  expect(await where(p)).toBe("1–2 of 5");

  await button(p, "Settings").click();
  await p.getByLabel("First page on its own").check();
  expect(await where(p)).toBe("1 of 5");
  // teaching a pedal that sends something else, and that key not turning the page meanwhile
  await button(p, "Teach").first().click();
  await p.keyboard.press("ArrowUp");
  await expect(button(p, "Learned: ArrowUp")).toBeVisible();
  await button(p, "Close").click();
  await p.keyboard.press("ArrowUp"); expect(await where(p)).toBe("2–3 of 5");

  // a pedal that sends Enter must turn the page, not press the button last tapped
  await button(p, "Whose marks to show").click(); await button(p, "Close").click();
  await p.keyboard.press("Enter"); expect(await where(p)).toBe("4–5 of 5");

  // performing: nothing but music, and no drawing
  await button(p, "Pen").click();
  await button(p, /Perform/).click();
  await expect(p.locator(".bar, .tools")).toHaveCount(0);
  const s = (await p.locator(".stage").boundingBox())!;
  await p.mouse.click(s.x + s.width * 0.1, s.y + s.height / 2);
  await expect(p.locator('.sheet[data-page="1"]')).toBeVisible();
  await p.mouse.click(s.x + s.width * 0.9, s.y + s.height / 2);
  await expect(p.locator('.sheet[data-page="4"]')).toBeVisible();
  await p.mouse.click(s.x + s.width / 2, s.y + s.height / 2);
  await button(p, "Stop performing").click();
  expect(await where(p)).toBe("4–5 of 5");
  await expect(ink(p)).toHaveCount(0);
});

test("drawing, erasing, moving and undo", async ({ browser }) => {
  const p = await player(browser, "Fay");
  await open(p, "Jig set");
  await button(p, "Pen").click();
  await draw(p, [[0.2, 0.3], [0.3, 0.3]]);
  await draw(p, [[0.31, 0.3], [0.4, 0.3]]); // soon after and close by: the same mark
  await expect(ink(p)).toHaveCount(1);
  await expect(ink(p).locator("path")).toHaveCount(2);
  await p.keyboard.press("Control+z"); await expect(ink(p).locator("path")).toHaveCount(1);
  await p.keyboard.press("Control+Shift+z"); await expect(ink(p).locator("path")).toHaveCount(2);
  await draw(p, [[0.2, 0.6], [0.4, 0.6]], 1); // on the other page
  await expect(p.locator('.sheet[data-page="1"] .ink .mark')).toHaveCount(1);

  await button(p, "Select and move").click();
  await draw(p, [[0.25, 0.3], [0.25, 0.5]]);
  const top = async () => { const s = (await p.locator('.sheet[data-page="0"]').boundingBox())!, m = await box(ink(p).first().locator("path").first()); return (m.y - s.y) / s.width; };
  expect(await top()).toBeCloseTo(0.5, 1);
  await button(p, "Undo").click(); expect(await top()).toBeCloseTo(0.3, 1);

  await button(p, "Eraser").click();
  await draw(p, [[0.35, 0.27], [0.35, 0.33]]);
  await expect(ink(p).first().locator("path")).toHaveCount(1);
  await draw(p, [[0.25, 0.27], [0.25, 0.33]]);
  await expect(ink(p)).toHaveCount(1);

  // kept through a reload. The browser takes a few milliseconds to store a change, and a slow machine can reload first
  await p.waitForTimeout(200);
  await p.reload();
  await expect(ink(p)).toHaveCount(1);
});

test("everything works with no connection, and catches up after", async ({ browser, browserName }) => {
  // Playwright's WebKit can't load a page with no connection, whatever the page has kept. Opening the app offline on an
  // iPad has to be tried on an iPad
  const reload = async (p: Page) => { if (browserName !== "webkit") await p.reload(); };
  const gus = await player(browser, "Gus"), hal = await player(browser, "Hal");
  await button(gus, /Download/).click();
  await expect(button(gus, /Download/)).toHaveCount(0);
  await gus.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await gus.context().setOffline(true);
  await reload(gus);
  await open(gus, "Irish Washerwoman");
  const before = await ink(gus).count();
  await button(gus, "Highlighter").click();
  await gus.getByRole("radio", { name: "The group" }).click();
  await draw(gus, [[0.1, 0.3], [0.5, 0.3]]);
  await expect(ink(gus)).toHaveCount(before + 1);
  await reload(gus);
  await expect(ink(gus)).toHaveCount(before + 1);
  await open(hal, "Irish Washerwoman");
  await expect(ink(hal)).toHaveCount(before);
  await gus.context().setOffline(false);
  await expect(ink(hal)).toHaveCount(before + 1, { timeout: 25_000 });
});

test("the leader's invite link fills in the code", async ({ browser }) => {
  const lee = await player(browser, "Lee", {}, true);
  await button(lee, /member/).click();
  await button(lee, "Copy an invite link").click();
  const code = (await lee.locator(".group-panel .code").innerText()).trim();
  const max = await (await browser.newContext()).newPage();
  await max.goto(`/#join=${code}`);
  await max.getByLabel("Your name").fill("Max");
  await button(max, "Join").click();
  await expect(button(max, "2 members")).toBeVisible();
  await expect(button(lee, "2 members")).toBeVisible({ timeout: 15_000 });
  await max.context().close();
});

test("a server that can't read its scores takes none away", async ({ browser }) => {
  const p = await player(browser, "Nan");
  await open(p, "Swallowtail Jig");
  await button(p, "Back to scores").click();
  await p.route("**/api/sync?*", async (route) => {
    const r = await route.fetch(), body = await r.json();
    await route.fulfill({ response: r, json: { ...body, tag: "trouble", rest: body.rest ? { ...body.rest, scores: null, problem: "Google Drive can't be read just now." } : null } });
  });
  await p.evaluate(() => new Promise<void>((done) => { const r = indexedDB.open("score-viewer"); r.onsuccess = () => { const t = r.result.transaction("settings", "readwrite"); t.objectStore("settings").delete("tag"); t.oncomplete = () => { r.result.close(); done(); }; }; }));
  await expect(p.getByText("Google Drive can't be read just now. Scores already on this device still open.")).toBeVisible({ timeout: 15_000 });
  await open(p, "Swallowtail Jig");
});

test("downloaded scores open when the server goes off, with no offline copy of the app", async ({ browser }) => {
  const p = await player(browser, "Lou", { serviceWorkers: "block" }); // as it is over home Wi-Fi, without https
  await button(p, /Download/).click();
  await expect(button(p, /Download/)).toHaveCount(0);
  await p.waitForLoadState("networkidle");
  await p.context().setOffline(true);
  for (const title of ["Swallowtail Jig", "Fax scan", "Jpeg2000 scan"]) {
    await open(p, title);
    await expect.poll(() => darkness(p)).toBeGreaterThan(0.01);
    await button(p, "Back to scores").click();
  }
});

// how much of the page is printed on. A scan that couldn't be decoded is blank
const darkness = (p: Page) => p.locator(".sheet canvas").first().evaluate((c: HTMLCanvasElement) => {
  const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++;
  return n / (c.width * c.height);
});

for (const [title, kind] of [["Fax scan", "black and white"], ["Jpeg2000 scan", "grey"]]) {
  test(`scanned pages are drawn: ${kind}`, async ({ browser }) => {
    const p = await player(browser, "Kit");
    await open(p, title);
    await expect.poll(() => darkness(p)).toBeGreaterThan(0.01);
  });
}

test("chord files from the chord tools become marks to sort", async ({ browser }) => {
  const p = await player(browser, "Ida");
  await p.locator('input[accept*="json"]').setInputFiles("e2e/Swallowtail Jig.json");
  await expect(p.getByRole("status")).toContainText("3 chords added to Swallowtail Jig");
  await button(p, "Close").click();
  await p.locator('input[accept*="json"]').setInputFiles("e2e/Swallowtail Jig.json"); // again: replaced, not doubled
  await expect(p.getByRole("status")).toContainText("3 chords added to Swallowtail Jig");
  await button(p, "Sort 3 marks").click();
  await expect(p.locator("text.chord", { hasText: "Bm7" })).toBeVisible();
  await button(p, "Keep all 3 private").click();
  await expect(p.getByRole("link", { name: "Swallowtail Jig" })).toBeVisible();
  await expect(button(p, /Sort/)).toHaveCount(0);
});

test("a finger turns pages and a pen draws, once a pen has been seen", async ({ browser }) => {
  const p = await player(browser, "Jo", { hasTouch: true });
  await open(p, "Jig set");
  await button(p, "Pen").click();
  await button(p, "Hide these choices").click();
  const press = (type: string, kind: "pen" | "touch", id: number, x: number, y: number) => p.locator(".stage").evaluate((el, a) => {
    // made-up pointers can't be captured
    el.setPointerCapture = () => {};
    el.dispatchEvent(new PointerEvent(a.type, { pointerType: a.kind, pointerId: a.id, clientX: a.x, clientY: a.y, pressure: 0.7, bubbles: true, isPrimary: true }));
  }, { type, kind, id, x, y });
  const line = async (kind: "pen" | "touch", id: number, from: [number, number], to: [number, number]) => {
    await press("pointerdown", kind, id, ...from);
    for (let i = 1; i <= 5; i++) await press("pointermove", kind, id, from[0] + (to[0] - from[0]) * i / 5, from[1] + (to[1] - from[1]) * i / 5);
    await press("pointerup", kind, id, ...to);
  };
  const a = await at(p, 0.3, 0.3), b = await at(p, 0.6, 0.3);
  await line("touch", 21, a, b); await expect(ink(p)).toHaveCount(1); // no pen yet: a finger draws
  await p.waitForTimeout(1300);
  await line("pen", 31, [a[0], a[1] + 90], [b[0], b[1] + 90]); await expect(ink(p)).toHaveCount(2);
  await line("touch", 22, [a[0], a[1] + 150], [b[0], b[1] + 150]); // a palm, straight after the pen
  await expect(ink(p)).toHaveCount(2); expect(await where(p)).toBe("1–2 of 5");
  await p.waitForTimeout(700);
  await line("touch", 23, b, a); expect(await where(p)).toBe("3–4 of 5"); // a swipe
});
