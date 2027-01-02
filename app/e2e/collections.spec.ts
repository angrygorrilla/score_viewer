import { expect, test, type Page } from "@playwright/test";
import { button, draw, ink, open, ownScores, player } from "./helpers";

const PDF = (name: string) => `e2e/scores/${name}.pdf`;
const link = (p: Page, title: string) => p.getByRole("link", { name: title, exact: true });
const notes = (p: Page) => p.locator("p[role=status]");
const back = (p: Page) => button(p, "Back to scores").click();
const collections = (p: Page) => p.getByRole("group", { name: "Collections" });
const organizer = (p: Page) => p.getByRole("region", { name: "Organize scores" });

async function add(p: Page, files: string[], collection?: string) {
  await p.getByLabel("PDFs to add to the group").setInputFiles(files);
  if (collection !== undefined) {
    await p.getByRole("combobox", { name: "Collection" }).selectOption({ label: "New collection…" });
    await p.getByLabel("Its name").fill(collection);
  }
  await p.getByRole("button", { name: /^Add \d+ scores?$/ }).click();
  await expect(notes(p)).toContainText("added to the group");
}
async function shareAPenStroke(p: Page) {
  await button(p, "Pen").click();
  await draw(p, [[0.3, 0.3], [0.4, 0.27], [0.5, 0.3]]);
  await back(p);
  await button(p, "Share this mark").click();
}

test("one collection can be shown at a time", async ({ browser }) => {
  const ann = await player(browser, "Ann");
  await expect(link(ann, "Swallowtail Jig")).toBeVisible();
  const headings = ann.locator("section:not(.sets) h2");
  const all = await headings.count();
  expect(all).toBeGreaterThan(1);
  await collections(ann).getByRole("button", { name: /^Jigs/ }).click();
  await expect(headings).toHaveCount(1);
  await expect(headings).toContainText("Jigs");

  // it is still the one shown after playing something from it, and after closing the app
  await open(ann, "Swallowtail Jig");
  await back(ann);
  await expect(headings).toHaveCount(1);
  await ann.reload();
  await expect(headings).toHaveCount(1);

  // a search looks everywhere
  await ann.getByLabel("Find a score").fill("s");
  await expect.poll(() => headings.count()).toBeGreaterThan(1);
  await ann.getByLabel("Find a score").fill("");
  await collections(ann).getByRole("button", { name: /^All scores/ }).click();
  await expect(headings).toHaveCount(all);

  // this group's scores are added and sorted in its folder, not here
  for (const name of ["Add scores", "Organize"]) await expect(button(ann, name)).toHaveCount(0);
});

