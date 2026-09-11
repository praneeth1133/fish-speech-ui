/**
 * Ambient backdrop that lives behind every frosted surface.
 *
 * Four large, slowly drifting colour orbs + a film-grain overlay. This is what
 * the glass actually blurs and refracts — without something alive back here,
 * "glassmorphism" just looks like flat translucent boxes. Pure CSS transforms
 * (GPU-composited), so it costs almost nothing, and it fully stops under
 * prefers-reduced-motion.
 */
export function AmbientBackground() {
  return (
    <div className="ambient" aria-hidden="true">
      <span className="orb orb-1" />
      <span className="orb orb-2" />
      <span className="orb orb-3" />
      <span className="orb orb-4" />
      <span className="grain" />
    </div>
  );
}
