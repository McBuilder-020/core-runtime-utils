import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  
  const host = process.env.TAURI_DEV_HOST;
  const serverUrl = env.VITE_SERVER_URL || process.env.VITE_SERVER_URL || 'https://api.ethernalstudios.com';

  console.log(`[vite.config] VITE_SERVER_URL configurado como: ${serverUrl}`);

  return {
    plugins: [
      react(),
      {
        name: 'fix-env-vars',
        enforce: 'pre' as const,
        buildStart() {
          console.log(`[fix-env-vars] Plugin iniciado, serverUrl: ${serverUrl}`);
        },
        transform(code: string, id: string) {
          if (id.includes('node_modules')) {
            return null;
          }
          
          if (!id.includes('src/') && !id.includes('.tsx') && !id.includes('.ts')) {
            return null;
          }
          
          if (!code.includes('import.meta.env.VITE_SERVER_URL')) {
            return null;
          }
          
          const serverUrlStr = JSON.stringify(serverUrl);
          let fixedCode = code;
          let changed = false;
          
          const patterns = [
            /import\.meta\.env\.VITE_SERVER_URL\s*\|\|\s*["'][^"']*["']/g,
            /import\.meta\.env\.VITE_SERVER_URL/g
          ];
          
          for (const pattern of patterns) {
            const newCode = fixedCode.replace(pattern, serverUrlStr);
            if (newCode !== fixedCode) {
              fixedCode = newCode;
              changed = true;
            }
          }
          
          if (changed) {
            const fileName = id.split('/').pop() || id;
            console.log(`[fix-env-vars] ✅ Reemplazado VITE_SERVER_URL en ${fileName} -> ${serverUrl}`);
            return {
              code: fixedCode,
              map: null,
            };
          }
          
          return null;
        },
      },
    ],

    define: {
      __MSA_CLIENT_ID__: JSON.stringify(env.MSA_CLIENT_ID || process.env.MSA_CLIENT_ID || ''),
      __MSA_TENANT__: JSON.stringify(env.MSA_TENANT || process.env.MSA_TENANT || 'consumers'),
      __VITE_SERVER_URL__: JSON.stringify(serverUrl),
    },

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        // 3. tell Vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
    },
  };
});