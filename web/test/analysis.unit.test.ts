/**
 * Pure-math unit tests — mirror mobile/test/core/absorbance_test.dart and
 * math_utils_test.dart so the TS port is provably equivalent to the Dart source.
 */
import { describe, expect, it } from "vitest";
import {
  checkSaturation,
  checkRoleSaturation,
  formatSaturation,
  isSaturationWarning,
  saturatedChannels,
  computeAbsorbance,
  computeFluorescence,
  computeSignal,
  linearRegression,
  movingAverage,
  findLocalMaxima,
  determineConcentration,
  pixelToWavelength,
  saturationThresholdForRole,
  DEFAULT_ROI,
  SpectralConstants,
  type RasterImage,
} from "../src/lib/analysis";

describe("absorbance A = -log10(I/I0)", () => {
  it("A = 0 when sample equals blank", () => {
    const abs = computeAbsorbance([{ x: 500, y: 100 }], [{ x: 500, y: 100 }]);
    expect(abs[0].y).toBeCloseTo(0, 10);
  });

  it("A = 1 when sample is 10% of blank", () => {
    const abs = computeAbsorbance([{ x: 500, y: 10 }], [{ x: 500, y: 100 }]);
    expect(abs[0].y).toBeCloseTo(1, 10);
  });

  it("A = 2 when sample is 1% of blank", () => {
    const abs = computeAbsorbance([{ x: 500, y: 1 }], [{ x: 500, y: 100 }]);
    expect(abs[0].y).toBeCloseTo(2, 10);
  });

  it("A is negative when sample is brighter than blank", () => {
    const abs = computeAbsorbance([{ x: 500, y: 100 }], [{ x: 500, y: 50 }]);
    expect(abs[0].y).toBeLessThan(0);
  });

  it("A = 0 when blank is zero (guarded)", () => {
    const abs = computeAbsorbance([{ x: 500, y: 50 }], [{ x: 500, y: 0 }]);
    expect(abs[0].y).toBe(0);
  });
});

describe("fluorescence F = I − I₀ (background-subtracted)", () => {
  it("F is the sample minus the background", () => {
    const f = computeFluorescence([{ x: 500, y: 120 }], [{ x: 500, y: 20 }]);
    expect(f[0].y).toBeCloseTo(100, 10);
  });

  it("F clamps to 0 when the sample is below the background", () => {
    const f = computeFluorescence([{ x: 500, y: 10 }], [{ x: 500, y: 30 }]);
    expect(f[0].y).toBe(0);
  });

  it("F is linear in concentration (a difference, not a log ratio)", () => {
    // Doubling the emission above background doubles the signal.
    const a = computeFluorescence([{ x: 500, y: 70 }], [{ x: 500, y: 20 }])[0].y;
    const b = computeFluorescence([{ x: 500, y: 120 }], [{ x: 500, y: 20 }])[0].y;
    expect(b).toBeCloseTo(2 * a, 10);
  });

  it("computeSignal dispatches by mode", () => {
    const sample = [{ x: 500, y: 10 }];
    const blank = [{ x: 500, y: 100 }];
    expect(computeSignal(sample, blank, "absorbance")[0].y).toBeCloseTo(1, 10);
    expect(computeSignal([{ x: 500, y: 130 }], [{ x: 500, y: 30 }], "fluorescence")[0].y).toBeCloseTo(
      100,
      10,
    );
    // Defaults to absorbance.
    expect(computeSignal(sample, blank)[0].y).toBeCloseTo(1, 10);
  });
});

describe("saturation check", () => {
  /** A 4×2 raster with every channel at `v`. */
  const flat = (v: number): RasterImage => ({
    width: 4,
    height: 2,
    data: new Uint8ClampedArray(4 * 2 * 3).fill(v),
  });

  it("flags pixels at/above the single 230 threshold", () => {
    expect(SpectralConstants.saturationThreshold).toBe(230);
    expect(checkSaturation(flat(229), DEFAULT_ROI).isSaturated).toBe(false);
    const sat = checkSaturation(flat(230), DEFAULT_ROI);
    expect(sat.isSaturated).toBe(true);
    expect(sat.fraction).toBe(1);
    expect(sat.threshold).toBe(230);
  });

  it("catches tone-mapped near-clipping that a 250 cut would miss", () => {
    // Phone tone mapping rolls highlights off below 255 — a capture can be
    // effectively clipped at ~240 without a single pixel reaching 250.
    const img = flat(240);
    expect(checkSaturation(img, DEFAULT_ROI).isSaturated).toBe(true);
    expect(checkSaturation(img, DEFAULT_ROI, 250).isSaturated).toBe(false);
  });

  it("applies the same threshold to every role", () => {
    for (const role of ["calibration", "laser", "blank", "standard", "unknown"]) {
      expect(saturationThresholdForRole(role)).toBe(230);
    }
  });
});

