import { useState, useMemo } from 'react';
import { Language, translations, getStoredLanguage, saveLanguage } from '../i18n';

export const useLanguage = () => {
  const [language, setLanguage] = useState<Language>(() => getStoredLanguage());

  const changeLanguage = (newLanguage: Language) => {
    setLanguage(newLanguage);
    saveLanguage(newLanguage);
  };

  const t = useMemo(() => {
    return (key: string) => {
    const keys = key.split('.');
    let value: any = translations[language];
    
    for (const k of keys) {
      value = value?.[k];
    }
    
    return value || key;
  };
  }, [language]);

  return {
    language,
    changeLanguage,
    t,
    translations: translations[language],
  };
};
