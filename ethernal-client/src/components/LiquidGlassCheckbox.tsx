import React, { useState, useRef } from 'react';

interface LiquidGlassCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

const LiquidGlassCheckbox: React.FC<LiquidGlassCheckboxProps> = ({
  checked,
  onChange,
  label,
  disabled = false,
  className = ''
}) => {
  const [isAnimating, setIsAnimating] = useState(false);
  const [ripplePosition, setRipplePosition] = useState({ x: 0, y: 0 });
  const checkboxRef = useRef<HTMLDivElement>(null);
  const rippleRef = useRef<HTMLDivElement>(null);

  const handleClick = (event: React.MouseEvent) => {
    if (disabled) return;

    const rect = checkboxRef.current?.getBoundingClientRect();
    if (rect) {
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      setRipplePosition({ x, y });
    }

    setIsAnimating(true);
    onChange(!checked);

    // Reset animation state after animation completes
    setTimeout(() => setIsAnimating(false), 600);
  };

  return (
    <div className={`liquid-glass-checkbox-container ${className}`}>
      <div
        ref={checkboxRef}
        className={`
          liquid-glass-checkbox
          ${checked ? 'liquid-glass-checkbox-checked' : ''}
          ${isAnimating ? 'liquid-glass-checkbox-animating' : ''}
          ${disabled ? 'liquid-glass-checkbox-disabled' : ''}
        `}
        onClick={handleClick}
      >
        {/* Ripple effect */}
        <div
          ref={rippleRef}
          className="liquid-glass-checkbox-ripple"
          style={{
            left: ripplePosition.x,
            top: ripplePosition.y,
          }}
        />

        {/* Checkbox background with liquid glass effect */}
        <div className="liquid-glass-checkbox-bg">
          <div className="liquid-glass-checkbox-bg-inner" />
        </div>

        {/* Checkmark */}
        <div className="liquid-glass-checkbox-checkmark">
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M10 3L4.5 8.5L2 6"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="liquid-glass-checkbox-checkmark-path"
            />
          </svg>
        </div>

        {/* Liquid glass overlay */}
        <div className="liquid-glass-checkbox-overlay" />
      </div>

      <label 
        className="liquid-glass-checkbox-label"
        onClick={handleClick}
      >
        {label}
      </label>
    </div>
  );
};

export default LiquidGlassCheckbox;
