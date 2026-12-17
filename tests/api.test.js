/**
 * @jest-environment node
 *
 * Tests de los endpoints de api/index.js. Se importa la app real (no una copia de los handlers)
 * con MySQL, dotenv y fetch mockeados: así cualquier cambio en la API se prueba de verdad.
 */
import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import mysql from "mysql2/promise";
import app from "../api/index.js";
import { esInstalacion } from "../api/desinstalar.js";
import { avisosVigentes, ponerAvisos } from "../api/avisos.js";

// Sin esto se cargaría el .env real de la máquina
jest.mock("dotenv", () => ({ config: jest.fn() }));

// La factory no puede usar variables del test (jest.mock se ejecuta antes): el pool se crea aquí
// y se recupera con mysql.__pool
jest.mock("mysql2/promise", () => {
  const conn = {
    query: jest.fn(),
    beginTransaction: jest.fn(),
    commit: jest.fn(),
    rollback: jest.fn(),
    release: jest.fn(),
  };
  const pool = { query: jest.fn(), getConnection: jest.fn(), __conn: conn };
  return { createPool: jest.fn(() => pool), __pool: pool };
});

const pool = mysql.__pool;
const conn = pool.__conn;

// ─── Helpers ───

let server;
let port;

function request(method, path, body = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        hostname: "localhost",
        port,
        path,
        method,
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

// update-fichaje responde antes de comprobar el aviso de día no laboral y libera la conexión al
// final: se espera a ese release para que el handler haya terminado del todo
async function waitForRelease() {
  for (let i = 0; i < 50 && conn.release.mock.calls.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
}

const sqlOfCall = (mockFn, n) => mockFn.mock.calls[n][0];
const paramsOfCall = (mockFn, n) => mockFn.mock.calls[n][1];

const fetchBody = (n = 0) => JSON.parse(global.fetch.mock.calls[n][1].body);

// ─── Setup ───

beforeAll((done) => {
  process.env.FLEXA_BACK_URL = "http://flexa.test";
  process.env.NOTIFICATIONS_API_KEY = "test-key";
  server = app.listen(0, () => {
    port = server.address().port;
    done();
  });
});

afterAll((done) => {
  server.close(done);
});

beforeEach(() => {
  jest.resetAllMocks();
  // Nunca los ficheros reales de esta máquina: con una clave puesta, la API iría por FlexA
  for (const v of ["CONFIG", "PIN", "PANTALLA"]) {
    process.env[`TABLET_${v}_FILE`] = path.join(os.tmpdir(), `tablet-test-${process.pid}`, `${v}.json`);
  }
  pool.getConnection.mockResolvedValue(conn);
  conn.beginTransaction.mockResolvedValue();
  conn.commit.mockResolvedValue();
  conn.rollback.mockResolvedValue();
  global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ─── GET /api/health ───

describe("GET /api/health", () => {
  test("devuelve la versión sin tocar la BD", async () => {
    const res = await request("GET", "/api/health", {});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, version: require("../package.json").version });
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.getConnection).not.toHaveBeenCalled();
  });
});

// Como lo guarda FlexA en tablets.config_pin_hash
const hash = (pin) => `scrypt$abcd$${crypto.scryptSync(pin, "abcd", 32).toString("hex")}`;

// ─── /api/config ───

describe("/api/config", () => {
  const file = path.join(os.tmpdir(), `tablet-config-test-${process.pid}.json`);
  const guardar = (cambios, pin = "4321") => request("PUT", "/api/config", { pin, cambios });
  const acceso = (pin) => request("POST", "/api/config/acceso", { pin });
  // Primera consulta de cada petición: el PIN asignado en FlexA
  const pinFile = `${file}.pin`;
  const pinFlexa = (pin) => pool.query.mockResolvedValueOnce([pin ? [{ config_pin_hash: hash(pin) }] : []]);

  beforeEach(() => {
    process.env.TABLET_CONFIG_FILE = file;
    process.env.TABLET_PIN_FILE = pinFile;
    fs.rmSync(file, { force: true });
    // Último PIN conocido: vale si un test no simula la consulta
    fs.writeFileSync(pinFile, JSON.stringify({ hash: hash("4321") }));
  });
  afterAll(() => {
    fs.rmSync(file, { force: true });
    delete process.env.TABLET_CONFIG_FILE;
    fs.rmSync(pinFile, { force: true });
    delete process.env.TABLET_PIN_FILE;
  });

  test("el PIN de FlexA manda sobre el último conocido", async () => {
    pinFlexa("9876");
    expect((await acceso("4321")).status).toBe(403);
    pinFlexa("9876");
    expect((await acceso("9876")).status).toBe(200);
  });

  test("sin BD vale el último PIN de FlexA conocido; si se quita allí, no se puede entrar", async () => {
    pinFlexa("9876");
    await acceso("9876");
    pool.query.mockRejectedValueOnce(new Error("Connection lost"));
    expect((await acceso("4321")).status).toBe(403);
    pool.query.mockRejectedValueOnce(new Error("Connection lost"));
    expect((await acceso("9876")).status).toBe(200);
    pinFlexa(null);
    expect((await acceso("9876")).status).toBe(503);
  });

  test("503 sin la columna en la BD", async () => {
    pool.query.mockRejectedValueOnce(Object.assign(new Error("Unknown column"), { code: "ER_BAD_FIELD_ERROR" }));
    expect((await acceso("4321")).status).toBe(503);
  });

  test("sin cambios guardados devuelve un objeto vacío", async () => {
    expect((await request("GET", "/api/config")).body).toEqual({});
  });

  test("guarda los cambios, los combina y null vuelve al .env", async () => {
    expect((await guardar({ delegacion: "Muro", anticiposEnabled: false })).status).toBe(200);
    await guardar({ textColor: "#FFFFFF", delegacion: null });

    expect((await request("GET", "/api/config")).body).toEqual({ anticiposEnabled: false, textColor: "#FFFFFF" });
  });

  test.each([["0000"], [""], [null], [4321]])("403 y no guarda con PIN %p", async (pin) => {
    expect((await guardar({ delegacion: "Muro" }, pin)).status).toBe(403);
    expect(fs.existsSync(file)).toBe(false);
    await acceso("4321"); // un acierto pone a cero los fallos
  });

  test.each([[""], ["4321"], [undefined]])("503 si no hay PIN en FlexA, con %p", async (pin) => {
    pinFlexa(null);
    expect((await guardar({ delegacion: "Muro" }, pin)).status).toBe(503);
  });

  test.each([
    [{ DB_PASSWORD: "x" }], [{ constructor: "x" }], [{ textColor: "red;}" }], [{ empresa: " " }], [{ delegacion: " " }], [null],
    [{ flexaUrl: "flexa.adalmo.com:3002" }], [{ flexaUrl: "https://flexa.adalmo.com/ruta" }], [{ flexaUrl: "file:///c:/x" }],
  ])("400 y no guarda con %j", async (cambios) => {
    expect((await guardar(cambios)).status).toBe(400);
    expect(fs.existsSync(file)).toBe(false);
  });

  test("URL de FlexA: panel, si no .env, si no la de producción", async () => {
    const url = async () => { pinFlexa("4321"); return (await acceso("4321")).body.flexaUrl; };
    const original = process.env.FLEXA_BACK_URL;
    await guardar({ flexaUrl: "https://otra.test:3002" });
    expect(await url()).toBe("https://otra.test:3002");
    await guardar({ flexaUrl: null });
    expect(await url()).toBe("http://flexa.test");
    delete process.env.FLEXA_BACK_URL;
    expect(await url()).toBe("https://flexa.adalmo.com:3002");
    process.env.FLEXA_BACK_URL = original;
  });

  test("un fichero roto no impide arrancar", async () => {
    fs.writeFileSync(file, "{roto");
    expect((await request("GET", "/api/config")).body).toEqual({});
  });

  test("acceso: con el PIN devuelve las delegaciones, y una lista vacía si la BD falla", async () => {
    pinFlexa("4321");
    pool.query.mockResolvedValueOnce([[{ delegacion: "Manacor" }, { delegacion: "Muro" }]]);
    global.fetch.mockResolvedValueOnce({ ok: true, json: async () => [{ id: 1, nombre: "ADALMO", version: null }] });
    expect(await acceso("4321")).toEqual({ status: 200, body: { delegaciones: ["Manacor", "Muro"], flexaUrl: "http://flexa.test", empresas: ["ADALMO"] } });

    pinFlexa("4321");
    pool.query.mockRejectedValueOnce(new Error("Connection lost"));
    expect(await acceso("4321")).toEqual({ status: 200, body: { delegaciones: [], flexaUrl: "http://flexa.test", empresas: [] } });
  });

  test("tras 5 fallos se bloquea 5 minutos, también con el PIN bueno", async () => {
    const ahora = Date.now();
    const reloj = jest.spyOn(Date, "now").mockReturnValue(ahora);
    for (let i = 0; i < 5; i++) expect((await acceso("0000")).status).toBe(403);
    expect((await acceso("4321")).status).toBe(429);

    reloj.mockReturnValue(ahora + 5 * 60 * 1000 + 1);
    expect((await acceso("4321")).status).toBe(200);
  });
});

// ─── Con clave: a través de FlexA ───

describe("con clave de FlexA", () => {
  const CLAVE = `ft_${"a".repeat(32)}`;
  const VARIABLES = ["TABLET_CONFIG_FILE", "TABLET_PIN_FILE"];
  let file;
  const flexa = (status, body) => global.fetch.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
  const flexaCaida = () => global.fetch.mockRejectedValueOnce(new Error("fetch failed"));
  const guardado = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const guardar = (cambios) => request("PUT", "/api/config", { pin: "4321", cambios });
  const acceso = (pin) => request("POST", "/api/config/acceso", { pin });

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tablet-flexa-"));
    file = path.join(dir, "tablet-config.json");
    process.env.TABLET_CONFIG_FILE = file;
    process.env.TABLET_PIN_FILE = path.join(dir, "tablet-pin.json");
    fs.writeFileSync(process.env.TABLET_PIN_FILE, JSON.stringify({ hash: hash("4321") }));
    fs.writeFileSync(file, JSON.stringify({ flexaClave: CLAVE }));
    // Pasado el bloqueo por PIN fallido que deja el test anterior
    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60 * 1000);
  });
  afterEach(() => VARIABLES.forEach((v) => delete process.env[v]));

  test.each([
    ["POST", "/api/validate", "POST", "validar"],
    ["PUT", "/api/update-fichaje", "PUT", "fichaje"],
    ["POST", "/procesarRegistrosVehiculos", "POST", "viaje"],
    ["POST", "/vehiculos", "GET", "vehiculos"],
    ["POST", "/procesarAnticipos", "POST", "anticipo"],
  ])("%s %s → %s %s, sin tocar MySQL", async (metodo, ruta, metodoFlexa, rutaFlexa) => {
    flexa(404, { success: false, message: "de FlexA" });
    const res = await request(metodo, ruta, { dato: 1 });

    expect(res).toEqual({ status: 404, body: { success: false, message: "de FlexA" } });
    const [url, opciones] = global.fetch.mock.calls[0];
    expect(url).toBe(`http://flexa.test/api/tablet/${rutaFlexa}`);
    expect(opciones).toMatchObject({ method: metodoFlexa, headers: { "x-tablet-key": CLAVE } });
    expect(opciones.body).toBe(metodoFlexa === "GET" ? undefined : '{"dato":1}');
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test("502 si FlexA no responde: no lo intenta por MySQL", async () => {
    flexaCaida();
    expect(await request("PUT", "/api/update-fichaje", {})).toMatchObject({ status: 502, body: { success: false } });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test("la clave no sale de la API", async () => {
    expect((await request("GET", "/api/config")).body).toEqual({});
    flexa(200, { config_pin_hash: hash("4321") });
    expect(await guardar({ textColor: "#000000" })).toEqual({ status: 200, body: { textColor: "#000000" } });
    expect(guardado().flexaClave).toBe(CLAVE);
  });

  test("desinstalar pide el PIN y se niega fuera de una carpeta de instalación", async () => {
    flexa(200, { config_pin_hash: hash("4321") });
    expect((await request("POST", "/api/desinstalar", { pin: "0000" })).status).toBe(403);
    flexa(200, { config_pin_hash: hash("4321") });
    expect((await request("POST", "/api/desinstalar", { pin: "4321" })).status).toBe(409);
    expect(["C:\\FlexA_Tablet", "C:\\FichaFlex_Tablet_React"].every((c) => esInstalacion(c))).toBe(true);
    expect(["C:\\", "C:\\FlexA_Tablet\\api", "C:\\Users\\x\\fichaflex-tablets-react", "C:\\x\\FlexA_Tablet"].some((c) => esInstalacion(c))).toBe(false);
  });

  test("los avisos llegan con el latido y se sustituyen enteros", async () => {
    flexa(200, { config_pin_hash: hash("4321"), avisos: [{ id: 4, texto: "Corte de luz a las 15:00", quedan_seg: 3600 }, { id: 5, texto: "Sin fin", quedan_seg: null }] });
    await acceso("4321");
    expect((await request("GET", "/api/avisos")).body).toEqual({ avisos: [{ id: 4, texto: "Corte de luz a las 15:00" }, { id: 5, texto: "Sin fin" }] });
    flexa(200, { config_pin_hash: hash("4321"), avisos: [] });
    await acceso("4321");
    expect((await request("GET", "/api/avisos")).body).toEqual({ avisos: [] });
  });

  test("sin copia del PIN dice por qué no se puede comprobar, no que falte", async () => {
    fs.rmSync(process.env.TABLET_PIN_FILE);
    flexa(401, { error: "Clave de tablet no válida o tablet desactivada" });
    const rechazada = await acceso("4321");
    expect(rechazada.status).toBe(502);
    expect(rechazada.body.error).toMatch(/no reconoce la clave/);
    flexaCaida();
    const caida = await acceso("4321");
    expect(caida.status).toBe(502);
    expect(caida.body.error).toMatch(/sin conexión/);
  });

  test("si FlexA deja de aceptar la clave, el panel se abre con el último PIN conocido", async () => {
    flexa(401, { error: "Clave de tablet no válida o tablet desactivada" });
    expect((await acceso("4321")).status).toBe(200);
  });

  test("el PIN y la delegación del panel vienen de FlexA; sin conexión vale el último PIN", async () => {
    const config_pin_hash = `scrypt$ab$${crypto.scryptSync("9876", "ab", 32).toString("hex")}`;
    flexa(200, { delegacion: "Test", config_pin_hash });
    flexa(200, { delegacion: "Test", config_pin_hash });
    expect((await acceso("9876")).body).toEqual({
      delegaciones: [], flexaUrl: "http://flexa.test", conFlexa: true, delegacionFlexa: "Test", empresas: [],
    });
    flexaCaida();
    flexaCaida();
    expect(await acceso("9876")).toMatchObject({ status: 200, body: { delegacionFlexa: null } });
  });

  test("no guarda una URL o una clave con la que FlexA no responde bien", async () => {
    const antes = guardado();
    flexa(200, { config_pin_hash: hash("4321") });
    flexa(401, {});
    expect((await guardar({ flexaClave: `ft_${"b".repeat(32)}` })).body.error).toMatch(/no reconoce la clave/);

    flexa(200, { config_pin_hash: hash("4321") });
    flexaCaida();
    expect((await guardar({ flexaUrl: "https://mal.test" })).body.error).toMatch(/No se puede conectar.*mal\.test/);
    expect(guardado()).toEqual(antes);

    flexa(200, { config_pin_hash: hash("4321") });
    flexa(200, []);
    expect((await guardar({ flexaUrl: "https://bien.test" })).status).toBe(200);
    expect(global.fetch.mock.calls.at(-1)[0]).toBe("https://bien.test/api/tablet/vehiculos");
  });

  test("quitar la clave vuelve a MySQL aunque FlexA no responda", async () => {
    flexaCaida();
    expect((await guardar({ flexaClave: null })).status).toBe(200);
    pool.query.mockResolvedValueOnce([[{ matricula: "1" }]]);
    expect((await request("POST", "/vehiculos")).body).toEqual([{ matricula: "1" }]);
  });
});

// ─── Imagen de inicio ───

describe("avisos.js", () => {
  afterEach(() => jest.restoreAllMocks());

  test("caducan con el reloj de la tablet y sin respuesta de FlexA se quedan los que había", () => {
    const ahora = 1_000_000;
    jest.spyOn(Date, "now").mockReturnValue(ahora);
    ponerAvisos([{ id: 1, texto: "Una hora", quedan_seg: 3600 }, { id: 2, texto: "Siempre", quedan_seg: null }, { id: 3, texto: "  " }, null, { id: 4 }]);
    expect(avisosVigentes().map((a) => a.id)).toEqual([1, 2]);
    ponerAvisos(undefined);
    expect(avisosVigentes().map((a) => a.id)).toEqual([1, 2]);
    Date.now.mockReturnValue(ahora + 3600 * 1000 + 1);
    expect(avisosVigentes().map((a) => a.id)).toEqual([2]);
    ponerAvisos([]);
    expect(avisosVigentes()).toEqual([]);
  });
});

describe("/api/pantalla-inicio", () => {
  const PNG = Buffer.from("imagen");
  let ahora = Date.now() + 60 * 60 * 1000;
  let file;
  let lista;
  let caida;
  const version = async () => (await request("GET", "/api/pantalla-inicio")).body.version;
  const descargas = () => global.fetch.mock.calls.filter(([u]) => /empresas-tablet\/\d/.test(u));
  const pasan = (min) => { ahora += min * 60 * 1000; };
  const usarEmpresa = (empresa) => fs.writeFileSync(file, JSON.stringify({ empresa }));

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tablet-pantalla-"));
    file = path.join(dir, "config.json");
    process.env.TABLET_CONFIG_FILE = file;
    process.env.TABLET_PANTALLA_FILE = path.join(dir, "pantalla.json");
    lista = [{ id: 1, nombre: "ADALMO", version: 100 }, { id: 3, nombre: "DRA BALEAR", version: null }];
    caida = false;
    pasan(60);
    jest.spyOn(Date, "now").mockImplementation(() => ahora);
    global.fetch = jest.fn(async (url) => {
      if (caida) throw new Error("fetch failed");
      if (url.endsWith("/api/empresas-tablet")) return { ok: true, json: async () => lista };
      return { ok: true, headers: new Headers({ "content-type": "image/png" }), arrayBuffer: async () => PNG };
    });
  });
  afterEach(() => {
    delete process.env.TABLET_CONFIG_FILE;
    delete process.env.TABLET_PANTALLA_FILE;
  });

  test("descarga la de su empresa, solo si cambia, y la sigue enseñando sin red", async () => {
    usarEmpresa("adalmo");
    expect(await version()).toBe("1-100");
    expect((await request("GET", "/api/pantalla-inicio/imagen")).body).toBe("imagen");
    pasan(6);
    await version();
    expect(descargas()).toHaveLength(1);

    pasan(6);
    caida = true;
    expect(await version()).toBe("1-100");

    caida = false;
    lista[0].version = 200;
    pasan(6);
    await version(); // responde con la copia y la actualiza por detrás
    await new Promise((r) => setTimeout(r, 20));
    expect(await version()).toBe("1-200");
  });

  test("reconoce el nombre abreviado; sin imagen, la de la app", async () => {
    usarEmpresa("dra");
    expect(await version()).toBe(null);
    expect((await request("GET", "/api/pantalla-inicio/imagen")).status).toBe(404);
    lista[1].version = 5;
    usarEmpresa("DRA BALEAR");
    expect(await version()).toBe("3-5");
  });

  test("al cambiar de empresa no enseña la de la anterior", async () => {
    usarEmpresa("ADALMO");
    expect(await version()).toBe("1-100");
    caida = true;
    usarEmpresa("FERRIMET");
    expect(await version()).toBe(null);
  });
});

