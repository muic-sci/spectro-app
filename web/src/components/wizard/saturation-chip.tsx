/**
 * The saturation readout for one capture — "16.7% saturated (R)" — shown
 * wherever a capture is listed (capture control, blank step, standards table,
 * unknowns, report). Amber with a warning icon once ≥1% of the ROI clips
 * (`isSaturationWarning`), neutral below. Renders nothing while the result is
 * unknown (an older record whose backfill hasn't finished).
 */
import { Icon, StatusChip } from "@/components/ui/primitives";
import { formatSaturation, isSaturationWarning, type SaturationResult } from "@/lib/analysis";

export const SATURATION_HELP =
  "Share of the analysed region where a colour channel reaches 230/255 or more. " +
  "Clipped pixels no longer scale with the light, so the signal there reads wrong. " +
  "Reduce the light, add an ND filter or move the cuvette further from the detector, then re-capture.";

export function SaturationChip({ saturation }: { saturation: SaturationResult | null | undefined }) {
  if (!saturation) return null;
  const warn = isSaturationWarning(saturation);
  return (
    <span title={SATURATION_HELP} className="inline-flex" data-saturation={warn ? "warn" : "ok"}>
      <StatusChip tone={warn ? "warn" : "neutral"}>
        {warn ? <Icon name="warn" size={12} /> : null}
        {formatSaturation(saturation)}
      </StatusChip>
    </span>
  );
}
