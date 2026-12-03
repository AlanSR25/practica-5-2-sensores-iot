/**
 * sensors-engine.test.mjs - Pruebas unitarias de orientación, sacudida y control de seguridad.
 * Ejecutar con: node tests/sensors-engine.test.mjs
 */

import assert from "node:assert/strict";
import {
  OrientationFilter,
  buildOrientationCalibration,
  circularAngleDiff,
  evaluateOrientation,
  transformAxesForScreen,
} from "../js/orientation-engine.js";
import { ShakeDetector, projectLinearAccelToWorldZ } from "../js/shake-engine.js";
import { CommandController, SystemState } from "../js/command-controller.js";
import { CONFIG } from "../js/config.js";

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// --- 1. ORIENTACIÓN Y CRUCE CIRCULAR 359° / 0° ---
test("O01: Diferencia circular de alpha resuelve cruce 359° <-> 0°", () => {
  assert.equal(circularAngleDiff(2, 358), 4);
  assert.equal(circularAngleDiff(358, 2), -4);
  assert.equal(circularAngleDiff(15, 350), 25);
  assert.equal(circularAngleDiff(340, 5), -25);
});

test("O02: Posición calibrada dentro de zona muerta -> NEUTRAL", () => {
  const cal = buildOrientationCalibration({ alpha: 358, beta: 30, gamma: 2, screenAngle: 0 });
  const res = evaluateOrientation({ valid: true, alpha: 3, beta: 34, gamma: -3 }, cal);
  assert.equal(res.gesture, "NEUTRAL");
  assert.equal(res.isNeutral, true);
});

test("O03: Inclinación adelante (Δbeta negativo) -> AVANZAR y atrás -> RETROCEDER", () => {
  const cal = { alpha: 0, beta: 30, gamma: 0 };
  const fwd = evaluateOrientation({ valid: true, alpha: 0, beta: 10, gamma: 0 }, cal);
  const back = evaluateOrientation({ valid: true, alpha: 0, beta: 50, gamma: 0 }, cal);
  assert.equal(fwd.gesture, "AVANZAR");
  assert.equal(back.gesture, "RETROCEDER");
});

test("O04: Inclinación lateral (Δgamma) -> GIRAR_IZQUIERDA / GIRAR_DERECHA", () => {
  const cal = { alpha: 0, beta: 20, gamma: 0 };
  const izq = evaluateOrientation({ valid: true, alpha: 0, beta: 20, gamma: -22 }, cal);
  const der = evaluateOrientation({ valid: true, alpha: 0, beta: 20, gamma: 22 }, cal);
  assert.equal(izq.gesture, "GIRAR_IZQUIERDA");
  assert.equal(der.gesture, "GIRAR_DERECHA");
});

test("O05: Rotación horizontal alpha cruzando 359°/0° -> CABINA_IZQUIERDA / CABINA_DERECHA", () => {
  const cal = { alpha: 355, beta: 20, gamma: 0 };
  const izq = evaluateOrientation({ valid: true, alpha: 20, beta: 20, gamma: 0 }, cal); // +25°
  const der = evaluateOrientation({ valid: true, alpha: 330, beta: 20, gamma: 0 }, cal); // -25°
  assert.equal(izq.gesture, "CABINA_IZQUIERDA");
  assert.equal(der.gesture, "CABINA_DERECHA");
});

test("O06: Conflicto simultáneo (beta + gamma activos) -> CONFLICT / immediateStop", () => {
  const cal = { alpha: 0, beta: 20, gamma: 0 };
  const res = evaluateOrientation({ valid: true, alpha: 0, beta: 0, gamma: 25 }, cal);
  assert.equal(res.gesture, "CONFLICT");
  assert.equal(res.conflict, true);
  assert.equal(res.immediateStop, true);
});

test("O07: Transformación de ejes para pantalla horizontal (90° y 270°)", () => {
  const rot90 = transformAxesForScreen(10, 20, 90);
  assert.deepEqual(rot90, { beta: -20, gamma: 10 });
  const rot270 = transformAxesForScreen(10, 20, 270);
  assert.deepEqual(rot270, { beta: 20, gamma: -10 });
});

test("O08: Filtro EMA rechaza valores null, muestras atrasadas y suaviza ruido", () => {
  const f = new OrientationFilter(0.35);
  assert.equal(f.update({ valid: false, beta: null, gamma: null, timestampMs: 100 }).valid, false);
  const s1 = f.update({ valid: true, alpha: 359, beta: 20, gamma: 0, timestampMs: 200 });
  assert.equal(s1.valid, true);
  // Muestra atrasada (ts 150 < 200)
  assert.equal(f.update({ valid: true, alpha: 10, beta: 40, gamma: 0, timestampMs: 150 }).stale, true);
  // Ruido breve no debe saltar instantáneamente al pico
  const s2 = f.update({ valid: true, alpha: 1, beta: 40, gamma: 0, timestampMs: 250 });
  assert.ok(s2.beta > 20 && s2.beta < 30, `EMA esperaba beta suavizado, obtenido ${s2.beta}`);
});

// --- 2. SACUDIDA VERTICAL (ACELERACIÓN + FRENADO + COOLDOWN) ---
test("S01: Proyección al eje vertical del mundo (teléfono horizontal y vertical)", () => {
  // Horizontal (beta=0, gamma=0): eje vertical del mundo = az
  assert.equal(projectLinearAccelToWorldZ({ x: 0, y: 0, z: 7 }, { beta: 0, gamma: 0 }), 7);
  // Vertical erguido (beta=90, gamma=0): eje vertical del mundo = ay
  assert.equal(projectLinearAccelToWorldZ({ x: 0, y: 7, z: 0 }, { beta: 90, gamma: 0 }), 7);
});

