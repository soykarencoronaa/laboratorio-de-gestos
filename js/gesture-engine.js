const FINGERS = [[5, 6, 8], [9, 10, 12], [13, 14, 16], [17, 18, 20]];

const wrapAngle = (value) => Math.atan2(Math.sin(value), Math.cos(value));
const distance2d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function jointAngle(a, b, c) {
  const ba = { x: a.x - b.x, y: a.y - b.y };
  const bc = { x: c.x - b.x, y: c.y - b.y };
  const denom = Math.hypot(ba.x, ba.y) * Math.hypot(bc.x, bc.y);
  if (!denom) return 0;
  return Math.acos(Math.max(-1, Math.min(1, (ba.x * bc.x + ba.y * bc.y) / denom)));
}

export function handFeatures(hand) {
  const points = hand?.landmarks;
  if (!Array.isArray(points) || points.length < 21 || points.some((point) => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) {
    return { valid: false, reason: 'landmarks inválidos' };
  }
  const extended = FINGERS.map(([mcp, pip, tip]) => {
    const angle = jointAngle(points[mcp], points[pip], points[tip]);
    const wristDistance = distance2d(points[0], points[tip]);
    const pipDistance = distance2d(points[0], points[pip]);
    return angle > 2.45 && wristDistance > pipDistance * 1.04;
  });
  const extendedCount = extended.filter(Boolean).length;
  const world = Array.isArray(hand.worldLandmarks) && hand.worldLandmarks.length >= 10 ? hand.worldLandmarks : points;
  const wrist = world[0], mcp = world[9];
  const vx = mcp.x - wrist.x, vy = mcp.y - wrist.y, vz = (mcp.z ?? 0) - (wrist.z ?? 0);
  const palmWidth = Math.max(1e-6, distance2d(points[5], points[17]));
  // Normalizar el pellizco pulgar-índice por el ancho de la palma para reducir
  // la dependencia de la distancia entre la mano y la cámara.
  const pinchRatio = distance2d(points[4], points[8]) / palmWidth;
  // Ángulos heurísticos respecto a la postura neutra; signos se pueden invertir
  // en config para adaptarlos a la orientación concreta de la cámara.
  const roll = Math.atan2(vx, Math.max(1e-6, -vy));
  const pitch = Math.atan2(vz / palmWidth, Math.max(1e-6, -vy / palmWidth));
  return { valid: true, extended, extendedCount, openPalm: extendedCount >= 3, fist: extendedCount <= 1, pinchRatio, roll, pitch, palmWidth };
}

export function calibrateNeutral(hands) {
  const bySide = Object.fromEntries((hands || []).map((hand) => [hand.side, handFeatures(hand)]));
  if (!bySide.Left?.valid || !bySide.Right?.valid || !bySide.Left.openPalm || !bySide.Right.openPalm) {
    return { ok: false, message: 'Muestra ambas palmas abiertas para calibrar el centro.' };
  }
  return { ok: true, neutral: {
    Left: { roll: bySide.Left.roll, pitch: bySide.Left.pitch },
    Right: { roll: bySide.Right.roll, pitch: bySide.Right.pitch },
  } };
}

function classifyOne(hand, neutral, threshold, pinchThreshold) {
  const feature = handFeatures(hand);
  if (!feature.valid) return { state: 'invalid', command: null, confidence: null };
  if (feature.fist) return { state: 'fist', command: null, confidence: 1 };
  if (feature.pinchRatio <= pinchThreshold) return { state: 'pinch', command: null, confidence: null };
  if (!feature.openPalm) return { state: 'ambiguous', command: null, confidence: null };
  const base = neutral?.[hand.side] || { roll: 0, pitch: 0 };
  const roll = wrapAngle(feature.roll - base.roll);
  const pitch = wrapAngle(feature.pitch - base.pitch);
  const absRoll = Math.abs(roll), absPitch = Math.abs(pitch);
  const magnitude = Math.max(absRoll, absPitch);
  if (magnitude < threshold) return { state: 'neutral', command: null, confidence: Math.min(1, magnitude / threshold) };
  let command;
  if (absPitch >= absRoll) command = hand.side === 'Left' ? (pitch > 0 ? 'advance' : 'reverse') : (pitch > 0 ? 'armUp' : 'armDown');
  else command = hand.side === 'Left' ? (roll > 0 ? 'turnRight' : 'turnLeft') : (roll > 0 ? 'bucketClose' : 'bucketOpen');
  return { state: 'active', command, confidence: Math.max(0, Math.min(1, (magnitude - threshold) / (Math.PI / 2 - threshold))) };
}

export function analyzeHands(hands, neutral = null, threshold = 0.32, pinchThreshold = 0.28) {
  const left = (hands || []).find((hand) => hand.side === 'Left');
  const right = (hands || []).find((hand) => hand.side === 'Right');
  const leftState = left ? classifyOne(left, neutral, threshold, pinchThreshold) : { state: 'missing', command: null, confidence: null };
  const rightState = right ? classifyOne(right, neutral, threshold, pinchThreshold) : { state: 'missing', command: null, confidence: null };
  const result = (candidate, extra = {}) => ({ candidate, emergency: false, conflict: false, ambiguous: false, trackingLost: false, left: leftState, right: rightState, confidence: 1, ...extra });
  if (leftState.state === 'fist' && rightState.state === 'fist') return result('STOP', { emergency: true });
  if (!left || !right) return { candidate: null, emergency: false, conflict: false, ambiguous: false, trackingLost: true, left: leftState, right: rightState, confidence: null };
  // Gestos combinados para acciones auxiliares: ambas pinzas ejecutan la demo
  // seleccionada; un puño y la otra palma quieta activan LED o sonido.
  if (leftState.state === 'pinch' && rightState.state === 'pinch') return result('DEMO');
  if (leftState.state === 'fist' && rightState.state === 'neutral') return result('LED');
  if (rightState.state === 'fist' && leftState.state === 'neutral') return result('SOUND');
  if (leftState.state === 'fist' || rightState.state === 'fist' || leftState.state === 'pinch' || rightState.state === 'pinch' || leftState.state === 'ambiguous' || rightState.state === 'ambiguous' || leftState.state === 'invalid' || rightState.state === 'invalid') {
    return { candidate: null, emergency: false, conflict: false, ambiguous: true, trackingLost: false, left: leftState, right: rightState, confidence: null };
  }
  const active = [leftState.command, rightState.command].filter(Boolean);
  if (active.length > 1) return { candidate: null, emergency: false, conflict: true, ambiguous: false, trackingLost: false, left: leftState, right: rightState, confidence: null };
  return { candidate: active[0] || null, emergency: false, conflict: false, ambiguous: false, trackingLost: false, left: leftState, right: rightState, confidence: active.length ? (leftState.command ? leftState.confidence : rightState.confidence) : null };
}
