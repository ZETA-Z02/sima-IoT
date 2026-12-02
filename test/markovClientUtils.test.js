const test = require("node:test");
const assert = require("node:assert/strict");
const MarkovService = require("../Services/MarkovService");
const ClientUtils = require("../frontend/js/markov-utils");

test("clasificarEstadoLocal coincide con MarkovService.clasificarLectura", () => {
  const muestras = [
    [10, 30],
    [10, 80],
    [18, 55],
    [25, 35],
    [28, 90],
  ];
  for (const [t, h] of muestras) {
    const srv = MarkovService.clasificarLectura(t, h);
    const cli = ClientUtils.clasificarEstadoLocal(t, h);
    assert.equal(cli.id, srv.id);
    assert.equal(cli.indice, srv.indice);
  }
  assert.equal(ClientUtils.clasificarEstadoLocal(null, 50), null);
  assert.equal(ClientUtils.clasificarEstadoLocal(20, undefined), null);
  assert.equal(ClientUtils.clasificarEstadoLocal("", 50), null);
  assert.equal(ClientUtils.clasificarEstadoLocal(NaN, 50), null);
});

test("simularTrayectoriaLocal reproduce exactamente la trayectoria del backend", () => {
  const base = Date.parse("2026-11-20T00:00:00.000Z");
  const serie = [];
  for (let i = 0; i < 30; i++) {
    const frio = i % 24 < 10;
    serie.push({
      timestamp: base + i * 3600000,
      temperatura: frio ? 12 : 20,
      humedad: frio ? 80 : 50,
    });
  }

  const modelo = MarkovService.entrenarModelo(serie, { porFranja: true });
  const tsBase = base + 30 * 3600000;
  const predSrv = MarkovService.predecirHorizonte(modelo, {
    estadoInicial: "frio_humedo",
    horizonte: 12,
    timestampInicio: tsBase,
  });
  const predCli = ClientUtils.simularTrayectoriaLocal(
    modelo,
    "frio_humedo",
    12,
    tsBase,
  );

  assert.equal(predCli.pasos.length, predSrv.pasos.length);
  for (let k = 0; k < 12; k++) {
    assert.equal(
      predCli.pasos[k].estadoMasProbable.id,
      predSrv.pasos[k].estadoMasProbable.id,
    );
    assert.equal(
      predCli.pasos[k].temperaturaEsperada,
      predSrv.pasos[k].temperaturaEsperada,
    );
    assert.equal(
      predCli.pasos[k].humedadEsperada,
      predSrv.pasos[k].humedadEsperada,
    );
  }
});
