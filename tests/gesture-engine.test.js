import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHands, calibrateNeutral, handFeatures } from '../js/gesture-engine.js';

function syntheticHand(side, { x = 0, z = 0, fist = false, pinch = false } = {}) {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  points[0] = { x: 0.5, y: 0.82, z: 0 };
  for (const [finger, mcp, pip, tip] of [[0,5,6,8],[1,9,10,12],[2,13,14,16],[3,17,18,20]]) {
    const fx = 0.34 + finger * 0.1;
    points[mcp] = { x: fx, y: 0.62, z: 0 };
    points[pip] = { x: fx, y: fist ? 0.54 : 0.45, z: 0 };
    points[tip] = { x: fx, y: fist ? 0.65 : 0.28, z: 0 };
  }
  points[4] = pinch ? { ...points[8] } : { x: 0.8, y: 0.5, z: 0 };
  points[9] = { ...points[9] };
  const world = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  world[0] = { x: 0, y: 0, z: 0 };
  world[9] = { x, y: -1, z };
  return { side, landmarks: points, worldLandmarks: world };
}

test('calibración acepta dos palmas abiertas y rechaza una sola mano', () => {
  const result = calibrateNeutral([syntheticHand('Left'), syntheticHand('Right')]);
  assert.equal(result.ok, true);
  assert.equal(calibrateNeutral([syntheticHand('Left')]).ok, false);
});

test('landmarks sintéticos cubren los ocho movimientos direccionales', () => {
  const neutral = { Left: { roll: 0, pitch: 0 }, Right: { roll: 0, pitch: 0 } };
  const classify = (hand) => analyzeHands([hand, syntheticHand(hand.side === 'Left' ? 'Right' : 'Left')], neutral).candidate;
  assert.equal(classify(syntheticHand('Left', { z: 0.55 })), 'advance');
  assert.equal(classify(syntheticHand('Left', { z: -0.55 })), 'reverse');
  assert.equal(classify(syntheticHand('Left', { x: 0.55 })), 'turnRight');
  assert.equal(classify(syntheticHand('Left', { x: -0.55 })), 'turnLeft');
  assert.equal(classify(syntheticHand('Right', { z: 0.55 })), 'armUp');
  assert.equal(classify(syntheticHand('Right', { z: -0.55 })), 'armDown');
  assert.equal(classify(syntheticHand('Right', { x: -0.55 })), 'bucketOpen');
  assert.equal(classify(syntheticHand('Right', { x: 0.55 })), 'bucketClose');
  assert.equal(handFeatures(syntheticHand('Left')).openPalm, true);
  assert.ok(handFeatures(syntheticHand('Left', { pinch: true })).pinchRatio < 0.28);
});

test('conflicto, puño individual ambiguo y dos puños STOP inmediato', () => {
  const neutral = { Left: { roll: 0, pitch: 0 }, Right: { roll: 0, pitch: 0 } };
  assert.equal(analyzeHands([syntheticHand('Left', { z: 0.6 }), syntheticHand('Right', { z: 0.6 })], neutral).conflict, true);
  const oneFist = analyzeHands([syntheticHand('Left', { fist: true }), syntheticHand('Right')], neutral);
  assert.equal(oneFist.emergency, false);
  assert.equal(oneFist.ambiguous, true);
  assert.equal(analyzeHands([syntheticHand('Left', { fist: true }), syntheticHand('Right', { fist: true })], neutral).emergency, true);
});

test('pérdida de cualquiera de las manos no produce movimiento', () => {
  const neutral = { Left: { roll: 0, pitch: 0 }, Right: { roll: 0, pitch: 0 } };
  const result = analyzeHands([syntheticHand('Left', { z: 0.55 })], neutral);
  assert.equal(result.candidate, null);
  assert.equal(result.trackingLost, true);
});
