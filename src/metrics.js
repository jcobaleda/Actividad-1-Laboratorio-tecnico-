// Métricas Prometheus de la aplicación (endpoint /metrics).
// Cada app crea su propio Registry para que las pruebas no compartan estado.
const client = require('prom-client');

function createMetrics({ collectDefault = true } = {}) {
  const register = new client.Registry();
  register.setDefaultLabels({ app: 'devops-tasks-app' });

  // CPU, memoria, event loop, GC, handles... del proceso Node.js
  if (collectDefault) client.collectDefaultMetrics({ register });

  const httpRequests = new client.Counter({
    name: 'http_requests_total',
    help: 'Total de peticiones HTTP',
    labelNames: ['method', 'route', 'status'],
    registers: [register],
  });

  const httpDuration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Duración de las peticiones HTTP en segundos',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers: [register],
  });

  const tasksGauge = new client.Gauge({
    name: 'tasks_total',
    help: 'Número de tareas almacenadas, por estado',
    labelNames: ['done'],
    registers: [register],
  });

  // Middleware: mide cada petición usando la ruta "plantilla" (/api/tasks/:id)
  // para no crear una serie temporal por cada id (alta cardinalidad).
  function middleware(req, res, next) {
    if (req.path === '/metrics') return next();
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
      const labels = { method: req.method, route, status: String(res.statusCode) };
      httpRequests.inc(labels);
      end(labels);
    });
    return next();
  }

  return { register, middleware, tasksGauge };
}

module.exports = { createMetrics };
