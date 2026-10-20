// Decorative panel for the sign-in screen: a trade route from China to East Africa with moving cargo.
// Purely visual (aria-hidden). Motion is switched off for people who ask for reduced motion.
const ROUTE = 'M70 130 C 150 60, 230 190, 300 150 S 330 330, 220 400 S 120 470, 90 500'
const NODES = [
  { x: 70, y: 130, label: 'Guangzhou', dx: 0, dy: -18, anchor: 'start' },
  { x: 300, y: 150, label: 'Mombasa', dx: 12, dy: -16, anchor: 'end' },
  { x: 220, y: 400, label: 'Kampala', dx: 16, dy: 5, anchor: 'start' },
]

export default function AuthArt() {
  const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

  return (
    <div className="auth-art" aria-hidden="true">
      <svg viewBox="0 0 400 560" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0a3d33" />
            <stop offset="0.55" stopColor="#0b5d4b" />
            <stop offset="1" stopColor="#1c7a4a" />
          </linearGradient>
          <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd45c" stopOpacity="0.95" />
            <stop offset="0.45" stopColor="#f2a900" stopOpacity="0.45" />
            <stop offset="1" stopColor="#f2a900" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="route" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffd45c" />
            <stop offset="1" stopColor="#f2a900" />
          </linearGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" result="b" />
            <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
          <path id="routePath" d={ROUTE} />
        </defs>

        <rect width="400" height="560" fill="url(#sky)" />
        <circle className="art-sun" cx="300" cy="90" r="150" fill="url(#sun)" />

        {/* Drifting dots, like cargo manifests in the air */}
        <g className="art-dots" fill="#ffd45c">
          {Array.from({ length: 22 }, (_, i) => (
            <circle key={i} cx={(i * 53) % 400} cy={(i * 97) % 560} r={i % 3 === 0 ? 2 : 1.2} opacity={0.25 + (i % 4) * 0.12} style={{ animationDelay: `${(i % 7) * -1.3}s` }} />
          ))}
        </g>

        {/* Rolling hills in two layers */}
        <g className="art-hills-back">
          <path d="M-100 470 Q 20 410 140 450 T 380 440 T 620 450 V 560 H -100 Z" fill="#0a3d33" opacity="0.55" />
        </g>
        <g className="art-hills-front">
          <path d="M-100 500 Q 30 450 160 490 T 400 485 T 640 490 V 560 H -100 Z" fill="#073229" opacity="0.8" />
        </g>

        {/* The route itself */}
        <path d={ROUTE} fill="none" stroke="#ffd45c" strokeOpacity="0.18" strokeWidth="10" strokeLinecap="round" />
        <path className="art-route" d={ROUTE} fill="none" stroke="url(#route)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="2 9" />

        {NODES.map((n) => (
          <g key={n.label} transform={`translate(${n.x} ${n.y})`}>
            <circle className="art-pulse" r="10" fill="none" stroke="#ffd45c" strokeWidth="1.5" />
            <circle r="5.5" fill="#f2a900" filter="url(#glow)" />
            <circle r="2" fill="#fff6d6" />
            <text x={n.dx} y={n.dy} textAnchor={n.anchor as 'start' | 'end'} className="art-label">{n.label}</text>
          </g>
        ))}

        {/* Cargo travelling along the route */}
        {!reduce &&
          [0, 2.3, 4.6].map((begin) => (
            <circle key={begin} r="4.5" fill="#fff6d6" filter="url(#glow)">
              <animateMotion dur="7s" begin={`${begin}s`} repeatCount="indefinite" rotate="auto">
                <mpath href="#routePath" />
              </animateMotion>
            </circle>
          ))}
      </svg>

      <div className="art-caption">
        <strong>Source from China.</strong>
        <span>Delivered to East Africa with escrow protection.</span>
      </div>
    </div>
  )
}
