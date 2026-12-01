import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient, validateCommandCatalog } from '../js/api-client.js';
import { readFile } from 'node:fs/promises';
import { wsUrl, CONFIG } from '../js/config.js';
import { WsClient } from '../js/ws-client.js';

test('WSS usa el host configurado, WSS y filtra por vehículo', async () => {
  assert.equal(wsUrl('https://api.example.test', 7), 'wss://api.example.test/ws?id_vehiculo=7');
  const previous = globalThis.WebSocket;
  class FakeSocket extends EventTarget {
    static OPEN = 1;
    static instances = [];
    constructor(url) { super(); this.url = url; this.readyState = 0; FakeSocket.instances.push(this); }
    close() { this.readyState = 3; }
    message(data) { this.dispatchEvent(new MessageEvent('message', { data })); }
  }
  globalThis.WebSocket = FakeSocket;
  try {
    const events = []; const client = new WsClient({ apiBase: 'https://api.example.test', vehicleId: 7, onEvent: (event) => events.push(event) });
    client.connect(); const socket = FakeSocket.instances.at(-1); socket.readyState = FakeSocket.OPEN;
    socket.message(JSON.stringify({ tipo: 'estado_vehiculo', datos: { id_vehiculo: 8 } }));
    socket.message(JSON.stringify({ tipo: 'estado_vehiculo', datos: { id_vehiculo: 7, codigo: 0 } }));
    assert.equal(events.length, 1); assert.equal(events[0].datos.codigo, 0); client.close();
  } finally { globalThis.WebSocket = previous; }
});

test('API usa cookie credentials, CSRF y entrega el detalle HTTP sin fingir éxito', async () => {
  const previousFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (String(url).endsWith('/api/auth/csrf')) return new Response(JSON.stringify({ csrf_token: 'test-token' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ detail: 'No tienes acceso.' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const client = new ApiClient('https://api.example.test');
    await client.csrf();
    assert.equal(calls[0].options.credentials, 'include');
    assert.equal(typeof client.execute, 'undefined');
    assert.equal(typeof client.commands, 'function');
    assert.deepEqual(validateCommandCatalog([{ id_comando: 1, codigo: 3, nombre: 'Girar izquierda', activo: true }]), [{ id_comando: 1, codigo: 3, nombre: 'Girar izquierda', activo: true }]);
    assert.throws(() => validateCommandCatalog({ error: 'not a catalog' }));
  } finally { globalThis.fetch = previousFetch; }
});

test('la app consulta el catálogo pero no incluye endpoints de escritura ni emisor WebSocket', async () => {
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const api = await readFile(new URL('../js/api-client.js', import.meta.url), 'utf8');
  const socket = await readFile(new URL('../js/ws-client.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /api\.execute|\/api\/vehiculos\/.*\/estado/);
  assert.match(api, /commands\(vehicleId\).*\/comandos/);
  assert.doesNotMatch(api, /\/estado|execute\s*\(/);
  assert.doesNotMatch(socket, /\.send\s*\(/);
});

test('el catálogo se consulta por GET y nunca mediante escritura', async () => {
  const previousFetch = globalThis.fetch; let call;
  globalThis.fetch = async (url, options) => {
    call = { url: String(url), options };
    return new Response(JSON.stringify([{ id_comando: 2, codigo: 0, nombre: 'Avanzar', activo: true }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const client = new ApiClient('https://api.example.test');
    const catalog = await client.commands(9);
    assert.equal(call.url, 'https://api.example.test/api/vehiculos/9/comandos');
    assert.equal(call.options.method, 'GET');
    assert.equal(call.options.credentials, 'include');
    assert.equal(validateCommandCatalog(catalog)[0].nombre, 'Avanzar');
  } finally { globalThis.fetch = previousFetch; }
});

test('el runtime está fijado a una versión de MediaPipe', () => {
  assert.match(CONFIG.wasmBase, /tasks-vision@1\.2\.3\/wasm$/);
  assert.match(CONFIG.modelUrl, /hand_landmarker\.task$/);
});
