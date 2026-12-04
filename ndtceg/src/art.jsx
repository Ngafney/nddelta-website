/**
 * The artwork: three role "models" and the logo, all SVG with gradients and
 * CSS-driven motion (the pumpjack rocks, the screens tick, the radar sweeps).
 */
import React from "react";

export function Pumpjack({ size = 160, live = true }) {
  return (
    <svg viewBox="0 0 200 160" width={size} height={size * 0.8} className={live ? "art live" : "art"} aria-label="oil pumpjack">
      <defs>
        <linearGradient id="pj-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff6a00" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffb020" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="pj-steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd36a" />
          <stop offset="1" stopColor="#ff6a00" />
        </linearGradient>
        <radialGradient id="pj-sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="1" stopColor="#ff6a00" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="0" y="0" width="200" height="130" fill="url(#pj-sky)" rx="14" />
      <circle cx="150" cy="58" r="34" fill="url(#pj-sun)" className="pj-sun" />
      <rect x="0" y="128" width="200" height="32" fill="#2a1406" />
      <path d="M0 128 Q50 118 100 128 T200 128 V136 H0Z" fill="#4a2208" />
      {/* the frame */}
      <path d="M78 128 L96 62 L114 128" fill="none" stroke="url(#pj-steel)" strokeWidth="6" strokeLinejoin="round" />
      <path d="M84 104 H108" stroke="url(#pj-steel)" strokeWidth="4" />
      {/* the walking beam rocks around the pivot at (96,62) */}
      <g className="pj-beam">
        <rect x="40" y="56" width="104" height="10" rx="5" fill="url(#pj-steel)" />
        <path d="M36 50 Q24 61 36 74 L46 74 L46 50Z" fill="#ffd36a" />
        <line x1="40" y1="74" x2="40" y2="122" stroke="#ffe39a" strokeWidth="2" className="pj-rod" />
      </g>
      <circle cx="96" cy="62" r="6" fill="#fff3c4" />
      {/* counterweight crank */}
      <g className="pj-crank" style={{ transformOrigin: "140px 108px" }}>
        <rect x="128" y="100" width="24" height="16" rx="4" fill="#ff6a00" />
      </g>
      <rect x="26" y="120" width="28" height="10" rx="2" fill="#ffb020" />
      {/* oil drops */}
      <path className="pj-drop" d="M40 136 q-5 8 0 12 q5 -4 0 -12z" fill="#111" stroke="#ffb020" strokeWidth="1" />
    </svg>
  );
}

export function Terminal({ size = 160, live = true }) {
  const bars = [30, 52, 40, 68, 46, 74, 58, 36];
  return (
    <svg viewBox="0 0 200 160" width={size} height={size * 0.8} className={live ? "art live" : "art"} aria-label="trading terminals">
      <defs>
        <linearGradient id="tm-scr" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0b1f3a" />
          <stop offset="1" stopColor="#1a0b3a" />
        </linearGradient>
        <linearGradient id="tm-edge" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="1" stopColor="#7c5cff" />
        </linearGradient>
      </defs>
      <rect x="6" y="10" width="92" height="74" rx="8" fill="url(#tm-scr)" stroke="url(#tm-edge)" strokeWidth="3" />
      <rect x="102" y="10" width="92" height="74" rx="8" fill="url(#tm-scr)" stroke="url(#tm-edge)" strokeWidth="3" />
      {bars.map((h, i) => (
        <rect key={i} className="tm-bar" style={{ animationDelay: `${i * 0.13}s` }} x={14 + i * 10} y={78 - h * 0.8} width="7" height={h * 0.8} rx="2" fill={i % 2 ? "#22e3a1" : "#ff4d8d"} />
      ))}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <g key={i}>
          <rect x="110" y={18 + i * 10} width={20 + ((i * 17) % 30)} height="6" rx="2" fill="#22e3a1" opacity="0.8" className="tm-row" style={{ animationDelay: `${i * 0.2}s` }} />
          <rect x={186 - (20 + ((i * 23) % 30))} y={18 + i * 10} width={20 + ((i * 23) % 30)} height="6" rx="2" fill="#ff4d8d" opacity="0.8" className="tm-row" style={{ animationDelay: `${i * 0.2 + 0.1}s` }} />
        </g>
      ))}
      <path d="M44 84 L40 104 H64 L60 84" fill="#22d3ee" opacity="0.5" />
      <path d="M140 84 L136 104 H160 L156 84" fill="#7c5cff" opacity="0.5" />
      <rect x="20" y="108" width="160" height="14" rx="5" fill="#141a33" stroke="url(#tm-edge)" strokeWidth="2" />
      {Array.from({ length: 14 }, (_, i) => (
        <rect key={i} x={26 + i * 11} y="111" width="8" height="8" rx="2" fill={i === 4 || i === 9 ? "#22d3ee" : "#2a3460"} className={i === 4 || i === 9 ? "tm-key" : ""} />
      ))}
      <text x="100" y="146" textAnchor="middle" fill="#22d3ee" fontSize="13" fontFamily="JetBrains Mono, monospace" className="tm-quote">
        72.00 / 72.50
      </text>
    </svg>
  );
}