test("S02: Sacudida arriba + frenado contrario dispara SUBIR_PALA una sola vez y bloquea 800ms", () => {
  const det = new ShakeDetector({ thresholdMs2: 5, brakeMinMs: 80, brakeMaxMs: 320, cooldownMs: 800 });
  const ori = { valid: true, beta: 0, gamma: 0 };

  // Fase 1: impulso arriba +7 m/s²
  const r1 = det.update({ linear: { x: 0, y: 0, z: 7.0 }, orientation: ori, timestampMs: 1000 });
  assert.equal(r1.detected, false);
  assert.equal(r1.phase, "WAITING_BRAKE");

  // Fase 2: frenado contrario -4.5 m/s² a los 150 ms -> confirma SUBIR_PALA
  const r2 = det.update({ linear: { x: 0, y: 0, z: -4.5 }, orientation: ori, timestampMs: 1150 });
  assert.equal(r2.detected, true);
  assert.equal(r2.gesture, "SUBIR_PALA");

  // Rebote fuerte durante cooldown (800 ms) NO debe disparar BAJAR_PALA
  const r3 = det.update({ linear: { x: 0, y: 0, z: -8.0 }, orientation: ori, timestampMs: 1400 });
  assert.equal(r3.detected, false);
  assert.equal(r3.phase, "COOLDOWN");
});

test("S03: Sacudida abajo + frenado contrario dispara BAJAR_PALA", () => {
  const det = new ShakeDetector({ thresholdMs2: 5, brakeMinMs: 80, brakeMaxMs: 320, cooldownMs: 800 });
  const ori = { valid: true, beta: 0, gamma: 0 };
  det.update({ linear: { x: 0, y: 0, z: -6.5 }, orientation: ori, timestampMs: 2000 });
  const r2 = det.update({ linear: { x: 0, y: 0, z: 3.5 }, orientation: ori, timestampMs: 2180 });
  assert.equal(r2.detected, true);
  assert.equal(r2.gesture, "BAJAR_PALA");
});

// --- 3. CONTROLADOR DE SEGURIDAD (NEUTRAL, DEAD-MAN SWITCH, PULSO 500ms, ERROR) ---
test("C01: Exige posición NEUTRAL antes de armar envío real", () => {
  const ctrl = new CommandController({ gestureToCode: CONFIG.GESTURE_TO_CODE });
  ctrl.iniciar({ local: true });
  assert.throws(() => ctrl.armar({ isNeutral: false }), /NEUTRAL/i);
  ctrl.armar({ isNeutral: true });
  assert.equal(ctrl.armed, true);
});

test("C02: Habilitación mantenida (Dead-man switch) y estabilidad 250ms sin ráfagas", async () => {
  const emitted = [];
  const ctrl = new CommandController({
    confirmHoldMs: 250,
    gestureToCode: CONFIG.GESTURE_TO_CODE,
    onCommandEvent: (e) => emitted.push(e),
  });
  ctrl.iniciar({ local: true });

  const evFwd = { gesture: "AVANZAR", isNeutral: false, conflict: false, immediateStop: false };
  // Sin mantener presionado, no debe mover
  ctrl.actualizar(evFwd, 1000);
  ctrl.actualizar(evFwd, 1400);
  assert.equal(emitted.length, 0);

  // Manteniendo presionado, espera 250ms y emite 1 vez
  await ctrl.setHoldEnabled(true);
  ctrl.actualizar(evFwd, 1500);
  ctrl.actualizar(evFwd, 1760);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].commandName, "AVANZAR");

  // Al soltar botón, emite DETENER inmediato
  await ctrl.setHoldEnabled(false);
  assert.equal(emitted.length, 2);
  assert.equal(emitted[1].commandName, "DETENER");
});

test("C03: Sacudida emite pulso de 500ms seguido de DETENER automático", () => {
  const emitted = [];
  let scheduledFn = null;
  const ctrl = new CommandController({
    shakePulseMs: 500,
    gestureToCode: CONFIG.GESTURE_TO_CODE,
    onCommandEvent: (e) => emitted.push(e),
    scheduleTimer: (fn) => {
      scheduledFn = fn;
      return 1;
    },
    clearTimer: () => {
      scheduledFn = null;
    },
  });
  ctrl.iniciar({ local: true });
  ctrl.setHoldEnabled(true);

  ctrl.onShakeDetected("SUBIR_PALA");
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].commandName, "SUBIR_PALA");

  // Simular cumplimiento de 500ms -> debe emitir DETENER
  assert.ok(scheduledFn, "Debe programar timer de 500ms");
  scheduledFn();
  assert.equal(emitted.length, 2);
  assert.equal(emitted[1].commandName, "DETENER");
});

test("C04: Error HTTP en modo armado desarma y exige rearme manual", async () => {
  const ctrl = new CommandController({
    gestureToCode: CONFIG.GESTURE_TO_CODE,
    commandAdapter: {
      async sendCommand() {
        throw new Error("HTTP 503");
      },
    },
  });
  ctrl.iniciar({ local: true });
  ctrl.armar({ isNeutral: true });
  await ctrl._emitCommand("AVANZAR", "TEST_FAIL");
  assert.equal(ctrl.armed, false);
  assert.equal(ctrl.state, SystemState.ERROR);
});

let passed = 0;
for (const t of tests) {
  try {
    await t.fn();
    console.log(`[PASS] ${t.name}`);
    passed += 1;
  } catch (err) {
    console.error(`[FAIL] ${t.name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log(`\nResumen: ${passed}/${tests.length} pruebas unitarias aprobadas.`);
