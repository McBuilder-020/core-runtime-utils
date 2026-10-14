import { useState, useCallback } from 'react';

export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  text?: string;
  timer?: ReturnType<typeof setTimeout>;
}

const AUTO_DISMISS_DELAY_MS = 5000;

export function useNotifications() {
  const [notifications, setNotifications] = useState<Notification[]>([]);

  const addNotification = useCallback((notification: Omit<Notification, 'id' | 'timer'>) => {
    const id = `${Date.now()}-${Math.random()}`;
    const newNotification: Notification = {
      ...notification,
      id,
    };

    setNotifications((prev) => [...prev, newNotification]);

    const timer = setTimeout(() => {
      removeNotification(id);
    }, AUTO_DISMISS_DELAY_MS);

    newNotification.timer = timer;

    return id;
  }, []);

  const removeNotification = useCallback((id: string) => {
    setNotifications((prev) => {
      const notification = prev.find((n) => n.id === id);
      if (notification?.timer) {
        clearTimeout(notification.timer);
      }
      return prev.filter((n) => n.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    setNotifications((prev) => {
      prev.forEach((n) => {
        if (n.timer) {
          clearTimeout(n.timer);
        }
      });
      return [];
    });
  }, []);

  return {
    notifications,
    addNotification,
    removeNotification,
    clearAll,
  };
}

