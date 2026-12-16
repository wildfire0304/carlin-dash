const MARK_SRC = "/brand/carlin-mark.png";
const MARK_WIDTH = 734;
const MARK_HEIGHT = 484;

/**
 * Brand monogram (3D "CD" ribbon mark, extracted from the brand asset as a
 * transparent PNG). Keeps the original aspect ratio — `size` is the rendered
 * height in px, width follows automatically.
 */
export function BrandLogo({
  size = 28,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={MARK_SRC}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={Math.round((size * MARK_WIDTH) / MARK_HEIGHT)}
      height={size}
      style={{ height: size, width: "auto" }}
      className={`shrink-0 select-none ${className}`}
    />
  );
}
