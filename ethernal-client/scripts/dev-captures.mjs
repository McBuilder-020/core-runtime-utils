// Development-only capture testing. Release builds ignore this environment flag.
process.env.ETH_CAPTURE_METADATA_TEST = '1';
console.log('Prueba de capturas: los metadatos externos se activan sin consultar su permiso en la API.');
await import('./dev-with-env.js');
