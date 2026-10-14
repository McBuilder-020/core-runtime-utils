import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Gamepad2, Wifi, WifiOff } from 'lucide-react';
import { useDiscordRPC } from '../hooks/useDiscordRPC';

interface DiscordRPCStatusProps {
  className?: string;
}

export default function DiscordRPCStatus({ className = '' }: DiscordRPCStatusProps) {
  const discordRPC = useDiscordRPC();
  const [showTooltip, setShowTooltip] = useState(false);
  
  // Debug logs

  const getStatusColor = () => {
    if (discordRPC.isConnecting) return 'text-[#bd9a55]';
    if (discordRPC.isConnected) return 'text-[#5fa07f]';
    if (discordRPC.error) return 'text-[#c47a7a]';
    return 'text-gray-400';
  };

  const getStatusText = () => {
    if (discordRPC.isConnecting) return 'Conectando a Discord...';
    if (discordRPC.isConnected) return 'Discord RPC conectado';
    if (discordRPC.error) {
      if (discordRPC.error.includes('Timeout')) {
        return 'Discord RPC no responde. ¿Está Discord abierto?';
      }
      return `Error: ${discordRPC.error}`;
    }
    return 'Discord RPC desconectado';
  };

  const getStatusIcon = () => {
    if (discordRPC.isConnecting) return <Wifi className="w-3 h-3 animate-pulse" />;
    if (discordRPC.isConnected) return <Wifi className="w-3 h-3" />;
    return <WifiOff className="w-3 h-3" />;
  };

  return (
    <div 
      className={`relative ${className}`}
      onMouseEnter={() => setShowTooltip(true)}
      onMouseLeave={() => setShowTooltip(false)}
    >
      <motion.div
        whileHover={{ scale: 1.05 }}
        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg bg-black/20 backdrop-blur-sm border border-white/10 ${getStatusColor()}`}
      >
        <Gamepad2 className="w-3 h-3" />
        {getStatusIcon()}
        <span className="text-xs font-medium">
          {discordRPC.isConnected ? 'Discord' : 'Sin Discord'}
        </span>
      </motion.div>

      {/* Tooltip */}
      <AnimatePresence>
        {showTooltip && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: 0.2 }}
            className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-3 py-2 bg-black/90 backdrop-blur-sm border border-white/20 rounded-lg text-white text-sm whitespace-nowrap z-50"
          >
            {getStatusText()}
            <div className="absolute top-full left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-black/90"></div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
