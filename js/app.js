import { CONFIG } from './config.js';
import { ApiClient, validateCommandCatalog, validateDemoList, validateVehicleList } from './api-client.js';
import { CameraController } from './camera.js';
import { HandTracker } from './hand-tracker.js';
import { analyzeHands, calibrateNeutral } from './gesture-engine.js';
import { WsClient } from './ws-client.js';
import { byIdForUi as $, logEvent, setFeedback, setStatus } from './ui.js';

const api = new ApiClient();
const video = $('camera-video');
const camera = new CameraController(video);
const MOTIONS = [
  ['Izquierda', 'Palma abierta · inclinar hacia delante', 0, 'AVANZAR'],
  ['Izquierda', 'Palma abierta · inclinar hacia atrás', 2, 'RETROCEDER'],
  ['Izquierda', 'Palma abierta · inclinar a la izquierda', 3, 'GIRAR IZQUIERDA'],
  ['Izquierda', 'Palma abierta · inclinar a la derecha', 4, 'GIRAR DERECHA'],
  ['Derecha', 'Palma abierta · inclinar hacia delante', 5, 'SUBIR BRAZO'],
  ['Derecha', 'Palma abierta · inclinar hacia atrás', 6, 'BAJAR BRAZO'],
  ['Derecha', 'Palma abierta · inclinar a la izquierda', 7, 'ABRIR PALA'],
  ['Derecha', 'Palma abierta · inclinar a la derecha', 8, 'CERRAR PALA'],
  ['Ambas', 'Cerrar ambos puños', 9, 'DETENER'],
  ['Ambas', 'Puño izquierdo + palma derecha neutra', 10, 'LED'],
  ['Ambas', 'Palma izquierda neutra + puño derecho', 11, 'SONIDO'],
  ['Ambas', 'Hacer pinza con ambas manos', null, 'EJECUTAR DEMO SELECCIONADA'],
];
const CODE_FOR_GESTURE = {
  advance: 0, reverse: 2, turnLeft: 3, turnRight: 4,
  armUp: 5, armDown: 6, bucketOpen: 7, bucketClose: 8,
  LED: 10, SOUND: 11,
};
const LABELS = {
  advance: 'Avanzar', reverse: 'Retroceder', turnLeft: 'Girar izquierda', turnRight: 'Girar derecha',
  armUp: 'Subir brazo', armDown: 'Bajar brazo', bucketOpen: 'Abrir pala', bucketClose: 'Cerrar pala',
  LED: 'Encender LED', SOUND: 'Activar sonido', DEMO: 'Ejecutar demo seleccionada', STOP: 'Detener',
};
const MOTION_CODES = new Set([0, 2, 3, 4, 5, 6, 7, 8]);

let tracker = null;
let ws = null;
let vehicles = [];
let selectedVehicle = null;
let commandCatalog = [];
let demos = [];
let lastHands = [];
let neutral = null;
let armed = false;
let movementActive = false;
let stopPending = false;
let lastStopAttemptAt = 0;
let demoRunning = false;
let actionPending = false;
let cancelPending = false;
let gestureCandidate = null;
let gestureSince = 0;
let gestureLatch = null;
let lastMotionAt = 0;
let selectionVersion = 0;
let lastDiagnosticKey = '';

const isActive = (row) => row?.activo !== false && !(row?.activo != null && Number(row.activo) === 0);
const commandForCode = (code) => commandCatalog.find((item) => Number(item.codigo) === Number(code) && isActive(item));

