export function SinhalineLogo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="512" height="512" rx="116" fill="#0f766e" />
      <path
        d="M116 172C116 141.072 141.072 116 172 116H340C370.928 116 396 141.072 396 172V296C396 326.928 370.928 352 340 352H228L152 406C145.373 410.733 136 405.997 136 397.858V352H172C141.072 352 116 326.928 116 296V172Z"
        fill="#ffffff"
      />
      <rect x="192" y="212" width="24" height="52" rx="12" fill="#0f766e" />
      <rect x="244" y="176" width="24" height="124" rx="12" fill="#0f766e" />
      <rect x="296" y="198" width="24" height="80" rx="12" fill="#0f766e" />
      <circle cx="378" cy="134" r="24" fill="#f59e0b" />
    </svg>
  );
}
