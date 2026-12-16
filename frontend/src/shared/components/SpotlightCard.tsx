import type { HTMLAttributes } from "react";

/**
 * Card wrapper with a cursor-tracking spotlight border + restrained depth hover.
 * Pure visual layer: renders a plain <div>, keeps all layout classes passed via className.
 */
export function SpotlightCard({
  className = "",
  onMouseMove,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
        event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
        onMouseMove?.(event);
      }}
      className={`spotlight-card ${className}`}
    >
      {children}
    </div>
  );
}
