/**
 * orientation-engine.js - Motor PURO de interpretación de orientación (alpha, beta, gamma).
 * Sin dependencias de DOM ni red.
 * - Normalización circular de alpha a [-180°, +180°] (manejo exacto del cruce 359°/0°).
 * - Transformación de ejes por orientación de pantalla (0°, 90°, -90°/270°, 180°).
 * - Filtro pasa-bajas EMA contra ruido, zona muerta (10° orugas, 15° cabina) e histéresis.
 */

export const DEFAULT_ORIENTATION_OPTIONS = {
  trackDeadzoneDeg: 10,
  cabinDeadzoneDeg: 15,
  hysteresisDeg: 3,
  emaAlpha: 0.35,
};

/**
 * Diferencia angular circular normalizada al rango [-180°, +180°].
 * Ejemplo: circularAngleDiff(2, 358) === +4; circularAngleDiff(358, 2) === -4.
 */
export function circularAngleDiff(currentDeg, referenceDeg) {
  let diff = ((currentDeg - referenceDeg + 540) % 360) - 180;
  if (diff === -180) diff = 180;
  return Number(diff.toFixed(2));
}

/**
 * Normaliza beta y gamma según la orientación física de pantalla (portrait/landscape).
 */
export function transformAxesForScreen(beta, gamma, screenAngle = 0) {
  const normAngle = ((screenAngle % 360) + 360) % 360;
  if (normAngle === 90) {
    return { beta: -gamma, gamma: beta };
  }
  if (normAngle === 270) {
    return { beta: gamma, gamma: -beta };
  }
  if (normAngle === 180) {
    return { beta: -beta, gamma: -gamma };
  }
  return { beta, gamma };
}

/**
 * Construye una calibración neutral a partir de una muestra válida.
 */
export function buildOrientationCalibration(sample) {
  if (!sample || !Number.isFinite(sample.beta) || !Number.isFinite(sample.gamma)) {
    return null;
  }
  const axes = transformAxesForScreen(sample.beta, sample.gamma, sample.screenAngle || 0);
  return {
    alpha: Number.isFinite(sample.alpha) ? sample.alpha : 0,
    beta: axes.beta,
    gamma: axes.gamma,
    calibratedAt: Date.now(),
  };
}

/**
 * Filtro pasa-bajas EMA determinista que rechaza muestras null o fuera de orden (atrasadas).
 */
export class OrientationFilter {
  constructor(emaAlpha = 0.35) {
    this.emaAlpha = emaAlpha;
    this.state = null;
    this.lastTimestampMs = -Infinity;
  }

  reset() {
    this.state = null;
    this.lastTimestampMs = -Infinity;
  }

  update(sample) {
    if (!sample || !sample.valid || !Number.isFinite(sample.beta) || !Number.isFinite(sample.gamma)) {
      return { valid: false, reason: "Muestra de orientación inválida o null" };
    }
    const ts = Number.isFinite(sample.timestampMs) ? sample.timestampMs : this.lastTimestampMs + 1;
    if (ts < this.lastTimestampMs) {
      return { valid: false, stale: true, reason: "Muestra atrasada descartada" };
    }
    this.lastTimestampMs = ts;

    const axes = transformAxesForScreen(sample.beta, sample.gamma, sample.screenAngle || 0);
    const rawAlpha = Number.isFinite(sample.alpha) ? ((sample.alpha % 360) + 360) % 360 : 0;

    if (!this.state) {
      this.state = { alpha: rawAlpha, beta: axes.beta, gamma: axes.gamma };
    } else {
      const a = this.emaAlpha;
      // Suavizado circular para alpha evitando salto en 359° <-> 0°
      const dAlpha = circularAngleDiff(rawAlpha, this.state.alpha);
      this.state.alpha = (((this.state.alpha + a * dAlpha) % 360) + 360) % 360;
      this.state.beta = this.state.beta + a * (axes.beta - this.state.beta);
      this.state.gamma = this.state.gamma + a * (axes.gamma - this.state.gamma);
    }

    return {
      valid: true,
      alpha: Number(this.state.alpha.toFixed(2)),
      beta: Number(this.state.beta.toFixed(2)),
      gamma: Number(this.state.gamma.toFixed(2)),
      timestampMs: ts,
    };
  }
}

/**
 * Función pura de clasificación de inclinación/rotación respecto a la calibración neutral.
 */
