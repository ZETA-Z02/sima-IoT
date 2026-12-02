const mkState = {
  modelo: null,
  prediccion: null,
  estadoInicialId: null,
  pasoInspeccionado: 1,
  rango: "30d",
  charts: { probs: null, temp: null, hum: null },
};

function initMarkov() {
  const form = $("#form-markov");
  if (!form) return;

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    cargarModeloMarkov();
  });

  $("#mk-reset")?.addEventListener("click", () => {
    $("#mk-paso").value = "60";
    $("#mk-horizonte").value = "12";
    $("#mk-modo-umbral").value = "fijo";
    $("#mk-alpha").value = "0.1";
    $("#mk-t1").value = "15";
    $("#mk-t2").value = "22";
    $("#mk-h1").value = "45";
    $("#mk-h2").value = "70";
    $("#mk-franja").checked = false;
    seleccionarRangoMarkov("30d");
    actualizarInputsUmbral();
    cargarModeloMarkov();
  });

  $("#mk-sensor")?.addEventListener("change", () => cargarModeloMarkov());
  $("#mk-paso")?.addEventListener("change", () => cargarModeloMarkov());
  $("#mk-modo-umbral")?.addEventListener("change", () => {
    actualizarInputsUmbral();
    cargarModeloMarkov();
  });
  $("#mk-franja")?.addEventListener("change", () => cargarModeloMarkov());

  $("#mk-horizonte")?.addEventListener("change", () => {
    if (!mkState.modelo) return;
    const horizonte = parseInt($("#mk-horizonte").value, 10) || 12;
    simularDesdeEstado(mkState.estadoInicialId, horizonte);
  });

  $("#mk-usar-actual")?.addEventListener("click", () => {
    if (!mkState.modelo) return;
    const realId =
      mkState.modelo.lecturaActual?.estado?.id ||
      mkState.modelo.ultimoPunto?.estado?.id ||
      "templado_moderado";
    simularDesdeEstado(realId);
  });

  $("#mk-slider-paso")?.addEventListener("input", (e) => {
    mkState.pasoInspeccionado = parseInt(e.target.value, 10) || 1;
    actualizarVistaPaso();
  });

  $("#mk-select-franja")?.addEventListener("change", () => {
    renderMatrizTransicion();
  });

  document.querySelectorAll("[data-mk-rango]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = btn.dataset.mkRango;
      seleccionarRangoMarkov(r);
      if (r !== "custom") cargarModeloMarkov();
    });
  });

  $("#mk-vivo")?.addEventListener("change", (e) => {
    if (e.target.checked && mkState.modelo) {
      const realId =
        mkState.modelo.lecturaActual?.estado?.id ||
        mkState.modelo.ultimoPunto?.estado?.id;
      if (realId) simularDesdeEstado(realId);
    }
  });

  document.addEventListener("sensor", (e) => procesarLecturaEnVivoMarkov(e.detail));

  actualizarInputsUmbral();
}

function procesarLecturaEnVivoMarkov(d) {
  const m = mkState.modelo;
  if (!m || d?.temperatura == null || d?.humedad == null) return;

  const sensorSel = $("#mk-sensor")?.value || "";
  if (sensorSel && d.sensor_id && d.sensor_id !== sensorSel) return;

  const estado = clasificarEstadoLocal(d.temperatura, d.humedad, m.umbrales);
  if (!estado) return;

  const ts = d.fecha ? new Date(d.fecha).getTime() : Date.now();
  m.lecturaActual = {
    sensor_id: d.sensor_id || sensorSel || "ESP32_01",
    fecha: new Date(ts).toISOString(),
    timestamp: ts,
    temperatura: Number(Number(d.temperatura).toFixed(2)),
    humedad: Number(Number(d.humedad).toFixed(2)),
    estado,
  };

  const seguirEnVivo = $("#mk-vivo")?.checked;
  const enSimulacionManual =
    mkState.prediccion?.estadoInicial?.origen === "simulacion_usuario";
  const vistaActiva = $("#vista-markov")?.classList.contains("activa");

  if (seguirEnVivo && !enSimulacionManual) {
    if (vistaActiva) {
      simularDesdeEstado(estado.id);
    } else {
      mkState.estadoInicialId = estado.id;
    }
  } else if (vistaActiva) {
    renderKpis();
  }
}

