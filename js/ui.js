const byId = (id) => document.getElementById(id);

export function setStatus(kind, text, state = 'unknown') {
  const chip = byId(`${kind}-state`)?.closest('.status-chip');
  const led = byId(`${kind}-led`);
  if (byId(`${kind}-state`)) byId(`${kind}-state`).textContent = text;
  if (chip) chip.className = `status-chip ${state}`;
  if (led) led.className = state;
}

export function logEvent(message, level = 'info') {
  const list = byId('event-log'); const item = document.createElement('li'); const time = document.createElement('time'); const text = document.createElement('span');
  time.textContent = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date());
  text.textContent = String(message); item.dataset.level = level; item.append(time, text); list.prepend(item);
  while (list.children.length > 80) list.lastElementChild.remove();
}

export function setFeedback(text, error = false) {
  const target = byId('auth-message'); target.textContent = text; target.classList.toggle('error-text', error);
}

export function byIdForUi(id) { return byId(id); }
