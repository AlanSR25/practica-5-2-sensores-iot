/**
 * ui.js - Capa de presentación segura y accesible para control sensorial (Práctica 5.2).
 * Utiliza exclusivamente textContent para datos remotos (prevención XSS).
 */

import { SystemState } from "./command-controller.js?v=20261206b";
import { WsStatus } from "./ws-client.js?v=20261206b";

const MAX_CONSOLE_LINES = 60;

const SHORT_GESTURE_LABELS = {
  AVANZAR: "AVANZAR",
  RETROCEDER: "ATRÁS",
  GIRAR_IZQUIERDA: "IZQ",
  GIRAR_DERECHA: "DER",
  SUBIR: "SUBIR",
  BAJAR: "BAJAR",
  LUCES: "LUZ",
  GRABAR_SECUENCIA: "GRABAR",
  DETENER: "DETENER",
  NEUTRAL: "NEUTRAL",
  CONFLICTO: "CONFLICTO",
  INVALIDO: "SIN SEÑAL",
};

function shortGestureLabel(gesture) {
  return SHORT_GESTURE_LABELS[gesture] || gesture || "NEUTRAL";
}

export class SensorUiManager {
  constructor() {
    this.dom = {
      alertFeedback: document.getElementById("alertFeedback"),
      badgeSensores: document.getElementById("badgeSensores"),
      badgeWs: document.getElementById("badgeWs"),
      badgeApi: document.getElementById("badgeApi"),
      badgeRds: document.getElementById("badgeRds"),
      badgeEstadoSistema: document.getElementById("badgeEstadoSistema"),
      badgeModoOperacion: document.getElementById("badgeModoOperacion"),
      badgeNeutralStatus: document.getElementById("badgeNeutralStatus"),

      phone3dModel: document.getElementById("phone3dModel"),
      phoneScreenLabel: document.getElementById("phoneScreenLabel"),
      compassNeedle: document.getElementById("compassNeedle"),
      compassDegText: document.getElementById("compassDegText"),

      valAlpha: document.getElementById("valAlpha"),
      valBeta: document.getElementById("valBeta"),
      valGamma: document.getElementById("valGamma"),
      valAlphaRel: document.getElementById("valAlphaRel"),
      valBetaRel: document.getElementById("valBetaRel"),
      valGammaRel: document.getElementById("valGammaRel"),
      valAx: document.getElementById("valAx"),
      valAy: document.getElementById("valAy"),
      valAz: document.getElementById("valAz"),
      valShakeSource: document.getElementById("valShakeSource"),

      btnHoldEnable: document.getElementById("btnHoldEnable"),
      txtHoldEnable: document.getElementById("txtHoldEnable"),
      btnDetenerPrioritario: document.getElementById("btnDetenerPrioritario"),
      btnActivarSensores: document.getElementById("btnActivarSensores"),
      btnDesactivarSensores: document.getElementById("btnDesactivarSensores"),
      btnCalibrar: document.getElementById("btnCalibrar"),
      btnModoLocal: document.getElementById("btnModoLocal"),
      btnArmarEnvio: document.getElementById("btnArmarEnvio"),
      selectVehiculo: document.getElementById("selectVehiculo"),
      btnMecanismoLuces: document.getElementById("btnMecanismoLuces"),
      btnMecanismoGrabar: document.getElementById("btnMecanismoGrabar"),

      telGesto: document.getElementById("telGesto"),
      telGestoMeta: document.getElementById("telGestoMeta"),
      telSolicitado: document.getElementById("telSolicitado"),
      telSolicitadoMeta: document.getElementById("telSolicitadoMeta"),
      telHttp: document.getElementById("telHttp"),
      telHttpMeta: document.getElementById("telHttpMeta"),
      telWs: document.getElementById("telWs"),
      telWsMeta: document.getElementById("telWsMeta"),

      simBeta: document.getElementById("simBeta"),
      simGamma: document.getElementById("simGamma"),
      simAlpha: document.getElementById("simAlpha"),
      simBetaVal: document.getElementById("simBetaVal"),
      simGammaVal: document.getElementById("simGammaVal"),
      simAlphaVal: document.getElementById("simAlphaVal"),
      btnResetSim: document.getElementById("btnResetSim"),
      btnSimShakeUp: document.getElementById("btnSimShakeUp"),
      btnSimShakeDown: document.getElementById("btnSimShakeDown"),

      inputTrackDeadzone: document.getElementById("inputTrackDeadzone"),
      inputCabinDeadzone: document.getElementById("inputCabinDeadzone"),
      inputShakeThreshold: document.getElementById("inputShakeThreshold"),
      txtCatalogoEstado: document.getElementById("txtCatalogoEstado"),

      consoleBox: document.getElementById("consoleBox"),
      btnLimpiarConsola: document.getElementById("btnLimpiarConsola"),

      btnAuthModal: document.getElementById("btnAuthModal"),
      btnAuthLabel: document.getElementById("btnAuthLabel"),
      btnProbarModal: document.getElementById("btnProbarModal"),
      modalAuthEl: document.getElementById("modalAuth"),
      formAuth: document.getElementById("formAuth"),
      authCorreo: document.getElementById("authCorreo"),
      authPassword: document.getElementById("authPassword"),
      authApiUrl: document.getElementById("authApiUrl"),
      authErrorAlert: document.getElementById("authErrorAlert"),
      guideCards: Array.from(document.querySelectorAll(".sensor-guide-card[data-gesture]")),
    };

    this._alertTimer = null;
    this._pulseTimer = null;

    this.authModal =
      this.dom.modalAuthEl && window.bootstrap?.Modal
        ? new window.bootstrap.Modal(this.dom.modalAuthEl)
        : null;
  }

