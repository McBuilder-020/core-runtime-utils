type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

const bulbs = [
  { x: 9, y: 91 }, { x: 17, y: 68 }, { x: 30, y: 47 },
  { x: 49, y: 33 }, { x: 73, y: 22 }, { x: 94, y: 9 },
];

/** Adornos en las mismas esquinas que las telarañas de Halloween. */
export default function ChristmasLights({ corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] }: { corners?: Corner[] }) {
  return (
    <div className="christmas-panel-lights" aria-hidden="true">
      {corners.map(corner => (
        <svg key={corner} className={`christmas-corner christmas-corner-${corner}`} viewBox="0 0 120 120" fill="none">
          <path d="M0 110 C18 92 10 64 30 47 S89 28 110 0" stroke="#0a0a0a" strokeWidth="3" />
          <path d="M0 110 C18 92 10 64 30 47 S89 28 110 0" stroke="#0a0a0a" strokeWidth="1" />
          {bulbs.map(({ x, y }, i) => (
            <g key={i} transform={`translate(${x} ${y}) rotate(-35)`}>
              <path d="M0 0 V6" stroke="#0a0a0a" strokeWidth="2" />
              <rect x="-3" y="4" width="6" height="4" rx="1" fill="#0a0a0a" />
              <ellipse className={`christmas-bulb christmas-bulb-${i % 2}`} cx="0" cy="12" rx="4" ry="6" style={{ animationDelay: `${i * -.6}s` }} />
              <ellipse cx="-1" cy="10" rx="1" ry="2" fill="white" opacity=".65" />
            </g>
          ))}
        </svg>
      ))}
    </div>
  );
}
