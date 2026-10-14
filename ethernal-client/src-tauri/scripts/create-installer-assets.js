import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Script para crear los recursos gráficos del instalador
// Este script crea archivos de texto que describen las imágenes necesarias
// Las imágenes reales deben ser creadas manualmente o con herramientas gráficas

const installerAssets = {
  header: {
    description: "Header del instalador (150x57 píxeles)",
    requirements: [
      "Fondo oscuro (#1a1a1a) que coincida con el tema del launcher",
      "Logo de Ethernal Studio en la esquina izquierda",
      "Texto 'Ethernal Client' en la esquina derecha",
      "Formato: BMP de 24 bits"
    ],
    filename: "installer-header.bmp"
  },
  sidebar: {
    description: "Sidebar del instalador (164x314 píxeles)",
    requirements: [
      "Fondo degradado oscuro (#1a1a1a a #2d2d2d)",
      "Logo principal de Ethernal Studio centrado",
      "Elementos decorativos sutiles",
      "Formato: BMP de 24 bits"
    ],
    filename: "installer-sidebar.bmp"
  },
  welcome: {
    description: "Imagen de bienvenida (164x314 píxeles)",
    requirements: [
      "Fondo oscuro con gradiente",
      "Logo de Ethernal Studio",
      "Texto de bienvenida estilizado",
      "Formato: BMP de 24 bits"
    ],
    filename: "installer-welcome.bmp"
  }
};

// Crear directorio para assets del instalador
const assetsDir = path.join(__dirname, '..', 'installer-assets');
if (!fs.existsSync(assetsDir)) {
  fs.mkdirSync(assetsDir, { recursive: true });
}

// Crear archivos de especificación para cada asset
Object.entries(installerAssets).forEach(([key, asset]) => {
  const specFile = path.join(assetsDir, `${key}-spec.txt`);
  const content = `
${asset.description}
Archivo: ${asset.filename}

Requisitos:
${asset.requirements.map(req => `- ${req}`).join('\n')}

Notas:
- Usar la paleta de colores del launcher (tonos oscuros)
- Mantener consistencia visual con la interfaz principal
- Asegurar legibilidad del texto
- Optimizar para diferentes resoluciones de pantalla

Colores sugeridos:
- Fondo principal: #1a1a1a
- Fondo secundario: #2d2d2d
- Texto principal: #ffffff
- Acentos: #4a4a4a
- Destacados: #007acc (azul Ethernal)
`;

  fs.writeFileSync(specFile, content);
  console.log(`✅ Creada especificación para ${asset.filename}`);
});

// Crear archivo README para el directorio de assets
const readmeContent = `# Recursos del Instalador Ethernal Client

Este directorio contiene las especificaciones y recursos gráficos para el instalador personalizado.

## Archivos necesarios:

### installer-header.bmp (150x57 píxeles)
- Header del instalador con logo y título
- Fondo oscuro que coincida con el tema del launcher

### installer-sidebar.bmp (164x314 píxeles)  
- Sidebar del instalador con logo principal
- Fondo degradado oscuro

### installer-welcome.bmp (164x314 píxeles)
- Imagen de bienvenida del instalador
- Logo y texto de bienvenida estilizado

## Cómo crear las imágenes:

1. Usar herramientas como Photoshop, GIMP, o Figma
2. Seguir las especificaciones en los archivos *-spec.txt
3. Exportar como BMP de 24 bits
4. Colocar los archivos en este directorio

## Colores del tema:
- Fondo principal: #1a1a1a
- Fondo secundario: #2d2d2d  
- Texto: #ffffff
- Acentos: #4a4a4a
- Destacados: #007acc

## Notas:
- Mantener consistencia visual con el launcher
- Asegurar legibilidad en diferentes resoluciones
- Optimizar para el tema oscuro
`;

fs.writeFileSync(path.join(assetsDir, 'README.md'), readmeContent);

console.log('\n🎨 Recursos del instalador creados exitosamente!');
console.log(`📁 Directorio: ${assetsDir}`);
console.log('\n📋 Próximos pasos:');
console.log('1. Crear las imágenes según las especificaciones');
console.log('2. Colocar los archivos .bmp en el directorio installer-assets');
console.log('3. Actualizar la configuración de Tauri');
