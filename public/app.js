const list = document.getElementById('list');
const form = document.getElementById('form');
const input = document.getElementById('title');

// Muestra el error en consola sin romper la UI (antes las promesas quedaban sin manejar)
function report(err) {
  console.error('Error al comunicarse con la API:', err);
}

async function load() {
  const res = await fetch('/api/tasks');
  if (!res.ok) throw new Error(`GET /api/tasks -> ${res.status}`);
  const tasks = await res.json();
  list.innerHTML = '';
  tasks.forEach((t) => {
    const li = document.createElement('li');
    li.className = t.done ? 'done' : '';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = t.done;
    check.setAttribute('aria-label', `Marcar "${t.title}" como completada`);
    check.onchange = () => api('PATCH', `/api/tasks/${t.id}`, { done: check.checked }).catch(report);
    const span = document.createElement('span');
    span.textContent = t.title;
    const del = document.createElement('button');
    del.textContent = '✕';
    del.setAttribute('aria-label', `Eliminar "${t.title}"`);
    del.onclick = () => api('DELETE', `/api/tasks/${t.id}`).catch(report);
    li.append(check, span, del);
    list.appendChild(li);
  });
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status}`);
  await load();
}

form.onsubmit = (e) => {
  e.preventDefault();
  api('POST', '/api/tasks', { title: input.value })
    .then(() => { input.value = ''; })
    .catch(report);
};

load().catch(report);
