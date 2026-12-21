// Muse无限画布 brand mark — dark squircle + neon infinity canvas loop,
// play frame and spark. Same artwork as client/favicon.svg and the
// Android adaptive launcher icon (drawable/ic_launcher_foreground.xml).
export function BrandMark({
  size = 28,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="mcBrandBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#151a2e" />
          <stop offset=".55" stopColor="#0b0c10" />
          <stop offset="1" stopColor="#141223" />
        </linearGradient>
        <linearGradient id="mcBrandNeon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset=".5" stopColor="#818cf8" />
          <stop offset="1" stopColor="#c084fc" />
        </linearGradient>
        <radialGradient id="mcBrandGlow" cx=".28" cy=".22" r=".85">
          <stop offset="0" stopColor="#22d3ee" stopOpacity=".42" />
          <stop offset=".6" stopColor="#818cf8" stopOpacity=".12" />
          <stop offset="1" stopColor="#818cf8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="mcBrandGlow2" cx=".82" cy=".86" r=".6">
          <stop offset="0" stopColor="#c084fc" stopOpacity=".32" />
          <stop offset="1" stopColor="#c084fc" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="6" y="6" width="244" height="244" rx="60" fill="url(#mcBrandBg)" />
      <rect x="6" y="6" width="244" height="244" rx="60" fill="url(#mcBrandGlow)" />
      <rect x="6" y="6" width="244" height="244" rx="60" fill="url(#mcBrandGlow2)" />
      <rect
        x="9"
        y="9"
        width="238"
        height="238"
        rx="57"
        fill="none"
        stroke="url(#mcBrandNeon)"
        strokeOpacity=".4"
        strokeWidth="2"
      />
      <circle cx="50" cy="200" r="3" fill="#22d3ee" fillOpacity=".55" />
      <circle cx="72" cy="200" r="3" fill="#818cf8" fillOpacity=".5" />
      <circle cx="94" cy="200" r="3" fill="#c084fc" fillOpacity=".45" />
      <path
        d="M128 142 C108 110 62 103 62 142 C62 181 108 174 128 142 C148 110 194 103 194 142 C194 181 148 174 128 142 Z"
        fill="none"
        stroke="#22d3ee"
        strokeOpacity=".22"
        strokeWidth="34"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M128 142 C108 110 62 103 62 142 C62 181 108 174 128 142 C148 110 194 103 194 142 C194 181 148 174 128 142 Z"
        fill="none"
        stroke="url(#mcBrandNeon)"
        strokeWidth="16"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M157 126 L183 142 L157 158 Z" fill="#ffffff" stroke="#ffffff" strokeWidth="5" strokeLinejoin="round" />
      <path
        d="M196 44 C198.5 57 202 60.5 215 63 C202 65.5 198.5 69 196 82 C193.5 69 190 65.5 177 63 C190 60.5 193.5 57 196 44 Z"
        fill="#e0f7ff"
      />
      <circle cx="60" cy="106" r="5" fill="#0b0c10" />
      <circle cx="60" cy="106" r="3.2" fill="#67e8f9" />
    </svg>
  );
}
