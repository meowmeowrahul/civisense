interface BrandLogoProps {
  className?: string;
  animated?: boolean;
  label?: string;
}

export function BrandLogo({ className, animated = false, label }: BrandLogoProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 120 132"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path
        className={animated ? 'shield-body' : undefined}
        d="M60 6C42 6 24 11 14 17C12.2 18.1 11 20 11 22.1V58.5C11 91.5 34.4 115.2 57.1 124.8C59 125.6 61 125.6 62.9 124.8C85.6 115.2 109 91.5 109 58.5V22.1C109 20 107.8 18.1 106 17C96 11 78 6 60 6Z"
        fill="var(--navy)"
      />
      <path
        className={animated ? 'shield-flow flow-1' : undefined}
        d="M27 25L49 47C53 51 55 56 55 62V105"
        stroke="var(--teal)"
        strokeWidth="7.5"
        strokeLinecap="round"
      />
      <path
        className={animated ? 'shield-flow flow-2' : undefined}
        d="M24 41L41 58C44 61 46 65 46 70V100"
        stroke="var(--teal)"
        strokeWidth="7.5"
        strokeLinecap="round"
      />
      <path
        className={animated ? 'shield-flow flow-3' : undefined}
        d="M24 58L32 66C35 69 36.5 72.5 36.5 77V93"
        stroke="var(--teal)"
        strokeWidth="7.5"
        strokeLinecap="round"
      />
      <path
        className={animated ? 'shield-arc arc-inner' : undefined}
        d="M66 29C79.5 31.5 89 43 89 57C89 65.5 85 73 78.5 78"
        stroke="var(--teal)"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      <path
        className={animated ? 'shield-arc arc-outer' : undefined}
        d="M61 18C81.5 19.5 98 36.5 98 57.5C98 70.5 91.5 82 81 89"
        stroke="var(--teal)"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      {animated && (
        <circle
          className="shield-beacon-pulse"
          cx="69"
          cy="47"
          r="11"
          fill="var(--amber-beacon)"
          opacity="0.35"
        />
      )}
      <circle
        className={animated ? 'shield-beacon' : undefined}
        cx="69"
        cy="47"
        r="7.2"
        fill="var(--amber-beacon)"
      />
    </svg>
  );
}
