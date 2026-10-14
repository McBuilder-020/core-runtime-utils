import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { Language, translations, getStoredLanguage, saveLanguage } from '../i18n';

interface LanguageContextType {
  language: Language;
  changeLanguage: (newLanguage: Language) => void;
  saveLanguage: (newLanguage: Language) => void;
  t: (key: string) => string;
  translations: typeof translations[Language];
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

interface LanguageProviderProps {
  children: ReactNode;
}

export const LanguageProvider: React.FC<LanguageProviderProps> = ({ children }) => {
  const [language, setLanguage] = useState<Language>(() => getStoredLanguage());

  const changeLanguage = React.useCallback((newLanguage: Language) => {
    setLanguage(newLanguage);
  }, []);

  const t = React.useCallback((key: string) => {
    const keys = key.split('.');
    let value: any = translations[language];

    for (const k of keys) {
      value = value?.[k];
    }

    return value || key;
  }, [language]);

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if ((e.key === 'ethernal.language' || e.key === 'language') && e.newValue) {
        setLanguage(e.newValue as Language);
      }
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  const value: LanguageContextType = React.useMemo(() => ({
    language,
    changeLanguage,
    saveLanguage: (lang: Language) => saveLanguage(lang),
    t,
    translations: translations[language],
  }), [language, changeLanguage, t]);

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = (): LanguageContextType => {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
