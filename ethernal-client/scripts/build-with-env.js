#!/usr/bin/env node

/**
 * Script de build que carga las variables de entorno antes de compilar
 * Esto asegura que las credenciales estén disponibles durante el build
 */

import { spawn } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Función para cargar variables de entorno desde .env
function loadEnvFile() {
  const envPath = join(__dirname, '..', '.env');

  if (!existsSync(envPath)) {
    console.log('⚠️  No se encontró archivo .env. Ejecuta "npm run setup" primero.');
    return {};
  }

  const envContent = readFileSync(envPath, 'utf8');
  const env = {};

  envContent.split('\n').forEach(line => {
    const trimmedLine = line.trim();
    if (trimmedLine && !trimmedLine.startsWith('#')) {
      let [key, ...valueParts] = trimmedLine.split('=');
      if (key && valueParts.length > 0) {
        let val = valueParts.join('=').trim();
        // Remove surrounding quotes if present
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        env[key.trim()] = val;
      }
    }
  });

  return env;
}

// Cargar variables de entorno usando dotenv
const envPath = join(__dirname, '..', '.env');
if (existsSync(envPath)) {
  dotenv.config({ path: envPath });
  console.log('✅ Variables de entorno cargadas con dotenv');
} else {
  console.log('⚠️  No se encontró archivo .env');
}

const envVars = loadEnvFile();
Object.assign(process.env, envVars);

const buildEnv = {
  ...process.env,
  ...envVars,
  VITE_SERVER_URL: envVars.VITE_SERVER_URL || process.env.VITE_SERVER_URL || 'https://api.ethernalstudios.com',
  ETHERNAL_SERVER_URL: envVars.ETHERNAL_SERVER_URL || envVars.VITE_SERVER_URL || process.env.VITE_SERVER_URL || 'https://api.ethernalstudios.com',
  MSA_CLIENT_ID: envVars.MSA_CLIENT_ID || process.env.MSA_CLIENT_ID || '',
  MSA_TENANT: envVars.MSA_TENANT || process.env.MSA_TENANT || 'consumers'
};

console.log('🔧 Configurando variables de entorno para el build...');
console.log(`   MSA_CLIENT_ID: ${envVars.MSA_CLIENT_ID ? '✅ Configurado' : '❌ No configurado'}`);
console.log(`   MSA_TENANT: ${envVars.MSA_TENANT || 'consumers'}`);
console.log(`   VITE_SERVER_URL: ${buildEnv.VITE_SERVER_URL}`);
console.log(`   ETHERNAL_SERVER_URL: ${buildEnv.ETHERNAL_SERVER_URL}`);
console.log(`   TAURI_SIGNING_PRIVATE_KEY: ${buildEnv.TAURI_SIGNING_PRIVATE_KEY ? '✅ DETECTADA' : '❌ NO DETECTADA (Firmado fallará)'}`);

if (!envVars.MSA_CLIENT_ID || envVars.MSA_CLIENT_ID === 'tu-client-id-de-microsoft') {
  console.log('\n⚠️  ADVERTENCIA: MSA_CLIENT_ID no está configurado correctamente!');
  console.log('   El build puede fallar en tiempo de ejecución.');
  console.log('   Ejecuta "npm run setup" para configurar las variables de entorno.\n');
}

console.log('\n🚀 Iniciando builds multiplataforma de Tauri...');
console.log(`   Variables pasadas al proceso: ${Object.keys(buildEnv).filter(k => k.includes('SERVER_URL') || k.includes('MSA_') || k.includes('SIGNING')).join(', ')}`);

const targets = [];
if (process.platform === 'win32') {
  targets.push({ name: 'Windows (x86_64)', target: 'x86_64-pc-windows-msvc', bundle: 'nsis' });
} else if (process.platform === 'darwin') {
  targets.push({ name: 'macOS (Intel)', target: 'x86_64-apple-darwin', bundle: 'dmg' });
  targets.push({ name: 'macOS (Apple Silicon)', target: 'aarch64-apple-darwin', bundle: 'dmg' });
} else {
  // Linux or others
  targets.push({ name: 'Linux (Debian)', target: 'x86_64-unknown-linux-gnu', bundle: 'deb' });
}

let completedBuilds = 0;
let failedBuilds = 0;
const buildResults = [];

function runBuild(targetInfo) {
  return new Promise((resolve) => {
    console.log(`\n📦 Construyendo para ${targetInfo.name}...`);

    const tauriBuild = spawn('npm', ['run', 'tauri', 'build', '--', '--target', targetInfo.target], {
      stdio: 'inherit',
      env: buildEnv,
      shell: true,
      cwd: join(__dirname, '..')
    });

    tauriBuild.on('close', (code) => {
      if (code === 0) {
        console.log(`\n✅ Build para ${targetInfo.name} completado exitosamente!`);
        buildResults.push({ ...targetInfo, success: true });
        completedBuilds++;
        resolve(true);
      } else {
        console.log(`\n❌ Build para ${targetInfo.name} falló con código ${code}`);
        buildResults.push({ ...targetInfo, success: false, code });
        failedBuilds++;
        resolve(false);
      }
    });

    tauriBuild.on('error', (error) => {
      console.error(`❌ Error ejecutando build para ${targetInfo.name}:`, error);
      buildResults.push({ ...targetInfo, success: false, error: error.message });
      failedBuilds++;
      resolve(false);
    });
  });
}

async function runAllBuilds() {
  for (const targetInfo of targets) {
    await runBuild(targetInfo);
  }

  console.log('\n' + '='.repeat(60));
  console.log('📊 Resumen de builds:');
  console.log('='.repeat(60));

  buildResults.forEach(result => {
    const status = result.success ? '✅' : '❌';
    console.log(`${status} ${result.name} (${result.target})`);
  });

  console.log('='.repeat(60));
  console.log(`Total: ${completedBuilds} exitosos, ${failedBuilds} fallidos`);
  console.log('='.repeat(60));

  if (completedBuilds > 0) {
    console.log('\n🔄 Ejecutando script de post-build para actualizar releases.json...');

    const updateScript = spawn('node', ['scripts/update-server-releases.js'], {
      stdio: 'inherit',
      cwd: join(__dirname, '..'),
      env: buildEnv
    });

    updateScript.on('close', (updateCode) => {
      if (updateCode === 0) {
        console.log('✨ Proceso de build y actualización finalizado correctamente.');
      } else {
        console.error('⚠️ El build fue exitoso pero falló la actualización de releases.json');
      }

      if (failedBuilds > 0) {
        console.log(`\n⚠️  Advertencia: ${failedBuilds} build(s) fallaron. Revisa los errores arriba.`);
        process.exit(1);
      } else {
        process.exit(0);
      }
    });

    updateScript.on('error', (error) => {
      console.error('❌ Error ejecutando script de actualización:', error);
      process.exit(1);
    });
  } else {
    console.log('\n❌ Todos los builds fallaron. No se ejecutará el script de actualización.');
    process.exit(1);
  }
}

runAllBuilds();