function renderAnalysis(analysis) {
  const describe = (state) => ({
    active: LABELS[state.command] || 'Gesto direccional', neutral: 'Neutro', fist: 'Puño', pinch: 'Pinza',
    ambiguous: 'Postura no asignada', missing: 'Sin seguimiento', invalid: 'Landmarks inválidos',
  })[state.state] || state.state;
  $('left-gesture').textContent = describe(analysis.left);
  $('right-gesture').textContent = describe(analysis.right);
  $('gesture-name').textContent = analysis.candidate ? LABELS[analysis.candidate] : analysis.trackingLost ? 'Se necesitan ambas manos' : analysis.conflict ? 'Dos movimientos a la vez' : analysis.ambiguous ? 'Gesto no asignado' : 'Neutro';
  $('current-action').textContent = analysis.candidate ? LABELS[analysis.candidate] : analysis.trackingLost ? 'Esperando ambas manos' : analysis.conflict ? 'Conflicto de gestos' : 'Esperando movimiento';

  // Exponer los bloqueos del envío en la propia página. Antes el gesto podía
  // reconocerse localmente y descartarse en silencio si faltaba activar el control.
  const realMode = $('real-mode').getAttribute('aria-pressed') === 'true';
  let detail;
  if (!realMode) detail = 'Modo simulación: los gestos se muestran, pero no se envían. Pulsa “Conectar API”.';
  else if (!selectedVehicle) detail = 'Selecciona un vehículo para recibir órdenes.';
  else if (!ws?.isOpen) detail = 'El WebSocket no está en línea; espera la conexión antes de enviar.';
  else if (!analysis.emergency && !armed && analysis.candidate) detail = `Gesto reconocido (${LABELS[analysis.candidate]}), pero el control está desactivado. Pulsa “Activar control”.`;
  else if (analysis.emergency) detail = 'Parada prioritaria: ambos puños envían DETENER aunque el control esté desactivado.';
  else if (analysis.trackingLost) detail = 'No se detectan las dos manos a la vez. Centra ambas manos dentro de la cámara.';
  else if (analysis.conflict) detail = 'Regresa una mano a neutro; se detectaron dos movimientos simultáneos.';
  else if (analysis.ambiguous) detail = 'Postura no asignada. Usa una palma abierta o un gesto combinado válido.';
  else if (analysis.candidate) detail = 'Control activo: mantén el gesto estable para enviar la orden.';
  else detail = 'Neutro. Inclina una mano respecto al centro calibrado.';
  $('gesture-detail').textContent = detail;

  const diagnosticKey = [realMode, Boolean(selectedVehicle), Boolean(ws?.isOpen), armed, analysis.candidate || analysis.trackingLost && 'trackingLost' || analysis.conflict && 'conflict' || analysis.ambiguous && 'ambiguous' || 'neutral'].join('|');
  if (diagnosticKey !== lastDiagnosticKey) {
    lastDiagnosticKey = diagnosticKey;
    if (analysis.candidate && !analysis.emergency && (!realMode || !selectedVehicle || !ws?.isOpen || !armed)) {
      logEvent(detail, 'warning');
    }
  }
  $('confidence-readout').textContent = Number.isFinite(analysis.confidence) ? `${Math.round(analysis.confidence * 100)}% heurística` : 'No disponible';
}

function renderCommandCatalog() {
  const rows = $('mapping-list');
  rows.replaceChildren();
  for (const [side, gesture, code, label] of MOTIONS) {
    const command = code == null ? null : commandForCode(code);
    const row = document.createElement('tr');
    const values = [side, gesture, code == null ? label : command?.nombre || `${label} · no registrado`, code == null ? 'Gesto combinado' : command ? `Código ${code} · ${command.id_comando}` : `Código ${code} no disponible`];
    for (const value of values) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
    rows.append(row);
  }
  $('arm-control').disabled = !selectedVehicle || !ws?.isOpen || !commandForCode(9);
  $('stop-control').disabled = !selectedVehicle || !commandForCode(9) || actionPending;
}

function renderDemos() {
  const select = $('demo-select');
  select.replaceChildren(new Option(demos.length ? 'Selecciona una demo' : 'No hay demos activas', ''));
  for (const demo of demos.filter(isActive)) select.add(new Option(demo.nombre, demo.id_demo));
  $('run-demo').disabled = !select.value || !selectedVehicle || !ws?.isOpen || demoRunning || !armed;
}

function processHands(hands) {
  lastHands = hands;
  $('hand-count').textContent = `${hands.length} ${hands.length === 1 ? 'mano' : 'manos'}`;
  const analysis = analyzeHands(hands, neutral, CONFIG.gestureThresholdRad, CONFIG.pinchThreshold);
  renderAnalysis(analysis);
  considerGesture(analysis);
}

function renderCommandCatalogTerms() {
  if (!commandCatalog.length) return 'Sin catálogo cargado.';
  const missing = MOTIONS.filter(([, , code]) => code != null && !commandForCode(code)).map(([, , code, label]) => `${label} (${code})`);
  return missing.length ? `El catálogo no tiene activos: ${missing.join(', ')}.` : 'Catálogo de movimientos cargado.';
}

async function checkApi() {
  try {
    await api.health();
    setStatus('api', 'Disponible', 'online');
    $('http-result').textContent = 'API disponible · acceso operativo público';
    return true;
  } catch (error) {
    setStatus('api', error.status ? `HTTP ${error.status}` : 'Sin conexión', 'offline');
    $('http-result').textContent = `No disponible · ${error.message}`;
    return false;
  }
}