  showAlert(message, type = "info") {
    const el = this.dom.alertFeedback;
    if (!el) return;
    el.className = `alert alert-${type} alert-floating py-2 px-3 small mb-0`;
    el.textContent = message;
    el.classList.remove("d-none");
    if (this._alertTimer) clearTimeout(this._alertTimer);
    if (type !== "danger") {
      this._alertTimer = setTimeout(() => this.hideAlert(), 4500);
    }
  }

  hideAlert() {
    if (this._alertTimer) {
      clearTimeout(this._alertTimer);
      this._alertTimer = null;
    }
    this.dom.alertFeedback?.classList.add("d-none");
  }

  log(category, message, level = "info") {
    const box = this.dom.consoleBox;
    if (!box) return;
    const hhmmss = new Date().toTimeString().slice(0, 8);
    const line = document.createElement("div");
    line.className = "console-line";

    const colorClass =
      level === "error"
        ? "text-danger"
        : level === "warn"
        ? "text-warning"
        : level === "success"
        ? "text-success"
        : "text-info";

    const t = document.createElement("span");
    t.className = "text-secondary me-2";
    t.textContent = `[${hhmmss}]`;

    const c = document.createElement("span");
    c.className = `${colorClass} fw-bold me-2`;
    c.textContent = `[${category}]`;

    const m = document.createElement("span");
    m.className = "text-light";
    m.textContent = String(message);

    line.append(t, c, m);
    box.prepend(line);
    while (box.children.length > MAX_CONSOLE_LINES) {
      box.removeChild(box.lastElementChild);
    }
  }

  clearConsole() {
    if (this.dom.consoleBox) this.dom.consoleBox.textContent = "";
  }

  setSensorStatus(active, label = "") {
    if (this.dom.badgeSensores) {
      this.dom.badgeSensores.className = active ? "badge bg-success" : "badge bg-secondary";
      this.dom.badgeSensores.textContent = label || (active ? "Sensores: Activos" : "Sensores: Inactivos");
    }
    if (this.dom.btnActivarSensores) this.dom.btnActivarSensores.disabled = active;
    if (this.dom.btnDesactivarSensores) this.dom.btnDesactivarSensores.disabled = !active;
    if (this.dom.btnCalibrar) this.dom.btnCalibrar.disabled = !active;
  }

  setApiAndRdsStatus({ apiOk, rdsStatus }) {
    if (this.dom.badgeApi) {
      this.dom.badgeApi.className = apiOk ? "badge bg-success" : "badge bg-danger";
      this.dom.badgeApi.textContent = apiOk ? "API AWS: Disponible" : "API AWS: No disponible";
    }
    if (this.dom.badgeRds) {
      if (rdsStatus === "ok") {
        this.dom.badgeRds.className = "badge bg-success";
        this.dom.badgeRds.textContent = "RDS: Disponible";
      } else if (rdsStatus === "error") {
        this.dom.badgeRds.className = "badge bg-danger";
        this.dom.badgeRds.textContent = "RDS: No disponible";
      } else {
        this.dom.badgeRds.className = "badge bg-secondary";
        this.dom.badgeRds.textContent = "RDS: Sin verificar";
      }
    }
  }

