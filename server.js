'use strict';
// Huisdoku: levert de website en bewaart accounts en voortgang. Geen losse pakketten nodig.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { db, maakHash, klopt, maakCode, schoonCode, sleutelVan, backup } = require('./db');
const PUB = path.join(__dirname, 'public'), VOOR = '/huisdoku', LANG = 180 * 864e5, MAXSTAND = 200e3;
const q = {
  zoek: db.prepare('SELECT * FROM speler WHERE sleutel=?'), maak: db.prepare('INSERT INTO speler(naam,sleutel,ww,herstel,gemaakt,gezien) VALUES(?,?,?,?,?,?)'),
  ses: db.prepare('SELECT s.hash,s.tot,p.id,p.naam,p.ww,p.gezien,p.zichtbaar,p.beheer FROM sessie s JOIN speler p ON p.id=s.speler WHERE s.hash=? AND s.tot>?'), sesIn: db.prepare('INSERT INTO sessie VALUES(?,?,?)'),
  sesUit: db.prepare('DELETE FROM sessie WHERE hash=?'), sesAlles: db.prepare('DELETE FROM sessie WHERE speler=?'), sesOud: db.prepare('DELETE FROM sessie WHERE tot<?'),
  gezien: db.prepare('UPDATE speler SET gezien=? WHERE id=?'), nieuwWw: db.prepare('UPDATE speler SET ww=?,herstel=? WHERE id=?'), weg: db.prepare('DELETE FROM speler WHERE id=?'),
  stand: db.prepare('SELECT rev,data FROM stand WHERE speler=?'), standIn: db.prepare('INSERT INTO stand VALUES(?,1,?) ON CONFLICT DO NOTHING'), standBij: db.prepare('UPDATE stand SET rev=rev+1,data=? WHERE speler=? AND rev=?'),
  zicht: db.prepare('UPDATE speler SET zichtbaar=? WHERE id=?'), baas: db.prepare('SELECT id FROM speler WHERE beheer=1'),
  fbIn: db.prepare('INSERT INTO feedback(speler,soort,tekst,zaak,toestel,tijd) VALUES(?,?,?,?,?,?)'), fbLijst: db.prepare('SELECT f.id,f.soort,f.tekst,f.zaak,f.toestel,f.tijd,f.status,p.naam FROM feedback f LEFT JOIN speler p ON p.id=f.speler ORDER BY f.tijd DESC,f.id DESC LIMIT 500'), fbStatus: db.prepare('UPDATE feedback SET status=? WHERE id=?'),
  // alleen de stukjes van de stand die de ranglijst nodig heeft, niet de hele bewaarde zetten
  alles: db.prepare(`SELECT p.id,p.naam,p.gemaakt,p.gezien,p.zichtbaar,p.beheer,${['op', 'uit', 'prijs', 'dagen'].map(k => `CASE WHEN json_valid(s.data) THEN json_extract(s.data,'$.${k}') END ${k}`).join(',')} FROM speler p LEFT JOIN stand s ON s.speler=p.id`)
};
// ---------- rem op raden en misbruik ----------
const teller = new Map();
const tel = (k, max, ms, erbij = true) => { const nu = Date.now(), l = (teller.get(k) || []).filter(t => nu - t < ms); if (erbij) l.push(nu); teller.set(k, l); return l.length > max };
setInterval(() => { const nu = Date.now(); for (const [k, l] of teller) if (!l.length || nu - l.at(-1) > 36e5) teller.delete(k); q.sesOud.run(nu) }, 6e5).unref();
// het laatste adres in X-Forwarded-For zet de proxy van de hosting er zelf bij; een bezoeker kan alleen eerdere adressen verzinnen
const ipVan = r => String(r.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || r.socket.remoteAddress || '?';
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
// ---------- ranglijst en beheer ----------
// De zaken staan in het spel zelf (ZAAK in index.html). Die lezen we hier, zodat er maar één lijst is.
const SPEL = path.join(PUB, 'index.html'), PUNT = { 5: 10, 6: 15, 7: 20 }; let zk = { m: -1, lijst: [], prijs: [] }, rang = null;
const tekst = t => t.replace(/\\(.)/g, '$1');
const zaken = () => {
  let m; try { m = fs.statSync(SPEL).mtimeMs } catch { return zk } if (m === zk.m) return zk;
  const t = fs.readFileSync(SPEL, 'utf8'), blok = (/const ZAAK=\[([\s\S]*?)\}\];/.exec(t) || [, t])[1], pb = (/const PRIJS=\[([\s\S]*?)\]\];/.exec(t) || [])[1] || '';
  const lijst = [...blok.matchAll(/\{id:'([\w-]+)',lv:([5-7])\b([^\n]*)/g)].map(x => ({ id: x[1], lv: +x[2], titel: tekst((/,t:'((?:[^'\\]|\\.)*)'/.exec(x[3]) || [, x[1]])[1]) }));
  const prijs = [...pb.matchAll(/\['(\w+)','[\w-]+','((?:[^'\\]|\\.)*)'/g)].map(x => ({ id: x[1], titel: tekst(x[2]) }));
  if (lijst.length) zk = { m, lijst, prijs }; else console.error('Geen zaken gevonden in index.html'); rang = null; return zk;
};
// Alles in de stand komt van de speler zelf: alleen bekende zaken tellen, tijden en aantallen worden begrensd
const obj = v => { if (typeof v === 'string') try { v = JSON.parse(v) } catch { return {} } return v && typeof v === 'object' && !Array.isArray(v) ? v : {} };
const reken = () => {
  const Z = zaken(); if (rang && Date.now() - rang.t < 6e4) return rang;
  const zs = new Map(Z.lijst.map(z => [z.id, { n: 0, t: 0, tn: 0, z: 0, r: 0 }])), ps = new Map(Z.prijs.map(x => [x.id, 0])), rijen = [];
  for (const p of q.alles.all()) {
    const op = obj(p.op), uit = obj(p.uit), pr = obj(p.prijs), dg = obj(p.dagen);
    const r = { id: p.id, naam: p.naam, gemaakt: p.gemaakt, gezien: p.gezien, zichtbaar: !!p.zichtbaar, beheer: !!p.beheer, zaken: 0, punten: 0, tijd: 0, zonderHint: 0, raak: 0, keer: 0, prijzen: 0, dagen: 0 };
    for (const z of Z.lijst) {
      const n = Object.hasOwn(op, z.id) ? Number(op[z.id]) : 0; if (!(n >= 1)) continue;
      const u = Object.hasOwn(uit, z.id) ? obj(uit[z.id]) : {}, t = Number.isInteger(u.t) && u.t >= 1 && u.t <= 86400 ? u.t : 0, zh = u.z === 1 || u.z === true, ra = u.r === 1 || u.r === true, s = zs.get(z.id);
      r.zaken++; r.keer += Math.min(Math.floor(n), 999); r.punten += PUNT[z.lv] + (zh ? 5 : 0) + (ra ? 5 : 0); r.tijd += t; r.zonderHint += zh; r.raak += ra;
      s.n++; if (t) s.t += t, s.tn++; s.z += zh; s.r += ra;
    }
    const pk = Object.keys(pr).filter(k => pr[k] && k.length <= 40); r.prijzen = Math.min(pk.length, 50); for (const k of pk) if (ps.has(k)) ps.set(k, ps.get(k) + 1);
    r.dagen = Math.min(Object.keys(dg).filter(k => /^\d{4}-\d\d-\d\d$/.test(k) && dg[k]).length, 3660);
    rijen.push(r);
  }
  const lijst = rijen.filter(r => r.zichtbaar && r.zaken > 0).sort((a, b) => b.punten - a.punten || b.zaken - a.zaken || (a.tijd || Infinity) - (b.tijd || Infinity) || a.naam.localeCompare(b.naam, 'nl'));
  return rang = { t: Date.now(), rijen, per: new Map(rijen.map(r => [r.id, r])), lijst, plek: new Map(lijst.map((r, i) => [r.id, i + 1])), zs, ps, Z };
};
const kaal = r => ({ naam: r.naam, zaken: r.zaken, punten: r.punten, tijd: r.tijd, zonderHint: r.zonderHint, prijzen: r.prijzen });
const dagFmt = (() => { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }) } catch { return null } })();
const dagVan = ms => dagFmt ? dagFmt.format(ms) : new Date(ms).toISOString().slice(0, 10);
const procent = (a, n) => n ? Math.round(100 * a / n) : null;
// Alleen voor de eigenaar: wie dit niet is, krijgt een 403
const beheerder = r => { const s = wie(r); if (!s.beheer) throw new Fout(403, 'Geen toegang.'); if (tel('beheer' + s.id, 60, 6e4)) throw new Fout(429, 'Even rustig aan.'); return s };
const schoon = (t, max) => String(t ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max).trim();
// ---------- de API ----------
const API = {
  'GET gezond': () => ({ ok: true }),
  'GET ik': r => { const s = wie(r); return s.beheer ? { naam: s.naam, beheer: true } : { naam: s.naam } },
  'POST account': async (r, w) => {
    const b = await lees(r, 4e3), naam = naamOk(b.naam), ww = wwOk(b.wachtwoord, naam);
    if (q.zoek.get(sleutelVan(naam))) throw new Fout(409, 'Die naam is al bezet. Kies een andere.');
    if (tel('nieuw' + ipVan(r), 40, 36e5)) throw new Fout(429, 'Er zijn net veel accounts gemaakt. Probeer het over een uur weer.');
    const code = maakCode(), [h, c] = await Promise.all([maakHash(ww), maakHash(schoonCode(code))]), nu = Date.now(); let id;
    try { id = q.maak.run(naam, sleutelVan(naam), h, c, nu, nu).lastInsertRowid } catch { throw new Fout(409, 'Die naam is al bezet. Kies een andere.') }
    rang = null; logIn(r, w, id); return { naam, herstel: code };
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
  'POST weg': async (r, w) => { const s = wie(r), b = await lees(r, 4e3); if (tel('weg' + s.id, 8, 9e5)) throw new Fout(429, 'Te vaak geprobeerd. Wacht een kwartier.'); if (!await klopt(String(b.wachtwoord ?? '').slice(0, 200), s.ww)) throw new Fout(403, 'Dat wachtwoord klopt niet.'); q.weg.run(s.id); rang = null; koek(r, w, '', 0); return { ok: true } },
  'GET stand': r => { const s = q.stand.get(wie(r).id); return s ? { rev: s.rev, data: JSON.parse(s.data) } : { rev: 0, data: null } },
  'PUT stand': async (r, w) => {
    const s = wie(r); if (tel('stand' + s.id, 120, 6e4)) throw new Fout(429, 'Even rustig aan.');
    const b = await lees(r, MAXSTAND), rev = Number(b.rev) | 0; if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) throw new Fout(400, 'Dat begreep de server niet.');
    const t = JSON.stringify(b.data), n = rev === 0 ? q.standIn.run(s.id, t) : q.standBij.run(t, s.id, rev);
    if (n.changes) { rang = null; return { rev: rev + 1 } }
    const nu = q.stand.get(s.id); w.statusCode = 409; return nu ? { rev: nu.rev, data: JSON.parse(nu.data) } : { rev: 0, data: {} };
  },
  'GET ranglijst': r => {
    const s = wie(r), R = reken(), m = R.per.get(s.id) || { naam: s.naam, zaken: 0, punten: 0, tijd: 0, zonderHint: 0, prijzen: 0 };
    return { lijst: R.lijst.slice(0, 50).map(x => ({ ...kaal(x), ik: x.id === s.id })), ik: { plek: s.zichtbaar && R.plek.get(s.id) || null, ...kaal(m), zichtbaar: !!s.zichtbaar }, totaal: R.lijst.length };
  },
  'POST zichtbaar': async r => {
    const s = wie(r), b = await lees(r, 1e3); if (tel('zicht' + s.id, 30, 6e4)) throw new Fout(429, 'Even rustig aan.');
    if (typeof b.zichtbaar !== 'boolean') throw new Fout(400, 'Dat begreep de server niet.');
    q.zicht.run(b.zichtbaar ? 1 : 0, s.id); rang = null; return { zichtbaar: b.zichtbaar };
  },
  'POST feedback': async r => {
    const s = wie(r), b = await lees(r, 6e3), soort = String(b.soort ?? ''), tekst = schoon(b.tekst, 1e4);
    if (!['idee', 'bug', 'anders'].includes(soort)) throw new Fout(400, 'Kies eerst: idee, bug of iets anders.');
    if (tekst.length < 3) throw new Fout(400, 'Schrijf iets meer, minstens 3 tekens.');
    if (tekst.length > 1000) throw new Fout(400, 'Je bericht is te lang. Maak het korter dan 1000 tekens.');
    if (tel('fb' + s.id, 10, 36e5) || tel('fbip' + ipVan(r), 30, 36e5)) throw new Fout(429, 'Je hebt net veel berichten gestuurd. Probeer het over een uur weer.');
    const zaak = typeof b.zaak === 'string' && /^[\w-]{1,40}$/.test(b.zaak) ? b.zaak : null, toestel = schoon(b.toestel, 120).replace(/\s+/g, ' ') || null;
    q.fbIn.run(s.id, soort, tekst, zaak, toestel, Date.now()); return { ok: true };
  },
  'POST beheer/feedback': async r => {
    beheerder(r); const b = await lees(r, 1e3), id = Number(b.id);
    if (!Number.isInteger(id) || !['nieuw', 'gelezen', 'opgepakt', 'afgewezen'].includes(b.status)) throw new Fout(400, 'Dat begreep de server niet.');
    if (!q.fbStatus.run(b.status, id).changes) throw new Fout(404, 'Dit bericht bestaat niet meer.'); return { ok: true };
  },
  // Overzicht voor de eigenaar. Nooit wachtwoorden, herstelcodes of sessies.
  'GET beheer': r => {
    beheerder(r);
    const R = reken(), baas = new Set(q.baas.all().map(x => x.id)), nu = Date.now(), vandaag = dagVan(nu), D = 864e5, l = R.rijen, sinds = (k, ms) => l.filter(x => nu - x[k] < ms).length;
    const dagen = Array.from({ length: 30 }, (_, i) => new Date(Date.parse(vandaag) - (29 - i) * D).toISOString().slice(0, 10)), per = new Map(dagen.map(d => [d, 0]));
    for (const x of l) { const d = dagVan(x.gemaakt); if (per.has(d)) per.set(d, per.get(d) + 1) }
    return {
      nu, totaal: {
        accounts: l.length, nieuw: { dag: per.get(vandaag), week: sinds('gemaakt', 7 * D), maand: sinds('gemaakt', 30 * D) }, actief: { dag: sinds('gezien', D), week: sinds('gezien', 7 * D), maand: sinds('gezien', 30 * D) },
        opgelost: l.reduce((a, x) => a + x.zaken, 0), speeltijd: l.reduce((a, x) => a + x.tijd, 0), spelers: l.filter(x => x.zaken > 0).length, ranglijst: R.lijst.length
      },
      perDag: dagen.map(dag => ({ dag, n: per.get(dag) })),
      zaken: R.Z.lijst.map(z => { const t = R.zs.get(z.id); return { id: z.id, lv: z.lv, titel: z.titel, spelers: t.n, gemTijd: t.tn ? Math.round(t.t / t.tn) : null, zonderHint: procent(t.z, t.n), raak: procent(t.r, t.n) } }),
      prijzen: R.Z.prijs.map(x => ({ id: x.id, titel: x.titel, spelers: R.ps.get(x.id) })),
      feedback: q.fbLijst.all(),
      spelers: [...l].sort((a, b) => b.gezien - a.gezien).slice(0, 5000).map(x => ({ naam: x.naam, gemaakt: x.gemaakt, gezien: x.gezien, zaken: x.zaken, punten: x.punten, tijd: x.tijd, prijzen: x.prijzen, dagen: x.dagen, zichtbaar: x.zichtbaar, beheer: baas.has(x.id) }))
    };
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
