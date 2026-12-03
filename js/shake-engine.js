/**
 * shake-engine.js - Motor PURO de detección de sacudida vertical (arriba/abajo) para pala.
 * - Proyecta la aceleración lineal del teléfono al eje vertical del mundo usando (beta, gamma).
 * - Reconoce la primera fase de aceleración (>= 5 m/s²) y su frenado contrario (ventana 80–320 ms)
 *   para evitar interpretar el frenado como una segunda orden contraria.
 * - Aplica bloqueo (cooldown 800 ms) tras cada disparo.
 */

export const DEFAULT_SHAKE_OPTIONS = {
  thresholdMs2: 5.0,
  brakeRatio: 0.4,       // Frenado contrario mínimo (40% del umbral)
  brakeMinMs: 80,        // Ventana de frenado: 100–300 ms nominal (tolerancia 80–320 ms)
  brakeMaxMs: 320,
  cooldownMs: 800,       // Bloqueo anti-doble disparo
};

/**
 * Proyecta el vector de aceleración lineal (ax, ay, az) del marco del teléfono
 * al eje vertical del mundo (Z mundo, positivo hacia arriba) usando beta y gamma.
 * Nota: con el teléfono horizontal boca arriba (beta=0, gamma=0), worldZ === az.
 */
export function projectLinearAccelToWorldZ(linear, orientation) {
  if (!linear || !Number.isFinite(linear.x) || !Number.isFinite(linear.y) || !Number.isFinite(linear.z)) {
    return null;
  }
  const betaRad = ((orientation?.beta ?? 0) * Math.PI) / 180;
  const gammaRad = ((orientation?.gamma ?? 0) * Math.PI) / 180;

  // Componentes del vector unitario vertical del mundo en el marco del dispositivo (W3C DeviceOrientation)
  const ux = -Math.cos(betaRad) * Math.sin(gammaRad);
  const uy = Math.sin(betaRad);
  const uz = Math.cos(betaRad) * Math.cos(gammaRad);

  const worldZ = linear.x * ux + linear.y * uy + linear.z * uz;
  return Number(worldZ.toFixed(3));
}

export class ShakeDetector {
  constructor(options = {}) {
    this.options = { ...DEFAULT_SHAKE_OPTIONS, ...options };
    this.phase = "IDLE"; // IDLE | WAITING_BRAKE | COOLDOWN
    this.firstSign = 0;  // +1 (arriba -> SUBIR_PALA) | -1 (abajo -> BAJAR_PALA)
    this.firstPeakMs = 0;
    this.cooldownUntilMs = 0;
    this.lastTimestampMs = -Infinity;
  }

  setThreshold(thresholdMs2) {
    if (Number.isFinite(thresholdMs2)) {
      this.options.thresholdMs2 = Math.max(2.0, thresholdMs2);
    }
  }

  reset() {
    this.phase = "IDLE";
    this.firstSign = 0;
    this.firstPeakMs = 0;
    this.cooldownUntilMs = 0;
    this.lastTimestampMs = -Infinity;
  }

  isSuspendingOrientation(nowMs) {
    return this.phase === "WAITING_BRAKE" || nowMs < this.cooldownUntilMs;
  }

  /**
   * Procesa una muestra de aceleración lineal + orientación válida en tiempo monotónico.
   * Devuelve { detected: true, gesture: "SUBIR_PALA"|"BAJAR_PALA", worldZ } solo al confirmar
   * la primera fase + frenado contrario.
   */
  update({ linear, orientation, shakeReliable = true, timestampMs }) {
    if (!shakeReliable || !linear || !orientation || !orientation.valid) {
      return { detected: false, worldZ: null, phase: this.phase, reason: "Datos inerciales no fiables" };
    }

    const ts = Number.isFinite(timestampMs) ? timestampMs : this.lastTimestampMs + 1;
    if (ts < this.lastTimestampMs) {
      return { detected: false, worldZ: null, phase: this.phase, stale: true, reason: "Muestra atrasada" };
    }
    this.lastTimestampMs = ts;

    const worldZ = projectLinearAccelToWorldZ(linear, orientation);
    if (worldZ === null) {
      return { detected: false, worldZ: null, phase: this.phase, reason: "Proyección inválida" };
    }

    const { thresholdMs2, brakeRatio, brakeMinMs, brakeMaxMs, cooldownMs } = this.options;

    // 1. Si estamos en cooldown (800 ms), ignorar el frenado y rebotes posteriores
    if (this.phase === "COOLDOWN") {
      if (ts >= this.cooldownUntilMs) {
        this.phase = "IDLE";
      } else {
        return { detected: false, worldZ, phase: "COOLDOWN", reason: "Bloqueo anti-rebote activo" };
      }
    }

    // 2. Estado IDLE: esperar primera fase de aceleración vertical que supere el umbral (5 m/s²)
    if (this.phase === "IDLE") {
      if (Math.abs(worldZ) >= thresholdMs2) {
        this.phase = "WAITING_BRAKE";
        this.firstSign = worldZ > 0 ? 1 : -1;
        this.firstPeakMs = ts;
        return {
          detected: false,
          worldZ,
          phase: "WAITING_BRAKE",
          reason: `Primera fase vertical (${worldZ > 0 ? "ARRIBA" : "ABAJO"} ${worldZ} m/s²), esperando frenado`,
        };
      }
      return { detected: false, worldZ, phase: "IDLE", reason: "Reposo vertical" };
    }

    // 3. Estado WAITING_BRAKE: validar frenado contrario dentro de ventana [brakeMinMs, brakeMaxMs]
    const dt = ts - this.firstPeakMs;
    if (dt > brakeMaxMs) {
      this.phase = "IDLE";
      this.firstSign = 0;
      return { detected: false, worldZ, phase: "IDLE", reason: "Ventana de frenado expirada (no fue sacudida)" };
    }

    const oppositeBrakeThreshold = thresholdMs2 * brakeRatio;
    const isOppositeBrake =
      (this.firstSign === 1 && worldZ <= -oppositeBrakeThreshold) ||
      (this.firstSign === -1 && worldZ >= oppositeBrakeThreshold);

    if (dt >= brakeMinMs && isOppositeBrake) {
      const gesture = this.firstSign === 1 ? "SUBIR_PALA" : "BAJAR_PALA";
      this.phase = "COOLDOWN";
      this.cooldownUntilMs = ts + cooldownMs;
      this.firstSign = 0;
      return {
        detected: true,
        gesture,
        worldZ,
        phase: "COOLDOWN",
        reason: `Sacudida confirmada (${gesture}) con frenado en ${Math.round(dt)} ms`,
      };
    }

    return { detected: false, worldZ, phase: "WAITING_BRAKE", reason: `Esperando frenado (${Math.round(dt)} ms)` };
  }
}