  setWsStatus(status) {
    if (!this.dom.badgeWs) return;
    const map = {
      [WsStatus.ONLINE]: ["badge bg-success", "WSS: Conectado"],
      [WsStatus.CONNECTING]: ["badge bg-warning text-dark", "WSS: Reconectando"],
      [WsStatus.ERROR]: ["badge bg-danger", "WSS: Error"],
      [WsStatus.DISCONNECTED]: ["badge bg-secondary", "WSS: Desconectado"],
    };
    const [cls, txt] = map[status] || map[WsStatus.DISCONNECTED];
    this.dom.badgeWs.className = cls;
    this.dom.badgeWs.textContent = txt;
  }

  setSystemState(state, armed) {
    if (this.dom.badgeEstadoSistema) {
      const map = {
        [SystemState.DESARMADO]: "state-pill bg-secondary text-white",
        [SystemState.LOCAL]: "state-pill bg-info text-dark",
        [SystemState.ARMADO]: "state-pill bg-success text-white",
        [SystemState.ENVIANDO]: "state-pill bg-primary text-white",
        [SystemState.ERROR]: "state-pill bg-danger text-white",
      };
      this.dom.badgeEstadoSistema.className = map[state] || "state-pill bg-secondary text-white";
      this.dom.badgeEstadoSistema.textContent = state;
    }
    if (this.dom.badgeModoOperacion) {
      this.dom.badgeModoOperacion.className = armed ? "badge bg-danger status-pill-compact" : "badge bg-info text-dark status-pill-compact";
      this.dom.badgeModoOperacion.textContent = armed ? "ARMADO (AWS)" : "LOCAL";
    }
    if (this.dom.btnArmarEnvio) {
      this.dom.btnArmarEnvio.className = armed
        ? "btn btn-sm btn-success w-100 fw-semibold"
        : "btn btn-sm btn-outline-success w-100 fw-semibold";
      this.dom.btnArmarEnvio.textContent = armed ? "Armado (Desarmar)" : "Habilitar Envío";
    }
  }

  setHoldVisual(holding) {
    if (!this.dom.btnHoldEnable) return;
    this.dom.btnHoldEnable.classList.toggle("holding", holding);
    this.dom.btnHoldEnable.setAttribute("aria-pressed", String(holding));
    if (this.dom.txtHoldEnable) {
      this.dom.txtHoldEnable.textContent = holding ? "ACTIVO · MOVIENDO" : "MANTÉN PARA MOVER";
    }
  }

  setActiveGestureCard(gesture, pulseMs = 0) {
    if (!this.dom.guideCards?.length) return;
    const normalized = gesture === "NEUTRAL" ? "DETENER" : gesture;
    if (this._pulseTimer) {
      clearTimeout(this._pulseTimer);
      this._pulseTimer = null;
    }
    this.dom.guideCards.forEach((card) => {
      card.classList.toggle("is-active", card.dataset.gesture === normalized);
    });
    if (pulseMs > 0) {
      this._pulseTimer = setTimeout(() => {
        this.dom.guideCards.forEach((card) => card.classList.remove("is-active"));
      }, pulseMs);
    }
  }

  setAuthUser(user) {
    if (!this.dom.btnAuthLabel || !this.dom.btnAuthModal) return;
    if (user) {
      this.dom.btnAuthLabel.textContent = `Salir (${user.rol})`;
      this.dom.btnAuthModal.className = "btn btn-sm btn-outline-danger";
    } else {
      this.dom.btnAuthLabel.textContent = "Iniciar Sesión";
      this.dom.btnAuthModal.className = "btn btn-sm btn-outline-info";
    }
  }

