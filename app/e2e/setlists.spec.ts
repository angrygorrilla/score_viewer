import { expect, test, type Page } from "@playwright/test";
import { button, draw, ink, player, playing, visit, where } from "./helpers";

const songs = (p: Page) => p.locator(".songs .song .title");
const add = async (p: Page, ...titles: string[]) => { for (const t of titles) await button(p, `Add ${t}`).click(); };
async function newSet(p: Page, name: string, ...titles: string[]) {
  await button(p, "New setlist").click();
  await p.getByLabel("Setlist name").fill(name);
  await p.getByLabel("Setlist name").press("Enter");
  await add(p, ...titles);
  await expect(songs(p)).toHaveText(titles);
}

test("a setlist plays straight through by pedal, and marks are sorted once at the end", async ({ browser }) => {
  const p = await player(browser, "Ann");
  await newSet(p, "Friday gig", "Swallowtail Jig", "Jig set", "Irish Washerwoman");
  // only pages 2 and 3 of the long one, with a note on how to play it
  await p.getByLabel("First page of Jig set").fill("2"); await p.getByLabel("First page of Jig set").press("Enter");
  await p.getByLabel("Last page of Jig set").fill("3"); await p.getByLabel("Last page of Jig set").press("Enter");
  await p.getByLabel("How to play Jig set").fill("twice, then straight on"); await p.getByLabel("How to play Jig set").press("Enter");
  await button(p, "Done changing").click();
  await expect(p.getByText("twice, then straight on, pages 2 to 3")).toBeVisible();
  await expect(p.getByText("ready to play offline")).toBeVisible();

  await p.getByRole("link", { name: "Play from the top" }).click();
  await playing(p, "Swallowtail Jig");
  await expect(p.getByText("Next: Jig set")).toBeVisible();
  await button(p, "Pen").click();
  await draw(p, [[0.2, 0.3], [0.3, 0.3]]);
  await expect(ink(p)).toHaveCount(1);

  await p.keyboard.press("PageDown"); await playing(p, "Jig set");
  expect(await where(p)).toBe("2–3 of 5");
  await expect(p.getByText("twice, then straight on")).toBeVisible();
  await draw(p, [[0.2, 0.3], [0.3, 0.3]], 1); // still holding the pen
  await p.keyboard.press("PageDown"); await playing(p, "Irish Washerwoman");
  await p.keyboard.press("PageDown"); await playing(p, "Irish Washerwoman"); // the end
  await p.keyboard.press("PageUp"); await playing(p, "Jig set");

  // jumping to a song from the list
  await button(p, /^Song 2 of 3/).click();
  await p.getByLabel("Songs", { exact: true }).getByRole("button", { name: /Swallowtail/ }).click();
  await playing(p, "Swallowtail Jig");
  await expect(ink(p)).toHaveCount(1);

  await button(p, "Back to the setlist").click();
  await expect(p.getByText("Swallowtail Jig, 1 of 2")).toBeVisible();
  await button(p, "Keep this mark private").click();
  await expect(p.getByText("Jig set, 2 of 2")).toBeVisible();
  await button(p, "Share this mark").click();
  await expect(p.getByRole("heading", { name: "Friday gig" })).toBeVisible();
});

test("performing carries on from song to song", async ({ browser }) => {
  const p = await player(browser, "Bea");
  await newSet(p, "Show", "Swallowtail Jig", "Irish Washerwoman");
  await p.getByRole("link", { name: "Play from the top" }).click();
  await playing(p, "Swallowtail Jig");
  await button(p, /Perform/).click();
  await p.keyboard.press("PageDown");
  await expect(p.getByText("Last song")).toBeVisible();
  await expect(p.locator(".bar, .tools")).toHaveCount(0);
  await expect(p.locator(".sheet canvas")).toBeVisible();
  await p.goBack(); // the back button on an Android tablet
  await expect(p.getByRole("heading", { name: "Show" })).toBeVisible();
  await p.getByRole("link", { name: "Irish Washerwoman" }).click();
  await playing(p, "Irish Washerwoman"); // with its controls back
});

