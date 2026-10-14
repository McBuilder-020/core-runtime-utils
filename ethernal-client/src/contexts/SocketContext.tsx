
import React, { createContext, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';

interface SocketContextType {
    socket: Socket | null;
    isConnected: boolean;
}

const SocketContext = createContext<SocketContextType | undefined>(undefined);

export const SocketProvider = ({ children }: { children: React.ReactNode }) => {
    const [socket, setSocket] = useState<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);

    useEffect(() => {
        const getBaseUrl = () => {
            const envUrl = (import.meta as any).env?.VITE_SERVER_URL;
            if (envUrl) return envUrl;
            if ((import.meta as any).env?.DEV) return "http://127.0.0.1:25470";
            return "https://api.ethernalstudios.com";
        };

        const serverUrl = getBaseUrl();
        console.log('🔌 [SocketContext] Intentando conectar a:', serverUrl);

        const socketInstance = io(serverUrl, {
            transports: ['polling', 'websocket'],
            withCredentials: true,
            autoConnect: true,
            reconnection: true,
            reconnectionAttempts: 10,
            reconnectionDelay: 2000,
        });

        socketInstance.on('connect', () => {
            console.log('✅ [socket] Conexión establecida:', socketInstance.id);
            setIsConnected(true);
        });

        socketInstance.on('connect_error', (err) => {
            console.warn('❌ [socket] Error de conexión:', err.message);
            // Si falla websocket por 404, Socket.io debería intentar polling automáticamente
        });

        setSocket(socketInstance);

        return () => {
            socketInstance.disconnect();
        };
    }, []);

    return (
        <SocketContext.Provider value={{ socket, isConnected }}>
            {children}
        </SocketContext.Provider>
    );
};

export const useSocket = () => {
    const context = useContext(SocketContext);
    if (context === undefined) {
        throw new Error('useSocket must be used within a SocketProvider');
    }
    return context;
};
