/**
 * Saturation warning, end to end (t1307).
 *
 * The owner loaded a blank and a 2.04 µM standard whose red/orange band was
 * blown out (~16% of the strip with R ≥ 230) and saw no saturation warning.
 * The number was computed correctly, but it lived only in the capture
 * control's React state: the blank step swaps to its "captured" view the
 * moment the blank lands, unmounting that control (so the blank's warning was
 * never on screen), and nothing was stored, so a step change, a reload or an
 * imported bundle showed no saturation at all.
 *
 * This walks the owner's real path in the built static app — lamp, full
 * strip, blank, standard — then reopens the experiment, turns it into a
 * pre-fix record (saturation stripped from IndexedDB, as in an old experiment
 * or an imported bundle) and checks the report. Photos are the tracked 002
 * fixtures with the red channel boosted 1.6× so the red band clips in R only.
 */
import path from "node:path";
import sharp from "sharp";
import { expect, test, type Page } from "@playwright/test";

const FIXTURES = path.join(__dirname, "..", "test", "fixtures", "spectro-002");

/** A 002 capture with the red channel pushed into clipping (G and B untouched). */
async function redClipped(name: string) {
  const buffer = await sharp(path.join(FIXTURES, name))
    .linear([1.6, 1, 1], [0, 0, 0])
    .jpeg({ quality: 95 })
    .toBuffer();
  return { name, mimeType: "image/jpeg", buffer };
}

interface StoredImage {
  role: string;
  saturation?: { fraction: number; channelCounts?: { r: number; g: number; b: number } } | null;
}
interface StoredExperiment {
  currentStep: string;
  updatedAt: number;
  images: StoredImage[];
}

/** Read the raw experiment record straight from the app's IndexedDB. */
function readStored(page: Page, id: string): Promise<StoredExperiment> {
  return page.evaluate(
    (key) =>
      new Promise<StoredExperiment>((resolve, reject) => {
        const open = indexedDB.open("spectro");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction("experiments").objectStore("experiments").get(key);
          get.onsuccess = () => {
            resolve(get.result);
            open.result.close();
          };
          get.onerror = () => reject(get.error);
        };
      }),
    id,
  );
}

/** Make the record look like one captured before saturation was persisted. */
function stripStoredSaturation(page: Page, id: string): Promise<void> {
  return page.evaluate(
    (key) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("spectro");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction("experiments", "readwrite");
          const store = tx.objectStore("experiments");
          const get = store.get(key);
          get.onsuccess = () => {
            for (const im of get.result.images) delete im.saturation;
            store.put(get.result);
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    id,
  );
}

const SATURATED_R = /\d+\.\d% saturated \(R\)/;

test("a clipped blank and standard show a saturation warning that survives reopening", async ({
  page,
}) => {
  // ── Set up: experiment, lamp, full-strip ROI ───────────────────────────────
  await page.goto("/experiments/new");
  await page.fill("#name", "Saturation e2e");
  await page.selectOption("#unit", "µM");
  await page.getByRole("button", { name: /Create & start/ }).click();
  await page.waitForURL(/\/experiment\?id=/);
  const id = new URL(page.url()).searchParams.get("id")!;

  await page.locator('input[type="file"]').first().setInputFiles(path.join(FIXTURES, "cal.jpg"));
  await page.getByRole("button", { name: "Capture lamp" }).click();
  const fullStrip = page.getByRole("button", { name: "Use full strip" });
  await expect(fullStrip).toBeEnabled();
  const lampSaved = (await readStored(page, id)).updatedAt;
  await fullStrip.click(); // ROI = the whole (pre-cropped) strip → stored as null
  // Wait for the re-extract to land before navigating (both write the record).
  await expect.poll(async () => (await readStored(page, id)).updatedAt).toBeGreaterThan(lampSaved);

  await page.getByRole("button", { name: /^Continue to/ }).click(); // → calibration
  await page.getByRole("button", { name: /^Continue to/ }).click(); // → blank
  await expect.poll(async () => (await readStored(page, id)).currentStep).toBe("blank");

  // ── Blank: the warning must be on screen once the blank is captured ────────
  await page.locator('input[type="file"]').first().setInputFiles(await redClipped("blank.jpg"));
  await page.getByRole("button", { name: /Capture blank/ }).click();
  await expect(page.getByText(/Blank captured/)).toBeVisible();
  // Pre-fix: nothing here — the capture control holding the result unmounted.
  await expect(page.getByText(/% saturated/)).toBeVisible();
  await expect(page.getByText(SATURATED_R)).toBeVisible();
  await expect(page.getByText(/Part of the blank is clipped in the R channel/)).toBeVisible();

  // ── Standard (2.04 µM) ─────────────────────────────────────────────────────
  await page.getByRole("button", { name: /^Continue to/ }).click(); // → standards
  await page.fill('input[type="number"]', "2.04");
  await page.locator('input[type="file"]').first().setInputFiles(await redClipped("blue1.jpg"));
  await page.getByRole("button", { name: "Capture standard" }).click();
  await expect(page.locator("table").getByText(SATURATED_R)).toBeVisible();

  // Stored on the record (with per-channel counts), not just in React state.
  const stored = await readStored(page, id);
  for (const role of ["blank", "standard"]) {
    const im = stored.images.find((i) => i.role === role)!;
    expect(im.saturation?.fraction, `${role} saturation`).toBeGreaterThan(0.01);
    expect(im.saturation?.channelCounts?.g).toBe(0);
    expect(im.saturation?.channelCounts?.r).toBeGreaterThan(0);
  }

  // ── Reopen the saved experiment ────────────────────────────────────────────
  await page.reload();
  await expect(page.locator("table").getByText(SATURATED_R)).toBeVisible();
  await page.getByRole("button", { name: "← Back" }).click(); // → blank
  await expect(page.getByText(SATURATED_R)).toBeVisible();

  // ── A record from before the fix (or an old imported bundle) is backfilled ──
  await stripStoredSaturation(page, id);
  const before = await readStored(page, id);
  expect(before.images.every((i) => i.saturation == null)).toBe(true);
  await page.reload();
  await expect(page.getByText(SATURATED_R)).toBeVisible();
  const after = await readStored(page, id);
  expect(after.images.every((i) => (i.saturation?.fraction ?? -1) >= 0)).toBe(true);
  expect(after.updatedAt).toBe(before.updatedAt); // a backfill is not an edit

  // ── The report lists it too ────────────────────────────────────────────────
  await page.goto(`/report?id=${id}`);
  await expect(page.getByRole("cell", { name: SATURATED_R })).toHaveCount(2); // blank + standard
});
