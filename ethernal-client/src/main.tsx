import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import App from "./App";
import { LanguageProvider } from "./contexts/LanguageContext";
import { NotificationProvider } from "./contexts/NotificationContext";
import { SocketProvider } from "./contexts/SocketContext";
import { initRenderProfile } from "./utils/renderProfile";
import { initTheme } from "./utils/theme";
import { initHalloween } from "./utils/halloween";
import { initChristmas } from "./utils/christmas";

// Síncrono y lo primero de todo: la clase del tema tiene que estar en <html>
// antes de que se pinte nada, o se ve un fogonazo de cristal al arrancar en
// modo sólido. No toca red ni backend, así que no hay motivo para esperarlo.
initTheme();
initChristmas();
initHalloween();

const isDevelopment = import.meta.env.DEV === true && import.meta.env.MODE === 'development';

const checkDevToolsEnabled = () => {
  const saved = localStorage.getItem('ethernal.enableDevTools');
  return saved ? JSON.parse(saved) : false;
};

let f12Handler: ((e: KeyboardEvent) => Promise<void>) | null = null;

const setupF12Handler = () => {
  if (f12Handler) {
    document.removeEventListener('keydown', f12Handler as any);
    f12Handler = null;
  }

  const shouldEnable = checkDevToolsEnabled();

  if (shouldEnable) {
    f12Handler = async (e: KeyboardEvent) => {
      if (e.key === 'F12') {
        if (!checkDevToolsEnabled()) {
          return;
        }
        e.preventDefault();
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('toggle_devtools');
        } catch (error) {
          console.error('Error toggling devtools:', error);
        }
      }
    };
    document.addEventListener('keydown', f12Handler);
  }
};

setupF12Handler();

const originalSetItem = localStorage.setItem;
localStorage.setItem = function (key: string, value: string) {
  originalSetItem.apply(this, [key, value]);
  if (key === 'ethernal.enableDevTools') {
    setupF12Handler();
  }
};

window.addEventListener('storage', (e) => {
  if (e.key === 'ethernal.enableDevTools') {
    setupF12Handler();
  }
});

if (!isDevelopment) {
  const preventContextMenu = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    return false;
  };

  document.addEventListener('contextmenu', preventContextMenu, { capture: true });
  document.addEventListener('contextmenu', preventContextMenu);
  window.addEventListener('contextmenu', preventContextMenu, { capture: true });
  window.addEventListener('contextmenu', preventContextMenu);

  document.addEventListener('DOMContentLoaded', () => {
    document.body.addEventListener('contextmenu', preventContextMenu, { capture: true });
    document.body.addEventListener('contextmenu', preventContextMenu);
  });

  if (document.body) {
    document.body.addEventListener('contextmenu', preventContextMenu, { capture: true });
    document.body.addEventListener('contextmenu', preventContextMenu);
  }
}

// Antes del primer render: saber si el WebView compone por CPU (Linux sin GPU
// acelerada). Los componentes tienen que nacer sabiéndolo, porque si no montan
// los vídeos de banner con autoplay y el equipo se funde antes de que dé tiempo
// a apagarlos. initRenderProfile nunca lanza y tiene tope de 1,5 s.
initRenderProfile().finally(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <LanguageProvider>
        <NotificationProvider>
          <SocketProvider>
            <App />
          </SocketProvider>
        </NotificationProvider>
      </LanguageProvider>
    </React.StrictMode>,
  );

  // Prueba de vida del render: avisa al backend de que la UI ha arrancado.
  //
  // De esto depende que el launcher siga usando la GPU en Linux: si esta llamada
  // no llega, el backend entiende que ese arranque se quedó en pantalla negra
  // (bug del handshake EGL de webkit2gtk) y baja a compositing por CPU en los
  // siguientes. Dos rAF para que sea DESPUÉS de pintar, no solo después de montar
  // el árbol de React.
  //
  // Que llegue NO prueba que se vea: en WebKitGTK el rAF corre aunque la ventana
  // esté en negro. Por eso después verifyPaint() lee los píxeles de la ventana.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      import('@tauri-apps/api/core')
        .then(async ({ invoke }) => {
          const paintMs = performance.now(); // primer fotograma visible desde que arrancó el WebView
          await invoke('ui_ready');
          const { verifyPaint } = await import('./utils/paintProbe');
          if (await verifyPaint() === 'blank') return; // no se ve nada: no informar de que pintó
          // Informe gráfico (panel «Gráficos» del admin): unos segundos después, para no competir con el arranque.
          setTimeout(() => {
            import('./utils/graphicsReport')
              .then(({ collectGraphicsInfo }) => invoke('report_graphics', { info: collectGraphicsInfo(paintMs) }))
              .catch(() => { /* informe best-effort */ });
          }, 3000);
        })
        .catch(() => { /* backend viejo sin el comando: se ignora */ });
    });
  });
});