function seleccionarRangoMarkov(rango) {
  mkState.rango = rango;
  document.querySelectorAll("[data-mk-rango]").forEach((btn) => {
    const activo = btn.dataset.mkRango === rango;
    btn.classList.toggle("btn-dark", activo);
    btn.classList.toggle("text-white", activo);
    btn.classList.toggle("btn-outline-dark", !activo);
  });

  const esCustom = rango === "custom";
  document.querySelectorAll(".mk-custom-date").forEach((el) => {
    el.classList.toggle("d-none", !esCustom);
  });

  if (esCustom && (!$("#mk-desde").value || !$("#mk-hasta").value)) {
    const ahora = new Date();
    const ini = new Date(ahora.getTime() - 30 * 86400000);
    $("#mk-desde").value = toLocalInput(ini);
    $("#mk-hasta").value = toLocalInput(ahora);
  }
}

function actualizarInputsUmbral() {
  const esCuantil = $("#mk-modo-umbral")?.value === "cuantiles";
  ["#mk-t1", "#mk-t2", "#mk-h1", "#mk-h2"].forEach((sel) => {
    const el = $(sel);
    if (el) el.disabled = esCuantil;
  });
}

async function cargarMarkov() {
  try {
    const { data } = await api.nodos();
    const sel = $("#mk-sensor");
    if (sel && data) {
      const actual = sel.value;
      sel.innerHTML =
        '<option value="">Todos los nodos</option>' +
        data
          .map(
            (n) =>
              `<option value="${esc(n.mac_address)}">${esc(n.mac_address)} (${esc(n.ciudad || "Sin ciudad")})</option>`,
          )
          .join("");
      sel.value = actual;
    }
  } catch (e) {
    console.warn("No se pudieron cargar nodos para Markov:", e);
  }

  await cargarModeloMarkov();
}

function construirParamsMarkov() {
  const ahora = new Date();
  let fechaInicio = "";
  let fechaFin = "";

  if (mkState.rango === "custom") {
    const d = $("#mk-desde")?.value;
    const h = $("#mk-hasta")?.value;
    if (d) fechaInicio = new Date(d).toISOString();
    if (h) fechaFin = new Date(h).toISOString();
  } else {
    const dias = mkState.rango === "7d" ? 7 : mkState.rango === "90d" ? 90 : 30;
    fechaFin = ahora.toISOString();
    fechaInicio = new Date(ahora.getTime() - dias * 86400000).toISOString();
  }

  return {
    sensor: $("#mk-sensor")?.value || "",
    fechaInicio,
    fechaFin,
    pasoMinutos: $("#mk-paso")?.value || "60",
    horizonte: $("#mk-horizonte")?.value || "12",
    modoUmbral: $("#mk-modo-umbral")?.value || "fijo",
    t1: $("#mk-t1")?.value || "15",
    t2: $("#mk-t2")?.value || "22",
    h1: $("#mk-h1")?.value || "45",
    h2: $("#mk-h2")?.value || "70",
    alpha: $("#mk-alpha")?.value || "0.1",
    porFranja: $("#mk-franja")?.checked ? "true" : "false",
  };
}