// ─── POST /api/validate ───

describe("POST /api/validate", () => {
  const userData = { id_user: 1, nombre: "Juan", chofer: "no", in_time: "08:00:00", advance_id: 5 };

  test("devuelve los datos del usuario y marca el anticipo como notificado", async () => {
    pool.query.mockResolvedValueOnce([[userData]]).mockResolvedValueOnce([{ affectedRows: 1 }]);

    const res = await request("POST", "/api/validate", { cardNumber: "ABC12345" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ valid: true, data: userData });
    expect(paramsOfCall(pool.query, 0)).toEqual(["ABC12345"]);
    expect(sqlOfCall(pool.query, 1)).toMatch(/UPDATE registros_anticipos SET user_notified = 1/);
    expect(paramsOfCall(pool.query, 1)).toEqual([5]);
  });

  test("404 si la tarjeta no tiene registro hoy", async () => {
    pool.query.mockResolvedValueOnce([[]]);

    const res = await request("POST", "/api/validate", { cardNumber: "INVALID" });

    expect(res.status).toBe(404);
    expect(res.body.valid).toBe(false);
    expect(pool.query).toHaveBeenCalledTimes(1);
  });

  test("400 sin cardNumber y sin tocar la BD", async () => {
    const res = await request("POST", "/api/validate", {});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Falta cardNumber");
    expect(pool.query).not.toHaveBeenCalled();
  });

  test("500 si la BD falla", async () => {
    pool.query.mockRejectedValueOnce(new Error("Connection lost"));

    const res = await request("POST", "/api/validate", { cardNumber: "ABC12345" });

    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Error en la base de datos");
  });
});

