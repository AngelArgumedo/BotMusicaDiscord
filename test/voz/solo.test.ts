import assert from "node:assert/strict";
import { test } from "node:test";
import { ESPERA_SOLO_MS, vigilarSoledad } from "../../src/utils/solo.js";

test("se va tras 5 minutos sin nadie, y se queda si alguien vuelve antes", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let solo = true;
  const idas: string[] = [];
  const v = vigilarSoledad(() => solo, (sala) => idas.push(sala));

  v.revisar("a");
  t.mock.timers.tick(ESPERA_SOLO_MS - 1);
  solo = false;
  v.revisar("a"); // volvió alguien
  t.mock.timers.tick(ESPERA_SOLO_MS);
  assert.deepEqual(idas, []);

  solo = true;
  v.revisar("a");
  t.mock.timers.tick(ESPERA_SOLO_MS - 1);
  v.revisar("a"); // otro cambio de estado no reinicia el plazo
  assert.deepEqual(idas, []);
  t.mock.timers.tick(1);
  assert.deepEqual(idas, ["a"]);

  v.revisar("b");
  v.olvidar("b"); // ya la sacaron con /stop
  t.mock.timers.tick(ESPERA_SOLO_MS);
  assert.deepEqual(idas, ["a"]);
});
