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
      <rect width="32" height="32" rx="7" fill="#0F172A" />
      <rect
        x="0.75"
        y="0.75"
        width="30.5"
        height="30.5"
        rx="6.25"
        stroke="#334155"
        strokeWidth="1.25"
      />
      <path
        d="M20.5 10.25H13.25C10.9028 10.25 9 12.1528 9 14.5V17.5C9 19.8472 10.9028 21.75 13.25 21.75H20.5"
        stroke="#F8FAFC"
        strokeWidth="2.4"
        strokeLinecap="square"
      />
      <path
        d="M15.5 19.5L22.5 12.5"
        stroke="#94A3B8"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="22.75" cy="9.75" r="2.1" fill="#D97706" />
    </svg>
  );
}
