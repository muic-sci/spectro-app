"use client";

/**
 * Full experiment report (fully client-side / static) — every captured strip,
 * every plot, every result, print-friendly. Loads the experiment from IndexedDB
 * (useExperiment), resolves image/crop object URLs at read time, and recomputes
 * the derived science in the browser. Experiment id comes from `?id=`.
 */
import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@heroui/react";
import { modeMeta, lightMeta, experimentTerms } from "@/lib/experiment-meta";
import { parseProfile } from "@/lib/experiment-json";
import { useExperiment } from "@/lib/store/use-experiment";
import { useSaturationBackfill } from "@/lib/store/use-saturation-backfill";
import { formatSaturation, isSaturationWarning, type SaturationResult } from "@/lib/analysis";
import { SATURATION_HELP } from "@/components/wizard/saturation-chip";
import { downloadResultsCsv } from "@/lib/store/export-csv";
import { wavelengthToRgb } from "@/lib/wavelength-color";
import { SpectrumChart } from "@/components/charts/spectrum-chart";
import { type AbsorbanceSeries } from "@/components/charts/absorbance-chart";
import { CalibrationCurveChart } from "@/components/charts/calibration-curve-chart";
import { CalibrationFitChart } from "@/components/charts/calibration-fit-chart";
import { SignalSpectraCard } from "@/components/wizard/signal-spectra-card";
import { SpectrumWithStrip } from "@/components/wizard/spectrum-with-strip";
import { DetectedPeaksTable } from "@/components/wizard/detected-peaks-table";
import { PrintButton } from "@/components/report/print-button";
import { ReportThemeShell, ReportThemeToggle } from "@/components/report/report-theme";
import { RoiPreview } from "@/components/report/roi-preview";
import { Readout, SpectroMark, SpectrumBar, StatusChip } from "@/components/ui/primitives";

const dateFmt = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short" });
const SERIES_COLORS = ["#4453ff", "#1ad6d6", "#38d65a", "#d6d61a", "#ff9a1a", "#ff3b3b"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex break-inside-avoid flex-col gap-4">
      <h2 className="border-b border-line-soft pb-2 text-sm font-semibold uppercase tracking-wider text-t3">
        {title}
      </h2>
      {children}
    </section>
  );
}

function ImageStrip({ src, label }: { src: string; label: string }) {
  return (
    <figure className="flex flex-col gap-1">
      {/* eslint-disable-next-line @next/next/no-img-element -- dynamic blob: object URL */}
      <img src={src} alt={label} className="max-h-32 w-auto rounded-md border border-line bg-black" />
      <figcaption className="text-xs text-t3">{label}</figcaption>
    </figure>
  );
}

function Explainer({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line-soft bg-panel-2 p-4 text-sm leading-relaxed text-t2">
      {children}
    </div>
  );
}

function Formula({ children }: { children: React.ReactNode }) {
  return <span className="mono whitespace-nowrap text-t1">{children}</span>;
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center gap-4 px-6 py-10 text-t3">
      {children}
    </main>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<Centered>Loading…</Centered>}>
      <ReportPageInner />
    </Suspense>
  );
}

