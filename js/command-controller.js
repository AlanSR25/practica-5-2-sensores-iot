/**
 * command-controller.js - Controlador determinista de seguridad, arbitraje y pulsos (Práctica 5.2).
 * SIN dependencias de DOM ni red directa (DIP: usa commandAdapter inyectable).
 * Listo para reutilizarse dentro de CONTROL (4.1) junto a Joystick y CV.
 */

export const SystemState = {
  DESARMADO: "DESARMADO",
  LOCAL: "LOCAL",
  ARMADO: "ARMADO",
  ENVIANDO: "ENVIANDO",
  ERROR: "ERROR",
};

export class CommandController {
  constructor({
    confirmHoldMs = 250,
    shakePulseMs = 500,
    gestureToCode = {},
    commandAdapter = null,
    onStateChange = null,
    onCommandEvent = null,
    scheduleTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
  } = {}) {
    this.confirmHoldMs = confirmHoldMs;
    this.shakePulseMs = shakePulseMs;
    this.gestureToCode = { ...gestureToCode };
    this.commandAdapter = commandAdapter;
    this.onStateChange = onStateChange;
    this.onCommandEvent = onCommandEvent;
    this.scheduleTimer = scheduleTimer;
    this.clearTimer = clearTimer;

    this.state = SystemState.DESARMADO;
    this.running = false;
    this.armed = false;           // false = LOCAL (simulación), true = envío real AWS
    this.holdEnabled = false;     // Habilitación mantenida (Dead-man switch)
    this.activeCommand = "DETENER";

    this.candidateGesture = null;
    this.candidateSinceMs = 0;

    // Suspensión de orientación tras sacudida + exigencia de retorno a neutral
    this.shakePulseActive = false;
    this.shakePulseTimer = null;
    this.requireNeutralReset = false;

    this.requestEpoch = 0;
    this.enabledCodes = null;
  }

  setEnabledCatalogCodes(codes) {
    this.enabledCodes = Array.isArray(codes) && codes.length > 0 ? new Set(codes.map(Number)) : null;
  }

  _setState(newState, detail = "") {
    if (this.state !== newState) {
      this.state = newState;
      this.onStateChange?.(newState, detail);
    }
  }

  iniciar({ local = true } = {}) {
    this.running = true;
    this.armed = !local;
    this.candidateGesture = null;
    this.requireNeutralReset = false;
    this._setState(local ? SystemState.LOCAL : SystemState.ARMADO, local ? "Modo simulación local" : "Armado");
  }

  setModoLocal() {
    this._cancelShakeTimer();
    this.armed = false;
    this.requestEpoch += 1;
    this.candidateGesture = null;
    this.activeCommand = "DETENER";
    this._setState(this.running ? SystemState.LOCAL : SystemState.DESARMADO, "Cambio a modo local");
  }

  armar({ isNeutral = false } = {}) {
    if (!this.running) {
      throw new Error("Activa los sensores antes de habilitar el envío real.");
    }
    if (!isNeutral) {
      throw new Error("Coloca el teléfono en posición NEUTRAL (o calibra) antes de armar el envío.");
    }
    this.armed = true;
    this.candidateGesture = null;
    this.requireNeutralReset = false;
    this.activeCommand = "DETENER";
    this._setState(SystemState.ARMADO, "Envío real armado (mantén presionado para mover)");
  }

  async setHoldEnabled(enabled, { allowRemoteStop = true } = {}) {
    const prev = this.holdEnabled;
    this.holdEnabled = Boolean(enabled);
    if (prev && !this.holdEnabled) {
      // Al soltar la habilitación mantenida: detener inmediatamente
      this.candidateGesture = null;
      this._cancelShakeTimer();
      this.requestEpoch += 1;
      if (this.activeCommand !== "DETENER") {
        await this._emitCommand("DETENER", "SOLTAR_HABILITACION", {
          force: true,
          forceRemote: this.armed && allowRemoteStop,
        });
      }
    }
  }

