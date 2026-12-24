export function AsgardMark({ size = 38, className = "" }: { size?: number; className?: string }) {
  // The name "Asgard" always sits beside the mark, so the image itself is decorative.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/asgard-logo.png" className={`asgard-mark ${className}`} width={size} height={size} alt="" />;
}

export function RidgeArt({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`ridge-art ${className}`}
      viewBox="0 0 320 272"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="ridge-glow" cx="0.42" cy="0.78" r="0.72">
          <stop stopColor="#8A52FF" stopOpacity="0.6" />
          <stop offset="0.5" stopColor="#6832E3" stopOpacity="0.22" />
          <stop offset="1" stopColor="#4B22AD" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="ridge-back" x1="160" y1="126" x2="160" y2="272" gradientUnits="userSpaceOnUse">
          <stop stopColor="#8A55FF" stopOpacity="0.48" />
          <stop offset="1" stopColor="#2B166A" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id="ridge-mid" x1="136" y1="162" x2="160" y2="272" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7B4BF5" stopOpacity="0.78" />
          <stop offset="1" stopColor="#241254" stopOpacity="0.2" />
        </linearGradient>
        <linearGradient id="ridge-front" x1="160" y1="198" x2="160" y2="272" gradientUnits="userSpaceOnUse">
          <stop stopColor="#6032DC" stopOpacity="0.98" />
          <stop offset="1" stopColor="#1A1140" stopOpacity="0.82" />
        </linearGradient>
        <linearGradient id="ridge-rim" x1="0" y1="0" x2="320" y2="0" gradientUnits="userSpaceOnUse">
          <stop stopColor="#9A72FF" stopOpacity="0.15" />
          <stop offset="0.35" stopColor="#CFA6FF" stopOpacity="0.92" />
          <stop offset="0.62" stopColor="#F2DBFF" stopOpacity="1" />
          <stop offset="1" stopColor="#9A72FF" stopOpacity="0.2" />
        </linearGradient>
        <filter id="ridge-blur" x="-20%" y="-40%" width="140%" height="180%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
      </defs>

      <rect x="0" y="0" width="320" height="272" fill="url(#ridge-glow)" />

      <path
        d="M-12 181C14 170 26 155 48 150C75 144 92 172 121 180C147 187 164 173 187 159C208 146 228 150 247 164C268 179 292 172 332 153V284H-12V181Z"
        fill="url(#ridge-back)"
      />
      <path
        d="M-12 181C14 170 26 155 48 150C75 144 92 172 121 180C147 187 164 173 187 159C208 146 228 150 247 164C268 179 292 172 332 153"
        stroke="url(#ridge-rim)"
        strokeOpacity="0.42"
        strokeWidth="1.2"
      />

      <path
        d="M-12 204C26 202 44 183 72 180C102 177 119 203 148 215C177 227 207 216 233 202C258 188 286 190 332 208V284H-12V204Z"
        fill="url(#ridge-mid)"
      />
      <path
        d="M-12 204C26 202 44 183 72 180C102 177 119 203 148 215C177 227 207 216 233 202C258 188 286 190 332 208"
        stroke="url(#ridge-rim)"
        strokeOpacity="0.68"
        strokeWidth="1.35"
        filter="url(#ridge-blur)"
      />
      <path
        d="M-12 204C26 202 44 183 72 180C102 177 119 203 148 215C177 227 207 216 233 202C258 188 286 190 332 208"
        stroke="url(#ridge-rim)"
        strokeWidth="1.25"
      />

      <path
        d="M-12 235C22 225 45 216 76 219C105 222 124 241 155 246C184 250 211 238 243 226C274 214 303 220 332 233V284H-12V235Z"
        fill="url(#ridge-front)"
      />
      <path
        d="M-12 235C22 225 45 216 76 219C105 222 124 241 155 246C184 250 211 238 243 226C274 214 303 220 332 233"
        stroke="url(#ridge-rim)"
        strokeOpacity="0.55"
        strokeWidth="1.1"
      />
    </svg>
  );
}
