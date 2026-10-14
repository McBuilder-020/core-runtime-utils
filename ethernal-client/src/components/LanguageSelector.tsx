import React, { useState } from 'react';
import { Check, ArrowRight } from 'lucide-react';
import { Language } from '../i18n';
import { useLanguage } from '../contexts/LanguageContext';
import logoEthernal from '../assets/logoethernal.png';
import usaFlag from '../assets/usa.png';
import espanaFlag from '../assets/espana.png';

interface LanguageSelectorProps {
  onLanguageSelected: (language: Language) => void;
}

const LanguageSelector: React.FC<LanguageSelectorProps> = ({ onLanguageSelected }) => {
  const { changeLanguage, saveLanguage } = useLanguage();
  const [selectedLanguage, setSelectedLanguage] = useState<Language | null>(null);
  const [rememberChoice, setRememberChoice] = useState(true);

  const FlagIcon = ({ code }: { code: Language }) => {
    const flagImages: Record<Language, React.ReactNode> = {
      es: (
        <img src={espanaFlag} alt="España Flag" className="w-5 h-auto rounded-[2px] shadow-sm" />
      ),
      en: (
        <img src={usaFlag} alt="USA Flag" className="w-5 h-auto rounded-[2px] shadow-sm" />
      )
    };
    return flagImages[code];
  };

  const languages = [
    {
      code: 'es' as Language,
      name: 'Español',
      description: 'Idioma español'
    },
    {
      code: 'en' as Language,
      name: 'English',
      description: 'English language'
    }
  ];

  const texts: Record<Language, {
    welcome: string;
    subtitle: string;
    selectLanguage: string;
    rememberChoice: string;
    continue: string;
    footer: string;
  }> = {
    es: {
      welcome: 'Bienvenido a Ethernal Client',
      subtitle: 'Selecciona tu idioma preferido para comenzar',
      selectLanguage: 'Seleccionar Idioma',
      rememberChoice: 'Recordar mi elección',
      continue: 'Continuar',
      footer: 'Puedes cambiar el idioma en cualquier momento desde la configuración'
    },
    en: {
      welcome: 'Welcome to Ethernal Client',
      subtitle: 'Select your preferred language to get started',
      selectLanguage: 'Select Language',
      rememberChoice: 'Remember my choice',
      continue: 'Continue',
      footer: 'You can change the language anytime from settings'
    }
  };

  const currentTexts = selectedLanguage ? texts[selectedLanguage] : texts.en;

  const handleContinue = () => {
    if (selectedLanguage) {
      changeLanguage(selectedLanguage);
      if (rememberChoice) {
        saveLanguage(selectedLanguage);
      }
      onLanguageSelected(selectedLanguage);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#0e0e10]">
      <div className="bg-[#131315] p-8 rounded-lg shadow-2xl w-full max-w-md space-y-6">
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <img
              src={logoEthernal}
              alt="Ethernal Client Logo"
              className="w-20 h-20 object-contain drop-shadow-md"
            />
          </div>

          <h1 className="text-xl font-bold text-white tracking-tight">
            {currentTexts.welcome}
          </h1>

          <p className="text-xs text-[#8b91a0]">
            {currentTexts.subtitle}
          </p>
        </div>

        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-white/80 uppercase tracking-wider mb-2">
            {currentTexts.selectLanguage}
          </h3>

          {languages.map((lang) => {
            const isSelected = selectedLanguage === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => setSelectedLanguage(lang.code)}
                className={`w-full p-3.5 rounded-lg border transition-all cursor-pointer text-left flex items-center justify-between ${
                  isSelected
                    ? 'border-[#3e90ff] bg-[#3e90ff]/15 shadow-sm shadow-[#3e90ff]/20'
                    : 'border-transparent bg-[#1a1a1d] hover:bg-[#222225]'
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex-shrink-0">
                    <FlagIcon code={lang.code} />
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-white">{lang.name}</div>
                    <div className="text-[11px] text-[#8b91a0]">{lang.description}</div>
                  </div>
                </div>

                {isSelected && (
                  <div className="w-5 h-5 bg-[#3e90ff] rounded-md flex items-center justify-center flex-shrink-0">
                    <Check className="w-3.5 h-3.5 text-white" />
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <input
            type="checkbox"
            id="remember-choice"
            checked={rememberChoice}
            onChange={(e) => setRememberChoice(e.target.checked)}
            className="w-4 h-4 rounded accent-[#3e90ff] bg-[#1a1a1d] cursor-pointer"
          />
          <label htmlFor="remember-choice" className="text-xs text-[#8b91a0] cursor-pointer select-none">
            {currentTexts.rememberChoice}
          </label>
        </div>

        <button
          type="button"
          onClick={handleContinue}
          disabled={!selectedLanguage}
          className="w-full py-3 px-4 rounded-lg bg-[#3e90ff] hover:bg-[#2b7cee] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-md active:scale-[0.98]"
        >
          <span>{currentTexts.continue}</span>
          <ArrowRight className="w-3.5 h-3.5 opacity-80" />
        </button>

        <div className="text-center text-white/40 text-[11px]">
          {currentTexts.footer}
        </div>
      </div>
    </div>
  );
};

export default LanguageSelector;
