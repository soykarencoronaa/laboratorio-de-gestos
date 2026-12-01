export const CONFIG = Object.freeze({
  // Host confirmado por Karenn para la API que usa actualmente CONTROL.
  apiBase: 'https://vehiculo-iot-corona.duckdns.org',
  mediapipeVersion: '1.2.3',
  wasmBase: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm',
  modelUrl: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  maxFps: 15,
  stableMs: 250,
  ambiguousStopMs: 200,
  gestureThresholdRad: 0.32,
  pinchThreshold: 0.28,
  requestTimeoutMs: 8000,
  demoTimeoutMs: 900000,
});

export function wsUrl(apiBase, vehicleId) {
  const url = new URL('/ws', apiBase);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('id_vehiculo', String(vehicleId));
  return url.toString();
}
