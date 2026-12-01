import { wsUrl } from './config.js';

export class WsClient {
  constructor({ apiBase, vehicleId, onState = () => {}, onEvent = () => {}, maxDelayMs = 20000 }) {
    Object.assign(this, { apiBase, vehicleId, onState, onEvent, maxDelayMs });
    this.socket = null; this.retry = null; this.failures = 0; this.closed = false; this.lastEventAt = 0;
  }
  connect() {
    if (this.closed) return;
    clearTimeout(this.retry);
    this.onState('Conectando', 'pending');
    try { this.socket = new WebSocket(wsUrl(this.apiBase, this.vehicleId)); }
    catch (error) { this.onState('Error', 'offline'); this.#schedule(error.message); return; }
    this.socket.addEventListener('open', () => { this.failures = 0; this.onState('En línea', 'online'); });
    this.socket.addEventListener('message', ({ data }) => {
      try {
        const event = JSON.parse(data);
        const eventVehicleId = event?.datos?.id_vehiculo ?? event?.id_vehiculo;
        if (eventVehicleId != null && String(eventVehicleId) !== String(this.vehicleId)) return;
        if (!event || typeof event !== 'object' || typeof event.tipo !== 'string') return;
        this.lastEventAt = Date.now(); this.onEvent(event);
      } catch { this.onState('Mensaje inválido', 'offline'); }
    });
    this.socket.addEventListener('error', () => this.onState('Error', 'offline'));
    this.socket.addEventListener('close', (event) => {
      this.onState(event.code === 4403 ? 'Sin permiso' : 'Desconectado', 'offline');
      this.#schedule(`cierre ${event.code}`);
    });
  }
  #schedule(reason = '') {
    if (this.closed) return;
    this.failures += 1;
    const delay = Math.min(1000 * (2 ** Math.min(this.failures - 1, 5)), this.maxDelayMs);
    this.onState(`Reintento en ${Math.ceil(delay / 1000)}s`, 'pending');
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), delay);
    if (reason) this.onEvent({ local: true, tipo: 'socket', accion: 'desconectado', datos: { razon: reason } });
  }
  close() { this.closed = true; clearTimeout(this.retry); this.socket?.close(1000, 'cierre solicitado'); this.socket = null; }
  get isOpen() { return this.socket?.readyState === WebSocket.OPEN; }
}
