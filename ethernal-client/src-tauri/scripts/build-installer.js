import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Script para construir el instalador personalizado
console.log('🚀 Construyendo instalador personalizado de Ethernal Client...\n');

// Verificar que los archivos necesarios existen
const requiredFiles = [
  'installer-template.nsi',
  'LICENSE',
  'installer-languages/spanish.nsh',
  'installer-languages/english.nsh'
];

const missingFiles = [];
requiredFiles.forEach(file => {
  const filePath = path.join(__dirname, '..', file);
  if (!fs.existsSync(filePath)) {
    missingFiles.push(file);
  }
});

if (missingFiles.length > 0) {
  console.error('❌ Archivos faltantes:');
  missingFiles.forEach(file => console.error(`   - ${file}`));
  console.error('\nPor favor, asegúrate de que todos los archivos necesarios estén presentes.');
  process.exit(1);
}

// Verificar que las imágenes del instalador existen
const imageFiles = [
  'installer-assets/installer-header.bmp',
  'installer-assets/installer-sidebar.bmp'
];

const missingImages = [];
imageFiles.forEach(file => {
  const filePath = path.join(__dirname, '..', file);
  if (!fs.existsSync(filePath)) {
    missingImages.push(file);
  }
});

if (missingImages.length > 0) {
  console.warn('⚠️  Imágenes del instalador faltantes:');
  missingImages.forEach(file => console.warn(`   - ${file}`));
  console.warn('\nEl instalador se creará con imágenes por defecto.');
  console.warn('Para personalizar completamente el instalador, crea las imágenes según las especificaciones en installer-assets/');
}

// Construir la aplicación Tauri
console.log('📦 Construyendo aplicación Tauri...');
try {
  execSync('npm run tauri build', { 
    stdio: 'inherit',
    cwd: path.join(__dirname, '..', '..')
  });
  console.log('✅ Aplicación construida exitosamente\n');
} catch (error) {
  console.error('❌ Error construyendo la aplicación:', error.message);
  process.exit(1);
}

// Verificar que el ejecutable fue creado
const executablePath = path.join(__dirname, '..', 'target', 'release', 'ethernal-client.exe');
if (!fs.existsSync(executablePath)) {
  console.error('❌ No se encontró el ejecutable construido en:', executablePath);
  process.exit(1);
}

console.log('🎉 Instalador personalizado construido exitosamente!');
console.log('\n📁 Archivos generados:');
console.log('   - target/release/ethernal-client.exe (aplicación)');
console.log('   - target/release/bundle/nsis/EthernalClient_0.2.1_x64_es-ES.exe (instalador NSIS)');
console.log('   - target/release/bundle/msi/EthernalClient_0.2.1_x64_es-ES.msi (instalador MSI)');

console.log('\n🚀 Próximos pasos:');
console.log('1. Probar el instalador en un entorno limpio');
console.log('2. Verificar que todos los accesos directos se crean correctamente');
console.log('3. Comprobar que la desinstalación funciona correctamente');
console.log('4. Distribuir el instalador a los usuarios');

console.log('\n💡 Para personalizar más el instalador:');
console.log('   - Edita installer-template.nsi para cambiar el comportamiento');
console.log('   - Modifica los archivos de idioma en installer-languages/');
console.log('   - Crea imágenes personalizadas según las especificaciones');
console.log('   - Ajusta la configuración en tauri.conf.json');
