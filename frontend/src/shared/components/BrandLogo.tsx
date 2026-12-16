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
      <path
        d="M21.5 10.5C20.1 9.1 18.2 8.25 16 8.25C11.7198 8.25 8.25 11.7198 8.25 16C8.25 20.2802 11.7198 23.75 16 23.75C18.2 23.75 20.1 22.9 21.5 21.5"
        stroke="#FFFFFF"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <rect x="19" y="13" width="3.2" height="6" rx="1.6" fill="#93C5FD" />
    </svg>
  );
}
