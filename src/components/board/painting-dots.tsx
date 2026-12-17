const DELAYS = ["0s", "0.2s", "0.4s"];

/** Three squares blinking in turn while Claude paints. They hold still for reduced motion, and take the text colour on a selected row, whose fill is their own blue. */
export function PaintingDots() {
  return (
    <span className="inline-flex shrink-0 gap-1" aria-hidden>
      {DELAYS.map((delay) => (
        <span key={delay} className="size-1 bg-port-art motion-safe:animate-blink in-aria-pressed:bg-current" style={{ animationDelay: delay }} />
      ))}
    </span>
  );
}
