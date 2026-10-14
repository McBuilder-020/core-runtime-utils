import React from 'react';
import './Preloader.css';

interface PreloaderProps {
  isLoading: boolean;
  message?: string;
}

const Preloader: React.FC<PreloaderProps> = ({ isLoading, message: _message = 'Cargando Ethernal Launcher...' }) => {
  if (!isLoading) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Loader con círculos animados */}
      <div className="loader">
      </div>
    </div>
  );
};

export default Preloader;
