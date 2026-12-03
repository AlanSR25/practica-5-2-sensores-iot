/**
 * sensor-manager.js - Lectura segura de DeviceOrientationEvent y DeviceMotionEvent.
 * - Solicita permisos iOS (requestPermission) desde gesto de usuario.
 * - Maneja ausencia de API, permisos denegados, valores null y marcas de tiempo monotónicas.
 * - Si event.acceleration es null, estima gravedad mediante filtro pasa-bajas validado sobre
 *   accelerationIncludingGravity; si tampoco es fiable, deshabilita sacudidas.
 */

export class SensorManager {
  constructor({ onOrientation = null, onMotion = null, onStatusChange = null } = {}) {
    this.onOrientation = onOrientation;
    this.onMotion = onMotion;
    this.onStatusChange = onStatusChange;

    this.active = false;
    this.lastOrientationTs = 0;
    this.lastMotionTs = 0;

    // Estimación de gravedad cuando event.acceleration es null
    this.gravityEst = { x: 0, y: 0, z: 9.81 };
    this.gravityWarmupCount = 0;
    this.shakeReliable = false;
    this.accelSource = "Sin datos";

    this._boundOrientation = this._handleOrientation.bind(this);
    this._boundMotion = this._handleMotion.bind(this);
  }

  getScreenAngle() {
    if (typeof window === "undefined") return 0;
    if (window.screen?.orientation && typeof window.screen.orientation.angle === "number") {
      return window.screen.orientation.angle;
    }
    if (typeof window.orientation === "number") {
      return window.orientation;
    }
    return 0;
  }

  isSecureContextOk() {
    return typeof window !== "undefined" && (window.isSecureContext || location.hostname === "localhost" || location.hostname === "127.0.0.1");
  }

  isApiAvailable() {
    return typeof window !== "undefined" && ("DeviceOrientationEvent" in window || "DeviceMotionEvent" in window);
  }

  async requestPermissionsAndStart() {
    if (!this.isSecureContextOk()) {
      throw new Error("Los sensores requieren contexto seguro HTTPS (GitHub Pages o localhost).");
    }
    if (!this.isApiAvailable()) {
      throw new Error("Este navegador no expone DeviceOrientationEvent ni DeviceMotionEvent.");
    }

    // Solicitud explícita requerida por iOS Safari (13+) desde evento de clic
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      const resOri = await DeviceOrientationEvent.requestPermission();
      if (resOri !== "granted") {
        throw new Error("Permiso de giroscopio (DeviceOrientation) denegado por el usuario.");
      }
    }

    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      const resMot = await DeviceMotionEvent.requestPermission();
      if (resMot !== "granted") {
        throw new Error("Permiso de acelerómetro (DeviceMotion) denegado por el usuario.");
      }
    }

    this.gravityWarmupCount = 0;
    this.shakeReliable = false;
    this.accelSource = "Esperando muestras...";
    this.active = true;

    window.addEventListener("deviceorientation", this._boundOrientation, true);
    window.addEventListener("devicemotion", this._boundMotion, true);
    this.onStatusChange?.("ACTIVE", "Listeners registrados");
  }

  stop() {
    this.active = false;
    window.removeEventListener("deviceorientation", this._boundOrientation, true);
    window.removeEventListener("devicemotion", this._boundMotion, true);
    this.shakeReliable = false;
    this.accelSource = "Inactivo";
    this.onStatusChange?.("INACTIVE", "Listeners retirados");
  }

  _nextMonotonicTs(prevTs) {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    return Math.max(now, prevTs + 0.1);
  }

  _handleOrientation(ev) {
    if (!this.active) return;
    if (ev.alpha === null && ev.beta === null && ev.gamma === null) {
      this.onOrientation?.({ valid: false, alpha: null, beta: null, gamma: null, screenAngle: this.getScreenAngle(), timestampMs: this._nextMonotonicTs(this.lastOrientationTs) });
      return;
    }

    const ts = this._nextMonotonicTs(this.lastOrientationTs);
    this.lastOrientationTs = ts;

    this.onOrientation?.({
      valid: Number.isFinite(ev.beta) && Number.isFinite(ev.gamma),
      alpha: Number.isFinite(ev.alpha) ? ev.alpha : 0,
      beta: Number.isFinite(ev.beta) ? ev.beta : null,
      gamma: Number.isFinite(ev.gamma) ? ev.gamma : null,
      absolute: Boolean(ev.absolute),
      screenAngle: this.getScreenAngle(),
      timestampMs: ts,
    });
  }

  _handleMotion(ev) {
    if (!this.active) return;
    const ts = this._nextMonotonicTs(this.lastMotionTs);
    this.lastMotionTs = ts;

    const acc = ev.acceleration;
    const accG = ev.accelerationIncludingGravity;
    const rot = ev.rotationRate;

    let linear = null;
    if (acc && Number.isFinite(acc.x) && Number.isFinite(acc.y) && Number.isFinite(acc.z)) {
      linear = { x: acc.x, y: acc.y, z: acc.z };
      this.shakeReliable = true;
      this.accelSource = "acceleration (sin gravedad)";
    } else if (accG && Number.isFinite(accG.x) && Number.isFinite(accG.y) && Number.isFinite(accG.z)) {
      // Filtro pasa-bajas validado para estimar gravedad cuando acceleration es null
      const alpha = 0.8;
      if (this.gravityWarmupCount === 0) {
        this.gravityEst = { x: accG.x, y: accG.y, z: accG.z };
      } else {
        this.gravityEst.x = alpha * this.gravityEst.x + (1 - alpha) * accG.x;
        this.gravityEst.y = alpha * this.gravityEst.y + (1 - alpha) * accG.y;
        this.gravityEst.z = alpha * this.gravityEst.z + (1 - alpha) * accG.z;
      }
      this.gravityWarmupCount += 1;
      const gMag = Math.hypot(this.gravityEst.x, this.gravityEst.y, this.gravityEst.z);
      // Validar que la magnitud estimada esté cerca de 1g (7.5–12.0 m/s²)
      this.shakeReliable = this.gravityWarmupCount >= 5 && gMag >= 7.5 && gMag <= 12.0;
      this.accelSource = this.shakeReliable ? "gravedad estimada (validada)" : "calibrando gravedad...";
      linear = {
        x: accG.x - this.gravityEst.x,
        y: accG.y - this.gravityEst.y,
        z: accG.z - this.gravityEst.z,
      };
    } else {
      this.shakeReliable = false;
      this.accelSource = "no fiable (null)";
    }

    this.onMotion?.({
      valid: Boolean(linear),
      shakeReliable: this.shakeReliable,
      source: this.accelSource,
      linear,
      includingGravity: accG ? { x: accG.x, y: accG.y, z: accG.z } : null,
      rotationRate: rot ? { alpha: rot.alpha, beta: rot.beta, gamma: rot.gamma } : null,
      timestampMs: ts,
    });
  }
}
