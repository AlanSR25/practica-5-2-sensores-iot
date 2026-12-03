# Práctica 5.2 · Electrónica Sensorial para IoT (Giroscopio + Acelerómetro)

**Tecnológico Nacional de México campus Pachuca**  
**Ingeniería en Sistemas Computacionales · Implementación de soluciones IoT**  
**Docente:** M.C. Víctor Manuel Pinedo Fernández  
**Alumno:** Alan Santiago Rodríguez (Matrícula: 22200767) · 2026  

---

## 1. Objetivo y Alcance
Aplicación web móvil **independiente** (HTML5, CSS3, Bootstrap 5 y JavaScript ES6+ modular) que lee en tiempo real el **giroscopio** (`DeviceOrientationEvent`) y el **acelerómetro** (`DeviceMotionEvent`) del teléfono en contexto seguro HTTPS para interpretar inclinaciones, rotaciones horizontales y sacudidas verticales, enviando comandos validados contra las 21 APIs existentes en AWS (`FastAPI` + `Amazon RDS` + `WebSocket WSS`).

> **Límite de seguridad de la Práctica 5.2:** No modifica CONTROL (4.1), no modifica Visión por Computadora (5.1), no altera backend/RDS y **no conecta hardware físico**. La validación concluye en el evento WSS verificado en el navegador y en Postman WebSocket.

---

## 2. Arquitectura, SOLID y Árbol de Archivos

```text
practica-5-2-sensores-iot/
├── index.html                      # Interfaz móvil 3D (teléfono + brújula), Dead-man switch, simulador local
├── css/
│   └── styles.css                  # Diseño móvil responsivo, contraste, foco visible y botón DETENER
├── assets/
│   └── icons/
│       └── favicon.svg             # Favicon temático de sensores inerciales
├── js/
│   ├── config.js                   # Contratos reales AWS y umbrales iniciales ajustables
│   ├── sensor-manager.js           # Permisos iOS/Android, listeners, estimación de gravedad validada
│   ├── orientation-engine.js       # Motor PURO: diferencia circular alpha (-180..180°), EMA, zona muerta, conflicto
│   ├── shake-engine.js             # Motor PURO: proyección al eje vertical mundo, 1ra fase + frenado + cooldown 800ms
│   ├── command-controller.js       # Controlador sin DOM: neutral obligatorio, dead-man switch, pulso 500ms + STOP
│   ├── api-client.js               # Cliente REST Fetch async/await, timeout y adaptador reutilizable (DIP)
│   ├── ws-client.js                # Cliente WSS con reconexión exponencial acotada y filtro por unidad
│   ├── ui.js                       # Presentación segura con textContent (sin innerHTML en datos remotos)
│   └── app.js                      # Orquestador principal + watchdog de muestras obsoletas
├── tests/
│   └── sensors-engine.test.mjs     # 15 pruebas unitarias con muestras sintéticas (Node.js)
├── .nojekyll                       # Compatibilidad directa con GitHub Pages
├── .gitignore
└── README.md
```

---

## 3. Contratos Reales Consumidos (AWS FastAPI)

| Recurso | Método y Ruta | Contrato |
|---|---|---|
| **Salud y RDS** | `GET /health` | Verifica `api: "ok"` y `base_de_datos: "ok"` (`Sin verificar` si falta). |
| **Autenticación** | `POST /auth/login` · `POST /auth/logout` · `GET /auth/me` | JWT HS256 en `sessionStorage` (cero secretos en el repositorio). |
| **Unidades** | `GET /mis-vehiculos` | Consulta únicamente las unidades autorizadas al usuario. |
| **Catálogo** | `GET /comandos/vehiculo/{id}` | Comandos reales habilitados en Amazon RDS (`1..9`). |
| **Envío Comando** | `POST /vehiculos/{id}/movimiento` | JSON: `{"comando": 1..9, "origen": "SENSORES-MOVIL"}` (nunca por GET). |
| **Eventos WSS** | `WSS /ws/vehiculo/{id}?token={jwt}` | Recibe `CONEXION_ESTABLECIDA` y `MOVIMIENTO_INDIVIDUAL`. |

---

## 4. Tabla de Gestos Sensoriales, Códigos y Umbrales

