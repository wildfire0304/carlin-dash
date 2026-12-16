export function BrandLogo({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="7" fill="#1D4ED8" />
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="6.25"
        stroke="#60A5FA"
        strokeOpacity="0.4"
        strokeWidth="1.25"
      />
      <path
        d="M20.25 10H13.5C11.0147 10 9 12.0147 9 14.5V17.5C9 19.9853 11.0147 22 13.5 22H20.25"
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect x="15" y="14.5" width="2.25" height="4.5" rx="1" fill="#93C5FD" />
      <rect x="19" y="12.25" width="2.25" height="6.75" rx="1" fill="#FFFFFF" />
    </svg>
  );
}