  async desarmar(motivo = "Desarmado de seguridad", intentarStopRemoto = false) {
    const estabaArmado = this.armed;
    this._cancelShakeTimer();
    this.armed = false;
    this.holdEnabled = false;
    this.requestEpoch += 1;
    this.candidateGesture = null;
    this.activeCommand = "DETENER";

    if (estabaArmado && intentarStopRemoto && this.commandAdapter) {
      try {
        await this._emitCommand("DETENER", `SAFETY_STOP:${motivo}`, { force: true, forceRemote: true });
      } catch {
        // No afirmar detención física si no hay red
      }
    }
    this._setState(SystemState.DESARMADO, motivo);
  }

  async detener(origen = "BOTON_DETENER_PRIORITARIO") {
    this._cancelShakeTimer();
    this.requestEpoch += 1;
    this.candidateGesture = null;
    this.requireNeutralReset = true;
    await this._emitCommand("DETENER", origen, { force: true });
    if (this.running) {
      this._setState(this.armed ? SystemState.ARMADO : SystemState.LOCAL, "Detenido por seguridad");
    }
  }

  /**
   * Dispara un pulso temporizado simulado (500 ms) para sacudida vertical (SUBIR_PALA / BAJAR_PALA)
   * seguido automáticamente de DETENER (9). Suspende orientación hasta volver a neutral.
   */
  onShakeDetected(gesture, origen = "SENSOR_SACUDIDA") {
    if (!this.running || !this.holdEnabled) {
      return { action: "IGNORED_HOLD_OFF" };
    }
    this._cancelShakeTimer();
    this.shakePulseActive = true;
    this.requireNeutralReset = true;
    this.candidateGesture = null;

    this._emitCommand(gesture, origen, { force: true });

    this.shakePulseTimer = this.scheduleTimer(() => {
      this.shakePulseTimer = null;
      this.shakePulseActive = false;
      this._emitCommand("DETENER", "FIN_PULSO_SACUDIDA", { force: true });
    }, this.shakePulseMs);

    return { action: "SHAKE_PULSE_STARTED", command: gesture, pulseMs: this.shakePulseMs };
  }

  /**
   * Controles táctiles para mecanismos restantes del catálogo (Luces 7, Grabar 8).
   */
  async enviarMecanismoDirecto(commandName, origen = "BOTON_TACTIL") {
    if (!this.running) {
      this.iniciar({ local: true });
    }
    await this._emitCommand(commandName, origen, { force: true });
  }