| Movimiento del Teléfono | Criterio Físico Calibrado | Comando | Código RDS |
|---|---|---|---|
| Inclinación adelante (`Δbeta`) | `Δbeta < -(10° + 3° histéresis)` estable `250 ms` | `AVANZAR` | `1` |
| Inclinación atrás (`Δbeta`) | `Δbeta > +(10° + 3° histéresis)` estable `250 ms` | `RETROCEDER` | `2` |
| Inclinación lateral (`Δgamma`) | `Δgamma < -10°` / `> +10°` (orugas) | `GIRAR_IZQUIERDA` / `DERECHA` | `3` / `4` |
| Rotación horizontal (`Δalpha`) | Diferencia circular `−180°…+180°` > `±15°` | `CABINA_IZQUIERDA` / `DERECHA` (giro horizontal real) | `3` / `4` |
| Sacudida vertical arriba | `worldZ ≥ +5 m/s²` + frenado contrario (`80–320 ms`), bloqueo `800 ms`, pulso `500 ms` + `DETENER` | `SUBIR_PALA` | `5` |
| Sacudida vertical abajo | `worldZ ≤ −5 m/s²` + frenado contrario (`80–320 ms`), bloqueo `800 ms`, pulso `500 ms` + `DETENER` | `BAJAR_PALA` | `6` |
| Botones táctiles auxiliares | Pulsación directa en pantalla | `LUZ` / `GRABAR_SECUENCIA` | `7` / `8` |
| Neutral / Soltar botón / Conflicto | Prioridad inmediata o datos obsoletos | `DETENER` | `9` |

---

## 5. Compatibilidad Android / iOS y Pruebas

* **Android (Chrome / Edge):** Expone `DeviceOrientationEvent` y `DeviceMotionEvent` automáticamente bajo **HTTPS** (GitHub Pages).
* **iOS (Safari 13+):** Exige permiso explícito desde gesto de usuario mediante `DeviceOrientationEvent.requestPermission()` y `DeviceMotionEvent.requestPermission()`, invocado al pulsar **Activar Sensores**.
* **Escritorio (PC):** Si el equipo no cuenta con sensores inerciales, incluye un **Simulador de Escritorio (SOLO LOCAL)** claramente identificado para validar la interfaz sin enviar órdenes a AWS.

### Pruebas Unitarias (Muestras Sintéticas)
```bash
node tests/sensors-engine.test.mjs
```
Verifica 15 escenarios: cruce `359°/0°`, zona muerta, ruido EMA, rotación de pantalla, valores `null`, muestras atrasadas, conflicto, proyección vertical del mundo, sacudida + frenado sin doble disparo, cooldown `800 ms`, neutral obligatorio para armar, dead-man switch, pulso `500 ms` + `DETENER` y desarme ante error HTTP.

---

## 6. Despliegue en GitHub Pages
1. Sube este proyecto a un repositorio nuevo en GitHub (`practica-5-2-sensores-iot`).
2. Ve a **Settings → Pages** → **Deploy from a branch** → rama `main`, carpeta `/ (root)` → **Save**.
3. Abre la URL HTTPS `https://alansr25.github.io/practica-5-2-sensores-iot/` desde tu teléfono físico.
4. Pulsa **Activar Sensores**, calibra en posición neutral, inicia sesión con tu cuenta AWS, abre Postman WebSocket en paralelo y prueba cada movimiento manteniendo presionado el botón de habilitación.

---

## 7. Guía de Integración Futura con CONTROL (4.1) y Visión (5.1)
Los módulos `orientation-engine.js`, `shake-engine.js` y `command-controller.js` no dependen del DOM ni de la red. Para integrarlos en **CONTROL (4.1)** junto al **Joystick** y **Visión por Computadora (5.1)**:
1. Copiar los motores puros a `assets/js/sensors/` en el repositorio principal.
2. Reutilizar el `apiService` existente mediante un adaptador (`sendCommand(code, origen) => apiService.enviarMovimiento(code, activeVehicleId, origen)`).
3. Agregar un selector exclusivo de fuente de control (`Joystick` | `Visión CV` | `Sensores Móvil`) que **siempre emita `DETENER (9)`** y desarme la fuente anterior antes de habilitar la nueva.
4. Antes de conectar motores reales, implementar un *watchdog* y temporización de pulsos directamente en el firmware del ESP32.

---

## 8. Checklist de Seguridad
- [x] Inicia desarmado y en modo local; exige posición neutral antes de armar y habilitación mantenida para mover.
- [x] Procesa todas las lecturas localmente; nunca transmite lecturas crudas de sensores ni expone secretos/claves.
- [x] Usa `textContent` para todo dato remoto (sin `innerHTML`).
- [x] Desarma y solicita `DETENER` ante pérdida de sensores, pantalla oculta, error HTTP o desconexión WSS.
- [x] Distingue explícitamente entre gesto sensorial, aceptación HTTP, evento WSS y ejecución física.