describe("saturation readout — which channel, and inside which ROI (t1307)", () => {
  /**
   * The owner's report: a vertical 190×1393 blank/standard strip whose
   * red/orange band is blown out in R only (16.7% of the strip has R ≥ 230,
   * G and B never clip). Synthesised here — black frame, the strip at
   * (STRIP_X, STRIP_Y), its top CLIP_ROWS rows clipped in red.
   */
  const FRAME_W = 600;
  const FRAME_H = 1800;
  const STRIP_X = 200;
  const STRIP_Y = 150;
  const STRIP_W = 190;
  const STRIP_H = 1393;
  const CLIP_ROWS = 232; // 232/1393 = 16.65%, the owner's blank
  const strip: RasterImage = (() => {
    const data = new Uint8ClampedArray(FRAME_W * FRAME_H * 3).fill(8);
    for (let y = 0; y < STRIP_H; y++) {
      for (let x = 0; x < STRIP_W; x++) {
        const i = ((STRIP_Y + y) * FRAME_W + STRIP_X + x) * 3;
        data[i] = y < CLIP_ROWS ? 255 : 180;
        data[i + 1] = 120;
        data[i + 2] = 40;
      }
    }
    return { width: FRAME_W, height: FRAME_H, data };
  })();
  const stripRoi = { left: STRIP_X, top: STRIP_Y, width: STRIP_W, height: STRIP_H };

  it("measures a vertical strip inside its ROI, not the whole photo", () => {
    const sat = checkRoleSaturation(strip, stripRoi, "blank");
    expect(sat.totalCount).toBe(STRIP_W * STRIP_H);
    expect(sat.saturatedCount).toBe(STRIP_W * CLIP_ROWS);
    expect(sat.fraction * 100).toBeCloseTo(16.65, 1);
    // The whole photo would dilute it — ROI handling is what keeps it honest.
    expect(checkSaturation(strip, DEFAULT_ROI).fraction).toBeLessThan(sat.fraction / 2);
  });

  it("counts clipped pixels per channel and names the one that clipped", () => {
    const sat = checkRoleSaturation(strip, stripRoi, "standard");
    expect(sat.channelCounts).toEqual({ r: STRIP_W * CLIP_ROWS, g: 0, b: 0 });
    expect(saturatedChannels(sat)).toEqual(["R"]);
    expect(isSaturationWarning(sat)).toBe(true);
    expect(formatSaturation(sat)).toBe("16.7% saturated (R)");
  });

  it("lists every channel that clips over 1%, in R, G, B order", () => {
    const sat = {
      saturatedCount: 300,
      totalCount: 1000,
      threshold: 230,
      fraction: 0.3,
      isSaturated: true,
      channelCounts: { r: 5, g: 40, b: 290 }, // R is a few stray pixels
    };
    expect(saturatedChannels(sat)).toEqual(["G", "B"]);
    expect(formatSaturation(sat)).toBe("30.0% saturated (G, B)");
  });

  it("stays quiet below 1% and names the dominant channel of a few stray pixels", () => {
    const sat = {
      saturatedCount: 3,
      totalCount: 1000,
      threshold: 230,
      fraction: 0.003,
      isSaturated: true,
      channelCounts: { r: 0, g: 3, b: 1 },
    };
    expect(isSaturationWarning(sat)).toBe(false);
    expect(formatSaturation(sat)).toBe("0.3% saturated (G)");
    const none = { ...sat, saturatedCount: 0, fraction: 0, isSaturated: false, channelCounts: { r: 0, g: 0, b: 0 } };
    expect(formatSaturation(none)).toBe("0.0% saturated");
    // A result stored without per-channel counts still formats.
    expect(formatSaturation({ ...sat, channelCounts: undefined })).toBe("0.3% saturated");
  });
});

describe("Beer-Lambert linear regression", () => {
  it("fits A = 0.084 * c", () => {
    const c = [2, 4, 6, 8, 10];
    const a = c.map((v) => 0.084 * v);
    const r = linearRegression(c, a);
    expect(r.slope).toBeCloseTo(0.084, 6);
    expect(r.intercept).toBeCloseTo(0, 6);
    expect(r.rSquared).toBeCloseTo(1, 10);
  });

  it("back-calculates an unknown concentration", () => {
    const c = determineConcentration(0.43, { slope: 0.084, intercept: 0.01 });
    expect(c).toBeCloseTo((0.43 - 0.01) / 0.084, 6);
  });
});

describe("pixel → wavelength", () => {
  it("applies the linear model", () => {
    const cal = { slope: 1.94, intercept: 388 };
    expect(pixelToWavelength(cal, 0)).toBeCloseTo(388, 10);
    expect(pixelToWavelength(cal, 100)).toBeCloseTo(582, 10);
  });
});

describe("movingAverage / findLocalMaxima", () => {
  it("forces an odd window and smooths", () => {
    const out = movingAverage([1, 2, 3, 4, 5], 3);
    expect(out).toHaveLength(5);
    expect(out[2]).toBeCloseTo(3, 10); // (2+3+4)/3
  });

  it("finds a clear interior maximum", () => {
    const peaks = findLocalMaxima([0, 1, 5, 1, 0]);
    expect(peaks).toEqual([2]);
  });

  it("respects a prominence threshold", () => {
    // a tiny bump (prominence 1) and a tall peak (prominence ~9)
    const peaks = findLocalMaxima([0, 1, 0.5, 0, 9, 0], 5);
    expect(peaks).toEqual([4]);
  });
});