async function cargarModeloMarkov() {
  const aviso = $("#mk-aviso");
  if (aviso) aviso.textContent = "Entrenando matriz de transición Markov…";

  try {
    const params = construirParamsMarkov();
    const { data: modelo } = await api.markovModelo(params);

    mkState.modelo = modelo;
    mkState.prediccion = modelo.prediccion;
    mkState.estadoInicialId =
      modelo.prediccion?.estadoInicial?.id ||
      modelo.lecturaActual?.estado?.id ||
      modelo.ultimoPunto?.estado?.id ||
      "templado_moderado";
    mkState.pasoInspeccionado = Math.min(
      mkState.pasoInspeccionado || 1,
      modelo.prediccion?.horizonte || 12,
    );

    if (modelo.umbrales) {
      $("#mk-t1").value = modelo.umbrales.t1;
      $("#mk-t2").value = modelo.umbrales.t2;
      $("#mk-h1").value = modelo.umbrales.h1;
      $("#mk-h2").value = modelo.umbrales.h2;
    }

    const selFranja = $("#mk-select-franja");
    if (selFranja) {
      const tieneFranjas = Boolean(modelo.matricesFranjas?.length);
      selFranja.classList.toggle("d-none", !tieneFranjas);
      if (!tieneFranjas) selFranja.value = "global";
    }

    actualizarResumenDatos(modelo);
    sincronizarControlesHorizonte();
    renderTodoMarkov();
  } catch (e) {
    if (aviso) aviso.textContent = "Error al calcular modelo: " + e.message;
    toast("No se pudo calcular Markov: " + e.message, true);
  }
}

function actualizarResumenDatos(modelo) {
  const aviso = $("#mk-aviso");
  const badge = $("#mk-badge-modo");
  const pasoTxt = formatPaso(modelo.config.pasoMinutos);
  const hor = mkState.prediccion?.horizonte || 12;

  if (badge) {
    badge.textContent = `Paso ${pasoTxt} · Horizonte ${hor} pasos · ${modelo.config.modoUmbral === "cuantiles" ? "Cuantiles" : "Umbrales fijos"}`;
  }

  if (!aviso) return;
  const r = modelo.resumenDatos;
  if (!r.totalPuntos) {
    aviso.innerHTML =
      '<span class="text-danger fw-semibold">No hay lecturas válidas de temperatura y humedad en el rango seleccionado.</span>';
    return;
  }

  const alerta = !r.datosSuficientes
    ? ' <span class="badge bg-warning text-dark ms-1">Pocos datos (&lt;10 transiciones)</span>'
    : "";
  aviso.innerHTML =
    `Analizados <b>${r.totalPuntos}</b> intervalos (${pasoTxt}), <b>${r.transicionesValidas}</b> transiciones consecutivas válidas y <b>${r.huecosDescartados}</b> huecos descartados.${alerta}`;
}

function formatPaso(min) {
  if (min < 60) return `${min} min`;
  const h = min / 60;
  return h === 1 ? "1 h" : `${h} h`;
}

function sincronizarControlesHorizonte() {
  const hor = mkState.prediccion?.horizonte || 12;
  const slider = $("#mk-slider-paso");
  if (slider) {
    slider.max = String(hor);
    slider.value = String(Math.min(mkState.pasoInspeccionado, hor));
  }

  const quick = $("#mk-quick-steps");
  if (quick) {
    const candidatos = [1, 3, 6, 12, 24, 36].filter((k) => k <= hor);
    if (!candidatos.includes(hor)) candidatos.push(hor);
    quick.innerHTML = candidatos
      .map(
        (k) =>
          `<button type="button" class="btn ${k === mkState.pasoInspeccionado ? "btn-dark" : "btn-outline-dark"}" data-mk-step="${k}">t+${k}</button>`,
      )
      .join("");
    quick.querySelectorAll("[data-mk-step]").forEach((b) => {
      b.addEventListener("click", () => {
        mkState.pasoInspeccionado = parseInt(b.dataset.mkStep, 10);
        if (slider) slider.value = String(mkState.pasoInspeccionado);
        actualizarVistaPaso();
      });
    });
  }
}

/**
 * Simulación instantánea en cliente usando la matriz ya entrenada en memoria.
 */
