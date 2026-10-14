import React, { useState, useEffect, useRef } from 'react';
import { useLanguage } from '../contexts/LanguageContext';

interface MemorySliderProps {
  minMemory: string;
  maxMemory: string;
  availableRAM: number;
  onMinChange: (value: string) => void;
  onMaxChange: (value: string) => void;
  disabled?: boolean;
  showAutoCalculation?: boolean;
  onAutoCalculationChange?: (enabled: boolean) => void;
}

const MemorySlider: React.FC<MemorySliderProps> = ({
  minMemory,
  maxMemory,
  availableRAM,
  onMinChange,
  onMaxChange,
  disabled = false,
  showAutoCalculation = true,
  onAutoCalculationChange: _onAutoCalculationChange
}) => {
  const { t } = useLanguage();
  // Convertir memoria a MB para cálculos
  const parseMemoryToMB = (memory: string): number => {
    const value = parseInt(memory.replace(/[GM]/g, ''));
    return memory.includes('G') ? value * 1024 : value;
  };

  const formatMemoryFromMB = (mb: number): string => {
    return mb >= 1024 ? `${Math.round(mb / 1024)}G` : `${mb}M`;
  };

  const [minMB, setMinMB] = useState(parseMemoryToMB(minMemory));
  const [maxMB, setMaxMB] = useState(parseMemoryToMB(maxMemory));
  const [isDragging, setIsDragging] = useState<'min' | 'max' | null>(null);
  const [isHovering, setIsHovering] = useState<'min' | 'max' | null>(null);
  const sliderRef = useRef<HTMLDivElement>(null);

  // Actualizar valores cuando cambien las props
  useEffect(() => {
    setMinMB(parseMemoryToMB(minMemory));
    setMaxMB(parseMemoryToMB(maxMemory));
  }, [minMemory, maxMemory, availableRAM]);

  // Límites del slider
  const minLimit = 512;
  const maxLimit = 8192;
  
  // Asegurar que el máximo de RAM disponible esté dentro del rango del slider
  // Si el maxMemory actual es mayor que la RAM disponible, usar la RAM disponible como límite
  const actualMaxLimit = Math.max(maxLimit, Math.min(parseMemoryToMB(maxMemory), maxLimit));

  const handleMinChange = (value: number) => {
    const newMin = Math.max(Math.min(value, maxMB - 256), minLimit); // Asegurar que min < max y >= minLimit
    setMinMB(newMin);
    onMinChange(formatMemoryFromMB(newMin));
  };

  const handleMaxChange = (value: number) => {
    const newMax = Math.min(Math.max(value, minMB + 256), maxLimit); // Asegurar que max > min y <= maxLimit
    setMaxMB(newMax);
    onMaxChange(formatMemoryFromMB(newMax));
  };


  // Función para manejar clics en el track del slider
  const handleTrackClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!sliderRef.current || disabled) return;
    
    const rect = sliderRef.current.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const trackWidth = rect.width;
    const clickPercentage = Math.max(0, Math.min(100, (clickX / trackWidth) * 100));
    
    // Convertir porcentaje a valor en MB usando el límite real
    const clickValue = minLimit + (clickPercentage / 100) * (actualMaxLimit - minLimit);
    
    // Determinar si el clic está más cerca del handle mínimo o máximo
    const distanceToMin = Math.abs(clickValue - minMB);
    const distanceToMax = Math.abs(clickValue - maxMB);
    
    if (distanceToMin < distanceToMax) {
      handleMinChange(Math.round(clickValue));
    } else {
      handleMaxChange(Math.round(clickValue));
    }
  };

  // Función para manejar el inicio del arrastre
  const handleMouseDown = (handle: 'min' | 'max') => (event: React.MouseEvent) => {
    event.preventDefault();
    setIsDragging(handle);
  };

  // Función para manejar el movimiento del mouse
  const handleMouseMove = (event: MouseEvent) => {
    if (!isDragging || !sliderRef.current) return;
    
    const rect = sliderRef.current.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const trackWidth = rect.width;
    const mousePercentage = Math.max(0, Math.min(100, (mouseX / trackWidth) * 100));
    
    const mouseValue = minLimit + (mousePercentage / 100) * (actualMaxLimit - minLimit);
    
    if (isDragging === 'min') {
      handleMinChange(Math.round(mouseValue));
    } else if (isDragging === 'max') {
      handleMaxChange(Math.round(mouseValue));
    }
  };

  // Función para manejar el fin del arrastre
  const handleMouseUp = () => {
    setIsDragging(null);
  };

  // Efectos para manejar eventos globales del mouse
  useEffect(() => {
    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
    } else {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  // Calcular porcentajes para el slider visual usando el límite real
  const minPercentage = ((minMB - minLimit) / (actualMaxLimit - minLimit)) * 100;
  const maxPercentage = ((maxMB - minLimit) / (actualMaxLimit - minLimit)) * 100;
  
  // Ajustar para que los handles se mantengan dentro del track
  // El track tiene 14px de margen en cada extremo para los handles de 28px
  // Asegurar que nunca lleguen exactamente a 0% o 100% para evitar que se salgan
  const adjustedMinPercentage = Math.max(0.1, Math.min(99.9, minPercentage));
  const adjustedMaxPercentage = Math.max(0.1, Math.min(99.9, maxPercentage));

  return (
    <div className="space-y-6">
      {/* Slider principal con efecto liquid glass */}
      <div className="relative">
        <div className="memory-slider-container">
          <div className="space-y-4">
            {/* Botón de calcular óptimo */}
            {showAutoCalculation && (
              <div className="w-full">
                <button 
                  className="memory-slider-button w-full py-3 px-6 text-white font-semibold rounded-xl"
                  onClick={async () => {
                    try {
                      const { invoke } = await import('@tauri-apps/api/core');
                      const [minMem, maxMem] = await invoke<[string, string]>('calculate_optimal_memory');
                      onMinChange(minMem);
                      onMaxChange(maxMem);
                    } catch (err) {
                      console.error('Error calculando memoria óptima:', err);
                    }
                  }}
                >
                  {t('settings.calculateOptimal')}
                </button>
              </div>
            )}
            {/* Etiquetas */}
            <div className="flex justify-between text-sm text-gray-300">
              <span>{t('settings.minimum')}: {formatMemoryFromMB(minMB)}</span>
              <span>{t('settings.maximum')}: {formatMemoryFromMB(maxMB)}</span>
            </div>

            {/* Slider container */}
            <div 
              ref={sliderRef}
              className="memory-slider-track"
              onClick={handleTrackClick}
            >
              {/* Track activo (entre min y max) */}
              <div 
                className={`memory-slider-active ${isDragging ? 'animate-glow' : ''}`}
                style={{
                  left: `${adjustedMinPercentage}%`,
                  width: `${adjustedMaxPercentage - adjustedMinPercentage}%`
                }}
              ></div>

              {/* Handle visual mínimo */}
              <div 
                className={`memory-slider-handle memory-slider-handle-min ${
                  isDragging === 'min' ? 'memory-slider-handle-dragging' : ''
                } ${isHovering === 'min' ? 'memory-slider-handle-hover' : ''}`}
                style={{ 
                  '--handle-position': `${adjustedMinPercentage}%`,
                  left: `${adjustedMinPercentage}%`
                } as React.CSSProperties}
                onMouseDown={handleMouseDown('min')}
                onMouseEnter={() => setIsHovering('min')}
                onMouseLeave={() => setIsHovering(null)}
              ></div>

              {/* Handle visual máximo */}
              <div 
                className={`memory-slider-handle memory-slider-handle-max ${
                  isDragging === 'max' ? 'memory-slider-handle-dragging' : ''
                } ${isHovering === 'max' ? 'memory-slider-handle-hover' : ''}`}
                style={{ 
                  '--handle-position': `${adjustedMaxPercentage}%`,
                  left: `${adjustedMaxPercentage}%`
                } as React.CSSProperties}
                onMouseDown={handleMouseDown('max')}
                onMouseEnter={() => setIsHovering('max')}
                onMouseLeave={() => setIsHovering(null)}
              ></div>
            </div>

            {/* Marcas de escala */}
            <div className="flex justify-between text-xs text-gray-400 mt-2">
              <span>{formatMemoryFromMB(minLimit)}</span>
              <span>{formatMemoryFromMB(Math.round(actualMaxLimit / 2))}</span>
              <span>{formatMemoryFromMB(actualMaxLimit)}</span>
            </div>
          </div>
        </div>

        {/* Efecto de partículas flotantes */}
        <div className="memory-slider-particles">
          <div className="memory-slider-particle"></div>
          <div className="memory-slider-particle"></div>
          <div className="memory-slider-particle"></div>
        </div>
      </div>

      {/* Controles manuales */}
      <div className="grid grid-cols-2 gap-4">
        <div className="memory-slider-info-card">
          <label className="block text-white text-sm font-medium mb-2">{t('settings.minMemory')}</label>
          <div className="flex items-center space-x-2">
            <input
              type="number"
              min={minLimit}
              max={maxLimit}
              value={minMB}
              onChange={(e) => handleMinChange(parseInt(e.target.value) || minLimit)}
              disabled={disabled}
              className="memory-slider-input flex-1 text-sm"
            />
            <span className="text-gray-300 text-sm">MB</span>
          </div>
        </div>

        <div className="memory-slider-info-card">
          <label className="block text-white text-sm font-medium mb-2">{t('settings.maxMemory')}</label>
          <div className="flex items-center space-x-2">
            <input
              type="number"
              min={minLimit}
              max={maxLimit}
              value={maxMB}
              onChange={(e) => handleMaxChange(parseInt(e.target.value) || maxLimit)}
              disabled={disabled}
              className="memory-slider-input flex-1 text-sm"
            />
            <span className="text-gray-300 text-sm">MB</span>
          </div>
        </div>
      </div>

      {/* Recomendaciones */}
      <div className="memory-slider-recommendations">
        <h4 className="text-[#8cc0a5] font-medium mb-2">{t('settings.recommendations')}</h4>
        <ul className="text-[#a3cdb8] text-sm space-y-1">
          <li>• {t('settings.recommendation1')}</li>
          <li>• {t('settings.recommendation2')}</li>
          <li>• {t('settings.recommendation3')}</li>
          <li>• {t('settings.recommendation4')}</li>
        </ul>
      </div>
    </div>
  );
};

export default MemorySlider;