async function loadVehicles() {
  try {
    vehicles = validateVehicleList(await api.vehicles());
    const select = $('vehicle-select');
    select.replaceChildren(new Option(vehicles.length ? 'Selecciona un vehículo' : 'No hay vehículos', ''));
    for (const vehicle of vehicles) select.add(new Option(`${vehicle.nombre || `Vehículo #${vehicle.id_vehiculo}`} · #${vehicle.id_vehiculo}`, vehicle.id_vehiculo));
    setFeedback(vehicles.length ? 'Selecciona el vehículo que deseas operar.' : 'La API no devolvió vehículos.', !vehicles.length);
  } catch (error) {
    setFeedback(`No pude cargar los vehículos: ${error.message}`, true);
    logEvent(`GET /api/vehiculos: ${error.message}`, 'error');
  }
}

async function stopVehicle(reason = 'Parada solicitada') {
  if (!selectedVehicle || !movementActive || stopPending || Date.now() - lastStopAttemptAt < 1500) return;
  const stopCommand = commandForCode(9);
  if (!stopCommand) { setFeedback('No existe el comando DETENER (código 9) activo en el catálogo.', true); return; }
  stopPending = true;
  lastStopAttemptAt = Date.now();
  try {
    await api.updateVehicleState(selectedVehicle.id_vehiculo, stopCommand.id_comando, false);
    movementActive = false;
    lastMotionAt = 0;
    setFeedback(`${reason}: orden DETENER enviada a la API.`);
    logEvent('Orden DETENER enviada (código 9).', 'warning');
  } catch (error) {
    setFeedback(`No pude enviar DETENER: ${error.message}. El puente tiene timeout local de seguridad.`, true);
    logEvent(`STOP: ${error.message}`, 'error');
  } finally { stopPending = false; }
}

async function sendCode(code, { pulse = false } = {}) {
  const command = commandForCode(code);
  if (!command) throw new Error(`El catálogo no contiene activo el código ${code}.`);
  logEvent(`Enviando POST /api/vehiculos/${selectedVehicle.id_vehiculo}/estado · movimiento ${command.nombre || code}…`, 'warning');
  await api.updateVehicleState(selectedVehicle.id_vehiculo, command.id_comando, code !== 9);
  if (MOTION_CODES.has(code)) { movementActive = true; lastMotionAt = Date.now(); }
  if (code === 9) movementActive = false;
  const label = command.nombre || LABELS[Object.keys(CODE_FOR_GESTURE).find((key) => CODE_FOR_GESTURE[key] === code)] || `código ${code}`;
  setFeedback(`${label}: orden aceptada por la API${pulse ? ' (pulso)' : ''}.`);
  $('current-action').textContent = label;
  logEvent(`REST estado → ${label} · código ${code}${pulse ? ' · pulso' : ''}.`);
}

async function executeSelectedDemo() {
  const demoId = $('demo-select').value;
  const demo = demos.find((item) => String(item.id_demo) === String(demoId) && isActive(item));
  if (!demo) throw new Error('Selecciona una demo activa para este vehículo.');
  demoRunning = true;
  renderDemos();
  setFeedback(`Ejecutando “${demo.nombre}”. Mantén el vehículo despejado; el gesto de dos puños cancela la secuencia.`);
  logEvent(`Enviando POST /api/vehiculos/${selectedVehicle.id_vehiculo}/demos/${demo.id_demo}/ejecutar · ${demo.nombre}…`, 'warning');
  try {
    const result = await api.executeDemo(selectedVehicle.id_vehiculo, demo.id_demo);
    setFeedback(`Demo terminada: ${result?.movimientos_ejecutados ?? 'secuencia'} movimiento(s).`);
    $('current-action').textContent = `Demo: ${demo.nombre}`;
    logEvent(`Demo completada: ${demo.nombre}.`);
  } finally {
    demoRunning = false;
    renderDemos();
  }
}

async function cancelRunningDemo() {
  if (!selectedVehicle || cancelPending) return;
  cancelPending = true;
  try {
    await api.cancelDemo(selectedVehicle.id_vehiculo);
    movementActive = false;
    setFeedback('Solicitud de cancelación y DETENER enviada.');
    logEvent('Demo cancelada mediante la API.', 'warning');
  } catch (error) {
    setFeedback(`No pude cancelar la demo: ${error.message}.`, true);
    logEvent(`Cancelar demo: ${error.message}`, 'error');
  } finally { cancelPending = false; renderDemos(); }
}

async function dispatchGesture(candidate) {
  if (actionPending || !selectedVehicle) return;
  actionPending = true;
  try {
    if (candidate === 'STOP') {
      if (demoRunning) await cancelRunningDemo();
      else await sendCode(9);
      gestureLatch = 'STOP';
      return;
    }
    if (demoRunning) return;
    if (candidate === 'DEMO') { await executeSelectedDemo(); gestureLatch = candidate; return; }
    const code = CODE_FOR_GESTURE[candidate];
    if (code == null) return;
    await sendCode(code, { pulse: code === 10 || code === 11 });
    gestureLatch = candidate;
  } catch (error) {
    setFeedback(error.message, true);
    logEvent(`No se envió ${LABELS[candidate] || candidate}: ${error.message}`, 'error');
  } finally {
    actionPending = false;
    renderDemos();
  }
}

function considerGesture(analysis) {
  const connected = $('real-mode').getAttribute('aria-pressed') === 'true' && ws?.isOpen && selectedVehicle;
  if (analysis.candidate === 'STOP' && connected) {
    if (gestureCandidate !== 'STOP') { gestureCandidate = 'STOP'; gestureSince = performance.now(); }
    if (performance.now() - gestureSince >= 120 && gestureLatch !== 'STOP') {
      gestureLatch = 'STOP';
      if (demoRunning) void cancelRunningDemo();
      else void dispatchGesture('STOP');
    }
    return;
  }
  if (!armed || !connected || !camera.active) { gestureCandidate = null; gestureSince = 0; gestureLatch = null; return; }
  if (analysis.candidate) {
    if (gestureCandidate !== analysis.candidate) { gestureCandidate = analysis.candidate; gestureSince = performance.now(); }
    const stableMs = analysis.candidate === 'DEMO' ? 900 : (analysis.candidate === 'LED' || analysis.candidate === 'SOUND') ? 600 : 350;
    if (performance.now() - gestureSince >= stableMs) {
      if (gestureLatch !== analysis.candidate) void dispatchGesture(analysis.candidate);
      else if (MOTION_CODES.has(CODE_FOR_GESTURE[analysis.candidate]) && movementActive && Date.now() - lastMotionAt >= 6000 && !actionPending) void dispatchGesture(analysis.candidate);
    }
    return;
  }
  if (gestureCandidate !== null) { gestureCandidate = null; gestureSince = performance.now(); }
  if (gestureSince && performance.now() - gestureSince >= CONFIG.ambiguousStopMs) {
    gestureLatch = null;
    if (movementActive && !actionPending) void stopVehicle('Gesto liberado o seguimiento perdido');
  }
}

function disconnectSocket() {
  selectionVersion += 1;
  if (movementActive) void stopVehicle('Desconexión del WSS');
  if (demoRunning && selectedVehicle) void cancelRunningDemo();
  armed = false;
  $('arm-control').textContent = 'Activar control';
  $('arm-control').classList.remove('active');
  if ($('real-mode').getAttribute('aria-pressed') === 'true') $('mode-badge').textContent = 'API · WSS + REST';
  ws?.close(); ws = null;
  selectedVehicle = null; commandCatalog = []; demos = [];
  renderCommandCatalog(); renderDemos();
  $('disconnect-ws').disabled = true;
  setStatus('ws', 'Sin conectar', 'unknown');
  $('ws-event').textContent = 'Sin evento';
  $('event-payload').textContent = 'Esperando señales del WebSocket…';
}

async function connectVehicle() {
  disconnectSocket();
  const version = selectionVersion;
  const id = $('vehicle-select').value;
  selectedVehicle = vehicles.find((vehicle) => String(vehicle.id_vehiculo) === String(id)) || null;
  if (!selectedVehicle) { setFeedback('Selecciona un vehículo.', true); renderCommandCatalog(); return; }
  ws = new WsClient({
    apiBase: api.baseUrl, vehicleId: selectedVehicle.id_vehiculo,
    onState: (text, status) => {
      $('ws-state').textContent = text; setStatus('ws', text, status);
      $('disconnect-ws').disabled = status === 'offline' && !ws;
      if (status === 'offline' && armed) {
        armed = false;
        $('arm-control').textContent = 'Activar control';
        $('arm-control').classList.remove('active');
        $('mode-badge').textContent = 'API · WSS + REST';
      }
      if (status === 'offline' && movementActive && !demoRunning) void stopVehicle('WSS desconectado');
      if (status === 'offline' && demoRunning && selectedVehicle) void cancelRunningDemo();
      renderCommandCatalog(); renderDemos();
    },
    onEvent: (event) => {
      if (event.local) { logEvent(`WSS ${event.datos?.razon || event.accion}.`, 'warning'); return; }
      $('ws-event').textContent = `${event.tipo}${event.accion ? ` / ${event.accion}` : ''} · ${new Date().toLocaleTimeString('es-MX')}`;
      $('ws-event-history').textContent = $('ws-event').textContent;
      $('event-payload').textContent = JSON.stringify(event, null, 2);
      logEvent(`WSS: ${event.tipo}${event.accion ? `/${event.accion}` : ''}.`);
      const code = Number(event.datos?.codigo);
      if (event.tipo === 'estado_vehiculo' && event.accion === 'actualizar' && code === 9) movementActive = false;
    },
  });
  ws.connect(); $('disconnect-ws').disabled = false;
  setFeedback(`Abriendo WSS y cargando catálogo público del vehículo #${selectedVehicle.id_vehiculo}.`);
  try {
    const [commands, vehicleDemos] = await Promise.all([
      api.commands(selectedVehicle.id_vehiculo), api.demos(selectedVehicle.id_vehiculo),
    ]);
    if (version !== selectionVersion) return;
    commandCatalog = validateCommandCatalog(commands);
    demos = validateDemoList(vehicleDemos);
    renderCommandCatalog(); renderDemos();
    setFeedback(`${renderCommandCatalogTerms()} Selecciona “Activar control” cuando estés lista.` , !commandForCode(9));
    logEvent(`Catálogo: ${commandCatalog.length} movimientos, ${demos.filter(isActive).length} demos activas.`);
  } catch (error) {
    if (version !== selectionVersion) return;
    renderCommandCatalog(); renderDemos();
    setFeedback(`No pude cargar el catálogo: ${error.message}`, true);
    logEvent(`Catálogo API: ${error.message}`, 'error');
  }
}

async function startCamera() {
  $('camera-toggle').disabled = true;
  try {
    $('camera-state').textContent = 'Solicitando permiso…'; await camera.start();
    $('camera-stage').style.aspectRatio = `${video.videoWidth || 16} / ${video.videoHeight || 9}`;
    tracker = new HandTracker({ video, canvas: $('overlay'), fps: Number($('fps-limit').value), onFrame: processHands, onError: (error) => logEvent(`Inferencia: ${error.message}`, 'error') });
    await tracker.initialize(); tracker.start();
    video.srcObject.getVideoTracks().forEach((track) => track.addEventListener('ended', () => void stopCamera()));
    $('camera-stage').classList.add('active'); $('camera-state').textContent = 'Cámara activa · análisis local';
    $('camera-toggle').textContent = 'Cerrar cámara'; $('calibrate').disabled = false;
    setStatus('vision', 'Analizando localmente', 'online'); logEvent('Cámara activa; los cuadros no salen del navegador.');
  } catch (error) {
    camera.stop(); await tracker?.dispose(); tracker = null;
    $('camera-state').textContent = 'Cámara no disponible'; setStatus('vision', 'Sin cámara', 'offline');
    logEvent(error.message, 'error'); $('gesture-detail').textContent = error.message;
  } finally { $('camera-toggle').disabled = false; }
}

async function stopCamera() {
  if (movementActive) await stopVehicle('Cámara detenida');
  if (demoRunning && selectedVehicle) await cancelRunningDemo();
  armed = false; $('arm-control').textContent = 'Activar control'; $('arm-control').classList.remove('active');
  if ($('real-mode').getAttribute('aria-pressed') === 'true') $('mode-badge').textContent = 'API · WSS + REST';
  await tracker?.dispose(); tracker = null; camera.stop();
  $('camera-stage').classList.remove('active'); $('camera-state').textContent = 'Cámara cerrada';
  $('camera-toggle').textContent = 'Iniciar cámara'; $('calibrate').disabled = true;
  $('hand-count').textContent = '0 manos'; $('left-gesture').textContent = $('right-gesture').textContent = 'Sin seguimiento';
  $('gesture-name').textContent = 'Sin gesto'; $('gesture-detail').textContent = 'Muestra ambas manos para comenzar.';
  setStatus('vision', 'Local', 'unknown'); lastHands = []; gestureCandidate = null; gestureLatch = null;
}

function bindUi() {
  for (const [buttonId, panelId] of [['tab-control-button', 'tab-control'], ['tab-guide-button', 'tab-guide']]) {
    $(buttonId).addEventListener('click', () => {
      for (const [otherButtonId, otherPanelId] of [['tab-control-button', 'tab-control'], ['tab-guide-button', 'tab-guide']]) {
        const active = otherButtonId === buttonId;
        $(otherButtonId).classList.toggle('active', active);
        $(otherButtonId).setAttribute('aria-selected', String(active));
        $(otherPanelId).classList.toggle('active', active);
        $(otherPanelId).hidden = !active;
      }
    });
  }
  $('camera-toggle').addEventListener('click', () => camera.active ? void stopCamera() : void startCamera());
  $('fps-limit').addEventListener('change', () => { if (tracker) tracker.fps = Number($('fps-limit').value); });
  $('calibrate').addEventListener('click', () => {
    const result = calibrateNeutral(lastHands);
    if (!result.ok) { $('gesture-detail').textContent = result.message; logEvent(result.message, 'warning'); return; }
    neutral = result.neutral; $('gesture-detail').textContent = 'Centro calibrado. Inclina una sola mano para dar una orden.'; logEvent('Centro neutro calibrado.');
  });
  $('simulation-mode').addEventListener('click', () => {
    if (movementActive) void stopVehicle('Cambio a simulación');
    armed = false; $('arm-control').textContent = 'Activar control'; $('arm-control').classList.remove('active');
    disconnectSocket(); $('simulation-mode').classList.add('active'); $('simulation-mode').setAttribute('aria-pressed', 'true');
    $('real-mode').classList.remove('active'); $('real-mode').setAttribute('aria-pressed', 'false');
    $('real-controls').hidden = true; $('mode-badge').textContent = 'LOCAL · SIMULACIÓN';
    setFeedback('La cámara solo interpreta gestos; no envía órdenes.');
  });
  $('real-mode').addEventListener('click', async () => {
    $('real-mode').classList.add('active'); $('real-mode').setAttribute('aria-pressed', 'true');
    $('simulation-mode').classList.remove('active'); $('simulation-mode').setAttribute('aria-pressed', 'false');
    $('real-controls').hidden = false; $('mode-badge').textContent = 'API · WSS + REST';
    if (await checkApi()) await loadVehicles();
  });
  $('vehicle-select').addEventListener('change', connectVehicle);
  $('disconnect-ws').addEventListener('click', () => {
    disconnectSocket();
    $('vehicle-select').value = '';
    setFeedback('WSS de esta página desconectado. La API AWS y el puente no se apagaron.');
  });
  $('arm-control').addEventListener('click', () => {
    if (!selectedVehicle || !ws?.isOpen || !camera.active || !commandForCode(9)) {
      setFeedback('Para activar: conecta un vehículo, conecta WSS, inicia la cámara y confirma el código DETENER (9).', true); return;
    }
    const wasArmed = armed;
    armed = !armed;
    if (wasArmed && movementActive) void stopVehicle('Control desactivado');
    if (wasArmed && demoRunning) void cancelRunningDemo();
    $('arm-control').textContent = armed ? 'Desactivar control' : 'Activar control';
    $('arm-control').classList.toggle('active', armed); $('mode-badge').textContent = armed ? 'CONTROL ACTIVADO' : 'API · WSS + REST';
    gestureLatch = null; gestureCandidate = null;
    setFeedback(armed ? 'Control activo. Cada gesto debe mantenerse estable antes de enviar una orden.' : 'Control desactivado.');
    logEvent(armed ? 'Control por gestos activado.' : 'Control por gestos desactivado.', armed ? 'warning' : 'info');
  });
  $('stop-control').addEventListener('click', () => {
    if (demoRunning) void cancelRunningDemo(); else void sendCode(9);
    gestureLatch = 'STOP';
  });
  $('run-demo').addEventListener('click', () => void executeSelectedDemo().catch((error) => { setFeedback(error.message, true); logEvent(error.message, 'error'); }));
  $('demo-select').addEventListener('change', renderDemos);
  $('clear-log').addEventListener('click', () => $('event-log').replaceChildren());
}

bindUi();
renderCommandCatalog(); renderDemos();
window.addEventListener('beforeunload', () => { tracker?.stop(); camera.stop(); ws?.close(); });