  /**
   * Evalúa muestra procesada por orientation-engine.js en tiempo nowMs.
   */
  actualizar(orientationEval, nowMs = Date.now(), { suspendOrientation = false } = {}) {
    if (!this.running || !orientationEval) return null;

    // Si estamos dentro de una sacudida o esperando pulso, suspender orientación
    if (this.shakePulseActive || suspendOrientation) {
      this.candidateGesture = null;
      return { action: "SUSPENDED_BY_SHAKE" };
    }

    // Si se exige volver a neutral tras sacudida o STOP
    if (this.requireNeutralReset) {
      if (orientationEval.isNeutral) {
        this.requireNeutralReset = false;
      } else {
        return { action: "WAITING_NEUTRAL_RESET" };
      }
    }

    // Sin habilitación mantenida (Dead-man switch), no permitir movimiento
    if (!this.holdEnabled) {
      this.candidateGesture = null;
      if (this.activeCommand !== "DETENER") {
        this._emitCommand("DETENER", "SIN_HABILITACION", { force: true });
      }
      return { action: "HOLD_REQUIRED" };
    }

    const { gesture, conflict, immediateStop, isNeutral } = orientationEval;

    // Conflicto o datos inválidos -> DETENER inmediato
    if (conflict || immediateStop || gesture === "INVALID") {
      this.candidateGesture = null;
      if (this.activeCommand !== "DETENER") {
        this._emitCommand("DETENER", conflict ? "SENSOR_CONFLICTO" : "SENSOR_DATOS_INVALIDOS", { force: true });
        return { action: "IMMEDIATE_STOP", command: "DETENER" };
      }
      return { action: "HOLD_STOP", command: "DETENER" };
    }

    // Posición neutral -> DETENER inmediato al regresar al centro
    if (isNeutral || gesture === "NEUTRAL") {
      this.candidateGesture = null;
      if (this.activeCommand !== "DETENER") {
        this._emitCommand("DETENER", "SENSOR_NEUTRAL", { force: true });
        return { action: "NEUTRAL_STOP", command: "DETENER" };
      }
      return { action: "NEUTRAL_IDLE", command: "DETENER" };
    }

    // Filtro temporal de estabilidad (250 ms) antes de emitir transición
    if (gesture !== this.candidateGesture) {
      this.candidateGesture = gesture;
      this.candidateSinceMs = nowMs;
      return { action: "DEBOUNCING", candidate: gesture, elapsedMs: 0 };
    }

    const elapsedMs = nowMs - this.candidateSinceMs;
    if (elapsedMs < this.confirmHoldMs) {
      return { action: "DEBOUNCING", candidate: gesture, elapsedMs };
    }

    if (gesture === this.activeCommand) {
      return { action: "DUPLICATE_BLOCKED", command: gesture };
    }

    this._emitCommand(gesture, `SENSOR_${gesture}`);
    return { action: "TRANSITION_EMITTED", command: gesture };
  }

  _cancelShakeTimer() {
    if (this.shakePulseTimer) {
      this.clearTimer(this.shakePulseTimer);
      this.shakePulseTimer = null;
    }
    this.shakePulseActive = false;
  }

  async _emitCommand(commandName, origen, { force = false, forceRemote = false } = {}) {
    const code = this.gestureToCode[commandName];
    if (!code) return;

    if (code !== 9 && this.enabledCodes && !this.enabledCodes.has(code)) {
      this.onCommandEvent?.({
        type: "CATALOG_BLOCKED",
        commandName,
        code,
        origen,
        message: `Comando ${commandName} (#${code}) bloqueado en el catálogo de esta unidad.`,
      });
      return;
    }

    if (!force && commandName === this.activeCommand) return;
    this.activeCommand = commandName;

    const shouldSendRemote = forceRemote || this.armed;
    if (!shouldSendRemote || !this.commandAdapter) {
      this.onCommandEvent?.({
        type: "LOCAL_SIMULATED",
        commandName,
        code,
        origen,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const epochAtSend = this.requestEpoch;
    this._setState(SystemState.ENVIANDO, `Enviando ${commandName} (#${code})`);

    this.onCommandEvent?.({
      type: "REMOTE_REQUESTED",
      commandName,
      code,
      origen,
      timestamp: new Date().toISOString(),
    });

    try {
      const response = await this.commandAdapter.sendCommand(code, origen);
      if (epochAtSend !== this.requestEpoch) {
        this.onCommandEvent?.({
          type: "STALE_IGNORED",
          commandName,
          code,
          origen,
          message: "Respuesta HTTP tardía ignorada tras DETENER/desarme.",
        });
        return;
      }

      this.onCommandEvent?.({
        type: "REMOTE_ACCEPTED",
        commandName,
        code,
        origen,
        response,
        timestamp: new Date().toISOString(),
      });

      if (this.armed) {
        this._setState(SystemState.ARMADO, `HTTP 200 (${commandName})`);
      }
    } catch (err) {
      if (epochAtSend !== this.requestEpoch) return;
      this.armed = false;
      this.holdEnabled = false;
      this.activeCommand = "DETENER";
      this._setState(SystemState.ERROR, err?.message || "Error HTTP");
      this.onCommandEvent?.({
        type: "REMOTE_ERROR",
        commandName,
        code,
        origen,
        error: err,
        timestamp: new Date().toISOString(),
      });
    }
  }
}