function simularDesdeEstado(estadoId, nuevoHorizonte = null) {
  const modelo = mkState.modelo;
  if (!modelo) return;

  const horizonte = nuevoHorizonte || mkState.prediccion?.horizonte || 12;
  const tsBase =
    modelo.lecturaActual?.timestamp ?? modelo.ultimoPunto?.timestamp ?? Date.now();
  const sim = simularTrayectoriaLocal(modelo, estadoId, horizonte, tsBase);
  if (!sim) return;

  const realId =
    modelo.lecturaActual?.estado?.id || modelo.ultimoPunto?.estado?.id;
  mkState.estadoInicialId = estadoId;
  mkState.pasoInspeccionado = Math.min(mkState.pasoInspeccionado, horizonte);
  mkState.prediccion = {
    estadoInicial: {
      ...modelo.estados[sim.idxInicial],
      indice: sim.idxInicial,
      origen: estadoId === realId ? "ultimo_observado" : "simulacion_usuario",
    },
    horizonte,
    pasoMinutos: modelo.config.pasoMinutos,
    porFranja: sim.usarFranja,
    pasos: sim.pasos,
  };

  sincronizarControlesHorizonte();
  renderTodoMarkov();
}

function renderTodoMarkov() {
  actualizarVistaPaso();
  renderGraficoProbabilidades();
  renderGraficosNumericos();
  renderMatrizTransicion();
  renderEstacionaria();
}

function actualizarVistaPaso() {
  const k = mkState.pasoInspeccionado;
  const badge = $("#mk-slider-badge");
  if (badge) badge.textContent = `t+${k}`;
  const lblGrid = $("#mk-paso-label-grid");
  if (lblGrid) lblGrid.textContent = `t+${k}`;

  document.querySelectorAll("[data-mk-step]").forEach((b) => {
    const activo = parseInt(b.dataset.mkStep, 10) === k;
    b.classList.toggle("btn-dark", activo);
    b.classList.toggle("btn-outline-dark", !activo);
  });

  renderKpis();
  renderGridEstados();
}

function renderKpis() {
  const cont = $("#mk-kpis");
  const m = mkState.modelo;
  const pred = mkState.prediccion;
  if (!cont || !m || !pred?.pasos?.length) return;

  const p1 = pred.pasos[0];
  const pk = pred.pasos[mkState.pasoInspeccionado - 1] || p1;
  const origen = pred.estadoInicial;
  const esSimulado = origen.origen === "simulacion_usuario";
  const lecturaReal = m.lecturaActual || m.ultimoPunto;

  const origenDetalle = !esSimulado && lecturaReal
    ? `${lecturaReal.temperatura} °C · ${lecturaReal.humedad} %`
    : "Escenario simulado manualmente";

  const bt = m.backtest;
  const btHtml = bt?.disponible
    ? `<div>Top-1 <b>${(bt.accuracyTop1 * 100).toFixed(1)}%</b> · Top-2 <b>${(bt.accuracyTop2 * 100).toFixed(1)}%</b></div>
       <small class="text-muted">MAE ${bt.maeTemperatura} °C · ${bt.maeHumedad} % (${bt.evaluaciones} eval.)</small>`
    : `<div class="text-muted small">${esc(bt?.motivo || "Validación no disponible")}</div>`;

  cont.innerHTML = `
    <div class="col-md-3">
      <div class="stat h-100" style="--c:${origen.color}">
        <small class="fw-semibold">${esSimulado ? "Estado simulado (t₀)" : "Estado actual (t₀)"}</small>
        <div class="mt-2">${badgeEstadoMarkov(origen)}</div>
        <div class="small text-muted mt-1">${esc(origenDetalle)}</div>
      </div>
    </div>
    <div class="col-md-3">
      <div class="stat h-100" style="--c:${p1.estadoMasProbable.color}">
        <small class="fw-semibold">Próximo paso (t+1 · ${formatHoraCorta(p1.fecha)})</small>
        <div class="mt-2">${badgeEstadoMarkov(p1.estadoMasProbable)}</div>
        <div class="small text-muted mt-1">Prob. <b>${(p1.estadoMasProbable.probabilidad * 100).toFixed(1)}%</b> · ${p1.temperaturaEsperada} °C · ${p1.humedadEsperada} %</div>
      </div>
    </div>
    <div class="col-md-3">
      <div class="stat h-100" style="--c:${pk.estadoMasProbable.color}">
        <small class="fw-semibold">Paso inspeccionado (t+${pk.paso} · ${formatHoraCorta(pk.fecha)})</small>
        <div class="mt-2">${badgeEstadoMarkov(pk.estadoMasProbable)}</div>
        <div class="small text-muted mt-1">Prob. <b>${(pk.estadoMasProbable.probabilidad * 100).toFixed(1)}%</b> · ${pk.temperaturaEsperada} °C · ${pk.humedadEsperada} %</div>
      </div>
    </div>
    <div class="col-md-3">
      <div class="stat h-100" style="--c:#0f7c82">
        <small class="fw-semibold">Validación histórica (Backtest 80/20)</small>
        <div class="mt-2">${btHtml}</div>
      </div>
    </div>`;
}

