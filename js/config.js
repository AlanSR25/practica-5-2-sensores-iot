/**
 * config.js - Configuración centralizada de contratos reales AWS y parámetros inerciales (Práctica 5.2).
 * Sin secretos, contraseñas ni tokens hardcodeados. Compatible con GitHub Pages (rutas relativas).
 */

const DEFAULT_API_HOST = "thomson-genetics-breaking-blond.trycloudflare.com";

export const CONFIG = {
  // Endpoints reales del backend Python/FastAPI en AWS EC2 (vía Cloudflare HTTPS/WSS)
  API_BASE_URL: `https://${DEFAULT_API_HOST}`,
  WS_BASE_URL: `wss://${DEFAULT_API_HOST}/ws/vehiculo`,
  SWAGGER_URL: `https://${DEFAULT_API_HOST}/docs`,
  DEFAULT_VEHICLE_ID: 2,

  // Contratos REST verificados en Swagger /docs (21 APIs + Auth 4.3)
  ENDPOINTS: {
    HEALTH: "/health",
    LOGIN: "/auth/login",
    LOGOUT: "/auth/logout",
    ME: "/auth/me",
    MIS_VEHICULOS: "/mis-vehiculos",
    VEHICULO: (id) => `/vehiculos/${id}`,
    COMANDOS: (id) => `/comandos/vehiculo/${id}`,
    ESTADO: (id) => `/vehiculos/${id}/estado`,
    MOVIMIENTO: (id) => `/vehiculos/${id}/movimiento`,
  },

  // Parámetros de red y seguridad
  NETWORK: {
    REQUEST_TIMEOUT_MS: 8000,
    HEALTH_POLL_MS: 10000,
    WS_PING_MS: 12000,
    WS_RECONNECT_BASE_MS: 1200,
    WS_RECONNECT_MAX_MS: 15000,
    WS_MAX_RETRIES: 6,
  },

  // Umbrales iniciales ajustables de orientación, sacudida y arbitraje (Práctica 5.2)
  SENSOR_DEFAULTS: {
    trackDeadzoneDeg: 10,     // Zona muerta orugas (beta/gamma): 10°
    cabinDeadzoneDeg: 15,     // Zona muerta rotación horizontal relativa (alpha): 15°
    hysteresisDeg: 3,         // Histéresis para evitar rebote en bordes
    emaAlpha: 0.35,           // Filtro pasa-bajas EMA contra ruido inercial
    confirmHoldMs: 250,       // Estabilidad requerida antes de emitir transición
    staleSensorMs: 700,       // Tiempo máximo sin muestras válidas antes de STOP
    shakeThresholdMs2: 5.0,   // Umbral inicial sacudida vertical: 5 m/s²
    shakeBrakeMinMs: 80,      // Ventana mínima para fase de frenado contrario (100–300 ms nominal)
    shakeBrakeMaxMs: 320,     // Ventana máxima para fase de frenado contrario
    shakeCooldownMs: 800,     // Bloqueo anti-doble disparo: 800 ms
    shakePulseMs: 500,        // Duración de pulso simulado antes de emitir DETENER: 500 ms
  },

  // Mapa simbólico gesto -> código real del catálogo en Amazon RDS (sin inventar códigos)
  // Nota: En el catálogo real de la excavadora (códigos 1..9), los giros horizontales usan 3 y 4.
  GESTURE_TO_CODE: {
    AVANZAR: 1,
    RETROCEDER: 2,
    GIRAR_IZQUIERDA: 3,
    GIRAR_DERECHA: 4,
    CABINA_IZQUIERDA: 3,
    CABINA_DERECHA: 4,
    SUBIR_PALA: 5,
    BAJAR_PALA: 6,
    LUCES: 7,
    GRABAR_SECUENCIA: 8,
    DETENER: 9,
  },
};
