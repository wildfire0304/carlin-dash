const MARK_SRC = "/favicon.svg";

/**
 * Brand mark: the flat "chart breakout" glyph (rounded frame + cyan arrow) on
 * a white rounded tile. Square 1:1 — `size` sets both width and height.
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
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 select-none ${className}`}
    />
  );
}
