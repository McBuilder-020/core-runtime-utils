import React from 'react';
import JavaConfig from './JavaConfig';
import MemorySlider from './MemorySlider';

const ConfigExample: React.FC = () => {
  const handleJavaAutoDetectionChange = (enabled: boolean) => {
    return enabled;
  };

  const handleMemoryAutoCalculationChange = (enabled: boolean) => {
    return enabled;
  };

  const handleMinMemoryChange = (value: string) => {
    return value;
  };

  const handleMaxMemoryChange = (value: string) => {
    return value;
  };

  return (
    <div className="space-y-8 p-6">
      {/* Sección de Java */}
      <div>
        <h2 className="text-white text-2xl font-bold mb-4">Configuración de Java</h2>
        <JavaConfig
          onAutoDetectionChange={handleJavaAutoDetectionChange}
        />
      </div>

      {/* Sección de Memoria */}
      <div>
        <h2 className="text-white text-2xl font-bold mb-4">Configuración de Memoria</h2>
        <MemorySlider
          minMemory="2G"
          maxMemory="8G"
          availableRAM={16384}
          onMinChange={handleMinMemoryChange}
          onMaxChange={handleMaxMemoryChange}
          onAutoCalculationChange={handleMemoryAutoCalculationChange}
        />
      </div>
    </div>
  );
};

export default ConfigExample;
