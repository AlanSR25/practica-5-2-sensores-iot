/**
 * app.js - Orquestador principal de la Práctica 5.2 (Electrónica Sensorial para IoT).
 * Une SensorManager, OrientationEngine, ShakeDetector, CommandController, ApiClient, WsClient y UI.
 */

import { CONFIG } from "./config.js?v=20261206b";
import { SensorManager } from "./sensor-manager.js?v=20261206b";
import {
  OrientationFilter,
  buildOrientationCalibration,
  evaluateOrientation,
} from "./orientation-engine.js?v=20261206b";
import { ShakeDetector } from "./shake-engine.js?v=20261206b";
import { CommandController } from "./command-controller.js?v=20261206b";
import { ApiClient, createRestCommandAdapter } from "./api-client.js?v=20261206b";
import { WsClient, WsStatus } from "./ws-client.js?v=20261206b";
import { SensorUiManager } from "./ui.js?v=20261206b";

const ui = new SensorUiManager();
const api = new ApiClient();
const ws = new WsClient();
const orientationFilter = new OrientationFilter(CONFIG.SENSOR_DEFAULTS.emaAlpha);
const shakeDetector = new ShakeDetector({
  thresholdMs2: CONFIG.SENSOR_DEFAULTS.shakeThresholdMs2,
  brakeMinMs: CONFIG.SENSOR_DEFAULTS.shakeBrakeMinMs,
  brakeMaxMs: CONFIG.SENSOR_DEFAULTS.shakeBrakeMaxMs,
  cooldownMs: CONFIG.SENSOR_DEFAULTS.shakeCooldownMs,
});

let calibration = null;
let lastRawOrientation = null;
let lastFilteredOrientation = null;
let lastOrientationEval = { gesture: "NEUTRAL", isNeutral: true, relAlpha: 0, relBeta: 0, relGamma: 0 };
let lastValidSampleAtMs = 0;
let usingDesktopSimulator = false;

let apiAvailable = false;
let wsAvailable = false;
let autoArmPending = false;

function getSelectedVehicleId() {
  return Number(ui.dom.selectVehiculo?.value || CONFIG.DEFAULT_VEHICLE_ID);
}

function getOrientationOptions() {
  return {
    trackDeadzoneDeg: Number(ui.dom.inputTrackDeadzone?.value || CONFIG.SENSOR_DEFAULTS.trackDeadzoneDeg),
    cabinDeadzoneDeg: Number(ui.dom.inputCabinDeadzone?.value || CONFIG.SENSOR_DEFAULTS.cabinDeadzoneDeg),
    hysteresisDeg: CONFIG.SENSOR_DEFAULTS.hysteresisDeg,
  };
}

const commandAdapter = createRestCommandAdapter(api, getSelectedVehicleId);
const controller = new CommandController({
  confirmHoldMs: CONFIG.SENSOR_DEFAULTS.confirmHoldMs,
  shakePulseMs: CONFIG.SENSOR_DEFAULTS.shakePulseMs,
  gestureToCode: CONFIG.GESTURE_TO_CODE,
  commandAdapter,
  onStateChange: (state, detail) => {
    ui.setSystemState(state, controller.armed);
    if (detail) ui.log("ESTADO", `${state} · ${detail}`);
  },
  onCommandEvent: (ev) => {
    if (ev.type === "LOCAL_SIMULATED") {
      ui.updateRequestedCommand(`${ev.commandName} (#${ev.code})`, `Local · ${ev.origen}`);
      ui.updateHttpStatus("Simulación local", "Sin envío HTTP");
      ui.log("LOCAL", `Comando simulado: ${ev.commandName} (#${ev.code}) [${ev.origen}]`, "info");
    } else if (ev.type === "REMOTE_REQUESTED") {
      ui.updateRequestedCommand(`${ev.commandName} (#${ev.code})`, `POST /vehiculos/${getSelectedVehicleId()}/movimiento`);
      ui.updateHttpStatus("Enviando POST...", ev.origen);
      ui.log("REST", `Solicitando ${ev.commandName} (#${ev.code}) a unidad #${getSelectedVehicleId()}...`, "info");
    } else if (ev.type === "REMOTE_ACCEPTED") {
      ui.updateHttpStatus("HTTP 200 OK", `${ev.response?.comando || ev.commandName} aceptado`);
      ui.log("REST", `HTTP 200 Aceptado: ${ev.response?.comando || ev.commandName} (#${ev.code})`, "success");
    } else if (ev.type === "REMOTE_ERROR") {
      ui.updateHttpStatus(`Error ${ev.error?.status || "RED"}`, ev.error?.message || "Fallo REST");
      ui.log("ERROR", `Fallo REST (${ev.commandName}): ${ev.error?.message}. Sistema DESARMADO.`, "error");
      ui.showAlert(`Error HTTP: ${ev.error?.message}. Envío desarmado automáticamente.`, "danger");
      ui.setHoldVisual(false);
    } else if (ev.type === "CATALOG_BLOCKED") {
      ui.log("CATÁLOGO", ev.message, "warn");
    } else if (ev.type === "STALE_IGNORED") {
      ui.log("SEGURIDAD", ev.message, "warn");
    }
  },
});

