import React, { useState } from 'react';
import LiquidGlassCheckbox from './LiquidGlassCheckbox';
import JavaDropdown from './JavaDropdown';

interface JavaConfigProps {
  disabled?: boolean;
  onAutoDetectionChange?: (enabled: boolean) => void;
  onJavaPathChange?: (path: string | null) => void;
}

const JavaConfig: React.FC<JavaConfigProps> = ({
  disabled = false,
  onAutoDetectionChange,
  onJavaPathChange
}) => {
  const [autoDetection, setAutoDetection] = useState(true);
  const [selectedJavaPath, setSelectedJavaPath] = useState<string | null>(null);
  const [showDetectedInstallations, setShowDetectedInstallations] = useState(true);
  const [isExiting, setIsExiting] = useState(false);

  const handleAutoDetectionChange = (checked: boolean) => {
    if (!checked && autoDetection) {
      // Starting exit animation when unchecking
      setIsExiting(true);
      setTimeout(() => {
        setShowDetectedInstallations(false);
        setIsExiting(false);
      }, 300);
    } else if (checked && !autoDetection) {
      // Show immediately when checking
      setShowDetectedInstallations(true);
    }
    
    setAutoDetection(checked);
    onAutoDetectionChange?.(checked);
  };

  const handleJavaPathChange = (path: string | null) => {
    setSelectedJavaPath(path);
    onJavaPathChange?.(path);
  };

  // Mock Java installations data
  const javaInstallations = [
    {
      name: 'java',
      path: 'java',
      version: 'System Java'
    },
    {
      name: 'JDK 17',
      path: 'C:\\Program Files\\Java\\jdk-17\\bin\\java.exe',
      version: '17.0.2'
    }
  ];

  return (
    <div className="glass-card space-y-4">
      <h3 className="text-white font-medium text-lg">Configuración de Java</h3>
      
      <LiquidGlassCheckbox
        checked={autoDetection}
        onChange={handleAutoDetectionChange}
        label="Detección automática de Java"
        disabled={disabled}
      />
      
      {/* Ruta de Java - siempre visible */}
      <div className="space-y-2">
        <label className="block text-white text-sm font-medium">Ruta de Java</label>
        <JavaDropdown
          value={selectedJavaPath}
          onChange={handleJavaPathChange}
          installations={javaInstallations}
          disabled={disabled}
          placeholder="Seleccionar Java..."
        />
      </div>
      
      {/* Instalaciones detectadas - con animaciones de entrada y salida */}
      {showDetectedInstallations && (
        <div className={`space-y-3 ${
          isExiting 
            ? 'liquid-glass-option-exit' 
            : 'liquid-glass-option-enter'
        }`}>
          <div className="glass-panel p-4">
            <h4 className="text-white font-medium mb-2">Instalaciones de Java detectadas</h4>
            <div className="space-y-2 text-sm text-gray-300">
              {javaInstallations.map((installation, index) => (
                <div 
                  key={installation.path}
                  className={`flex items-center gap-2 ${
                    isExiting 
                      ? 'liquid-glass-option-exit-delayed' 
                      : 'liquid-glass-list-item-enter'
                  }`}
                  style={{
                    animationDelay: isExiting 
                      ? `${(javaInstallations.length - index - 1) * 50}ms`
                      : `${index * 100}ms`
                  }}
                >
                  <div className="w-2 h-2 bg-[#4f9e79] rounded-full"></div>
                  <span>{installation.name}</span>
                  <span className="text-gray-500">-</span>
                  <span className="text-xs text-gray-400">{installation.path}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default JavaConfig;
