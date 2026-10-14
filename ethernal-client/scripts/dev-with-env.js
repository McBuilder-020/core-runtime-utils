#!/usr/bin/env node

/**
 * Script de desarrollo que carga las variables de entorno antes de ejecutar Tauri
 */

import { spawn } from 'child_process';
import { existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

console.log('Configurando variables de entorno para desarrollo...');

// Cargar variables de entorno usando dotenv
const envPath = join(__dirname, '..', '.env');
if (existsSync(envPath)) {
  dotenv.config({ path: envPath });
  console.log('Variables de entorno cargadas con dotenv');
  
  // Verificar que las variables críticas estén configuradas
  if (process.env.MSA_CLIENT_ID && process.env.MSA_CLIENT_ID !== 'tu-client-id-de-microsoft') {
    console.log(`MSA_CLIENT_ID: Configurado (${process.env.MSA_CLIENT_ID.substring(0, 8)}...)`);
  } else {
    console.log('MSA_CLIENT_ID: No configurado o valor por defecto');
    console.log('Ejecuta: npm run setup');
  }
  
  console.log(`   MSA_TENANT: ${process.env.MSA_TENANT || 'consumers'}`);
  console.log(`   VITE_SERVER_URL: ${process.env.VITE_SERVER_URL || 'https://api.ethernalstudios.com'}`);
} else {
  console.log('No se encontró archivo .env');
  console.log('Ejecuta: npm run setup');
}

console.log('\n Iniciando Tauri en modo desarrollo...');

// Ejecutar Tauri en modo desarrollo
const tauriDev = spawn('npm', ['run', 'tauri', 'dev'], {
  stdio: 'inherit',
  env: { ...process.env },
  shell: true
});

tauriDev.on('close', (code) => {
  if (code === 0) {
    console.log('\n Desarrollo terminado exitosamente!');
  } else {
    console.log(`\n Desarrollo terminó con código ${code}`);
    process.exit(code);
  }
});

tauriDev.on('error', (error) => {
  console.error('Error ejecutando desarrollo:', error);
  process.exit(1);
});