function processOrientationSample(rawSample) {
  lastRawOrientation = rawSample;
  const filtered = orientationFilter.update(rawSample);
  if (!filtered.valid) {
    if (!filtered.stale) {
      const invalidEval = evaluateOrientation(filtered, calibration, getOrientationOptions(), lastOrientationEval.gesture);
      lastOrientationEval = invalidEval;
      ui.updateOrientationDisplay(null, invalidEval);
      controller.actualizar(invalidEval, performance.now());
    }
    return;
  }

  lastFilteredOrientation = filtered;
  lastValidSampleAtMs = performance.now();

  // Auto-calibrar la primera lectura si el usuario aún no calibró manualmente
  if (!calibration) {
    calibration = buildOrientationCalibration(rawSample);
  }

  const ev = evaluateOrientation(filtered, calibration, getOrientationOptions(), lastOrientationEval.gesture);
  lastOrientationEval = ev;
  ui.updateOrientationDisplay(filtered, ev);

  if (autoArmPending && sensorManager.active && apiAvailable && wsAvailable && api.getToken() && ev.isNeutral) {
    autoArmPending = false;
    try {
      controller.armar({ isNeutral: true });
      ui.showAlert(`Modo Probar listo: sensores calibrados y envío real ARMADO hacia Unidad #${getSelectedVehicleId()}. Mantén presionado el botón verde para mover.`, "success");
    } catch {
      // ignore
    }
  }

  const suspendOrientation = shakeDetector.isSuspendingOrientation(filtered.timestampMs);
  controller.actualizar(ev, filtered.timestampMs, { suspendOrientation });
}

function processMotionSample(motion) {
  if (!motion.valid || !motion.linear) {
    ui.updateMotionDisplay(null, null, motion.source || "No fiable");
    return;
  }
  const res = shakeDetector.update({
    linear: motion.linear,
    orientation: lastFilteredOrientation || { valid: true, beta: 0, gamma: 0 },
    shakeReliable: motion.shakeReliable,
    timestampMs: motion.timestampMs,
  });

  ui.updateMotionDisplay(motion.linear, res.worldZ, motion.source);

  if (res.detected) {
    ui.log("SACUDIDA", res.reason, "success");
    ui.setActiveGestureCard(res.gesture, 900);
    controller.onShakeDetected(res.gesture, `SENSOR_${res.gesture}`);
  }
}

const sensorManager = new SensorManager({
  onOrientation: (sample) => {
    usingDesktopSimulator = false;
    processOrientationSample(sample);
  },
  onMotion: (motion) => {
    usingDesktopSimulator = false;
    processMotionSample(motion);
  },
  onStatusChange: (st, detail) => {
    ui.setSensorStatus(st === "ACTIVE", st === "ACTIVE" ? "Sensores: Activos" : "Sensores: Inactivos");
    ui.log("SENSORES", `${st}: ${detail}`, st === "ACTIVE" ? "success" : "warn");
  },
});

// =========================================================================
// SALUD API AWS / RDS, CATÁLOGO REAL Y WEBSOCKET WSS
// =========================================================================
async function checkHealth() {
  try {
    const data = await api.getHealth();
    apiAvailable = data?.api === "ok";
    const rdsStatus = data?.base_de_datos === "ok" ? "ok" : data?.base_de_datos ? "error" : "unverified";
    ui.setApiAndRdsStatus({ apiOk: apiAvailable, rdsStatus });
  } catch {
    apiAvailable = false;
    ui.setApiAndRdsStatus({ apiOk: false, rdsStatus: "unverified" });
    if (controller.armed) {
      await controller.desarmar("API AWS no disponible", false);
      ui.setHoldVisual(false);
      ui.showAlert("API AWS no disponible: envío desarmado automáticamente.", "danger");
    }
  }
}

