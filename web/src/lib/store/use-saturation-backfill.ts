/**
 * React hook: give every stored image a `saturation` result, so the step views
 * and the report can always show it.
 *
 * Saturation used to live only in the capture control's local state: it was
 * never stored, so it vanished on the next step / reload, and experiments
 * captured then (or bundles exported from them) have none. New captures store
 * it; this fills the gap for older records once, on open: decode each image
 * that lacks it from the blob store, check it inside the experiment's ROI with
 * the same per-role rule as a capture, persist (`backfillSaturation`, which
 * does not bump `updatedAt`), then reload.
 */
"use client";
import { useEffect } from "react";
import { computeStoredSaturations } from "@/lib/analysis-client";
import { backfillSaturation } from "@/lib/store/experiments";
import type { Experiment } from "@/lib/domain-types";

/** Image ids already tried this session — a missing/undecodable blob is not retried in a loop. */
const attempted = new Set<string>();

export function useSaturationBackfill(
  experiment: Experiment | null,
  reload?: () => Promise<void>,
): void {
  useEffect(() => {
    if (!experiment) return;
    const missing = experiment.images.filter((im) => im.saturation == null && !attempted.has(im.id));
    if (!missing.length) return;
    for (const im of missing) attempted.add(im.id);
    void (async () => {
      try {
        const entries = await computeStoredSaturations({
          images: missing.map((im) => ({ id: im.id, role: im.role })),
          roi: experiment.roi,
        });
        if (await backfillSaturation(experiment.id, entries)) await reload?.();
      } catch {
        // Advisory data only — the page works without it.
      }
    })();
  }, [experiment, reload]);
}
