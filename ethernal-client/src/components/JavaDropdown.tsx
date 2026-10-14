import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, FolderOpen } from 'lucide-react';

interface JavaInstallation {
  name: string;
  path: string;
  version?: string;
}

interface JavaDropdownProps {
  value: string | null;
  onChange: (path: string | null) => void;
  installations: JavaInstallation[];
  disabled?: boolean;
  className?: string;
  placeholder?: string;
}

const JavaDropdown: React.FC<JavaDropdownProps> = ({
  value,
  onChange,
  installations,
  disabled = false,
  className = '',
  placeholder = 'Seleccionar Java...'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isAnimating, setIsAnimating] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const selectedInstallation = installations.find(inst => inst.path === value);

  const handleToggle = () => {
    if (disabled) return;
    
    setIsAnimating(true);
    setIsOpen(!isOpen);
    
    // Reset animation state after animation completes
    setTimeout(() => setIsAnimating(false), 300);
  };

  const handleSelect = (path: string | null) => {
    onChange(path);
    setIsOpen(false);
  };

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close dropdown on escape key
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, []);

  return (
    <div ref={dropdownRef} className={`relative ${className}`}>
      {/* Dropdown Button */}
      <button
        ref={buttonRef}
        onClick={handleToggle}
        disabled={disabled}
        className={`
          liquid-glass-dropdown-button
          ${isOpen ? 'liquid-glass-dropdown-button-open' : ''}
          ${isAnimating ? 'liquid-glass-dropdown-button-animating' : ''}
          ${disabled ? 'liquid-glass-dropdown-button-disabled' : ''}
        `}
      >
        <div className="liquid-glass-dropdown-button-content">
          <div className="flex items-center gap-3">
            <FolderOpen className="w-4 h-4 text-gray-400" />
            <span className="liquid-glass-dropdown-button-text">
              {selectedInstallation ? selectedInstallation.name : placeholder}
            </span>
          </div>
          <ChevronDown 
            className={`
              liquid-glass-dropdown-button-icon
              ${isOpen ? 'liquid-glass-dropdown-button-icon-rotated' : ''}
            `}
          />
        </div>
        
        {/* Ripple effect */}
        <div className="liquid-glass-dropdown-button-ripple" />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="liquid-glass-dropdown-menu">
          <div className="liquid-glass-dropdown-menu-content">
            {/* Option to clear selection */}
            <div
              className={`
                liquid-glass-dropdown-option
                ${!value ? 'liquid-glass-dropdown-option-selected' : ''}
              `}
              style={{ animationDelay: '0ms' }}
              onClick={() => handleSelect(null)}
            >
              <div className="liquid-glass-dropdown-option-content">
                <div className="w-4 h-4 flex items-center justify-center">
                  <div className="w-2 h-2 bg-gray-500 rounded-full"></div>
                </div>
                <span className="liquid-glass-dropdown-option-text">
                  {placeholder}
                </span>
                {!value && (
                  <Check className="liquid-glass-dropdown-option-check" />
                )}
              </div>
            </div>

            {/* Java installations */}
            {installations.map((installation, index) => (
              <div
                key={installation.path}
                className={`
                  liquid-glass-dropdown-option
                  ${value === installation.path ? 'liquid-glass-dropdown-option-selected' : ''}
                `}
                style={{
                  animationDelay: `${(index + 1) * 50}ms`
                }}
                onClick={() => handleSelect(installation.path)}
              >
                <div className="liquid-glass-dropdown-option-content">
                  <div className="flex items-center gap-3">
                    <div className="w-2 h-2 bg-[#4f9e79] rounded-full"></div>
                    <div className="flex flex-col">
                      <span className="liquid-glass-dropdown-option-text">
                        {installation.name}
                      </span>
                      <span className="text-xs text-gray-400 mt-1">
                        {installation.path}
                      </span>
                    </div>
                  </div>
                  {value === installation.path && (
                    <Check className="liquid-glass-dropdown-option-check" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default JavaDropdown;