test("a group setlist is everyone's to change, and two changes at once are both kept", async ({ browser }) => {
  const ann = await player(browser, "Ann"), ben = await player(browser, "Ben");
  await newSet(ann, "Wedding", "Swallowtail Jig", "Irish Washerwoman");
  await ann.getByRole("radio", { name: "The group" }).click();
  await expect(ben.getByRole("link", { name: "Wedding" })).toBeVisible({ timeout: 15_000 });
  await ben.getByRole("link", { name: "Wedding" }).click();
  await button(ben, "Change").click();
  await expect(button(ben, "Delete this setlist")).toHaveCount(0);

  // moved by keyboard, then by dragging
  await button(ben, /^Move Irish/).press("ArrowUp");
  await expect(songs(ben)).toHaveText(["Irish Washerwoman", "Swallowtail Jig"]);
  await expect(songs(ann)).toHaveText(["Irish Washerwoman", "Swallowtail Jig"], { timeout: 15_000 });
  const from = (await button(ben, /^Move Irish/).boundingBox())!, to = (await button(ben, /^Move Swallowtail/).boundingBox())!;
  await ben.mouse.move(from.x + 15, from.y + 15); await ben.mouse.down();
  await ben.mouse.move(from.x + 15, to.y + to.height, { steps: 8 });
  const height = async (t: string) => (await songs(ben).filter({ hasText: t }).boundingBox())!.y;
  expect(await height("Swallowtail")).toBeLessThan(await height("Irish")); // already in its new place
  await ben.mouse.up();
  await expect(ben.locator(".lifted")).toHaveCount(0);
  await expect(songs(ben)).toHaveText(["Swallowtail Jig", "Irish Washerwoman"]);
  await expect(songs(ann)).toHaveText(["Swallowtail Jig", "Irish Washerwoman"], { timeout: 15_000 });

  await ben.context().setOffline(true);
  await add(ben, "Fax scan"); await add(ann, "Jpeg2000 scan");
  await ann.waitForTimeout(2500); // long enough for Ann's to arrive first
  await ben.context().setOffline(false);
  await expect(ben.getByRole("status")).toContainText("Yours is kept as “Wedding (my version)”", { timeout: 25_000 });
  await expect(songs(ben)).toHaveText(["Swallowtail Jig", "Irish Washerwoman", "Jpeg2000 scan"]);
  await button(ben, "All scores").click();
  await ben.getByRole("link", { name: "Wedding (my version)" }).click();
  await expect(songs(ben)).toHaveText(["Swallowtail Jig", "Irish Washerwoman", "Fax scan"]);
});

test("a concert from the PDF manager can be played and copied, not changed", async ({ browser }) => {
  const p = await player(browser, "Cat");
  await expect(p.getByText("From Band PDF Manager")).toBeVisible();
  await p.getByRole("link", { name: "Spring concert" }).click();
  await expect(p.getByText("Sleigh Ride: no part for you")).toBeVisible();
  await expect(button(p, "Change")).toHaveCount(0);
  await p.getByRole("link", { name: "Play from the top" }).click();
  await playing(p, "Irish Washerwoman");
  await p.keyboard.press("PageDown"); await playing(p, "Swallowtail Jig"); // past the one with no part
  await button(p, "Back to the setlist").click();
  await button(p, "Make my own copy to change").click();
  await expect(p.getByRole("heading", { name: "Spring concert (my copy)" })).toBeVisible();
  await button(p, "Change").click();
  await add(p, "Fax scan");
  await expect(songs(p)).toHaveCount(3);
});

test("setlists work with no group at all", async ({ browser }) => {
  const p = await visit(browser);
  await button(p, "Use my own PDFs without a group").click();
  await p.locator('input[accept*="pdf"]').setInputFiles(["e2e/scores/Jigs/Swallowtail Jig.pdf", "e2e/scores/Jigs/Irish Washerwoman.pdf"]);
  await button(p, "Make a setlist from On this device only").click();
  await p.getByRole("link", { name: "Play from the top" }).click();
  await playing(p, "Irish Washerwoman");
  await p.keyboard.press("PageDown"); await playing(p, "Swallowtail Jig");
});
