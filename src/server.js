const { createApp } = require('./app');

const PORT = process.env.PORT || 3000;

const server = createApp().listen(PORT, () => {
  console.log(`Servidor escuchando en http://localhost:${PORT}`);
});

// Apagado ordenado: Kubernetes envía SIGTERM antes de matar el pod
process.on('SIGTERM', () => {
  console.log('SIGTERM recibido, cerrando servidor...');
  server.close(() => process.exit(0));
});