  setVehiclesOptions(unidades, selectedId) {
    const sel = this.dom.selectVehiculo;
    if (!sel || !Array.isArray(unidades) || unidades.length === 0) return;
    sel.textContent = "";
    unidades.forEach((u) => {
      const opt = document.createElement("option");
      opt.value = String(u.id_vehiculo);
      opt.textContent = `Unidad #${u.id_vehiculo} · ${u.nombre} (${u.estado_comercial || "Activa"})`;
      if (Number(u.id_vehiculo) === Number(selectedId)) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  updateOrientationDisplay(filtered, evaluation) {
    const alpha = filtered?.alpha ?? 0;
    const beta = filtered?.beta ?? 0;
    const gamma = filtered?.gamma ?? 0;
    const relAlpha = evaluation?.relAlpha ?? 0;
    const relBeta = evaluation?.relBeta ?? 0;
    const relGamma = evaluation?.relGamma ?? 0;

    if (this.dom.valAlpha) this.dom.valAlpha.textContent = `${alpha.toFixed(1)}°`;
    if (this.dom.valBeta) this.dom.valBeta.textContent = `${beta.toFixed(1)}°`;
    if (this.dom.valGamma) this.dom.valGamma.textContent = `${gamma.toFixed(1)}°`;
    if (this.dom.valAlphaRel) this.dom.valAlphaRel.textContent = `Rel: ${relAlpha.toFixed(1)}°`;
    if (this.dom.valBetaRel) this.dom.valBetaRel.textContent = `Rel: ${relBeta.toFixed(1)}°`;
    if (this.dom.valGammaRel) this.dom.valGammaRel.textContent = `Rel: ${relGamma.toFixed(1)}°`;

    // Representación gráfica 3D del teléfono y brújula relativa
    if (this.dom.phone3dModel) {
      const rx = Math.max(-45, Math.min(45, relBeta));
      const ry = Math.max(-45, Math.min(45, relGamma));
      this.dom.phone3dModel.style.transform = `rotateX(${-rx}deg) rotateY(${ry}deg)`;
    }
    const shortLabel = shortGestureLabel(evaluation?.gesture || "NEUTRAL");

    if (this.dom.phoneScreenLabel) {
      this.dom.phoneScreenLabel.textContent = `${shortLabel}\n${relBeta}° / ${relGamma}°`;
    }
    if (this.dom.compassNeedle) {
      this.dom.compassNeedle.style.transform = `rotate(${-relAlpha}deg)`;
    }
    if (this.dom.compassDegText) {
      this.dom.compassDegText.textContent = `${relAlpha.toFixed(0)}°`;
    }
    if (this.dom.badgeNeutralStatus) {
      this.dom.badgeNeutralStatus.className = evaluation?.isNeutral
        ? "badge bg-success status-pill-compact"
        : "badge bg-warning text-dark status-pill-compact";
      this.dom.badgeNeutralStatus.textContent = evaluation?.isNeutral
        ? "NEUTRAL"
        : shortLabel;
    }
    if (this.dom.telGesto) this.dom.telGesto.textContent = shortLabel;
    if (this.dom.telGestoMeta) this.dom.telGestoMeta.textContent = evaluation?.reason || "";
    if (!this._pulseTimer) {
      this.setActiveGestureCard(evaluation?.gesture || "NEUTRAL");
    }
  }

  updateMotionDisplay(linear, worldZ, source) {
    if (this.dom.valAx) this.dom.valAx.textContent = `${(linear?.x ?? 0).toFixed(2)} m/s²`;
    if (this.dom.valAy) this.dom.valAy.textContent = `${(linear?.y ?? 0).toFixed(2)} m/s²`;
    if (this.dom.valAz) {
      const zTxt = worldZ !== null && worldZ !== undefined ? `${worldZ.toFixed(2)}` : `${(linear?.z ?? 0).toFixed(2)}`;
      this.dom.valAz.textContent = `${zTxt} m/s²`;
    }
    if (this.dom.valShakeSource) this.dom.valShakeSource.textContent = source || "Sin datos";
  }

  updateRequestedCommand(text, meta) {
    if (this.dom.telSolicitado) this.dom.telSolicitado.textContent = text;
    if (this.dom.telSolicitadoMeta) this.dom.telSolicitadoMeta.textContent = meta;
  }

  updateHttpStatus(text, meta) {
    if (this.dom.telHttp) this.dom.telHttp.textContent = text;
    if (this.dom.telHttpMeta) this.dom.telHttpMeta.textContent = meta;
  }

  updateWsEvent(text, meta) {
    if (this.dom.telWs) this.dom.telWs.textContent = text;
    if (this.dom.telWsMeta) this.dom.telWsMeta.textContent = meta;
  }
}
