import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { Language } from '../i18n';
import usaFlag from '../assets/usa.png';
import espanaFlag from '../assets/espana.png';

interface LanguageDropdownProps {
  value: Language;
  onChange: (language: Language) => void;
  disabled?: boolean;
  className?: string;
}

const LanguageDropdown: React.FC<LanguageDropdownProps> = ({
  value,
  onChange,
  disabled = false,
  className = ''
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const FlagIcon = ({ code }: { code: Language }) => {
    const flagSVGs: Record<Language, React.ReactNode> = {
      es: (
        <img src={espanaFlag} alt="España Flag" className="w-5 h-auto rounded-[2px] shadow-sm" />
      ),
      en: (
        <img src={usaFlag} alt="USA Flag" className="w-5 h-auto rounded-[2px] shadow-sm" />
      )
    };
    return flagSVGs[code];
  };

  const languages = [
    {
      code: 'es' as Language,
      name: 'Español',
      displayName: 'Español'
    },
    {
      code: 'en' as Language,
      name: 'English',
      displayName: 'English'
    }
  ];

  const selectedLanguage = languages.find(lang => lang.code === value) || languages[0];

  const handleToggle = () => {
    if (disabled) return;
    setIsOpen(!isOpen);
  };

  const handleSelect = (language: Language) => {
    onChange(language);
    setIsOpen(false);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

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
    <div ref={dropdownRef} className={`relative w-full z-50 ${className}`}>
      {/* Dropdown Button */}
      <button
        type="button"
        onClick={handleToggle}
        disabled={disabled}
        className={`w-full h-11 px-3.5 flex items-center justify-between rounded-lg backdrop-blur-md saturate-150 transition-all duration-150 outline-none text-left cursor-pointer ${
          isOpen
            ? 'bg-white/[0.16] shadow-md'
            : 'bg-white/[0.07] hover:bg-white/[0.12]'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
      >
        <div className="flex items-center gap-3">
          <FlagIcon code={selectedLanguage.code} />
          <span className="text-white text-xs font-medium">
            {selectedLanguage.displayName}
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#8b91a0] transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-white' : ''
          }`}
        />
      </button>

      {/* Dropdown Menu — cristal CON CUERPO: al 93% el desenfoque sigue viéndose
          en los bordes pero el texto de debajo ya no se traspasa. A 85% las
          listas largas se leían mal. Mismos valores que el resto de
          desplegables del launcher. */}
      {isOpen && (
        <div className="absolute top-full left-0 right-0 mt-1.5 z-50 bg-[#141417]/[0.93] backdrop-blur-2xl saturate-150 rounded-lg shadow-2xl shadow-black/60 overflow-hidden py-1">
          {languages.map((language) => {
            const isSelected = value === language.code;
            return (
              <div
                key={language.code}
                onClick={() => handleSelect(language.code)}
                className={`flex items-center justify-between px-3.5 py-2.5 transition-colors cursor-pointer rounded-lg mx-1 my-0.5 ${
                  isSelected
                    ? 'bg-white/[0.14] text-white font-semibold'
                    : 'text-white/80 hover:text-white hover:bg-white/[0.08]'
                }`}
              >
                <div className="flex items-center gap-3">
                  <FlagIcon code={language.code} />
                  <span className="text-xs">{language.displayName}</span>
                </div>
                {isSelected && (
                  <Check className="w-3.5 h-3.5 text-white flex-shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default LanguageDropdown;
