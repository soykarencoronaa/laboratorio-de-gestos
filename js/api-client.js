import { CONFIG } from './config.js';

export class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'ApiError'; this.status = status; }
}

export class ApiClient {
  constructor(baseUrl = CONFIG.apiBase) { this.baseUrl = baseUrl.replace(/\/$/, ''); this.csrfToken = ''; }

  async request(path, { method = 'GET', body, timeoutMs = CONFIG.requestTimeoutMs } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET' && this.csrfToken) headers['X-CSRF-Token'] = this.csrfToken;
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method, headers, credentials: 'omit', signal: controller.signal,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { throw new ApiError('La API devolvió una respuesta JSON no válida.', response.status); }
      if (!response.ok) throw new ApiError(data?.detail || `La API respondió HTTP ${response.status}.`, response.status);
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new ApiError('La solicitud agotó el tiempo de espera.');
      if (error instanceof TypeError) throw new ApiError('No se pudo contactar la API. Revisa CORS, cookies y conexión.');
      throw error;
    } finally { clearTimeout(timeout); }
  }

  async csrf() {
    const result = await this.request('/api/auth/csrf');
    if (typeof result?.csrf_token !== 'string' || !result.csrf_token) throw new ApiError('La API no devolvió csrf_token.');
    this.csrfToken = result.csrf_token;
    return result;
  }
  async login(email, password) {
    await this.csrf();
    const result = await this.request('/api/auth/login', { method: 'POST', body: { email, password } });
    if (typeof result?.csrf_token === 'string') this.csrfToken = result.csrf_token;
    return result.usuario;
  }
  async me() { return this.request('/api/auth/me'); }
  async logout() {
    if (!this.csrfToken) await this.csrf();
    return this.request('/api/auth/logout', { method: 'POST', body: {} });
  }
  health() { return this.request('/'); }
  vehicles() { return this.request('/api/vehiculos'); }
  commands(vehicleId) { return this.request(`/api/vehiculos/${encodeURIComponent(vehicleId)}/comandos`); }
  demos(vehicleId) { return this.request(`/api/vehiculos/${encodeURIComponent(vehicleId)}/demos`); }
  demoSteps(demoId) { return this.request(`/api/demos/${encodeURIComponent(demoId)}/movimientos`); }
  updateVehicleState(vehicleId, commandId, connected) {
    return this.request(`/api/vehiculos/${encodeURIComponent(vehicleId)}/estado`, {
      method: 'POST', body: { id_comando: commandId, conectado: connected, origen: 'VISION_GESTURE' },
    });
  }
  executeDemo(vehicleId, demoId) {
    return this.request(`/api/vehiculos/${encodeURIComponent(vehicleId)}/demos/${encodeURIComponent(demoId)}/ejecutar`, { method: 'POST', timeoutMs: CONFIG.demoTimeoutMs });
  }
  cancelDemo(vehicleId) {
    return this.request(`/api/vehiculos/${encodeURIComponent(vehicleId)}/demos/cancelar`, { method: 'POST' });
  }
}

export function validateVehicleList(value) {
  const rows = Array.isArray(value) ? value : value?.vehiculos;
  if (!Array.isArray(rows)) throw new ApiError('Formato de catálogo de vehículos inesperado.');
  return rows.filter((vehicle) => vehicle && Number.isInteger(Number(vehicle.id_vehiculo)) && Number(vehicle.id_vehiculo) > 0);
}

export function validateCommandCatalog(value) {
  const rows = Array.isArray(value) ? value : value?.comandos;
  if (!Array.isArray(rows)) throw new ApiError('La API devolvió un catálogo de movimientos con formato inesperado.');
  return rows.filter((row) => row && Number.isInteger(Number(row.id_comando)) && Number(row.id_comando) > 0 && typeof row.nombre === 'string');
}

export function validateDemoList(value) {
  const rows = Array.isArray(value) ? value : value?.demos;
  if (!Array.isArray(rows)) throw new ApiError('Formato de catálogo de demos inesperado.');
  return rows.filter((row) => row && Number.isInteger(Number(row.id_demo)) && Number(row.id_demo) > 0 && typeof row.nombre === 'string');
}