async function sincronizarCatalogoYVehiculos() {
  if (!api.getToken()) return;
  try {
    const unidades = await api.getMisVehiculos();
    if (Array.isArray(unidades) && unidades.length > 0) {
      const curId = getSelectedVehicleId();
      const targetId = unidades.some((u) => Number(u.id_vehiculo) === curId) ? curId : unidades[0].id_vehiculo;
      ui.setVehiclesOptions(unidades, targetId);
    }
  } catch (err) {
    ui.log("REST", `No se pudo listar Mis Vehículos: ${err.message}`, "warn");
  }
  await sincronizarCatalogoUnidad(getSelectedVehicleId());
}

async function sincronizarCatalogoUnidad(vehicleId) {
  if (!api.getToken()) return;
  try {
    const cmds = await api.getComandos(vehicleId);
    const activos = (cmds || []).filter((c) => c.activo).map((c) => Number(c.codigo));
    controller.setEnabledCatalogCodes(activos);
    if (ui.dom.txtCatalogoEstado) {
      ui.dom.txtCatalogoEstado.textContent = `Catálogo real RDS Unidad #${vehicleId}: códigos [${activos.join(", ")}]`;
    }
    ui.log("CATÁLOGO", `Catálogo unidad #${vehicleId}: [${activos.join(", ")}]`, "success");
  } catch (err) {
    controller.setEnabledCatalogCodes(null);
    ui.log("CATÁLOGO", `Error al consultar catálogo: ${err.message}`, "warn");
  }
}

function conectarWssUnidad() {
  const token = api.getToken();
  if (!token) {
    ws.disconnect("Sin sesión");
    return;
  }
  ws.connect({ wsBaseUrl: api.getWsBaseUrl(), vehicleId: getSelectedVehicleId(), token });
}