export function evaluateOrientation(sample, calibration, options = {}, prevGesture = "NEUTRAL") {
  const opts = { ...DEFAULT_ORIENTATION_OPTIONS, ...options };

  if (!sample || !sample.valid || !Number.isFinite(sample.beta) || !Number.isFinite(sample.gamma)) {
    return {
      gesture: "INVALID",
      isNeutral: false,
      conflict: false,
      immediateStop: true,
      relAlpha: 0,
      relBeta: 0,
      relGamma: 0,
      reason: "Datos de orientación inválidos o ausentes",
    };
  }

  const ref = calibration || { alpha: 0, beta: 0, gamma: 0 };
  const relBeta = Number((sample.beta - ref.beta).toFixed(1));
  const relGamma = Number((sample.gamma - ref.gamma).toFixed(1));
  const relAlpha = Number(circularAngleDiff(sample.alpha ?? 0, ref.alpha ?? 0).toFixed(1));

  const trackDz = Number(opts.trackDeadzoneDeg ?? 10);
  const cabinDz = Number(opts.cabinDeadzoneDeg ?? 15);
  const hyst = Number(opts.hysteresisDeg ?? 3);

  const trackEnter = trackDz + hyst;
  const trackExit = Math.max(2, trackDz - hyst);
  const cabinEnter = cabinDz + hyst;
  const cabinExit = Math.max(3, cabinDz - hyst);

  const candidates = [];

  // 1. Eje Beta (adelante/atrás): inclinar punta del teléfono hacia adelante reduce beta (Δbeta negativo -> AVANZAR)
  if (relBeta <= -trackEnter || (prevGesture === "AVANZAR" && relBeta <= -trackExit)) {
    candidates.push({ gesture: "AVANZAR", axis: "beta", magnitude: Math.abs(relBeta), detail: `Δbeta ${relBeta}°` });
  } else if (relBeta >= trackEnter || (prevGesture === "RETROCEDER" && relBeta >= trackExit)) {
    candidates.push({ gesture: "RETROCEDER", axis: "beta", magnitude: Math.abs(relBeta), detail: `Δbeta +${relBeta}°` });
  }

  // 2. Eje Gamma (inclinación lateral izquierda/derecha -> orugas)
  if (relGamma <= -trackEnter || (prevGesture === "GIRAR_IZQUIERDA" && relGamma <= -trackExit)) {
    candidates.push({ gesture: "GIRAR_IZQUIERDA", axis: "gamma", magnitude: Math.abs(relGamma), detail: `Δgamma ${relGamma}°` });
  } else if (relGamma >= trackEnter || (prevGesture === "GIRAR_DERECHA" && relGamma >= trackExit)) {
    candidates.push({ gesture: "GIRAR_DERECHA", axis: "gamma", magnitude: Math.abs(relGamma), detail: `Δgamma +${relGamma}°` });
  }

  // 3. Eje Alpha circular (rotación horizontal relativa -> giro de cabina)
  if (relAlpha >= cabinEnter || (prevGesture === "CABINA_IZQUIERDA" && relAlpha >= cabinExit)) {
    candidates.push({ gesture: "CABINA_IZQUIERDA", axis: "alpha", magnitude: Math.abs(relAlpha), detail: `Δalpha +${relAlpha}°` });
  } else if (relAlpha <= -cabinEnter || (prevGesture === "CABINA_DERECHA" && relAlpha <= -cabinExit)) {
    candidates.push({ gesture: "CABINA_DERECHA", axis: "alpha", magnitude: Math.abs(relAlpha), detail: `Δalpha ${relAlpha}°` });
  }

  // Conflicto: dos o más ejes activos simultáneamente -> DETENER por seguridad
  if (candidates.length > 1) {
    const names = candidates.map((c) => c.gesture).join(" + ");
    return {
      gesture: "CONFLICT",
      isNeutral: false,
      conflict: true,
      immediateStop: true,
      relAlpha,
      relBeta,
      relGamma,
      reason: `Conflicto simultáneo (${names}) → DETENER`,
    };
  }

  if (candidates.length === 1) {
    const c = candidates[0];
    return {
      gesture: c.gesture,
      isNeutral: false,
      conflict: false,
      immediateStop: false,
      relAlpha,
      relBeta,
      relGamma,
      reason: `${c.gesture} (${c.detail})`,
    };
  }

  return {
    gesture: "NEUTRAL",
    isNeutral: true,
    conflict: false,
    immediateStop: false,
    relAlpha,
    relBeta,
    relGamma,
    reason: "Dentro de zona muerta (Neutral)",
  };
}