test("scores are added, replaced, sorted, taken out and put back, and keep their marks", async ({ browser }) => {
  ownScores();
  test.slow(); // it waits for several rounds of syncing
  const lee = await player(browser, "Lee", {}, true), ann = await player(browser, "Ann");
  await expect(lee.getByText("Press Add scores to put in the first ones")).toBeVisible();
  await expect(ann.getByText("The group has no scores yet")).toBeVisible();
  await expect(button(ann, "Add scores")).toHaveCount(0);
  await add(lee, [PDF("Jigs/Swallowtail Jig"), PDF("Jigs/Irish Washerwoman")], "Jigs");
  await expect(link(ann, "Swallowtail Jig")).toBeVisible({ timeout: 15_000 });
  await expect(ann.getByRole("heading", { name: "Jigs" })).toBeVisible();
  await open(lee, "Swallowtail Jig");
  await shareAPenStroke(lee);

  // a new version of it
  await lee.getByLabel("PDFs to add to the group").setInputFiles({ name: "swallowtail jig.pdf", mimeType: "application/pdf", buffer: (await import("node:fs")).readFileSync(PDF("Jigs/Irish Washerwoman")) });
  await lee.getByLabel("Replace the “Swallowtail Jig” that is there, and keep its marks").check();
  await button(lee, "Add 1 score").click();
  await expect(notes(lee)).toContainText("1 score added");
  await expect(link(lee, "Swallowtail Jig")).toHaveCount(1);

  // to another collection, under another name
  await button(lee, "Organize").click();
  await lee.getByLabel("Swallowtail Jig").check();
  await organizer(lee).getByRole("button", { name: "Move to…" }).click();
  await lee.getByRole("combobox", { name: "Collection" }).selectOption({ label: "New collection…" });
  await lee.getByLabel("Its name").fill("Sets/Session");
  await button(lee, "Move 1 score").click();
  await expect(lee.getByRole("heading", { name: "Sets / Session" })).toBeVisible();
  await lee.getByLabel("Swallowtail Jig").check();
  await button(lee, "Rename").first().click();
  await lee.getByLabel("New name").fill("Swallowtail in G");
  await organizer(lee).locator("form").getByRole("button", { name: "Rename" }).click();
  await expect(lee.getByLabel("Swallowtail in G")).toBeVisible();
  await expect(link(ann, "Swallowtail in G")).toBeVisible({ timeout: 15_000 });

  // out, and back
  lee.on("dialog", (d) => void d.accept());
  await lee.getByLabel("Swallowtail in G").check();
  await button(lee, "Remove").click();
  await expect(link(ann, "Swallowtail in G")).toHaveCount(0, { timeout: 15_000 });
  await button(lee, "Removed scores").click();
  await button(lee, "Put back Swallowtail in G").click();
  await expect(link(ann, "Swallowtail in G")).toBeVisible({ timeout: 15_000 });
  await button(lee, "Done").click();

  await open(ann, "Swallowtail in G");
  await expect(ink(ann)).toHaveCount(1);
  await expect(ann.getByRole("status")).toContainText("The PDF has been replaced since one mark was made");
});

test("the leader can let everyone add", async ({ browser }) => {
  ownScores();
  test.slow(); // it waits for several rounds of syncing
  const lee = await player(browser, "Lee", {}, true), ann = await player(browser, "Ann");
  await button(lee, /member/).click();
  await lee.getByLabel(/Everyone can add scores/).check();
  await expect(button(ann, "Add scores")).toBeVisible({ timeout: 15_000 });
  await add(ann, [PDF("Jigs/Swallowtail Jig")]);
  await expect(link(lee, "Swallowtail Jig")).toBeVisible({ timeout: 15_000 });
  await expect(button(ann, "Organize")).toHaveCount(0);
  await ann.getByLabel("PDFs to add to the group").setInputFiles({ name: "Notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("not really") });
  await button(ann, "Add 1 score").click();
  await expect(ann.getByText("This file isn't a PDF.")).toBeVisible();
});

test("a score from this device can be given to the group, with its marks", async ({ browser }) => {
  ownScores();
  test.slow(); // it waits for several rounds of syncing
  const lee = await player(browser, "Lee", {}, true), ann = await player(browser, "Ann");
  await lee.getByLabel("PDFs to open").setInputFiles(PDF("Jigs/Swallowtail Jig"));
  await expect(lee.locator(".sheet canvas").first()).toBeVisible();
  await button(lee, "Pen").click();
  await draw(lee, [[0.3, 0.3], [0.4, 0.27], [0.5, 0.3]]);
  await back(lee);
  await button(lee, "Give to the group").first().click();
  await lee.getByRole("form", { name: "Add to the group" }).getByRole("button", { name: "Give to the group" }).click();
  await expect(notes(lee)).toContainText("1 score added to the group");
  await open(ann, "Swallowtail Jig");
  await expect(ink(ann)).toHaveCount(0);
  await button(lee, "Sort 1 mark").click();
  await button(lee, "Share this mark").click();
  await expect(ink(ann)).toHaveCount(1, { timeout: 15_000 });
  await expect(link(lee, "Swallowtail Jig")).toHaveCount(1);
});
