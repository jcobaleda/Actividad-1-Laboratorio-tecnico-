const express = require('express');
const path = require('path');
const { TaskStore } = require('./taskStore');
const { createMetrics } = require('./metrics');

function createApp(store = new TaskStore(), metrics = createMetrics()) {
  const app = express();
  app.disable('x-powered-by'); // no revelar el framework (hallazgo SonarQube S5689)
  app.use(metrics.middleware);
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Liveness / readiness probe para Kubernetes
  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      version: process.env.APP_VERSION || 'dev',
      uptime: process.uptime(),
    });
  });

  // Endpoint que Prometheus "scrapea" cada 15 s
  app.get('/metrics', async (req, res) => {
    const tasks = store.list();
    const done = tasks.filter((t) => t.done).length;
    metrics.tasksGauge.set({ done: 'true' }, done);
    metrics.tasksGauge.set({ done: 'false' }, tasks.length - done);
    res.set('Content-Type', metrics.register.contentType);
    res.end(await metrics.register.metrics());
  });

  app.get('/api/tasks', (req, res) => {
    res.json(store.list());
  });

  app.get('/api/tasks/:id', (req, res) => {
    const task = store.get(Number(req.params.id));
    if (!task) return res.status(404).json({ error: 'Tarea no encontrada' });
    return res.json(task);
  });

  app.post('/api/tasks', (req, res) => {
    const { title } = req.body || {};
    if (typeof title !== 'string' || title.trim() === '') {
      return res.status(400).json({ error: 'El campo "title" es obligatorio' });
    }
    return res.status(201).json(store.create(title.trim()));
  });

  app.patch('/api/tasks/:id', (req, res) => {
    const { done } = req.body || {};
    if (typeof done !== 'boolean') {
      return res.status(400).json({ error: 'El campo "done" debe ser booleano' });
    }
    const task = store.update(Number(req.params.id), { done });
    if (!task) return res.status(404).json({ error: 'Tarea no encontrada' });
    return res.json(task);
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const removed = store.remove(Number(req.params.id));
    if (!removed) return res.status(404).json({ error: 'Tarea no encontrada' });
    return res.status(204).send();
  });

  return app;
}

module.exports = { createApp };