function renderGridEstados() {
  const cont = $("#mk-grid-estados");
  const m = mkState.modelo;
  const pred = mkState.prediccion;
  if (!cont || !m || !pred) return;

  const pasoObj = pred.pasos[mkState.pasoInspeccionado - 1] || pred.pasos[0];
  const probMap = new Map(pasoObj.probabilidades.map((p) => [p.id, p.probabilidad]));
  const centMap = new Map(m.centroides.map((c) => [c.id, c]));
  const u = m.umbrales;

  const colLabels = [
    `Seco (&lt; ${u.h1}%)`,
    `Moderado (${u.h1}–${u.h2}%)`,
    `Húmedo (&gt; ${u.h2}%)`,
  ];
  const rowLabels = [
    `Frío<br><small class="fw-normal">&lt; ${u.t1}°C</small>`,
    `Templado<br><small class="fw-normal">${u.t1}–${u.t2}°C</small>`,
    `Cálido<br><small class="fw-normal">&gt; ${u.t2}°C</small>`,
  ];

  let html = `<div class="mk-grid-wrap"><div></div>`;
  colLabels.forEach((lbl) => {
    html += `<div class="mk-axis-col">${lbl}</div>`;
  });

  for (let fila = 0; fila < 3; fila++) {
    html += `<div class="mk-axis-row">${rowLabels[fila]}</div>`;
    for (let col = 0; col < 3; col++) {
      const est = m.estados[fila * 3 + col];
      const prob = probMap.get(est.id) ?? 0;
      const pct = (prob * 100).toFixed(1);
      const cent = centMap.get(est.id);
      const esOrigen = est.id === mkState.estadoInicialId;

      html += `
        <button type="button" class="mk-cell ${esOrigen ? "activa" : ""}" data-mk-estado="${est.id}">
          <div class="mk-cell-head">
            <span><span class="mk-dot d-inline-block me-1" style="background:${est.color}"></span>${esc(est.label)}</span>
            ${esOrigen ? '<span class="badge bg-dark">t₀</span>' : ""}
          </div>
          <div class="mk-cell-prob">${pct}%</div>
          <div class="mk-bar"><span style="width:${Math.min(100, prob * 100)}%;background:${est.color}"></span></div>
          <div class="mk-cell-meta">${cent?.tempMedia ?? "–"}°C · ${cent?.humMedia ?? "–"}% (${cent?.conteo ?? 0}h)</div>
        </button>`;
    }
  }
  html += `</div>`;

  cont.innerHTML = html;
  cont.querySelectorAll("[data-mk-estado]").forEach((btn) => {
    btn.addEventListener("click", () => simularDesdeEstado(btn.dataset.mkEstado));
  });
}

function formatHoraCorta(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit" });
}

function renderGraficoProbabilidades() {
  const canvas = $("#mk-chart-probs");
  const m = mkState.modelo;
  const pred = mkState.prediccion;
  if (!canvas || !m || !pred?.pasos?.length) return;

  mkState.charts.probs?.destroy();

  const labels = pred.pasos.map((p) => `t+${p.paso} (${formatHoraCorta(p.fecha)})`);
  const datasets = m.estados.map((est, idx) => ({
    label: est.label,
    data: pred.pasos.map((p) => Number((p.probabilidades[idx].probabilidad * 100).toFixed(1))),
    backgroundColor: est.color,
    borderWidth: 0,
  }));

  mkState.charts.probs = new Chart(canvas, {
    type: "bar",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "bottom",
          labels: { boxWidth: 10, font: { size: 11 } },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => (ctx.parsed.y >= 1 ? ` ${ctx.dataset.label}: ${ctx.parsed.y}%` : null),
          },
        },
      },
      scales: {
        x: { stacked: true, grid: { display: false } },
        y: {
          stacked: true,
          min: 0,
          max: 100,
          ticks: { callback: (v) => `${v}%` },
        },
      },
    },
  });
}

