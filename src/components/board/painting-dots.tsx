const DELAYS = ["0s", "0.2s", "0.4s"];

/** Three squares blinking in turn while Claude paints. They hold still for reduced motion. */
export function PaintingDots() {
  return (
    <span className="inline-flex shrink-0 gap-0.5" aria-hidden>
      {DELAYS.map((delay) => (
        <span key={delay} className="size-1 bg-port-art motion-safe:animate-blink" style={{ animationDelay: delay }} />
      ))}
    </span>
  );
}