// ─── PUT /api/update-fichaje ───

describe("PUT /api/update-fichaje", () => {
  const baseFichaje = {
    nfc_id: "NFC1",
    nombre: "Juan",
    in_time: "08:00:00",
    out_time: "00:00:00",
    pause_time: "00:00:00",
    restart_time: "00:00:00",
    pause: "00:00:00",
    restart: "00:00:00",
    pauseState: "available",
    action: "in",
    delegacion: "TEST",
  };

  const registroLaboral = {
    id: 7,
    id_user: 1,
    usuario: "Juan",
    tipo_fichaje: "Laboral",
    tipo_inicial: "L",
    fecha: "14/10/2026",
  };

  // Secuencia de una acción sin pausa: UPDATE del fichaje + SELECT del registro para el aviso
  const mockFichajeSimple = (registro = registroLaboral) =>
    conn.query.mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([registro ? [registro] : []]);

  const put = async (body) => {
    const res = await request("PUT", "/api/update-fichaje", { ...baseFichaje, ...body });
    await waitForRelease();
    return res;
  };

  describe("transacción", () => {
    test("actualiza, hace commit y libera la conexión", async () => {
      mockFichajeSimple();

      const res = await put();

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true });
      expect(conn.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conn.commit).toHaveBeenCalledTimes(1);
      expect(conn.rollback).not.toHaveBeenCalled();
      expect(conn.release).toHaveBeenCalledTimes(1);
    });

    test("pasa los parámetros del UPDATE en el orden de los CASE", async () => {
      mockFichajeSimple();

      await put({ out_time: "17:00:00", action: "out" });

      expect(sqlOfCall(conn.query, 0)).toMatch(/UPDATE registros_new/);
      expect(paramsOfCall(conn.query, 0)).toEqual([
        "08:00:00", "08:00:00",
        "17:00:00", "17:00:00",
        "00:00:00", "00:00:00",
        "00:00:00", "00:00:00",
        "TEST", "TEST",
        "NFC1",
      ]);
    });

    test("rollback, 500 y release si el UPDATE falla", async () => {
      conn.query.mockRejectedValueOnce(new Error("DB error"));

      const res = await put();

      expect(res.status).toBe(500);
      expect(res.body.details).toBe("DB error");
      expect(conn.commit).not.toHaveBeenCalled();
      expect(conn.rollback).toHaveBeenCalledTimes(1);
      expect(conn.release).toHaveBeenCalledTimes(1);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test("500 sin romper si no se puede obtener conexión del pool", async () => {
      pool.getConnection.mockRejectedValueOnce(new Error("pool agotado"));

      const res = await request("PUT", "/api/update-fichaje", baseFichaje);

      expect(res.status).toBe(500);
      expect(conn.release).not.toHaveBeenCalled();
    });
  });

  describe("fecha objetivo", () => {
    test("por defecto usa CURDATE()", async () => {
      mockFichajeSimple();

      await put();

      expect(sqlOfCall(conn.query, 0)).toMatch(/fecha = CURDATE\(\)/);
    });

    test("salida antes de las 08:00 se imputa al día anterior (turno nocturno)", async () => {
      mockFichajeSimple();

      await put({ action: "out", out_time: "02:30:00" });

      expect(sqlOfCall(conn.query, 0)).toMatch(/fecha = DATE_SUB\(CURDATE\(\), INTERVAL 1 DAY\)/);
      // El aviso de día no laboral debe mirar el mismo registro
      expect(sqlOfCall(conn.query, 1)).toMatch(/rn\.fecha = DATE_SUB\(CURDATE\(\), INTERVAL 1 DAY\)/);
    });

    test("respeta un fechaTarget con formato YYYY-MM-DD", async () => {
      mockFichajeSimple();

      await put({ fechaTarget: "2026-10-10" });

      expect(sqlOfCall(conn.query, 0)).toMatch(/fecha = '2026-10-10'/);
    });

    test("ignora un fechaTarget malformado (no se inyecta en el SQL)", async () => {
      mockFichajeSimple();

      await put({ fechaTarget: "2026-10-10'; DROP TABLE users; --" });

      expect(sqlOfCall(conn.query, 0)).toMatch(/fecha = CURDATE\(\)/);
      expect(sqlOfCall(conn.query, 0)).not.toMatch(/DROP/);
    });
  });

  describe("pausas", () => {
    test("pauseState=available inserta una pausa nueva", async () => {
      conn.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ insertId: 1 }])
        .mockResolvedValueOnce([[registroLaboral]]);

      const res = await put({ action: "pause_restart", pauseState: "available", pause: "10:00:00" });

      expect(res.status).toBe(200);
      expect(sqlOfCall(conn.query, 1)).toMatch(/INSERT INTO pausas/);
      expect(paramsOfCall(conn.query, 1)).toEqual(["Juan", "10:00:00"]);
    });

    test("pauseState=processing cierra la última pausa", async () => {
      conn.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ id: 42 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[registroLaboral]]);

      const res = await put({ action: "pause_restart", pauseState: "processing", restart: "10:15:00" });

      expect(res.status).toBe(200);
      expect(sqlOfCall(conn.query, 2)).toMatch(/UPDATE pausas SET restart = \?/);
      expect(paramsOfCall(conn.query, 2)).toEqual(["10:15:00", 42]);
    });

    test("pauseState=processing sin pausa abierta no actualiza nada", async () => {
      conn.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[registroLaboral]]);

      await put({ action: "pause_restart", pauseState: "processing", restart: "10:15:00" });

      const sqls = conn.query.mock.calls.map(([sql]) => sql);
      expect(sqls.some((sql) => /UPDATE pausas/.test(sql))).toBe(false);
    });

    test("otras acciones no tocan la tabla pausas", async () => {
      mockFichajeSimple();

      await put({ action: "in", pauseState: "available" });

      const sqls = conn.query.mock.calls.map(([sql]) => sql);
      expect(sqls.some((sql) => /pausas/.test(sql))).toBe(false);
    });
  });

  describe("aviso de fichaje en día no laboral", () => {
    test("notifica a FlexA si el día es de otro tipo (p.ej. Festivo)", async () => {
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: "Festivo" });

      await put();

      expect(global.fetch).toHaveBeenCalledTimes(1);
      const [url, options] = global.fetch.mock.calls[0];
      expect(url).toBe("http://flexa.test/api/notifications/emit");
      expect(options.headers["x-api-key"]).toBe("test-key");
      expect(fetchBody()).toMatchObject({
        event_type: "fichaje.aviso_no_laboral",
        priority: "normal",
        dedupeKey: "fichaje-no-laboral-7",
        payload: { user_id: 1, idRegistro: 7, tipo_fichaje: "Festivo", accion: "in", delegacion: "TEST" },
      });
    });

    test.each(["Laboral", "No Laboral"])("no notifica si tipo_fichaje es '%s'", async (tipo) => {
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: tipo });

      await put();

      expect(global.fetch).not.toHaveBeenCalled();
    });

    test("no notifica si tipo_inicial es 'I' aunque el día no sea laboral", async () => {
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: "Festivo", tipo_inicial: "I" });

      await put();

      expect(sqlOfCall(conn.query, 1)).toMatch(/rn\.tipo_inicial/);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test("notifica si tipo_inicial no viene informado y el día no es laboral", async () => {
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: "Vacaciones", tipo_inicial: null });

      await put();

      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    test("no notifica si tipo_fichaje está vacío", async () => {
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: null });

      await put();

      expect(global.fetch).not.toHaveBeenCalled();
    });

    test("no notifica si no hay registro", async () => {
      mockFichajeSimple(null);

      await put();

      expect(global.fetch).not.toHaveBeenCalled();
    });

    test("un fallo al comprobar el aviso no afecta al fichaje ya guardado", async () => {
      conn.query.mockResolvedValueOnce([{ affectedRows: 1 }]).mockRejectedValueOnce(new Error("timeout"));

      const res = await put();

      expect(res.status).toBe(200);
      expect(conn.commit).toHaveBeenCalledTimes(1);
      expect(conn.rollback).not.toHaveBeenCalled();
      expect(conn.release).toHaveBeenCalledTimes(1);
    });

    test("un fallo de FlexA no afecta a la respuesta de la tablet", async () => {
      global.fetch.mockRejectedValueOnce(new Error("ECONNREFUSED"));
      mockFichajeSimple({ ...registroLaboral, tipo_fichaje: "Festivo" });

      const res = await put();

      expect(res.status).toBe(200);
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });
  });
});

