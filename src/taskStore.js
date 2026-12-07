// Almacenamiento en memoria. En fases posteriores puede reemplazarse por una BD
// sin cambiar las rutas, porque app.js solo depende de esta interfaz.
class TaskStore {
  constructor() {
    this.tasks = new Map();
    this.nextId = 1;
  }

  list() {
    return Array.from(this.tasks.values());
  }

  get(id) {
    return this.tasks.get(id) || null;
  }

  create(title) {
    const task = { id: this.nextId++, title, done: false, createdAt: new Date().toISOString() };
    this.tasks.set(task.id, task);
    return task;
  }

  update(id, changes) {
    const task = this.tasks.get(id);
    if (!task) return null;
    Object.assign(task, changes);
    return task;
  }

  remove(id) {
    return this.tasks.delete(id);
  }
}

module.exports = { TaskStore };
