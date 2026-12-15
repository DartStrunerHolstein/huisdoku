'use strict';
// Huisdoku: levert de website en bewaart accounts en voortgang. Geen losse pakketten nodig.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { db, maakHash, klopt, maakCode, schoonCode, sleutelVan, backup } = require('./db');
const PUB = path.join(__dirname, 'public'), VOOR = '/huisdoku', LANG = 180 * 864e5, MAXSTAND = 200e3;
const q = {
  zoek: db.prepare('SELECT * FROM speler WHERE sleutel=?'), maak: db.prepare('INSERT INTO speler(naam,sleutel,ww,herstel,gemaakt,gezien) VALUES(?,?,?,?,?,?)'),
  ses: db.prepare('SELECT s.hash,s.tot,p.id,p.naam,p.ww,p.gezien FROM sessie s JOIN speler p ON p.id=s.speler WHERE s.hash=? AND s.tot>?'), sesIn: db.prepare('INSERT INTO sessie VALUES(?,?,?)'),
  sesUit: db.prepare('DELETE FROM sessie WHERE hash=?'), sesAlles: db.prepare('DELETE FROM sessie WHERE speler=?'), sesOud: db.prepare('DELETE FROM sessie WHERE tot<?'),
  gezien: db.prepare('UPDATE speler SET gezien=? WHERE id=?'), nieuwWw: db.prepare('UPDATE speler SET ww=?,herstel=? WHERE id=?'), weg: db.prepare('DELETE FROM speler WHERE id=?'),
  stand: db.prepare('SELECT rev,data FROM stand WHERE speler=?'), standIn: db.prepare('INSERT INTO stand VALUES(?,1,?) ON CONFLICT DO NOTHING'), standBij: db.prepare('UPDATE stand SET rev=rev+1,data=? WHERE speler=? AND rev=?')
};
// ---------- rem op raden en misbruik ----------
const teller = new Map();
const tel = (k, max, ms, erbij = true) => { const nu = Date.now(), l = (teller.get(k) || []).filter(t => nu - t < ms); if (erbij) l.push(nu); teller.set(k, l); return l.length > max };
setInterval(() => { const nu = Date.now(); for (const [k, l] of teller) if (!l.length || nu - l.at(-1) > 36e5) teller.delete(k); q.sesOud.run(nu) }, 6e5).unref();
const ipVan = r => r.headers['x-real-ip'] || String(r.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || r.socket.remoteAddress || '?';
// ---------- hulpjes ----------
class Fout extends Error { constructor(code, t) { super(t); this.code = code } }
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const lees = (r, max) => new Promise((ok, nee) => { let n = 0; const d = []; r.on('data', c => { n += c.length; if (n > max) { nee(new Fout(413, 'Dat is te groot.')); r.resume(); r.removeAllListeners('data') } else d.push(c) }); r.on('end', () => { try { const j = JSON.parse(Buffer.concat(d).toString('utf8')); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; ok(j) } catch { nee(new Fout(400, 'Dat begreep de server niet.')) } }); r.on('error', nee) });
const koek = (r, w, waarde, sec) => { const lokaal = /^(localhost|127\.)/.test(r.headers.host || ''); w.setHeader('Set-Cookie', `huisdoku=${waarde}; Path=${r.voor || '/'}; Max-Age=${sec}; HttpOnly; SameSite=Lax${lokaal ? '' : '; Secure'}`) };
const token = r => (/(?:^|;\s*)huisdoku=([a-f0-9]{64})/.exec(r.headers.cookie || '') || [])[1];
const wie = r => { const t = token(r); const s = t && q.ses.get(sha(t), Date.now()); if (!s) throw new Fout(401, 'Je bent niet ingelogd.'); if (Date.now() - s.gezien > 36e5) q.gezien.run(Date.now(), s.id); return s };
const logIn = (r, w, id) => { const t = crypto.randomBytes(32).toString('hex'); q.sesIn.run(sha(t), id, Date.now() + LANG); koek(r, w, t, LANG / 1e3) };
const naamOk = n => { n = String(n ?? '').normalize('NFKC').trim().replace(/\s+/g, ' '); if (!/^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,18}[\p{L}\p{N}]$/u.test(n)) throw new Fout(400, 'Kies een spelersnaam van 3 tot 20 letters of cijfers.'); return n };
const wwOk = (w, n) => { w = String(w ?? ''); if (w.length < 8) throw new Fout(400, 'Kies een wachtwoord van minstens 8 tekens.'); if (w.length > 200) throw new Fout(400, 'Dat wachtwoord is te lang.'); if (w.toLowerCase().includes(sleutelVan(n)) || /^(.)\1+$|^(12345678|123456789|1234567890|wachtwoord|password|welkom01|welkom123|qwertyui|huisdoku1)/i.test(w)) throw new Fout(400, 'Dat wachtwoord is te makkelijk te raden.'); return w };
let nepHash; maakHash('nep').then(h => nepHash = h);
// ---------- de API ----------
const API = {
  'GET gezond': () => ({ ok: true }),
  'GET ik': r => ({ naam: wie(r).naam }),
  'POST account': async (r, w) => {
    const b = await lees(r, 4e3), naam = naamOk(b.naam), ww = wwOk(b.wachtwoord, naam);
    if (q.zoek.get(sleutelVan(naam))) throw new Fout(409, 'Die naam is al bezet. Kies een andere.');
    if (tel('nieuw' + ipVan(r), 40, 36e5)) throw new Fout(429, 'Er zijn net veel accounts gemaakt. Probeer het over een uur weer.');
    const code = maakCode(), [h, c] = await Promise.all([maakHash(ww), maakHash(schoonCode(code))]), nu = Date.now(); let id;
    try { id = q.maak.run(naam, sleutelVan(naam), h, c, nu, nu).lastInsertRowid } catch { throw new Fout(409, 'Die naam is al bezet. Kies een andere.') }
    logIn(r, w, id); return { naam, herstel: code };
  },
  'POST in': async (r, w) => {
    const b = await lees(r, 4e3), k = sleutelVan(String(b.naam ?? '')), ip = ipVan(r);
    if (tel('in' + k + '|' + ip, 8, 9e5, false) || tel('naam' + k, 40, 9e5, false) || tel('ip' + ip, 100, 9e5, false)) throw new Fout(429, 'Te vaak geprobeerd. Wacht een kwartier en probeer het opnieuw.');
    const p = q.zoek.get(k), goed = await klopt(String(b.wachtwoord ?? '').slice(0, 200), p ? p.ww : nepHash);
    if (!p || !goed) { tel('in' + k + '|' + ip, 8, 9e5); tel('naam' + k, 40, 9e5); tel('ip' + ip, 100, 9e5); throw new Fout(401, 'Deze naam en dit wachtwoord horen niet bij elkaar.') }
    logIn(r, w, p.id); q.gezien.run(Date.now(), p.id); return { naam: p.naam };
  },
  'POST uit': (r, w) => { const t = token(r); if (t) q.sesUit.run(sha(t)); koek(r, w, '', 0); return { ok: true } },
  'POST herstel': async (r, w) => {
    const b = await lees(r, 4e3), k = sleutelVan(String(b.naam ?? '')), ip = ipVan(r);
    if (tel('her' + k, 8, 36e5) || tel('herip' + ip, 30, 36e5)) throw new Fout(429, 'Te vaak geprobeerd. Wacht een uur en probeer het opnieuw.');
    const p = q.zoek.get(k), goed = await klopt(schoonCode(b.code ?? '').slice(0, 40), p ? p.herstel : nepHash);
    if (!p || !goed) throw new Fout(401, 'Deze naam en herstelcode horen niet bij elkaar.');
    const ww = wwOk(b.wachtwoord, p.naam), code = maakCode(), [h, c] = await Promise.all([maakHash(ww), maakHash(schoonCode(code))]);
    q.nieuwWw.run(h, c, p.id); q.sesAlles.run(p.id); logIn(r, w, p.id); return { naam: p.naam, herstel: code };
  },
  'POST weg': async (r, w) => { const s = wie(r), b = await lees(r, 4e3); if (tel('weg' + s.id, 8, 9e5)) throw new Fout(429, 'Te vaak geprobeerd. Wacht een kwartier.'); if (!await klopt(String(b.wachtwoord ?? '').slice(0, 200), s.ww)) throw new Fout(403, 'Dat wachtwoord klopt niet.'); q.weg.run(s.id); koek(r, w, '', 0); return { ok: true } },
  'GET stand': r => { const s = q.stand.get(wie(r).id); return s ? { rev: s.rev, data: JSON.parse(s.data) } : { rev: 0, data: null } },
  'PUT stand': async (r, w) => {
    const s = wie(r); if (tel('stand' + s.id, 120, 6e4)) throw new Fout(429, 'Even rustig aan.');
    const b = await lees(r, MAXSTAND), rev = Number(b.rev) | 0; if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) throw new Fout(400, 'Dat begreep de server niet.');
    const t = JSON.stringify(b.data), n = rev === 0 ? q.standIn.run(s.id, t) : q.standBij.run(t, s.id, rev);
    if (n.changes) return { rev: rev + 1 };
    const nu = q.stand.get(s.id); w.statusCode = 409; return nu ? { rev: nu.rev, data: JSON.parse(nu.data) } : { rev: 0, data: {} };
  }
};
// ---------- bestanden ----------
const SOORT = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/manifest+json; charset=utf-8', png: 'image/png', woff: 'font/woff', txt: 'text/plain; charset=utf-8' }, kast = new Map();
const bestand = p => {
  if (!/^\/(letters\/)?[\w-]+\.[a-z]+$/.test(p)) return null; const f = path.join(PUB, p); let st; try { st = fs.statSync(f) } catch { return null }
  let k = kast.get(p); if (k && k.m === st.mtimeMs) return k;
  const d = fs.readFileSync(f), ext = p.split('.').at(-1); if (!SOORT[ext]) return null;
  k = { m: st.mtimeMs, d, soort: SOORT[ext], tag: '"' + sha(d).slice(0, 20) + '"', gz: /html|js|json|txt/.test(ext) ? zlib.gzipSync(d, { level: 9 }) : null, vast: ext === 'woff' };
  if (ext === 'html') { const h = [...d.toString().matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`).join(' '); k.csp = `default-src 'none'; script-src 'self' ${h}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` }
  kast.set(p, k); return k;
};
const server = http.createServer(async (r, w) => {
  w.setHeader('X-Content-Type-Options', 'nosniff'); w.setHeader('Referrer-Policy', 'same-origin'); w.setHeader('Strict-Transport-Security', 'max-age=15552000'); w.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  let p; try { p = decodeURIComponent(r.url.split('?')[0]) } catch { w.statusCode = 400; return w.end() }
  if (/^www\./.test(r.headers.host || '') && r.method === 'GET') { w.writeHead(301, { Location: 'https://' + r.headers.host.slice(4) + r.url }); return w.end() }
  // het testadres .../huisdoku/ en huisdoku.nl werken allebei
  if (p === VOOR) { w.writeHead(301, { Location: VOOR + '/' }); return w.end() }
  if (p.startsWith(VOOR + '/')) { r.voor = VOOR; p = p.slice(VOOR.length) }
  if (p.startsWith('/api/')) {
    w.setHeader('Content-Type', 'application/json; charset=utf-8'); w.setHeader('Cache-Control', 'no-store');
    try {
      const f = API[r.method + ' ' + p.slice(5)]; if (!f) throw new Fout(404, 'Dat bestaat niet.');
      if (r.method !== 'GET') { const o = r.headers.origin; if (o && o.replace(/^https?:\/\//, '') !== r.headers.host || /cross-site|same-site/.test(r.headers['sec-fetch-site'] || '') || !/^application\/json/.test(r.headers['content-type'] || '')) throw new Fout(403, 'Dat mag niet vanaf een andere website.') }
      const a = await f(r, w); w.end(JSON.stringify(a));
    } catch (e) { if (!(e instanceof Fout)) console.error(new Date().toISOString(), p, e); if (!w.headersSent) w.statusCode = e.code > 99 && e instanceof Fout ? e.code : 500; w.end(JSON.stringify({ fout: e instanceof Fout ? e.message : 'Er ging iets mis op de server. Probeer het zo nog eens.' })) }
    return;
  }
  if (r.method !== 'GET' && r.method !== 'HEAD') { w.statusCode = 405; return w.end() }
  const k = bestand(p === '/' ? '/index.html' : p); if (!k) { w.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return w.end('Deze pagina bestaat niet.') }
  w.setHeader('Content-Type', k.soort); w.setHeader('ETag', k.tag); w.setHeader('Cache-Control', k.vast ? 'public, max-age=31536000' : 'no-cache'); if (k.csp) w.setHeader('Content-Security-Policy', k.csp);
  if ((r.headers['if-none-match'] || '').includes(k.tag.slice(1, -1))) { w.statusCode = 304; return w.end() }
  let d = k.d; if (k.gz) { w.setHeader('Vary', 'Accept-Encoding'); if (/gzip/.test(r.headers['accept-encoding'] || '')) { d = k.gz; w.setHeader('Content-Encoding', 'gzip') } }
  w.setHeader('Content-Length', d.length); w.end(r.method === 'HEAD' ? undefined : d);
});
const zeker = () => { try { backup() } catch (e) { console.error('backup mislukt', e) } }; zeker(); setInterval(zeker, 36e5).unref();
const stop = () => { server.close(() => { db.close(); process.exit(0) }); setTimeout(() => process.exit(0), 3e3).unref() }; process.on('SIGTERM', stop); process.on('SIGINT', stop);
server.listen(Number(process.env.PORT) || 8100, process.env.IP || undefined, () => console.log('Huisdoku draait'));