function ReportPageInner() {
  const id = useSearchParams().get("id");
  const { experiment, derived, loading, notFound, reload } = useExperiment(id);
  useSaturationBackfill(experiment, reload);

  if (loading) return <Centered>Loading report…</Centered>;
  if (notFound || !experiment || !derived) {
    return (
      <Centered>
        <p>This experiment isn&apos;t in this browser.</p>
        <Link href="/experiments" className="text-sm text-accent hover:underline">
          ← All experiments
        </Link>
      </Centered>
    );
  }

  const calImage = experiment.images.find((im) => im.role === "calibration");
  const calProfile = calImage ? parseProfile(calImage.intensityProfile) : null;
  const blankImage = experiment.images.find((im) => im.role === "blank");
  const roi = experiment.roi;

  const { calibration, curve, lambdaMax, unit } = derived;
  const t = experimentTerms(experiment.mode);
  const isFluor = experiment.mode === "fluorescence";
  const isLaser = experiment.lightType === "laser";
  const updatedAt = new Date(experiment.updatedAt);

  // Standards with a spectrum, in chart order (deriveAnalysis sorts by concentration).
  const withSpectrum = derived.standards.filter((s) => s.spectrum);
  const absSeries: AbsorbanceSeries[] = withSpectrum.map((s, i) => ({
    key: `s${i}`,
    label: `${s.concentration} ${s.unit}`,
    color: SERIES_COLORS[i % SERIES_COLORS.length],
    points: s.spectrum!.points,
  }));
  const stripItems = withSpectrum
    .map((s, i) => ({
      id: s.id,
      croppedUrl: s.croppedImageUrl,
      concentration: s.concentration,
      unit: s.unit,
      color: SERIES_COLORS[i % SERIES_COLORS.length],
    }))
    .filter((x): x is { id: string; croppedUrl: string; concentration: number; unit: string; color: string } =>
      !!x.croppedUrl,
    );
  const stripDomain =
    calProfile && calProfile.length
      ? { minX: calProfile[0].x, maxX: calProfile[calProfile.length - 1].x }
      : null;
  const curvePoints = derived.standards
    .filter((s) => s.absorbanceAtLambdaMax != null)
    .map((s) => ({ concentration: s.concentration, absorbance: s.absorbanceAtLambdaMax as number }));
  const unknownPoints = derived.unknowns
    .filter((u) => u.concentration != null && u.absorbanceAtLambdaMax != null)
    .map((u) => ({ concentration: u.concentration as number, absorbance: u.absorbanceAtLambdaMax as number }));

  return (
    <ReportThemeShell>
      <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-8 px-6 py-10">
      {/* Header */}
      <header className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Link href="/" aria-label="Home" title="Home" className="shrink-0">
            <SpectroMark size={30} />
          </Link>
          <div className="flex-1">
            <h1 className="text-xl font-semibold text-t1">{experiment.name}</h1>
            <p className="text-sm text-t3">
              {modeMeta(experiment.mode).label} · {lightMeta(experiment.lightType).label} ·{" "}
              {dateFmt.format(updatedAt)}
            </p>
          </div>
        </div>
        <SpectrumBar height={8} />
        <div className="no-print flex flex-wrap items-center gap-3">
          <PrintButton />
          <Button
            variant="secondary"
            onClick={() =>
              downloadResultsCsv(
                { name: experiment.name, mode: experiment.mode, lightType: experiment.lightType },
                derived,
              )
            }
          >
            Export CSV
          </Button>
          <Link href={`/experiment?id=${experiment.id}`} className="text-sm text-t3 hover:text-t1">
            ← Back to wizard
          </Link>
          <ReportThemeToggle />
        </div>
      </header>

      {/* Summary */}
      <Section title="Summary">
        <div className="grid grid-cols-2 gap-5 rounded-lg border border-line bg-panel p-5 sm:grid-cols-4">
          <Readout label="λmax" value={lambdaMax != null ? Math.round(lambdaMax) : "—"} unit="nm" tone="var(--accent-color)" />
          {calibration && <Readout label="Pixel→λ R²" value={calibration.rSquared.toFixed(3)} sub="calibration" />}
          {curve && (
            <Readout
              label={isFluor ? "Calibration R²" : "Beer-Lambert R²"}
              value={curve.rSquared.toFixed(3)}
              sub={`${t.signalSymbol} vs c`}
            />
          )}
          <Readout label="Standards" value={derived.standards.length} sub={`${derived.unknowns.length} unknown${derived.unknowns.length === 1 ? "" : "s"}`} />
        </div>
        {derived.unknowns.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            {derived.unknowns.map((u, i) => (
              <div key={u.id} className="rounded-lg border border-line bg-panel p-5">
                <Readout
                  label={`Unknown #${i + 1}`}
                  value={u.concentration != null ? +u.concentration.toFixed(3) : "—"}
                  unit={unit}
                  tone="var(--accent-color)"
                  sub={u.outOfRange ? "extrapolated — less reliable" : `${t.signalSymbol} = ${u.absorbanceAtLambdaMax?.toFixed(3) ?? "—"}`}
                />
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Method — how a photo of light becomes a concentration */}
      <Section title="Method — how the spectrum is measured">
        <Explainer>
          <p className="mb-3">
            This report documents a complete{" "}
            <b className="text-t1">{isFluor ? "fluorescence" : "Beer-Lambert absorbance"} quantitation</b>{" "}
            run. Every capture is a photo of light spread into a spectrum by a diffraction grating — a
            band where position corresponds to wavelength (colour). The steps below turn those photos
            into a concentration.
          </p>
          <ol className="flex list-decimal flex-col gap-2 pl-5 marker:text-t4">
            <li>
              <b className="text-t1">Capture.</b> Each photo is taken with focus and exposure{" "}
              <em>locked</em>, so every photo is directly comparable (the same brightness means the
              same amount of light).
            </li>
            <li>
              <b className="text-t1">Region of interest (ROI).</b> One rectangle is drawn over the
              bright band and reused for every capture, so all measurements come from the exact same
              pixels{roi ? ` (here ${roi.width}×${roi.height} px, ${experiment.orientation})` : " (the full strip)"}.
            </li>
            <li>
              <b className="text-t1">Intensity profile.</b> Inside the ROI the app averages pixels
              across the short axis (perpendicular to the colour spread), collapsing the 2-D patch
              into one brightness value per position along the band. Phone JPEGs are gamma-encoded
              (sRGB), so each red/green/blue channel is first <em>linearised</em> —{" "}
              <Formula>C_lin = ((C+0.055)/1.055)^2.4</Formula> — so the numbers track real light, then
              combined into one intensity (luminance <Formula>0.299R+0.587G+0.114B</Formula>; the
              calibration capture instead uses <Formula>max(R,G,B)</Formula> so faint blue/violet
              lines aren&apos;t lost).
            </li>
            <li>
              <b className="text-t1">Wavelength calibration (pixel → nm).</b>{" "}
              {isLaser
                ? "Each laser has a known wavelength; the app finds each laser's bright line in the profile and fits a straight line through those points."
                : "A fluorescent lamp emits at fixed, known wavelengths (434.5, 486, 544, 587, 611.5 nm). The app locates those bright peaks and fits a straight line through them."}{" "}
              The fit <Formula>λ = slope·pixel + intercept</Formula> converts every pixel column to a
              wavelength for all later plots.
            </li>
            <li>
              <b className="text-t1">Blank.</b>{" "}
              {isFluor
                ? "A blank (solvent + cuvette, no dye) records the background light, which is subtracted from every sample."
                : "A cuvette of pure solvent records the incident light I₀ — how bright each wavelength is with nothing absorbing."}
            </li>
            <li>
              <b className="text-t1">Standard spectra.</b> For each standard of known concentration,{" "}
              {isFluor ? (
                <>
                  emission is <Formula>F(λ) = I − I₀</Formula> at every wavelength — the sample&apos;s
                  glow above background.
                </>
              ) : (
                <>
                  absorbance is <Formula>A(λ) = −log₁₀(I / I₀)</Formula> at every wavelength — how much
                  light the sample removed relative to the blank.
                </>
              )}
            </li>
            <li>
              <b className="text-t1">λmax.</b> The wavelength of strongest signal (taken from the most
              concentrated standard, or set by hand). All quantitation uses this single wavelength,
              where the signal is largest and noise matters least.
            </li>
            <li>
              <b className="text-t1">Calibration curve.</b> Each standard&apos;s signal at λmax is
              plotted against its concentration and fitted with a straight line —{" "}
              <Formula>{t.law}</Formula>. A high R² confirms the signal scales linearly with
              concentration, as theory predicts.
            </li>
            <li>
              <b className="text-t1">Unknown.</b> The unknown is measured the same way; its signal at
              λmax is read off the line, inverted — <Formula>c = (signal − intercept) / slope</Formula>
              . A value beyond the standards&apos; range is extrapolated and flagged as less reliable.
            </li>
          </ol>
        </Explainer>
      </Section>

      {/* Camera & calibration */}
      {calImage && (
        <Section title="1 · Camera, region & calibration">
          <Explainer>
            <b className="text-t1">What this shows.</b> The {isLaser ? "combined laser" : "lamp"}{" "}
            capture used to learn the wavelength scale, with the analysis rectangle (ROI) outlined.
            The chart plots brightness vs pixel column along the band; the coloured dashes/dots are
            the {isLaser ? "laser lines" : "emission lines"} the detector found, and the strip beneath
            the axis is the actual cropped photo (blue, short λ → red, long λ). Because pixel→wavelength
            is linear, plotting those lines against their <em>known</em> wavelengths gives a straight
            line — the fit <Formula>λ = slope·px + intercept</Formula> (bottom chart) is what converts
            pixels to nanometres throughout this report. A high R² (near 1) means the conversion is
            trustworthy.
          </Explainer>
          <div className="flex flex-wrap gap-5">
            <div className="flex flex-col gap-2">
              <RoiPreview imageUrl={calImage.url} roi={roi} />
              <p className="text-xs text-t3">
                {isLaser ? "Combined lasers" : "Lamp capture"} · {experiment.orientation} ·{" "}
                {roi ? `ROI ${roi.width}×${roi.height} px` : "full strip"}
              </p>
            </div>
            {calibration && (
              <div className="grid flex-1 grid-cols-2 content-start gap-4 self-start">
                <Readout label="Slope" value={calibration.slope.toFixed(3)} unit="nm/px" />
                <Readout label="Intercept" value={calibration.intercept.toFixed(1)} unit="nm" />
                <Readout label="R²" value={calibration.rSquared.toFixed(4)} tone="var(--ok)" />
                <Readout label="Peaks" value={calibration.peaks.length} sub={isLaser ? "laser lines" : "lamp lines"} />
              </div>
            )}
          </div>
          {calProfile && calibration && (
            <>
              <SpectrumWithStrip
                points={calProfile}
                calibration={calibration}
                croppedImageUrl={calImage.croppedUrl || undefined}
                orientation={experiment.orientation}
                caption={
                  <>
                    {isLaser ? "Combined laser" : "Lamp"} intensity profile; coloured lines + dots
                    are the detected {isLaser ? "laser lines" : "emission peaks"} (nm). The strip
                    below the axis is the captured spectrum, blue (short λ) → red (long λ), left to
                    right.
                  </>
                }
              />
              <DetectedPeaksTable calibration={calibration} profile={calProfile} />
              <div className="rounded-lg border border-line bg-panel p-4">
                <h3 className="mb-1 text-sm font-semibold text-t2">Wavelength vs pixel fit</h3>
                <p className="mb-2 text-xs text-t4">
                  Each dot is a detected {isLaser ? "laser line" : "emission line"} at its pixel
                  position (x) vs known wavelength (y). The line is the least-squares fit{" "}
                  <span className="mono text-t3">
                    λ = {calibration.slope.toFixed(3)}·px + {calibration.intercept.toFixed(1)}
                  </span>{" "}
                  (R² = {calibration.rSquared.toFixed(4)}).
                </p>
                <CalibrationFitChart calibration={calibration} />
              </div>
            </>
          )}
        </Section>
      )}

      {/* Blank */}
      {blankImage && derived.blankProfile && (
        <Section title={`2 · ${t.blankLabel}`}>
          <Explainer>
            <b className="text-t1">What this shows.</b>{" "}
            {isFluor ? (
              <>
                The background capture (solvent + cuvette, no dye). It is{" "}
                <em>subtracted</em> from every sample — <Formula>F = I − I₀</Formula> — so the spectra
                show only the dye&apos;s own emission, not stray light or solvent glow.
              </>
            ) : (
              <>
                The solvent/cuvette capture with no analyte. Its intensity profile is the incident
                light <Formula>I₀</Formula> — the brightness reaching the detector at each wavelength
                before anything absorbs. Every standard and unknown is divided by it, wavelength by
                wavelength, to get absorbance <Formula>A = −log₁₀(I / I₀)</Formula>.
              </>
            )}{" "}
            The strip below the axis is the captured spectrum (blue → red, left to right).
          </Explainer>
          {calibration ? (
            <SpectrumWithStrip
              points={derived.blankProfile}
              calibration={calibration}
              croppedImageUrl={blankImage.croppedUrl || undefined}
              orientation={experiment.orientation}
              caption={
                <>
                  {isFluor
                    ? "The blank profile, subtracted from each standard so they show only the dye's emission."
                    : "The incident-light profile (I₀); absorbance compares each sample against this."}{" "}
                  Coloured lines mark the calibration wavelengths (nm); the strip below the axis is
                  the captured spectrum, blue → red, left to right.
                </>
              }
            />
          ) : (
            <div className="flex flex-wrap items-start gap-5">
              {blankImage.croppedUrl && <ImageStrip src={blankImage.croppedUrl} label={`${t.blankShort} (cropped)`} />}
              <div className="min-w-[260px] flex-1 rounded-lg border border-line bg-panel p-4">
                <SpectrumChart points={derived.blankProfile} xLabel="pixel column" yLabel="intensity" yPrecision={0} height={200} />
              </div>
            </div>
          )}
        </Section>
      )}

      {/* Standards spectra (read-only — same chart + strips as the wizard) */}
      {absSeries.length > 0 && lambdaMax != null && (
        <Section title={`3 · ${t.signal} spectra`}>
          <Explainer>
            <b className="text-t1">What this shows.</b> Each standard&apos;s {t.signalAxis} spectrum,
            computed{" "}
            {isFluor ? <Formula>F = I − I₀</Formula> : <Formula>A = −log₁₀(I / I₀)</Formula>}{" "}
            at every wavelength and overlaid by concentration (low → high). Higher concentrations sit{" "}
            {isFluor ? "brighter (more emission)" : "higher (more light absorbed)"}. The vertical line
            marks <b className="text-t1">λmax = {lambdaMax.toFixed(1)} nm</b> — the single wavelength
            used for quantitation. The slim strips beneath are each standard&apos;s cropped capture,
            drawn on the same wavelength axis so you can see the band darken/brighten with
            concentration.
          </Explainer>
          <SignalSpectraCard
            readOnly
            title={`${t.signal} spectra`}
            series={absSeries}
            lambdaMax={lambdaMax}
            isManual={experiment.lambdaMax != null}
            signalAxis={t.signalAxis}
            calibration={calibration}
            stripDomain={stripDomain}
            strips={stripItems}
            orientation={experiment.orientation}
            isFluor={isFluor}
          />
          {curve && (
            <div className="rounded-lg border border-line bg-panel p-4">
              <p className="mb-3 text-sm leading-relaxed text-t2">
                <b className="text-t1">What this shows.</b> Each standard&apos;s{" "}
                {t.signalSymbol}@λmax plotted against its known concentration, with the least-squares
                line <Formula>{t.law}</Formula> (slope = {curve.slope.toFixed(4)}, R² ={" "}
                {curve.rSquared.toFixed(4)}). The closer R² is to 1, the more linear the response. The
                unknowns are placed on this line at their measured signal to read off concentration.
              </p>
              <div className="mb-2 flex items-center gap-2">
                <h3 className="text-sm font-semibold text-t2">
                  {isFluor ? "Calibration curve" : "Beer-Lambert curve"}
                </h3>
                <StatusChip tone="accent" mono>
                  {t.signalSymbol} = {curve.slope.toFixed(4)}·c {curve.intercept >= 0 ? "+" : "−"} {Math.abs(curve.intercept).toFixed(4)}
                </StatusChip>
                <StatusChip tone="accent" mono>R² {curve.rSquared.toFixed(4)}</StatusChip>
              </div>
              <CalibrationCurveChart slope={curve.slope} intercept={curve.intercept} standards={curvePoints} unknowns={unknownPoints} unit={unit} yLabel={`${t.signalSymbol} @ λmax`} />
            </div>
          )}
        </Section>
      )}

      {/* Unknowns */}
      {derived.unknowns.length > 0 && (
        <Section title="4 · Unknown samples">
          <Explainer>
            <b className="text-t1">What this shows.</b> Each unknown captured and processed exactly
            like a standard. Its spectrum is read at λmax to get {t.signalSymbol}@λmax, then the
            calibration line is inverted to find concentration —{" "}
            <Formula>c = ({t.signalSymbol} − intercept) / slope</Formula>. The marker on each spectrum
            is λmax. A result tagged <em>extrapolated</em> means the signal fell outside the range the
            standards covered, so it is less reliable — prepare a standard nearer that level to
            confirm it.
          </Explainer>
          {derived.unknowns.map((u, i) => (
            <div key={u.id} className="flex flex-wrap items-start gap-5 rounded-lg border border-line bg-panel p-4">
              {u.croppedImageUrl && <ImageStrip src={u.croppedImageUrl} label={`Unknown #${i + 1} (cropped)`} />}
              {u.spectrum && (
                <div className="min-w-[240px] flex-1">
                  <SpectrumChart
                    points={u.spectrum.points}
                    peaks={
                      lambdaMax != null
                        ? [{ x: lambdaMax, label: "λmax", color: wavelengthToRgb(lambdaMax) }]
                        : undefined
                    }
                    xLabel="wavelength (nm)"
                    yLabel={t.signalAxis}
                    height={180}
                  />
                </div>
              )}
              <div className="flex flex-col justify-center gap-3">
                <Readout label={`${t.signalSymbol} @ λmax`} value={u.absorbanceAtLambdaMax?.toFixed(3) ?? "—"} />
                <Readout label="Concentration" value={u.concentration != null ? +u.concentration.toFixed(3) : "—"} unit={unit} tone="var(--accent-color)" />
              </div>
            </div>
          ))}
        </Section>
      )}

      {/* Data table */}
      <Section title="Data">
        <Explainer>
          <b className="text-t1">What this shows.</b> The numbers behind the plots — every
          sample&apos;s concentration and {t.signalSymbol}@λmax in one table. Standards are the known
          points that built the curve; unknowns are the values read back from it.{" "}
          <b className="text-t1">Saturation</b> is the share of each capture&apos;s region where a
          colour channel clipped (≥230/255), with the channel named — above 1% the signal there is
          unreliable. Use <em>Export CSV</em> (top of the page) for a spreadsheet copy.
        </Explainer>
        <div className="overflow-hidden rounded-lg border border-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-panel-2 text-left text-xs uppercase tracking-wide text-t3">
                <th className="px-3 py-2 font-semibold">Sample</th>
                <th className="px-3 py-2 font-semibold">Concentration</th>
                <th className="px-3 py-2 font-semibold">{t.signalSymbol} @ λmax</th>
                <th className="px-3 py-2 font-semibold">Saturation</th>
              </tr>
            </thead>
            <tbody className="mono">
              {blankImage && (
                <tr className="border-t border-line-soft">
                  <td className="px-3 py-2 text-t2">{t.blankShort}</td>
                  <td className="px-3 py-2 text-t3">—</td>
                  <td className="px-3 py-2 text-t3">—</td>
                  <SaturationCell saturation={derived.blankSaturation} />
                </tr>
              )}
              {derived.standards.map((s, i) => (
                <tr key={s.id} className="border-t border-line-soft">
                  <td className="px-3 py-2 text-t2">Standard #{i + 1}</td>
                  <td className="px-3 py-2 text-t1">{s.concentration} {s.unit}</td>
                  <td className="px-3 py-2 text-t1">{s.absorbanceAtLambdaMax?.toFixed(4) ?? "—"}</td>
                  <SaturationCell saturation={s.saturation} />
                </tr>
              ))}
              {derived.unknowns.map((u, i) => (
                <tr key={u.id} className="border-t border-line-soft">
                  <td className="px-3 py-2 text-accent">Unknown #{i + 1}</td>
                  <td className="px-3 py-2 text-t1">{u.concentration != null ? `${+u.concentration.toFixed(3)} ${unit ?? ""}` : "—"}</td>
                  <td className="px-3 py-2 text-t1">{u.absorbanceAtLambdaMax?.toFixed(4) ?? "—"}</td>
                  <SaturationCell saturation={u.saturation} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <footer className="border-t border-line-soft pt-4 text-xs text-t4">
        Generated by Spectro Web · {dateFmt.format(updatedAt)}
      </footer>
      </main>
    </ReportThemeShell>
  );
}

/** Data-table cell: "16.7% saturated (R)", amber once ≥1% of the region clips. */
function SaturationCell({ saturation }: { saturation: SaturationResult | null }) {
  if (!saturation) return <td className="px-3 py-2 text-t3">—</td>;
  const warn = isSaturationWarning(saturation);
  return (
    <td className={`px-3 py-2 ${warn ? "text-warn" : "text-t2"}`} title={SATURATION_HELP}>
      {warn ? "⚠ " : ""}
      {formatSaturation(saturation)}
    </td>
  );
}
