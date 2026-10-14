
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SERVER_URL = process.env.VITE_SERVER_URL || 'https://api.ethernalstudios.com';

function calculateChecksum(filePath) {
    const fileBuffer = fs.readFileSync(filePath);
    const hashSum = crypto.createHash('sha256');
    hashSum.update(fileBuffer);
    return `sha256:${hashSum.digest('hex')}`;
}

async function updateServerReleases() {
    console.log('\n🔄 Actualizando releases.json del servidor...');

    try {
        // 1. Obtener versión actual de tauri.conf.json
        const tauriConfPath = path.join(__dirname, '..', 'src-tauri', 'tauri.conf.json');
        const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
        const version = tauriConf.version;
        const productName = tauriConf.productName;
        console.log(`📌 Versión detectada: ${version}`);

        // 2. Encontrar el archivo MSI generado
        const possibleDirs = [
            path.join(__dirname, '..', 'src-tauri', 'target', 'release', 'bundle', 'msi'),
            path.join(__dirname, '..', 'src-tauri', 'target', 'x86_64-pc-windows-msvc', 'release', 'bundle', 'msi')
        ];

        let targetDir = null;
        for (const dir of possibleDirs) {
            if (fs.existsSync(dir)) {
                // Check if directory has msi files
                const msiFiles = fs.readdirSync(dir).filter(f => f.endsWith('.msi'));
                if (msiFiles.length > 0) {
                    targetDir = dir;
                    break;
                }
            }
        }

        if (!targetDir) {
            console.error(`❌ No se encontró el directorio de output o archivos MSI en ninguna ubicación esperada:`);
            possibleDirs.forEach(d => console.error(`   - ${d}`));
            return;
        }

        const files = fs.readdirSync(targetDir).filter(f => f.endsWith('.msi') && f.includes(version));

        if (files.length === 0) {
            console.error(`❌ No se encontró ningún archivo MSI para la versión ${version} en ${targetDir}`);
            return;
        }

        const msiFileName = files[0];
        const msiFilePath = path.join(targetDir, msiFileName);
        console.log(`📦 Archivo encontrado: ${msiFileName}`);

        // 3. Calcular checksum y tamaño
        const size = fs.statSync(msiFilePath).size;
        const checksum = calculateChecksum(msiFilePath);
        console.log(`📊 Tamaño: ${size} bytes`);
        console.log(`🔐 Checksum: ${checksum}`);

        // Detect signature file
        let signature = '';
        let sigFilePath = '';
        // Tauri v1/v2 usually generates .msi.zip.sig or check for sidecar .sig
        // Search for .sig files related to this msi
        const sigFiles = fs.readdirSync(targetDir).filter(f => f.startsWith(msiFileName) && f.endsWith('.sig'));

        if (sigFiles.length > 0) {
            sigFilePath = path.join(targetDir, sigFiles[0]);
            signature = fs.readFileSync(sigFilePath, 'utf8');
            console.log(`✅ Firma detectada: ${sigFiles[0]}`);
        } else {
            console.warn(`⚠️ No se detectó archivo de firma (.sig) para ${msiFileName}`);
        }

        // 4. Leer releases.json del servidor
        const serverConfigPath = path.join(__dirname, '..', '..', 'server', 'updates', 'config', 'releases.json');

        if (!fs.existsSync(serverConfigPath)) {
            console.error(`❌ No se encontró el archivo de configuración del servidor en: ${serverConfigPath}`);
            return;
        }

        const releasesConfig = JSON.parse(fs.readFileSync(serverConfigPath, 'utf8'));

        // 5. Actualizar o crear entrada para esta versión
        const existingReleaseIndex = releasesConfig.releases.findIndex(r => r.version === version);

        const releaseData = {
            version: version,
            channel: "stable",
            status: "active",
            mandatory: true,
            publishedAt: new Date().toISOString(),
            file: {
                name: msiFileName,
                size: size,
                checksum: checksum,
                platform: "windows-x86_64", // Standard Tauri platform identifier
                signature: signature || undefined
            },
            releaseNotes: {
                title: `Versión ${version}`,
                description: `Actualización automática a versión ${version}`,
                features: ["Actualización generada automáticamente"],
                fixes: [],
                breaking: []
            },
            compatibility: {
                minVersion: version,
                maxVersion: version
            },
            downloadUrl: `${SERVER_URL}/api/updates/download/${version}`,
            rollbackUrl: null,
            metadata: {
                buildNumber: "1",
                commitHash: version,
                buildDate: new Date().toISOString(),
                author: "Ethernal Build System",
                tags: ["stable", "auto-generated"]
            }
        };

        if (existingReleaseIndex >= 0) {
            // Actualizar existente preservando releaseNotes si ya existían y no son genéricas
            console.log(`📝 Actualizando entrada existente para versión ${version}`);

            // Preservar notas si ya fueron editadas manualmente
            const existingNotes = releasesConfig.releases[existingReleaseIndex].releaseNotes;
            if (existingNotes.features.length > 1 || existingNotes.features[0] !== "Actualización generada automáticamente") {
                releaseData.releaseNotes = existingNotes;
            }

            releasesConfig.releases[existingReleaseIndex] = releaseData;
        } else {
            // Agregar nueva al principio
            console.log(`➕ Agregando nueva entrada para versión ${version}`);
            releasesConfig.releases.unshift(releaseData);
        }

        // Actualizar versiones globales
        releasesConfig.currentVersion = version;
        releasesConfig.latestVersion = version;

        // 6. Guardar archivo
        fs.writeFileSync(serverConfigPath, JSON.stringify(releasesConfig, null, 2));
        console.log(`✅ releases.json actualizado exitosamente en ${serverConfigPath}`);

        // 7. (Opcional) Copiar el archivo MSI al directorio de releases del servidor
        const serverReleasesDir = path.join(__dirname, '..', '..', 'server', 'updates', 'releases', `v${version}`);
        if (!fs.existsSync(serverReleasesDir)) {
            fs.mkdirSync(serverReleasesDir, { recursive: true });
        }

        const destPath = path.join(serverReleasesDir, msiFileName);
        fs.copyFileSync(msiFilePath, destPath);
        console.log(`🚀 Archivo MSI copiado al servidor: ${destPath}`);

        // Copiar tambien la firma si existe
        if (sigFilePath) {
            const destSigPath = path.join(serverReleasesDir, path.basename(sigFilePath));
            fs.copyFileSync(sigFilePath, destSigPath);
            console.log(`🚀 Archivo SIG copiado al servidor: ${destSigPath}`);
        }

    } catch (error) {
        console.error('❌ Error actualizando releases.json:', error);
        process.exit(1);
    }
}

updateServerReleases();
