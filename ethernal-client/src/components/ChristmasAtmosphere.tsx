import { isLowEffects } from '../utils/renderProfile';

export default function ChristmasAtmosphere() {
  return (
    <div className="christmas-atmosphere" aria-hidden="true">
      {!isLowEffects() && Array.from({ length: 28 }, (_, i) => (
        <span
          key={i}
          className="christmas-snowflake"
          style={{
            left: `${(i * 37) % 100}%`,
            width: `${2 + i % 4}px`,
            height: `${2 + i % 4}px`,
            animationDuration: `${12 + i % 11}s`,
            animationDelay: `${-i * 1.7}s`,
          }}
        />
      ))}
    </div>
  );
}
