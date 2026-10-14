#!/usr/bin/env node

/**
 * Script de configuración automática para Ethernal Launcher
 * Crea el archivo .env basado en el archivo env.example
 */

import fs from 'fs';
import path from 'path';
import { createInterface } from 'readline';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rl = createInterface({
  input: process.stdin,
  output: process.stdout
});

const question = (query) => new Promise((resolve) => rl.question(query, resolve));

async function setupEnvironment() {
  console.log('🔧 Configuración de Ethernal Launcher\n');
  
  const envPath = path.join(__dirname, '.env');
  const examplePath = path.join(__dirname, 'env.example');
  
  // Verificar si ya existe .env
  if (fs.existsSync(envPath)) {
    const overwrite = await question('⚠️  El archivo .env ya existe. ¿Sobrescribirlo? (y/N): ');
    if (overwrite.toLowerCase() !== 'y' && overwrite.toLowerCase() !== 'yes') {
      console.log('❌ Configuración cancelada.');
      rl.close();
      return;
    }
  }
  
  // Leer archivo de ejemplo
  if (!fs.existsSync(examplePath)) {
    console.log('❌ Error: No se encontró el archivo env.example');
    rl.close();
    return;
  }
  
  const exampleContent = fs.readFileSync(examplePath, 'utf8');
  
  // Configuración interactiva
  console.log('📝 Configuración interactiva:\n');
  
  // URL del servidor
  const serverUrl = await question('🌐 URL del servidor (por defecto: https://api.ethernalstudios.com): ');
  const finalServerUrl = serverUrl.trim() || 'https://api.ethernalstudios.com';
  
  // Credenciales de Microsoft
  console.log('\n🔐 Configuración de Microsoft Authentication:');
  console.log('   Necesitas un Client ID de Azure Portal para la autenticación de Minecraft');
  console.log('   Ve a: https://portal.azure.com > App registrations > New registration');
  console.log('   Plataforma: Mobile and desktop applications');
  console.log('   Redirect URI: http://localhost:1420/callback.html');
  console.log('   IMPORTANTE: Este URI debe coincidir exactamente en Azure Portal\n');
  
  const msaClientId = await question('🔑 MSA Client ID (OBLIGATORIO): ');
  if (!msaClientId.trim()) {
    console.log('❌ Error: MSA_CLIENT_ID es obligatorio para la autenticación');
    rl.close();
    return;
  }
  
  const msaTenant = await question('🏢 MSA Tenant (por defecto: consumers): ');
  const finalMsaTenant = msaTenant.trim() || 'consumers';
  
  // Puerto de desarrollo
  const devPort = await question('\n🔌 Puerto de desarrollo (por defecto: 1420): ');
  const finalDevPort = devPort.trim() || '1420';
  
  // Host de desarrollo
  const devHost = await question('🏠 Host de desarrollo (dejar vacío para local): ');
  const finalDevHost = devHost.trim();
  
  // Debug logs
  const debugLogs = await question('🐛 Habilitar logs de debug? (Y/n): ');
  const finalDebugLogs = debugLogs.toLowerCase() !== 'n' && debugLogs.toLowerCase() !== 'no';
  
  // Modo de desarrollo
  const devMode = await question('🛠️  Modo de desarrollo? (Y/n): ');
  const finalDevMode = devMode.toLowerCase() !== 'n' && devMode.toLowerCase() !== 'no';
  
  // Generar contenido del .env
  let envContent = exampleContent
    .replace(/VITE_SERVER_URL=.*/, `VITE_SERVER_URL=${finalServerUrl}`)
    .replace(/ETHERNAL_SERVER_URL=.*/, `ETHERNAL_SERVER_URL=${finalServerUrl}`)
    .replace(/MSA_CLIENT_ID=.*/, `MSA_CLIENT_ID=${msaClientId.trim()}`)
    .replace(/MSA_TENANT=.*/, `MSA_TENANT=${finalMsaTenant}`)
    .replace(/VITE_DEV_PORT=.*/, `VITE_DEV_PORT=${finalDevPort}`)
    .replace(/TAURI_DEV_HOST=.*/, `TAURI_DEV_HOST=${finalDevHost}`)
    .replace(/VITE_DEBUG_LOGS=.*/, `VITE_DEBUG_LOGS=${finalDebugLogs}`)
    .replace(/VITE_DEV_MODE=.*/, `VITE_DEV_MODE=${finalDevMode}`);
  
  // Configurar variables de entorno para el proceso actual
  process.env.MSA_CLIENT_ID = msaClientId.trim();
  process.env.MSA_TENANT = finalMsaTenant;
  process.env.VITE_SERVER_URL = finalServerUrl;
  
  // Escribir archivo .env
  try {
    fs.writeFileSync(envPath, envContent);
    console.log('\n✅ Archivo .env creado exitosamente!');
    console.log('\n📋 Configuración aplicada:');
    console.log(`   🌐 Servidor: ${finalServerUrl}`);
    console.log(`   🔑 MSA Client ID: ${msaClientId.trim().substring(0, 8)}...`);
    console.log(`   🏢 MSA Tenant: ${finalMsaTenant}`);
    console.log(`   🔌 Puerto: ${finalDevPort}`);
    console.log(`   🏠 Host: ${finalDevHost || 'local'}`);
    console.log(`   🐛 Debug: ${finalDebugLogs ? 'habilitado' : 'deshabilitado'}`);
    console.log(`   🛠️  Modo dev: ${finalDevMode ? 'habilitado' : 'deshabilitado'}`);
    console.log('\n🚀 Puedes iniciar el servidor de desarrollo con: npm run dev');
    console.log('\n📝 Notas importantes:');
    console.log('   • Asegúrate de que el servidor backend esté ejecutándose');
    console.log('   • El MSA Client ID debe estar configurado correctamente en Azure');
    console.log('   • Para producción, cambia las URLs a HTTPS');
  } catch (error) {
    console.log(`❌ Error creando archivo .env: ${error.message}`);
  }
  
  rl.close();
}

// Ejecutar configuración
setupEnvironment().catch(console.error);