// ─── POST /procesarRegistrosVehiculos ───

describe("POST /procesarRegistrosVehiculos", () => {
  const base = {
    usuario: "Juan",
    inicio_viaje: "00:00:00",
    fin_viaje: "00:00:00",
    selectedVehicle: "1234ABC",
    kmsSubmit: 50000,
    kmsProximaRevisionManual: "",
  };

  test("404 y rollback si el usuario no tiene registro hoy", async () => {
    conn.query.mockResolvedValueOnce([[]]);

    const res = await request("POST", "/procesarRegistrosVehiculos", base);

    expect(res.status).toBe(404);
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  test("sin viaje en curso inicia uno nuevo (revisión vacía → null)", async () => {
    conn.query
      .mockResolvedValueOnce([[{ id: 10 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ insertId: 1 }]);

    const res = await request("POST", "/procesarRegistrosVehiculos", base);

    expect(res.status).toBe(200);
    expect(paramsOfCall(conn.query, 1)).toEqual([50000, null, null, "1234ABC"]);
    expect(sqlOfCall(conn.query, 2)).toMatch(/INSERT INTO registros_vehiculos/);
    expect(paramsOfCall(conn.query, 2)).toEqual(["1234ABC", 50000, null, 10]);
    expect(conn.commit).toHaveBeenCalledTimes(1);
  });

  test("con viaje en curso lo finaliza", async () => {
    conn.query
      .mockResolvedValueOnce([[{ id: 10 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);

    const res = await request("POST", "/procesarRegistrosVehiculos", {
      ...base,
      inicio_viaje: "08:00:00",
      kmsSubmit: 50120,
      kmsProximaRevisionManual: 60000,
    });

    expect(res.status).toBe(200);
    expect(sqlOfCall(conn.query, 2)).toMatch(/UPDATE registros_vehiculos/);
    expect(paramsOfCall(conn.query, 2)).toEqual(["1234ABC", 50120, 60000, 10]);
  });

  test("500, rollback y release si falla la BD", async () => {
    conn.query.mockResolvedValueOnce([[{ id: 10 }]]).mockRejectedValueOnce(new Error("DB error"));

    const res = await request("POST", "/procesarRegistrosVehiculos", base);

    expect(res.status).toBe(500);
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.release).toHaveBeenCalledTimes(1);
  });
});

// ─── POST /vehiculos ───

describe("POST /vehiculos", () => {
  test("devuelve la lista de vehículos", async () => {
    const vehicles = [{ matricula: "1234ABC", kms: 50000 }, { matricula: "5678DEF", kms: 30000 }];
    pool.query.mockResolvedValueOnce([vehicles]);

    const res = await request("POST", "/vehiculos");

    expect(res.status).toBe(200);
    expect(res.body).toEqual(vehicles);
  });

  test("500 si hay error de BD", async () => {
    pool.query.mockRejectedValueOnce(new Error("DB error"));

    const res = await request("POST", "/vehiculos");

    expect(res.status).toBe(500);
    expect(res.body.error).toBe("Error interno");
  });
});

// ─── POST /procesarAnticipos ───

describe("POST /procesarAnticipos", () => {
  const anticipo = { id_user: 1, nombre: "Juan", amount: 200, delegacion: "TEST" };

  test("guarda el anticipo y notifica a FlexA con prioridad alta", async () => {
    pool.query.mockResolvedValueOnce([{ insertId: 99 }]);

    const res = await request("POST", "/procesarAnticipos", anticipo);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(paramsOfCall(pool.query, 0)).toEqual([1, 200]);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(fetchBody()).toMatchObject({
      event_type: "anticipo.aviso_peticion",
      priority: "high",
      dedupeKey: "anticipo-99",
      payload: { user_id: 1, idRegistro: 99, amount: 200, delegacion: "TEST" },
    });
  });

  test("500 y sin notificación si falla el INSERT", async () => {
    pool.query.mockRejectedValueOnce(new Error("DB error"));

    const res = await request("POST", "/procesarAnticipos", anticipo);

    expect(res.status).toBe(500);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
