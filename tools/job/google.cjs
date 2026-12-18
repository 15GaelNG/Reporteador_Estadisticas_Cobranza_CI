/**
 * Cliente mínimo de Google (Drive v3 y Sheets v4) con fetch, sin dependencias.
 *
 * Tokens (formato authorized_user de google-auth, con refresh_token) en ~/.gcp:
 *   lectura   → token_drive_lectura.json   (drive.readonly): listar y bajar "01. Estadisticas"
 *   escritura → token_drive_escritura.json (drive): SOLO dentro de "Reporteador Estadísticas"
 * Nunca se imprime el contenido de un token.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR_TOKENS = process.env.REPORTEADOR_TOKENS || path.join(os.homedir(), '.gcp');
const ARCHIVOS = { lectura: 'token_drive_lectura.json', escritura: 'token_drive_escritura.json' };
const API = 'https://www.googleapis.com';

function cliente(tipo) {
  const archivo = path.join(DIR_TOKENS, ARCHIVOS[tipo]);
  if (!fs.existsSync(archivo)) throw new Error('Falta el token ' + ARCHIVOS[tipo] + ' en ' + DIR_TOKENS);
  const cred = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  let acceso = null, vence = 0;

  async function token() {
    if (acceso && Date.now() < vence - 60000) return acceso;
    const r = await fetch(cred.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cred.client_id, client_secret: cred.client_secret, refresh_token: cred.refresh_token, grant_type: 'refresh_token' }),
    });
    if (!r.ok) throw new Error('No pude renovar el token ' + tipo + ' (HTTP ' + r.status + ')');
    const j = await r.json();
    acceso = j.access_token;
    vence = Date.now() + (j.expires_in || 3600) * 1000;
    return acceso;
  }

  async function pedir(url, opciones = {}, intento = 0) {
    const r = await fetch(url, Object.assign({}, opciones, { headers: Object.assign({ Authorization: 'Bearer ' + (await token()) }, opciones.headers || {}) }));
    if ((r.status === 429 || r.status >= 500) && intento < 4) {
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** intento));
      return pedir(url, opciones, intento + 1);
    }
    if (!r.ok) throw new Error('Google respondió ' + r.status + ' en ' + url.replace(API, '').split('?')[0] + ': ' + (await r.text()).slice(0, 300));
    return r;
  }

  const L = 'supportsAllDrives=true&includeItemsFromAllDrives=true';

  /** Hijos de una carpeta (todas las páginas). */
  async function hijos(carpetaId, campos = 'id,name,mimeType,md5Checksum,modifiedTime,size,parents') {
    const out = [];
    let pagina = '';
    do {
      const q = encodeURIComponent(`'${carpetaId}' in parents and trashed = false`);
      const r = await (await pedir(`${API}/drive/v3/files?q=${q}&pageSize=1000&fields=nextPageToken,files(${campos})&${L}` + (pagina ? '&pageToken=' + pagina : ''))).json();
      out.push(...r.files);
      pagina = r.nextPageToken || '';
    } while (pagina);
    return out;
  }

  async function info(id, campos = 'id,name,mimeType,md5Checksum,modifiedTime,size,parents,appProperties') {
    return (await pedir(`${API}/drive/v3/files/${id}?fields=${campos}&${L}`)).json();
  }

  async function bajar(id, destino) {
    const r = await pedir(`${API}/drive/v3/files/${id}?alt=media&${L}`);
    const parcial = destino + '.part';
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(parcial, Buffer.from(await r.arrayBuffer()));
    fs.renameSync(parcial, destino);
  }

  /** Exporta un archivo nativo de Google (p. ej. Sheets → xlsx). Solo lectura: funciona con drive.readonly. */
  async function exportar(id, destino, mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    const r = await pedir(`${API}/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(mime)}`);
    const parcial = destino + '.part';
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(parcial, Buffer.from(await r.arrayBuffer()));
    fs.renameSync(parcial, destino);
  }

  /** Igual que exportar, pero si el libro pasa del tope de exportación de Drive (10 MB) usa su liga de exportación. */
  async function exportarLibro(id, destino) {
    try { return await exportar(id, destino); } catch (e) { if (!/ 403 /.test(String(e))) throw e; }
    const liga = (await info(id, 'exportLinks')).exportLinks['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
    const r = await pedir(liga);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino + '.part', Buffer.from(await r.arrayBuffer()));
    fs.renameSync(destino + '.part', destino);
  }

  async function bajarTexto(id) {
    return (await pedir(`${API}/drive/v3/files/${id}?alt=media&${L}`)).text();
  }

  /** Crea (sin id) o reemplaza el contenido (con id) de un archivo. */
  async function subir({ id, nombre, padre, mime, datos, appProperties }) {
    const meta = id ? {} : { name: nombre, parents: [padre], mimeType: mime };
    if (appProperties) meta.appProperties = appProperties;
    const limite = 'limite' + Date.now();
    const cuerpo = Buffer.concat([
      Buffer.from(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${limite}\r\nContent-Type: ${mime}\r\n\r\n`),
      Buffer.isBuffer(datos) ? datos : Buffer.from(datos, 'utf8'),
      Buffer.from(`\r\n--${limite}--`),
    ]);
    const url = id ? `${API}/upload/drive/v3/files/${id}?uploadType=multipart&fields=id,md5Checksum&${L}` : `${API}/upload/drive/v3/files?uploadType=multipart&fields=id,md5Checksum&${L}`;
    return (await pedir(url, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + limite }, body: cuerpo })).json();
  }

  /** Solo metadatos (appProperties), sin tocar el contenido ni su md5. */
  async function propiedades(id, appProperties) {
    return (await pedir(`${API}/drive/v3/files/${id}?fields=id&${L}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties }) })).json();
  }

  async function crearCarpeta(nombre, padre) {
    return (await pedir(`${API}/drive/v3/files?fields=id&${L}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nombre, parents: [padre], mimeType: 'application/vnd.google-apps.folder' }) })).json();
  }

  /** Valores de varias pestañas de un Spreadsheet: { pestaña: [[...], ...] } (pestaña inexistente = []). */
  async function pestañas(libroId, nombres) {
    const rangos = nombres.map((n) => 'ranges=' + encodeURIComponent("'" + n + "'")).join('&');
    try {
      const r = await (await pedir(`https://sheets.googleapis.com/v4/spreadsheets/${libroId}/values:batchGet?${rangos}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`)).json();
      const out = {};
      nombres.forEach((n, i) => { out[n] = (r.valueRanges[i] && r.valueRanges[i].values) || []; });
      return out;
    } catch (e) {
      if (!/Unable to parse range/.test(String(e))) throw e;
      if (nombres.length === 1) return { [nombres[0]]: [] }; // esa pestaña no existe
      const out = {};
      for (const n of nombres) out[n] = (await pestañas(libroId, [n]).catch(() => ({ [n]: [] })))[n] || [];
      return out;
    }
  }

  /**
   * Escribe celdas de un Spreadsheet: datos = [{ range: "PESTAÑA!A1:B2", values: [[...]] }]. Solo con el cliente de
   * escritura y solo para libros del sistema: quien llama debe comprobar antes que el libro cuelga de "Reporteador Estadísticas".
   */
  async function celdas(libroId, datos) {
    if (tipo !== 'escritura') throw new Error('celdas() solo con el cliente de escritura');
    return (await pedir(`https://sheets.googleapis.com/v4/spreadsheets/${libroId}/values:batchUpdate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ valueInputOption: 'RAW', data: datos }) })).json();
  }

  return { hijos, info, bajar, exportar, exportarLibro, bajarTexto, subir, propiedades, crearCarpeta, pestañas, celdas };
}

module.exports = { cliente };