export function Radar({ size = 160, live = true }) {
  return (
    <svg viewBox="0 0 200 160" width={size} height={size * 0.8} className={live ? "art live" : "art"} aria-label="analyst model radar">
      <defs>
        <radialGradient id="rd-bg" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#c084fc" stopOpacity="0.35" />
          <stop offset="1" stopColor="#c084fc" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rd-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f472b6" stopOpacity="0" />
          <stop offset="1" stopColor="#f472b6" stopOpacity="0.7" />
        </linearGradient>
      </defs>
      <circle cx="100" cy="80" r="72" fill="url(#rd-bg)" />
      {[24, 46, 68].map((r) => (
        <circle key={r} cx="100" cy="80" r={r} fill="none" stroke="#c084fc" strokeOpacity="0.45" strokeWidth="1.5" />
      ))}
      <line x1="28" y1="80" x2="172" y2="80" stroke="#c084fc" strokeOpacity="0.3" />
      <line x1="100" y1="8" x2="100" y2="152" stroke="#c084fc" strokeOpacity="0.3" />
      <g className="rd-sweep" style={{ transformOrigin: "100px 80px" }}>
        <path d="M100 80 L168 62 A70 70 0 0 1 170 80 Z" fill="url(#rd-sweep)" />
      </g>
      <polyline points="34,112 56,98 72,104 92,76 110,84 128,54 150,62 166,32" fill="none" stroke="#f472b6" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" className="rd-line" />
      <circle cx="166" cy="32" r="6" fill="#fff" className="rd-blip" />
      <circle cx="128" cy="54" r="4" fill="#f472b6" className="rd-blip" style={{ animationDelay: "0.4s" }} />
      <text x="100" y="152" textAnchor="middle" fill="#f0abfc" fontSize="12" fontFamily="JetBrains Mono, monospace">
        P(up) = 0.65
      </text>
    </svg>
  );
}

export const ROLE_ART = { producer: Pumpjack, mm: Terminal, analyst: Radar };

export function RoleArt({ role, size, live }) {
  const A = ROLE_ART[role];
  return A ? <A size={size} live={live} /> : null;
}

