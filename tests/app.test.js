const request = require('supertest');
const { createApp } = require('../src/app');

describe('API de tareas', () => {
  let app;

  beforeEach(() => {
    app = createApp(); // store nuevo por prueba: pruebas aisladas
  });

  test('GET /health responde 200 con status ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  test('GET /api/tasks devuelve lista vacía al inicio', async () => {
    const res = await request(app).get('/api/tasks');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  test('POST /api/tasks crea una tarea', async () => {
    const res = await request(app).post('/api/tasks').send({ title: 'Configurar pipeline' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: 1, title: 'Configurar pipeline', done: false });
  });

  test('POST /api/tasks rechaza título vacío', async () => {
    const res = await request(app).post('/api/tasks').send({ title: '   ' });
    expect(res.status).toBe(400);
  });

  test('GET /api/tasks/:id devuelve la tarea o 404', async () => {
    await request(app).post('/api/tasks').send({ title: 'A' });
    expect((await request(app).get('/api/tasks/1')).status).toBe(200);
    expect((await request(app).get('/api/tasks/99')).status).toBe(404);
  });

  test('PATCH /api/tasks/:id marca la tarea como completada', async () => {
    await request(app).post('/api/tasks').send({ title: 'A' });
    const res = await request(app).patch('/api/tasks/1').send({ done: true });
    expect(res.status).toBe(200);
    expect(res.body.done).toBe(true);
  });

  test('PATCH valida el tipo de "done" y la existencia', async () => {
    expect((await request(app).patch('/api/tasks/1').send({ done: 'si' })).status).toBe(400);
    expect((await request(app).patch('/api/tasks/1').send({ done: true })).status).toBe(404);
  });

  test('DELETE /api/tasks/:id elimina la tarea', async () => {
    await request(app).post('/api/tasks').send({ title: 'A' });
    expect((await request(app).delete('/api/tasks/1')).status).toBe(204);
    expect((await request(app).delete('/api/tasks/1')).status).toBe(404);
  });

  test('GET /metrics expone métricas en formato Prometheus', async () => {
    await request(app).post('/api/tasks').send({ title: 'A' });
    await request(app).get('/api/tasks/1');
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toMatch(/http_requests_total\{.*route="\/api\/tasks\/:id".*\} 1/);
    expect(res.text).toMatch(/tasks_total\{done="false".*\} 1/);
    expect(res.text).toContain('process_cpu_seconds_total');
  });

  test('no expone la cabecera X-Powered-By', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
