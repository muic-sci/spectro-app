/**
 * Parsers for the loosely-typed Prisma `Json` columns (roi, calibration,
 * intensityProfile). Centralised so the shell, the capture pipeline and the
 * analysis service all read these blobs the same way.
 */
import type { Calibration, DataPoint, Rect, SaturationResult } from "@/lib/analysis";

/** Parse a stored ROI, or null when unset/invalid (caller applies the default). */
export function parseRoi(j: unknown): Rect | null {
  if (j && typeof j === "object") {
    const r = j as Record<string, unknown>;
    if (
      typeof r.left === "number" &&
      typeof r.top === "number" &&
      typeof r.width === "number" &&
      typeof r.height === "number"
    ) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }
  return null;
}

export function parseCalibration(j: unknown): Calibration | null {
  if (j && typeof j === "object" && "slope" in j && "peaks" in j) {
    return j as unknown as Calibration;
  }
  return null;
}

/** Parse the stored laser wavelengths (nm) array, or null when unset/invalid. */
export function parseLaserWavelengths(j: unknown): number[] | null {
  if (Array.isArray(j)) {
    const nums = j.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    if (nums.length >= 2) return nums;
  }
  return null;
}

export function parseProfile(j: unknown): DataPoint[] | null {
  if (j && typeof j === "object") {
    const points = (j as Record<string, unknown>).points;
    if (Array.isArray(points)) return points as DataPoint[];
  }
  return null;
}

/**
 * Parse a stored per-image saturation result, or null when absent/invalid
 * (records captured before saturation was persisted — the wizard backfills them).
 */
export function parseSaturation(j: unknown): SaturationResult | null {
  if (j && typeof j === "object") {
    const s = j as Record<string, unknown>;
    if (
      typeof s.fraction === "number" &&
      typeof s.saturatedCount === "number" &&
      typeof s.totalCount === "number"
    ) {
      return j as SaturationResult;
    }
  }
  return null;
}