export function Logo({ size = 44 }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-label="NDTC crude" className="logo-mark">
      <defs>
        <linearGradient id="lg-drop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd36a" />
          <stop offset="0.5" stopColor="#ff6a00" />
          <stop offset="1" stopColor="#ff2e88" />
        </linearGradient>
      </defs>
      <path d="M32 4 C32 4 10 30 10 42 a22 22 0 0 0 44 0 C54 30 32 4 32 4z" fill="url(#lg-drop)" />
      <path d="M32 4 C32 4 10 30 10 42 a22 22 0 0 0 44 0 C54 30 32 4 32 4z" fill="none" stroke="#fff" strokeOpacity="0.4" strokeWidth="1.5" />
      <g stroke="#14060a" strokeWidth="2.5" strokeLinecap="round">
        <line x1="22" y1="34" x2="22" y2="52" />
        <line x1="32" y1="28" x2="32" y2="48" />
        <line x1="42" y1="38" x2="42" y2="56" />
      </g>
      <rect x="19.5" y="38" width="5" height="9" rx="1" fill="#14060a" />
      <rect x="29.5" y="32" width="5" height="10" rx="1" fill="#14060a" />
      <rect x="39.5" y="42" width="5" height="9" rx="1" fill="#14060a" />
      <ellipse cx="24" cy="24" rx="4" ry="7" fill="#fff" opacity="0.35" transform="rotate(25 24 24)" />
    </svg>
  );
}

export function Barrel({ size = 18 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <rect x="4" y="2" width="16" height="20" rx="4" fill="#ffb020" />
      <rect x="4" y="7" width="16" height="2" fill="#7a3c00" />
      <rect x="4" y="15" width="16" height="2" fill="#7a3c00" />
    </svg>
  );
}

/**
 * The tutorial pilot: an original cartoon leprechaun (green top hat, ginger
 * beard, waving) riding on top of a little oil-gold prop plane with a
 * shamrock on the tail. The propeller spins and the plane bobs (CSS).
 */