function renderGraficosNumericos() {
  dibujarPronosticoSerie({
    canvasId: "mk-chart-temp",
    chartKey: "temp",
    campoSerie: "temperatura",
    campoEsp: "temperaturaEsperada",
    campoMin: "tempMinBanda",
    campoMax: "tempMaxBanda",
    unidad: "°C",
    color: "#e4572e",
  });

  dibujarPronosticoSerie({
    canvasId: "mk-chart-hum",
    chartKey: "hum",
    campoSerie: "humedad",
    campoEsp: "humedadEsperada",
    campoMin: "humMinBanda",
    campoMax: "humMaxBanda",
    unidad: "%",
    color: "#1f8a70",
  });
}

function dibujarPronosticoSerie({
  canvasId,
  chartKey,
  campoSerie,
  campoEsp,
  campoMin,
  campoMax,
  unidad,
  color,
}) {
  const canvas = $(`#${canvasId}`);
  const m = mkState.modelo;
  const pred = mkState.prediccion;
  if (!canvas || !m || !pred?.pasos?.length) return;

  mkState.charts[chartKey]?.destroy();

  const recientes = (m.serieReciente || []).slice(-12);
  const pasos = pred.pasos;

  const labels = [
    ...recientes.map((r) => formatHoraCorta(r.fecha)),
    ...pasos.map((p) => `+${p.paso} (${formatHoraCorta(p.fecha)})`),
  ];

  const obsData = [
    ...recientes.map((r) => r[campoSerie]),
    ...pasos.map(() => null),
  ];

  const ultimoObs = recientes.length ? recientes[recientes.length - 1][campoSerie] : null;
  const puente = recientes.length ? recientes.slice(0, -1).map(() => null) : [];
  const prefixEsp = recientes.length ? [...puente, ultimoObs] : [];

  const espData = [...prefixEsp, ...pasos.map((p) => p[campoEsp])];
  const minData = [...prefixEsp, ...pasos.map((p) => p[campoMin])];
  const maxData = [...prefixEsp, ...pasos.map((p) => p[campoMax])];

  mkState.charts[chartKey] = new Chart(canvas, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Banda inferior (-1σ)",
          data: minData,
          borderColor: "transparent",
          pointRadius: 0,
          tension: 0.25,
        },
        {
          label: "Banda superior (+1σ)",
          data: maxData,
          borderColor: "transparent",
          backgroundColor: color + "26",
          fill: "-1",
          pointRadius: 0,
          tension: 0.25,
        },
        {
          label: `Observado (${unidad})`,
          data: obsData,
          borderColor: "#16232b",
          backgroundColor: "#16232b",
          pointRadius: 3,
          tension: 0.25,
        },
        {
          label: `Esperado Markov (${unidad})`,
          data: espData,
          borderColor: color,
          backgroundColor: color,
          borderDash: [6, 4],
          pointRadius: 3,
          tension: 0.25,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: {
            filter: (item) => !item.text.startsWith("Banda"),
            boxWidth: 12,
          },
        },
        tooltip: {
          callbacks: {
            afterBody: (items) => {
              const idx = items[0]?.dataIndex;
              if (idx == null || idx < recientes.length) return [];
              const p = pasos[idx - recientes.length];
              if (!p) return [];
              return [
                `Estado más probable: ${p.estadoMasProbable.label} (${(p.estadoMasProbable.probabilidad * 100).toFixed(1)}%)`,
                `Rango ±1σ: ${p[campoMin]} – ${p[campoMax]} ${unidad}`,
              ];
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxRotation: 0, maxTicksLimit: 12 } },
        y: {
          grid: { color: "#eef2f5" },
          ticks: { callback: (v) => `${v} ${unidad}` },
        },
      },
    },
  });
}