// =========================================================================
// EVENTOS DE INTERFAZ, HABILITACIÓN MANTENIDA Y SIMULADOR LOCAL
// =========================================================================
function bindEvents() {
  ui.dom.btnActivarSensores?.addEventListener("click", async () => {
    try {
      ui.hideAlert();
      orientationFilter.reset();
      shakeDetector.reset();
      await sensorManager.requestPermissionsAndStart();
      controller.iniciar({ local: true });
      ui.showAlert("Sensores activados en MODO LOCAL. Coloca el teléfono cómodo y pulsa Calibrar Neutral.", "success");
    } catch (err) {
      ui.showAlert(`No se pudieron activar sensores reales: ${err.message}. En escritorio puedes usar el Simulador Local.`, "warning");
      ui.log("SENSORES", err.message, "warn");
    }
  });

  ui.dom.btnDesactivarSensores?.addEventListener("click", async () => {
    const estabaArmado = controller.armed;
    await controller.desarmar("Sensores desactivados", estabaArmado && apiAvailable);
    controller.running = false;
    sensorManager.stop();
    ui.setHoldVisual(false);
  });

  ui.dom.btnCalibrar?.addEventListener("click", () => {
    const source = lastRawOrientation || lastFilteredOrientation;
    if (!source) {
      ui.showAlert("Aún no se reciben lecturas de orientación. Mueve ligeramente el teléfono o usa el Simulador Local.", "warning");
      return;
    }
    calibration = buildOrientationCalibration(source);
    ui.log("CALIBRACIÓN", `Neutral capturado: α=${calibration.alpha.toFixed(1)}°, β=${calibration.beta.toFixed(1)}°, γ=${calibration.gamma.toFixed(1)}°`, "success");
    ui.showAlert("Orientación neutral calibrada correctamente.", "info");
  });

  // Habilitación mantenida (Dead-man switch) con Pointer Events
  const startHold = (e) => {
    e.preventDefault();
    if (!controller.running) controller.iniciar({ local: true });
    controller.setHoldEnabled(true);
    ui.setHoldVisual(true);
    ui.log("SEGURIDAD", "Habilitación mantenida ACTIVA (control habilitado mientras mantengas presionado).");
  };

  const endHold = async () => {
    if (!controller.holdEnabled) return;
    ui.setHoldVisual(false);
    await controller.setHoldEnabled(false, { allowRemoteStop: apiAvailable });
    ui.log("SEGURIDAD", "Habilitación liberada → DETENER (9).", "warn");
  };

  ui.dom.btnHoldEnable?.addEventListener("pointerdown", startHold);
  window.addEventListener("pointerup", endHold);
  window.addEventListener("pointercancel", endHold);
  ui.dom.btnHoldEnable?.addEventListener("blur", endHold);

  // Botón DETENER prioritario y atajo de teclado
  ui.dom.btnDetenerPrioritario?.addEventListener("click", () => {
    ui.setHoldVisual(false);
    controller.setHoldEnabled(false, { allowRemoteStop: false });
    controller.detener("BOTON_DETENER_PRIORITARIO");
  });

  window.addEventListener("keydown", (e) => {
    const tag = e.target?.tagName?.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space" || e.code === "Escape") {
      e.preventDefault();
      ui.setHoldVisual(false);
      controller.setHoldEnabled(false, { allowRemoteStop: false });
      controller.detener(`TECLADO_${e.code.toUpperCase()}`);
    }
  });

  // Modo Local vs Armar Envío Real
  ui.dom.btnModoLocal?.addEventListener("click", () => {
    controller.setModoLocal();
    ui.showAlert("Modo LOCAL activo: no se envían órdenes HTTP a AWS.", "info");
  });

  ui.dom.btnArmarEnvio?.addEventListener("click", async () => {
    if (controller.armed) {
      await controller.desarmar("Desarmado manual", apiAvailable);
      ui.setHoldVisual(false);
      return;
    }
    if (!sensorManager.active) {
      ui.showAlert("Activa sensores reales en tu teléfono antes de habilitar el envío real (el simulador de escritorio es solo local).", "warning");
      return;
    }
    if (!api.getToken()) {
      ui.showAlert("Inicia sesión con tu cuenta de AWS antes de habilitar el envío real.", "warning");
      ui.authModal?.show();
      return;
    }
    if (!apiAvailable || !wsAvailable) {
      ui.showAlert("No se puede armar mientras API AWS o WSS no estén disponibles.", "danger");
      return;
    }
    try {
      controller.armar({ isNeutral: Boolean(lastOrientationEval?.isNeutral) });
      ui.showAlert(`Envío real ARMADO hacia Unidad #${getSelectedVehicleId()}. Mantén presionado el botón verde para mover.`, "success");
    } catch (err) {
      ui.showAlert(err.message, "warning");
    }
  });

  // Controles táctiles de mecanismos restantes (Luces 7 y Grabar 8)
  ui.dom.btnMecanismoLuces?.addEventListener("click", () => {
    ui.setActiveGestureCard("LUCES", 800);
    controller.enviarMecanismoDirecto("LUCES", "BOTON_LUCES");
  });
  ui.dom.btnMecanismoGrabar?.addEventListener("click", () => {
    ui.setActiveGestureCard("GRABAR_SECUENCIA", 800);
    controller.enviarMecanismoDirecto("GRABAR_SECUENCIA", "BOTON_GRABAR");
  });

  // Umbrales ajustables
  ui.dom.inputShakeThreshold?.addEventListener("change", () => {
    shakeDetector.setThreshold(Number(ui.dom.inputShakeThreshold.value));
  });

  // Cambio de vehículo
  ui.dom.selectVehiculo?.addEventListener("change", async () => {
    const id = getSelectedVehicleId();
    if (controller.armed) await controller.desarmar("Cambio de vehículo", apiAvailable);
    await sincronizarCatalogoUnidad(id);
    conectarWssUnidad();
  });

  // Simulador de escritorio (estrictamente SOLO LOCAL)
  const applySimulator = () => {
    if (controller.armed) {
      controller.setModoLocal();
      ui.showAlert("Simulador de escritorio forzado a MODO LOCAL.", "info");
    }
    usingDesktopSimulator = true;
    if (!controller.running) controller.iniciar({ local: true });
    const beta = Number(ui.dom.simBeta?.value || 0);
    const gamma = Number(ui.dom.simGamma?.value || 0);
    const alpha = Number(ui.dom.simAlpha?.value || 0);
    if (ui.dom.simBetaVal) ui.dom.simBetaVal.textContent = `${beta}°`;
    if (ui.dom.simGammaVal) ui.dom.simGammaVal.textContent = `${gamma}°`;
    if (ui.dom.simAlphaVal) ui.dom.simAlphaVal.textContent = `${alpha}°`;

    processOrientationSample({
      valid: true,
      alpha,
      beta,
      gamma,
      screenAngle: 0,
      timestampMs: performance.now(),
    });
  };

  ui.dom.simBeta?.addEventListener("input", applySimulator);
  ui.dom.simGamma?.addEventListener("input", applySimulator);
  ui.dom.simAlpha?.addEventListener("input", applySimulator);

  ui.dom.btnResetSim?.addEventListener("click", () => {
    if (ui.dom.simBeta) ui.dom.simBeta.value = "0";
    if (ui.dom.simGamma) ui.dom.simGamma.value = "0";
    if (ui.dom.simAlpha) ui.dom.simAlpha.value = "0";
    applySimulator();
  });

  const simulateVerticalShake = (dirSign) => {
    if (controller.armed) controller.setModoLocal();
    if (!controller.running) controller.iniciar({ local: true });
    if (!controller.holdEnabled) {
      controller.setHoldEnabled(true);
      ui.setHoldVisual(true);
    }
    const baseTs = performance.now();
    const thr = Number(ui.dom.inputShakeThreshold?.value || 5) + 2;
    processMotionSample({
      valid: true,
      shakeReliable: true,
      source: "Simulador local",
      linear: { x: 0, y: 0, z: dirSign * thr },
      timestampMs: baseTs,
    });
    setTimeout(() => {
      processMotionSample({
        valid: true,
        shakeReliable: true,
        source: "Simulador local",
        linear: { x: 0, y: 0, z: -dirSign * (thr * 0.65) },
        timestampMs: baseTs + 150,
      });
    }, 150);
  };

  ui.dom.btnSimShakeUp?.addEventListener("click", () => simulateVerticalShake(1));
  ui.dom.btnSimShakeDown?.addEventListener("click", () => simulateVerticalShake(-1));

  ui.dom.btnLimpiarConsola?.addEventListener("click", () => ui.clearConsole());

  // Seguridad al ocultar pantalla / cambiar de aplicación
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden && (controller.armed || controller.holdEnabled)) {
      ui.setHoldVisual(false);
      await controller.desarmar("Pantalla oculta (seguridad)", apiAvailable);
      ui.showAlert("Pantalla oculta: se desarmó el control por seguridad.", "warning");
    }
  });

  // Autenticación AWS
  ui.dom.btnAuthModal?.addEventListener("click", async () => {
    if (api.getToken()) {
      await controller.desarmar("Cierre de sesión", apiAvailable);
      ui.setHoldVisual(false);
      ws.disconnect("Logout");
      await api.logout();
      ui.setAuthUser(null);
      ui.log("AUTH", "Sesión cerrada y WSS desconectado.", "warn");
    } else {
      if (ui.dom.authApiUrl) ui.dom.authApiUrl.value = api.baseUrl;
      ui.dom.authErrorAlert?.classList.add("d-none");
      ui.authModal?.show();
    }
  });

  ui.dom.formAuth?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const correo = ui.dom.authCorreo?.value.trim();
    const password = ui.dom.authPassword?.value;
    const apiUrl = ui.dom.authApiUrl?.value.trim();
    if (apiUrl) api.setBaseUrl(apiUrl);

    try {
      ui.dom.authErrorAlert?.classList.add("d-none");
      const res = await api.login(correo, password);
      ui.authModal?.hide();
      ui.dom.formAuth.reset();
      ui.setAuthUser(res.usuario);
      ui.log("AUTH", `Autenticado como ${res.usuario.correo} (${res.usuario.rol}).`, "success");
      await checkHealth();
      await sincronizarCatalogoYVehiculos();
      conectarWssUnidad();
    } catch (err) {
      if (ui.dom.authErrorAlert) {
        ui.dom.authErrorAlert.textContent = err.message;
        ui.dom.authErrorAlert.classList.remove("d-none");
      }
      ui.log("AUTH", `Error login: ${err.message}`, "error");
    }
  });

  // Botón Probar dentro del modal de Login: inicia sesión, conecta WSS, activa sensores y arma automáticamente
  ui.dom.btnProbarModal?.addEventListener("click", async () => {
    const btn = ui.dom.btnProbarModal;
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = "Conectando...";
    ui.dom.authErrorAlert?.classList.add("d-none");

    try {
      ui.hideAlert();
      autoArmPending = true;

      // 1) Solicitar permisos de sensores primero (requerido en iOS dentro del gesto del clic)
      if (!sensorManager.active) {
        try {
          orientationFilter.reset();
          shakeDetector.reset();
          calibration = null;
          await sensorManager.requestPermissionsAndStart();
          controller.iniciar({ local: true });
        } catch (sensorErr) {
          ui.log("SENSORES", `Sensores no disponibles aquí: ${sensorErr.message}`, "warn");
        }
      }

      // 2) Iniciar sesión rápida con cuenta de pruebas
      const res = await api.login("cliente1@gmail.com", "Cliente123!");
      ui.setAuthUser(res.usuario);
      ui.authModal?.hide();
      ui.log("PROBAR", `Sesión rápida iniciada (${res.usuario.correo}).`, "success");
      ui.showAlert(`Sesión iniciada como ${res.usuario.correo}. Conectando WSS...`, "info");

      // 3) Verificar salud, sincronizar vehículos/catálogo y conectar WSS
      await checkHealth();
      await sincronizarCatalogoYVehiculos();
      conectarWssUnidad();
    } catch (err) {
      autoArmPending = false;
      if (ui.dom.authErrorAlert) {
        ui.dom.authErrorAlert.textContent = `No se pudo entrar en modo Probar: ${err.message}`;
        ui.dom.authErrorAlert.classList.remove("d-none");
      }
      ui.showAlert(`Error en acceso rápido Probar: ${err.message}`, "danger");
      ui.log("ERROR", `Probar falló: ${err.message}`, "error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  });

  // Eventos WSS
  ws.onStatusChange(async (status, detail) => {
    wsAvailable = status === WsStatus.ONLINE;
    ui.setWsStatus(status);
    if (detail) ui.log("WSS", `${status}: ${detail}`, status === WsStatus.ONLINE ? "success" : "warn");
    if (status === WsStatus.ONLINE && autoArmPending && sensorManager.active && apiAvailable) {
      if (lastRawOrientation) calibration = buildOrientationCalibration(lastRawOrientation);
      try {
        controller.armar({ isNeutral: true });
        autoArmPending = false;
        ui.showAlert(`Modo Probar listo: envío real ARMADO hacia Unidad #${getSelectedVehicleId()}. Mantén presionado el botón verde para mover.`, "success");
      } catch {
        // se armará al recibir la primera muestra neutral
      }
    }
    if (status !== WsStatus.ONLINE && controller.armed) {
      ui.setHoldVisual(false);
      await controller.desarmar("Desconexión WSS", apiAvailable);
      ui.showAlert("WSS desconectado: se desarmó el envío real y se exige rearme manual.", "danger");
    }
  });

  ws.onMessage((msg) => {
    const evento = msg.evento || "EVENTO_WSS";
    const comando = msg.comando || msg.estado?.comando || "—";
    const codigo = msg.codigo ?? msg.estado?.codigo ?? "—";
    const hora = msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString() : new Date().toLocaleTimeString();
    ui.updateWsEvent(`${evento}: ${comando} (#${codigo})`, `Unidad #${msg.id_vehiculo} · ${hora} (evento ≠ físico)`);
    ui.log("WSS", `Recibido ${evento} · Unidad #${msg.id_vehiculo} · ${comando} (#${codigo})`, "success");
  });
}

// Watchdog de muestras obsoletas cuando sensores reales están activos
function startStaleSensorWatchdog() {
  setInterval(async () => {
    if (!sensorManager.active || usingDesktopSimulator) return;
    if (lastValidSampleAtMs > 0 && performance.now() - lastValidSampleAtMs > CONFIG.SENSOR_DEFAULTS.staleSensorMs) {
      if (controller.armed || controller.activeCommand !== "DETENER") {
        ui.setHoldVisual(false);
        await controller.desarmar("Pérdida de lecturas de sensores (datos obsoletos)", apiAvailable);
        ui.log("SEGURIDAD", "Sin muestras recientes de sensores: sistema desarmado y STOP solicitado.", "warn");
      }
    }
  }, 300);
}

async function bootstrap() {
  bindEvents();
  startStaleSensorWatchdog();
  ui.setSystemState(controller.state, false);
  ui.log("SISTEMA", "Aplicación sensorial 5.2 iniciada en modo DESARMADO / LOCAL.", "info");

  await checkHealth();
  setInterval(checkHealth, CONFIG.NETWORK.HEALTH_POLL_MS);

  const storedUser = api.getStoredUser();
  if (api.getToken() && storedUser) {
    try {
      const me = await api.getMe();
      ui.setAuthUser(me);
      await sincronizarCatalogoYVehiculos();
      conectarWssUnidad();
    } catch {
      api.clearSession();
      ui.setAuthUser(null);
    }
  }
}

bootstrap();