export function LeprechaunPlane({ size = 220, facing = 1 }) {
  return (
    <svg viewBox="0 0 260 170" width={size} height={(size * 170) / 260} className="lep-plane" aria-label="a leprechaun riding a plane" style={{ transform: facing < 0 ? "scaleX(-1)" : undefined }}>
      <defs>
        <linearGradient id="lp-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="0.55" stopColor="#ffb020" />
          <stop offset="1" stopColor="#d96a00" />
        </linearGradient>
        <linearGradient id="lp-wing" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#1f9d55" />
          <stop offset="1" stopColor="#2fd27a" />
        </linearGradient>
        <linearGradient id="lp-hat" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2fd27a" />
          <stop offset="1" stopColor="#127a3e" />
        </linearGradient>
      </defs>
      {/* banner trail */}
      <path d="M8 104 Q-2 98 -10 104" stroke="#fff" strokeOpacity="0.4" strokeWidth="2" fill="none" className="lp-trail" />
      {/* tail */}
      <path d="M30 98 L14 62 L40 66 L58 96 Z" fill="url(#lp-wing)" stroke="#0d5c2e" strokeWidth="2" />
      <g transform="translate(29 76) scale(0.7)">
        <circle cx="-5" cy="0" r="5" fill="#fff" />
        <circle cx="5" cy="0" r="5" fill="#fff" />
        <circle cx="0" cy="-8" r="5" fill="#fff" />
        <path d="M0 0 L2 9" stroke="#fff" strokeWidth="2" />
      </g>
      {/* fuselage */}
      <path d="M40 92 Q60 76 150 78 Q196 80 214 96 Q206 118 150 120 Q70 122 40 108 Z" fill="url(#lp-body)" stroke="#8a4300" strokeWidth="2.5" />
      <path d="M70 98 H190" stroke="#8a4300" strokeOpacity="0.35" strokeWidth="2" />
      {[100, 122, 144].map((x) => (
        <circle key={x} cx={x} cy="96" r="6" fill="#7dd3fc" stroke="#8a4300" strokeWidth="2" />
      ))}
      {/* lower wing */}
      <path d="M96 108 L170 108 L156 132 L86 128 Z" fill="url(#lp-wing)" stroke="#0d5c2e" strokeWidth="2" />
      {/* nose + propeller */}
      <circle cx="216" cy="98" r="8" fill="#ff6a00" stroke="#8a4300" strokeWidth="2" />
      <g className="lp-prop" style={{ transformOrigin: "222px 98px" }}>
        <ellipse cx="222" cy="98" rx="4" ry="26" fill="#fff" fillOpacity="0.55" />
      </g>
      {/* wheels */}
      <path d="M120 120 L114 140 M150 120 L156 140" stroke="#3b2a1a" strokeWidth="3" />
      <circle cx="114" cy="142" r="7" fill="#222" stroke="#666" strokeWidth="2" />
      <circle cx="156" cy="142" r="7" fill="#222" stroke="#666" strokeWidth="2" />

      {/* the leprechaun, sitting on top */}
      <g className="lp-rider">
        {/* legs over the side */}
        <path d="M118 80 L112 92 M132 80 L138 92" stroke="#127a3e" strokeWidth="7" strokeLinecap="round" />
        <ellipse cx="110" cy="94" rx="6" ry="3.5" fill="#3b2a1a" />
        <ellipse cx="141" cy="94" rx="6" ry="3.5" fill="#3b2a1a" />
        {/* body: green coat, gold buttons */}
        <path d="M110 80 Q112 52 125 50 Q140 52 142 80 Z" fill="url(#lp-hat)" stroke="#0d5c2e" strokeWidth="2" />
        <circle cx="126" cy="62" r="2" fill="#ffd36a" />
        <circle cx="126" cy="71" r="2" fill="#ffd36a" />
        <rect x="111" y="74" width="30" height="5" rx="2" fill="#3b2a1a" />
        <rect x="122" y="73" width="8" height="7" rx="1.5" fill="none" stroke="#ffd36a" strokeWidth="2" />
        {/* waving arm */}
        <g className="lp-wave" style={{ transformOrigin: "140px 58px" }}>
          <path d="M140 58 L156 42" stroke="#127a3e" strokeWidth="6" strokeLinecap="round" />
          <circle cx="158" cy="39" r="5" fill="#ffd9b3" stroke="#c98a5a" strokeWidth="1.5" />
        </g>
        <path d="M112 60 L102 70" stroke="#127a3e" strokeWidth="6" strokeLinecap="round" />
        <circle cx="100" cy="72" r="4.5" fill="#ffd9b3" stroke="#c98a5a" strokeWidth="1.5" />
        {/* head */}
        <circle cx="126" cy="38" r="12" fill="#ffd9b3" stroke="#c98a5a" strokeWidth="1.5" />
        <circle cx="121" cy="36" r="1.8" fill="#1a1a1a" />
        <circle cx="131" cy="36" r="1.8" fill="#1a1a1a" />
        <circle cx="118" cy="41" r="2.6" fill="#ff8a8a" opacity="0.6" />
        <circle cx="134" cy="41" r="2.6" fill="#ff8a8a" opacity="0.6" />
        {/* ginger beard */}
        <path d="M114 40 Q116 58 126 60 Q136 58 138 40 Q132 47 126 47 Q120 47 114 40 Z" fill="#ff7a1a" stroke="#c4500a" strokeWidth="1.5" />
        <path d="M121 46 Q126 49 131 46" stroke="#7a2a00" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        {/* top hat with buckle */}
        <rect x="110" y="24" width="32" height="5" rx="2" fill="#0d5c2e" />
        <path d="M115 25 L117 6 L135 6 L137 25 Z" fill="url(#lp-hat)" stroke="#0d5c2e" strokeWidth="2" />
        <rect x="116" y="18" width="20" height="5" fill="#1a1a1a" />
        <rect x="122" y="17" width="8" height="7" rx="1" fill="none" stroke="#ffd36a" strokeWidth="2" />
        {/* shamrock on the hat */}
        <g transform="translate(133 10) scale(0.35)" fill="#ffd36a">
          <circle cx="-5" cy="0" r="5" />
          <circle cx="5" cy="0" r="5" />
          <circle cx="0" cy="-8" r="5" />
        </g>
      </g>
    </svg>
  );
}
