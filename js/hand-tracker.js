import { CONFIG } from './config.js';

const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4], [0,5],[5,6],[6,7],[7,8], [5,9],[9,10],[10,11],[11,12],
  [9,13],[13,14],[14,15],[15,16], [13,17],[17,18],[18,19],[19,20], [0,17],
];

export class HandTracker {
  constructor({ video, canvas, onFrame = () => {}, onError = () => {}, fps = CONFIG.maxFps }) {
    Object.assign(this, { video, canvas, onFrame, onError, fps });
    this.ctx = canvas.getContext('2d'); this.landmarker = null; this.raf = 0; this.running = false;
    this.lastVideoTime = -1; this.lastInferAt = 0; this.lastTimestamp = 0; this.busy = false;
  }
  async initialize() {
    if (this.landmarker) return;
    try {
      const { FilesetResolver, HandLandmarker } = await import(`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${CONFIG.mediapipeVersion}/+esm`);
      const files = await FilesetResolver.forVisionTasks(CONFIG.wasmBase);
      this.landmarker = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: CONFIG.modelUrl, delegate: 'GPU' },
        runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.55, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
    } catch (error) {
      this.landmarker = null;
      throw new Error(`No se pudo inicializar MediaPipe (${error.message}). Revisa conexión y soporte WebGL.`);
    }
  }
  start() { if (!this.landmarker) throw new Error('Inicializa el detector antes de iniciar el seguimiento.'); this.running = true; this.#loop(); }
  #resizeCanvas() {
    const rect = this.canvas.getBoundingClientRect(); const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * ratio)); const height = Math.max(1, Math.round(rect.height * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) { this.canvas.width = width; this.canvas.height = height; }
  }
  #draw(hands) {
    this.#resizeCanvas(); const { width, height } = this.canvas; const ctx = this.ctx;
    ctx.clearRect(0, 0, width, height);
    for (const hand of hands) {
      const points = hand.landmarks;
      ctx.lineWidth = Math.max(2, width / 450); ctx.strokeStyle = hand.side === 'Left' ? '#f2bd3f' : '#51d3ad';
      ctx.fillStyle = ctx.strokeStyle; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const [a, b] of CONNECTIONS) {
        ctx.beginPath(); ctx.moveTo((1 - points[a].x) * width, points[a].y * height); ctx.lineTo((1 - points[b].x) * width, points[b].y * height); ctx.stroke();
      }
      for (const [index, point] of points.entries()) {
        ctx.beginPath(); ctx.arc((1 - point.x) * width, point.y * height, index === 0 || index === 9 ? 4 : 2.4, 0, Math.PI * 2); ctx.fill();
      }
      const wrist = points[0]; ctx.font = `bold ${Math.max(12, width / 45)}px system-ui`; ctx.fillText(hand.side === 'Left' ? 'IZQUIERDA' : 'DERECHA', (1 - wrist.x) * width + 8, wrist.y * height - 8);
    }
  }
  #loop = () => {
    if (!this.running) return;
    const now = performance.now(); const interval = 1000 / Math.max(1, this.fps);
    if (this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && this.video.currentTime !== this.lastVideoTime && now - this.lastInferAt >= interval && !this.busy) {
      this.lastVideoTime = this.video.currentTime; this.lastInferAt = now; this.busy = true;
      try {
        const timestamp = Math.max(Math.floor(now), this.lastTimestamp + 1); this.lastTimestamp = timestamp;
        const result = this.landmarker.detectForVideo(this.video, timestamp);
        const hands = (result.landmarks || []).map((landmarks, index) => {
          const detectedSide = result.handedness?.[index]?.[0]?.categoryName || result.handednesses?.[index]?.[0]?.categoryName || 'Unknown';
          return {
            landmarks,
            worldLandmarks: result.worldLandmarks?.[index] || null,
            // Conservar la etiqueta entregada por MediaPipe; el overlay se dibuja
            // espejado para que las etiquetas correspondan al gesto mostrado.
            side: detectedSide,
            handednessScore: result.handedness?.[index]?.[0]?.score ?? result.handednesses?.[index]?.[0]?.score ?? null,
          };
        });
        this.#draw(hands); this.onFrame(hands, { timestampMs: timestamp, inferenceMs: performance.now() - now });
      } catch (error) { this.onError(error); }
      finally { this.busy = false; }
    }
    this.raf = requestAnimationFrame(this.#loop);
  };
  stop() {
    this.running = false; cancelAnimationFrame(this.raf);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.lastVideoTime = -1;
  }
  async dispose() { this.stop(); this.landmarker?.close(); this.landmarker = null; }
}
