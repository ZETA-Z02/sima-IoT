# Documentación de Cadenas de Markov Interactivas — `sima-IoT`

Este documento resume la implementación del módulo predictivo basado en **Cadenas de Markov de estados compuestos (Temperatura × Humedad)** en `sima-IoT`, explicando tanto la lógica matemática como cada módulo del backend, la API, la interfaz web interactiva y las optimizaciones aplicadas para operar con más de 1 millón de registros en producción.

---

## 1. ¿Cómo funcionan las Cadenas de Markov en esta implementación?

Una **Cadena de Markov en tiempo discreto** modela la evolución de un sistema donde la probabilidad de pasar al siguiente estado depende únicamente del estado actual (propiedad de Markov):

$$P(S_{t+\Delta t} = j \mid S_t = i, S_{t-\Delta t}, \dots) = P(S_{t+\Delta t} = j \mid S_t = i) = P_{ij}$$

### 1.1. Estados compuestos (Temperatura × Humedad)

En lugar de modelar temperatura y humedad por separado, cada intervalo temporal ($\Delta t = 1\text{ hora}$ por defecto) se clasifica en una **matriz 3×3 de 9 estados compuestos** definidos en `ESTADOS_COMPUESTOS` ([Services/MarkovService.js](file:///srv/http/sima-IoT/Services/MarkovService.js)):

| Temperatura \ Humedad | **Seco** ($H < h_1$) | **Moderado** ($h_1 \le H \le h_2$) | **Húmedo** ($H > h_2$) |
| :--- | :--- | :--- | :--- |
| **Frío** ($T < t_1$) | `Frío Seco` (`frio_seco`) | `Frío Moderado` (`frio_moderado`) | `Frío Húmedo` (`frio_humedo`) |
| **Templado** ($t_1 \le T \le t_2$) | `Templado Seco` (`templado_seco`) | `Templado Moderado` (`templado_moderado`) | `Templado Húmedo` (`templado_humedo`) |
| **Cálido** ($T > t_2$) | `Cálido Seco` (`calido_seco`) | `Cálido Moderado` (`calido_moderado`) | `Cálido Húmedo` (`calido_humedo`) |

* **Umbrales fijos por defecto (`DEFAULT_UMBRALES`):**
  * Temperatura: $t_1 = 15^\circ\text{C}$, $t_2 = 22^\circ\text{C}$.
  * Humedad relativa: $h_1 = 45\%$, $h_2 = 70\%$.
* **Modo alternativo por cuantiles (`modoUmbral = "cuantiles"`):** si se activa desde la interfaz, calcula los terciles $P_{33}$ y $P_{66}$ de la serie histórica del nodo para adaptar los umbrales al clima local.

### 1.2. Construcción de la matriz de transición $P$ y control de huecos

1. **Resampleo en cubetas regulares:** MongoDB agrupa las lecturas válidas en intervalos regulares de `pasoMinutos` (por defecto `60` min = 1 hora), obteniendo la temperatura y humedad promedio de cada intervalo.
2. **Descarte de huecos temporales:** al recorrer la serie cronológica, solo se cuenta una transición $(s_t \to s_{t+1})$ cuando la diferencia entre dos puntos consecutivos coincide con $\Delta t$ (con tolerancia `min(60000 ms, 5% de pasoMs)`). Si un ESP32 estuvo desconectado varias horas, ese salto se registra en `huecosDescartados` y **no contamina la matriz**.
3. **Suavizado de Laplace ($\alpha$):** a partir de la matriz de conteos observados $C_{ij}$, las probabilidades se calculan mediante:
   $$P_{ij} = \frac{C_{ij} + \alpha}{\sum_{k=1}^{9} C_{ik} + 9\alpha}$$
   Con $\alpha = 0.1$ por defecto, se evita que estados poco frecuentes generen filas con ceros absolutos o estados absorbentes artificiales. Si $\alpha = 0$ y una fila no tiene observaciones, se asigna $P_{ii} = 1$.

### 1.3. Matrices por franja horaria (opcional)

Dado que el clima tiene un ciclo diurno marcado, si el usuario activa **`porFranja = true`**, además de la matriz global se entrenan **4 matrices de transición** según la hora local (`timezone = "-05:00"`):
* `madrugada`: 00:00 – 06:00
* `manana`: 06:00 – 12:00
* `tarde`: 12:00 – 18:00
* `noche`: 18:00 – 24:00

Si una fila no tuvo transiciones observadas dentro de una franja específica, hereda la fila correspondiente de la matriz global.

### 1.4. Predicción multi-paso y proyección de Temperatura / Humedad

Partiendo de un vector inicial *one-hot* $\pi^{(0)}$ (100% en el estado actual o simulado) y un horizonte por defecto de **12 pasos (12 horas)**:

1. **Evolución de probabilidades:** en cada paso $k = 1, \dots, H$:
   $$\pi^{(k)} = \pi^{(k-1)} P$$
   (en modo por franja, $P$ se selecciona dinámicamente según la hora local de origen del paso $k$).
2. **Centroides y dispersión por estado (`calcularCentroides`):** de los datos históricos reales se calcula para cada uno de los 9 estados su media $(\bar{T}_j, \bar{H}_j)$ y desviación estándar $(\sigma_{T,j}, \sigma_{H,j})$. Si un estado nunca ocurrió en la ventana elegida, se genera un centroide teórico basado en los umbrales.
3. **Pronóstico numérico esperado y banda de incertidumbre ($\pm 1\sigma$):**
   $$\hat{T}_k = \sum_{j=1}^{9} \pi_j^{(k)} \bar{T}_j, \qquad \hat{H}_k = \sum_{j=1}^{9} \pi_j^{(k)} \bar{H}_j$$
   $$\sigma_{T,k} = \sqrt{\sum_{j=1}^{9} \pi_j^{(k)} \left(\sigma_{T,j}^2 + (\bar{T}_j - \hat{T}_k)^2\right)}$$
   De forma análoga se calcula $\sigma_{H,k}$ (acotando la banda de humedad a $[0, 100]\%$).

### 1.5. Distribución estacionaria ($\pi^*$) y validación histórica (Backtesting)

* **Distribución estacionaria:** se estima por iteración de potencia ($\pi^{(n+1)} = \pi^{(n)} P$ hasta convergencia $< 10^{-8}$) para mostrar el perfil climático de equilibrio a largo plazo del nodo.
* **Backtest *walk-forward* 80/20 (`evaluarBacktest`):** cuando existen al menos 15 intervalos válidos, entrena con el primer 80% cronológico y evalúa paso a paso sobre el 20% restante, reportando:
  * **Top-1 Accuracy:** porcentaje de aciertos exactos del estado compuesto siguiente.
  * **Top-2 Accuracy:** porcentaje de veces que el estado real estuvo entre los 2 más probables.
  * **MAE Temperatura (°C) y MAE Humedad (%):** error absoluto medio de las proyecciones numéricas.

---

## 2. Arquitectura y funcionamiento de cada módulo

### 2.1. Capa de Datos: [Model/AmbientalModel.js](file:///srv/http/sima-IoT/Model/AmbientalModel.js)

Optimizado específicamente para colecciones con **más de 1 millón de documentos** en `ambientalData`:

* **`ensureIndexes()` (ejecutado al conectar en `connect()`):**
  * Crea de forma idempotente `idx_sensor_fecha` (`{ sensor_id: 1, fecha: 1 }`) para acelerar consultas por sensor en orden ascendente o descendente.
  * Crea `idx_fecha_desc` (`{ fecha: -1 }`) para consultas globales sin filtro de sensor.
* **`parseTimezoneOffsetMs(timezone)`:** convierte offsets tipo `"-05:00"` o `"UTC"` a milisegundos.
* **`buildSerieMarkovPipeline(opciones)` y `getSerieMarkov(opciones)`:**
  * Aplica una **ventana de seguridad de 30 días por defecto** (`diasDefecto = 30`) si no se pasan `fechaInicio` ni `fechaFin` (evitando escaneos accidentales completos en producción, salvo que se pase `permitirTodo: true`).
  * Coloca `sensor_id` y `fecha` en `$match` sin `$expr` para usar los índices, y descarta documentos nulos o corruptos (`temperatura` numérica en `[-50, 85]` y `humedad` en `[0, 100]`).
  * Agrupa por cubetas numéricas (`bucketUtcMs`) usando aritmética entera en milisegundos (`$toLong`, offset y `$mod`) en lugar de formatear strings, reduciendo RAM/CPU.
  * Ejecuta `aggregate(..., { allowDiskUse: true })` (también habilitado en `getDatosAgrupados`) para no superar el límite de 100 MB en memoria.

### 2.2. Motor Matemático: [Services/MarkovService.js](file:///srv/http/sima-IoT/Services/MarkovService.js)

Módulo puro en Node.js (sin dependencias de BD ni Express) que exporta:
* Constantes: `ESTADOS_COMPUESTOS`, `FRANJAS_HORARIAS`, `DEFAULT_UMBRALES`, `DEFAULT_CONFIG`.
* Funciones: `resolverUmbrales`, `clasificarLectura`, `calcularCentroides`, `construirMatrizDesdeConteos`, `calcularDistribucionEstacionaria`, `entrenarModelo`, `predecirHorizonte`, `evaluarBacktest`.
* Clase de error: `ValidationError` (con `statusCode = 400`).

### 2.3. API REST: [Services/Api.js](file:///srv/http/sima-IoT/Services/Api.js)

Expone dos endpoints bajo `/api`:

* **`GET /api/markov/modelo`**
  * Parámetros query: `sensor`, `fechaInicio`, `fechaFin`, `permitirTodo`, `pasoMinutos` (`60`), `horizonte` (`12`), `modoUmbral` (`"fijo"` | `"cuantiles"`), `t1`, `t2`, `h1`, `h2`, `alpha` (`0.1`), `porFranja` (`false`), `timezone` (`"-05:00"`), `incluirSerie` (`true`).
  * Consulta en paralelo `ambiental.getSerieMarkov(...)` y la última lectura válida (`ambiental.findAmbiental(..., 1, 1)`), entrena el modelo y devuelve matriz, conteos, centroides, distribución estacionaria, backtest, `lecturaActual`, `serieReciente` (últimas 24 cubetas) y la predicción a 12 pasos.
* **`POST /api/markov/simular`**
  * Permite simular predicciones en servidor enviando en el cuerpo JSON `estadoInicial` (por id como `"frio_seco"` o `{ temperatura, humedad }`), `horizonte` y configuración de umbrales/paso.
* **Manejo de errores (`responderErrorMarkov`):** devuelve HTTP `400` ante parámetros o umbrales inválidos y `500` en errores internos.

### 2.4. Utilidades Compartidas del Frontend: [frontend/js/markov-utils.js](file:///srv/http/sima-IoT/frontend/js/markov-utils.js)

Módulo compartido en navegador (y exportado para pruebas en Node) cargado antes de `dashboard.js` y `markov.js`:
* `MARKOV_ESTADOS_BASE` y `MARKOV_UMBRALES_DEF`: colores, etiquetas y umbrales base sincronizados con el backend.
* `clasificarEstadoLocal(temperatura, humedad, umbrales)`: clasifica lecturas al instante en el navegador (rechazando `null`, `undefined`, `""` y `NaN`).
* `badgeEstadoMarkov(estado)`: genera las insignias coloreadas de cada estado compuesto.
* `simularTrayectoriaLocal(modelo, estadoId, horizonte, tsBase)`: replica en el cliente la multiplicación $\pi^{(k)} = \pi^{(k-1)} P$ y proyección de centroides en **0 ms**, evitando reconsultar MongoDB cuando el usuario interactúa con simulaciones.

### 2.5. Integración en Tiempo Real en Dashboard: [frontend/js/dashboard.js](file:///srv/http/sima-IoT/frontend/js/dashboard.js)

En la vista **Tiempo real** (`#vista-dashboard` en [frontend/index.html](file:///srv/http/sima-IoT/frontend/index.html)):
* Añade dos tarjetas debajo de los KPIs principales:
  1. **Estado climático compuesto actual (`#dash-estado-actual`):** clasifica al instante cada lectura MQTT que llega por WebSocket (evento `"sensor"`) y ofrece el botón **"Simular en Markov →"** para saltar directo a la pestaña de predicción.
  2. **Tendencia próxima hora (`#dash-estado-pred`):** proyecta el estado más probable para `t+1` junto a temperatura y humedad esperadas.
* **Caché por sensor (`DASH_MARKOV_TTL_MS = 5 min`):** descarga el modelo ligero (`incluirSerie=false`, ventana de 30 días) una sola vez cada 5 minutos por `sensor_id`, de modo que lecturas entrantes cada 1 segundo por MQTT/Socket.io nunca saturen la base de datos.

### 2.6. Registro de API, Navegación y Estilos

* [frontend/js/api.js](file:///srv/http/sima-IoT/frontend/js/api.js): añade `api.markovModelo(f)` y `api.markovSimular(body)`.
* [frontend/js/main.js](file:///srv/http/sima-IoT/frontend/js/main.js): registra `markov: cargarMarkov` en `cargadores` e invoca `initMarkov()`.
* [frontend/css/styles.css](file:///srv/http/sima-IoT/frontend/css/styles.css): define estilos para `.mk-badge`, la cuadrícula 3×3 (`.mk-grid-wrap`, `.mk-cell`), barras de progreso (`.mk-bar`) y el mapa de calor (`.mk-heatmap`).

---

## 3. Guía de cada parte de la nueva página: **Predicción (Markov)**

La nueva pestaña **Predicción (Markov)** (`#vista-markov` en [frontend/index.html](file:///srv/http/sima-IoT/frontend/index.html), controlada por [frontend/js/markov.js](file:///srv/http/sima-IoT/frontend/js/markov.js)) se divide en 6 secciones interactivas:

1. **Panel de configuración y entrenamiento (`#form-markov`)**
   * **Ventana de entrenamiento (`#mk-rangos`):** botones `7 días`, `30 días` (predeterminado), `90 días` y `Personalizado` (`Desde` / `Hasta`).
   * **Switches de modo:**
     * **Seguir sensor en vivo (`#mk-vivo`):** conectado al evento `"sensor"` de Socket.io; actualiza automáticamente la predicción al llegar nuevas lecturas del nodo seleccionado (si no estás bloqueado en una simulación manual).
     * **Matrices por franja horaria (`#mk-franja`):** alterna entre una matriz global o 4 matrices de 6 horas.
   * **Parámetros del modelo:** selector de **Nodo/Sensor** (`#mk-sensor`), **Paso temporal** (`30 min`, `1 h`, `3 h`, `6 h`), **Horizonte** (`6` a `36` pasos), **Modo de umbrales** (`Umbrales fijos` vs. `Automático por cuantiles`), **Suavizado $\alpha$** y los 4 campos de umbral (`T Frío <`, `T Cálido >`, `H Seco <`, `H Húmedo >`).
   * **Aviso de cobertura (`#mk-aviso`):** informa cuántos intervalos se agruparon, cuántas transiciones consecutivas válidas se encontraron y cuántos huecos temporales se descartaron.

2. **Tarjetas KPI de resumen (`#mk-kpis`)**
   * **Estado actual / simulado ($t_0$):** muestra el estado de partida y sus valores reales (o indicador de simulación manual).
   * **Próximo paso ($t+1$):** estado más probable para la siguiente hora, su probabilidad y $(\hat{T}, \hat{H})$.
   * **Paso inspeccionado ($t+k$):** cambia dinámicamente al mover el deslizador de tiempo futuro.
   * **Validación histórica (Backtest 80/20):** precisión Top-1, Top-2 y MAE en °C y %.

3. **Plano interactivo 3×3 de Estados Compuestos (`#mk-grid-estados`)**
   * Muestra las 9 celdas organizadas por Temperatura (filas) × Humedad (columnas) con los umbrales visibles en los ejes.
   * Cada celda exhibe la **probabilidad en el paso $t+k$ seleccionado**, una barra de color, el centroide histórico $(\bar{T}, \bar{H})$ y las horas observadas.
   * **Interacción "¿Qué pasaría si…?":** hacer clic en cualquier celda (por ejemplo, comparar `Frío Seco` contra `Frío Húmedo`) recalcula al instante en memoria toda la trayectoria futura desde ese estado; el botón **"Usar lectura actual"** (`#mk-usar-actual`) regresa al estado real del sensor.

4. **Evolución de probabilidades paso a paso (`#mk-chart-probs` y `#mk-slider-paso`)**
   * **Deslizador (`#mk-slider-paso`) y botones rápidos (`#mk-quick-steps`):** permiten inspeccionar cualquier paso futuro desde `t+1` hasta `t+H`, sincronizando en tiempo real el plano 3×3 y las tarjetas KPI.
   * **Gráfico de barras apiladas al 100% (Chart.js):** muestra cómo se redistribuye la probabilidad entre los 9 estados compuestos a lo largo de las próximas 12 horas.

5. **Gráficos de pronóstico numérico (`#mk-chart-temp` y `#mk-chart-hum`)**
   * Dos gráficas de líneas (Temperatura en °C y Humedad en %) que enlazan las últimas 12 cubetas observadas (línea sólida oscura) con la proyección esperada $\hat{T}$ / $\hat{H}$ (línea punteada) y su banda sombreada de incertidumbre $\pm 1\sigma$.
   * Al pasar el cursor sobre cualquier hora futura, el *tooltip* muestra el estado compuesto dominante y su probabilidad.

6. **Mapa de calor de la matriz de transición (`#mk-tabla-matriz`) y equilibrio estacionario (`#mk-estacionaria`)**
   * **Matriz $9 \times 9$:** cada fila es el estado origen en $t$ y cada columna el estado destino en $t+\Delta t$. Si el modo por franja está activo, un selector (`#mk-select-franja`) permite inspeccionar cada bloque de 6 horas.
   * Al pasar el cursor sobre una celda, `#mk-celda-info` detalla la probabilidad y el conteo exacto (ej. `15 de 39 transiciones observadas`). Hacer clic en una fila fija ese estado como origen de simulación.
   * **Climatología de equilibrio ($\pi^*$):** lista ordenada de los estados compuestos con su porcentaje esperado a largo plazo.

---

## 4. Pruebas automatizadas

Configuradas en [package.json](file:///srv/http/sima-IoT/package.json) con `"test": "node --test test/*.test.js"` (17 pruebas unitarias y de integración):
* [test/ambientalModel.test.js](file:///srv/http/sima-IoT/test/ambientalModel.test.js): índices, parsing de timezone, ventana de 30 días, construcción de pipeline y `allowDiskUse: true`.
* [test/markovService.test.js](file:///srv/http/sima-IoT/test/markovService.test.js): clasificación en los 9 estados, umbrales fijos/cuantiles, descarte de huecos, estocasticidad, franjas horarias, predicción 12h y manejo de serie vacía.
* [test/markovApi.test.js](file:///srv/http/sima-IoT/test/markovApi.test.js): respuestas HTTP de `GET /api/markov/modelo`, `POST /api/markov/simular` y validación `400`.
* [test/markovClientUtils.test.js](file:///srv/http/sima-IoT/test/markovClientUtils.test.js): paridad exacta entre el motor cliente y el servidor, y manejo de lecturas nulas.