function renderMatrizTransicion() {
  const tabla = $("#mk-tabla-matriz");
  const m = mkState.modelo;
  if (!tabla || !m) return;

  const sel = $("#mk-select-franja")?.value || "global";
  let matriz = m.matriz;
  let conteos = m.conteos;
  if (sel !== "global" && m.matricesFranjas?.[sel]) {
    matriz = m.matricesFranjas[sel].matriz;
    conteos = m.matricesFranjas[sel].conteos;
  }

  const abrev = (est) =>
    `${est.tempNivel.slice(0, 4)}.<br>${est.humNivel.slice(0, 4)}.`;

  let html = `<thead><tr><th class="text-start">Origen \\ Destino</th>`;
  m.estados.forEach((e) => {
    html += `<th title="${esc(e.label)}">${abrev(e)}</th>`;
  });
  html += `</tr></thead><tbody>`;

  m.estados.forEach((orig, i) => {
    const totalFila = conteos[i].reduce((s, c) => s + c, 0);
    const esOrigen = orig.id === mkState.estadoInicialId;
    html += `<tr class="${esOrigen ? "fila-origen" : ""}" data-mk-row="${orig.id}">`;
    html += `<th class="mk-row-head"><span class="mk-dot d-inline-block me-1" style="background:${orig.color}"></span>${esc(orig.label)}</th>`;

    m.estados.forEach((dest, j) => {
      const p = matriz[i][j];
      const cnt = conteos[i][j];
      const alphaBg = Math.min(0.85, p * 1.15);
      const textClr = alphaBg > 0.45 ? "#fff" : "#16232b";
      const pct = (p * 100).toFixed(0);
      html += `<td style="background:rgba(15,124,130,${alphaBg.toFixed(2)});color:${textClr}" data-orig="${esc(orig.label)}" data-dest="${esc(dest.label)}" data-prob="${(p * 100).toFixed(1)}" data-cnt="${cnt}" data-tot="${totalFila}">${pct}%</td>`;
    });
    html += `</tr>`;
  });

  html += `</tbody>`;
  tabla.innerHTML = html;

  const infoEl = $("#mk-celda-info");
  tabla.querySelectorAll("td[data-orig]").forEach((td) => {
    td.addEventListener("mouseenter", () => {
      if (!infoEl) return;
      infoEl.innerHTML = `<b>${esc(td.dataset.orig)} → ${esc(td.dataset.dest)}</b>: <b>${esc(td.dataset.prob)}%</b> (${esc(td.dataset.cnt)} de ${esc(td.dataset.tot)} transiciones observadas)`;
    });
  });

  tabla.querySelectorAll("tr[data-mk-row]").forEach((tr) => {
    tr.addEventListener("click", () => simularDesdeEstado(tr.dataset.mkRow));
  });
}

function renderEstacionaria() {
  const cont = $("#mk-estacionaria");
  const m = mkState.modelo;
  if (!cont || !m?.distribucionEstacionaria) return;

  const colorMap = new Map(m.estados.map((e) => [e.id, e.color]));
  const ordenada = m.distribucionEstacionaria
    .slice()
    .sort((a, b) => b.probabilidad - a.probabilidad);

  cont.innerHTML = ordenada
    .map((item) => {
      const pct = (item.probabilidad * 100).toFixed(1);
      const color = colorMap.get(item.id) || "#0f7c82";
      return `
        <div class="mb-2">
          <div class="d-flex justify-content-between small mb-1">
            <span><span class="mk-dot d-inline-block me-1" style="background:${color}"></span>${esc(item.label)}</span>
            <b>${pct}%</b>
          </div>
          <div class="mk-bar"><span style="width:${Math.min(100, item.probabilidad * 100)}%;background:${color}"></span></div>
        </div>`;
    })
    .join("");
}
