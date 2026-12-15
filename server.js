'use strict';
// Huisdoku: levert de website en bewaart accounts en voortgang. Geen npm-pakketten nodig.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { db, maakHash, klopt, maakCode, schoonCode, sleutelVan, backup, PAKKET_DIR, geef, ruimOp } = require('./db');
const PUB = path.join(__dirname, 'public'), VOOR = '/huisdoku', LANG = 180 * 864e5, MAXSTAND = 200e3;
const q = {
  zoek: db.prepare('SELECT * FROM speler WHERE sleutel=?'), maak: db.prepare('INSERT INTO speler(naam,sleutel,ww,herstel,gemaakt,gezien) VALUES(?,?,?,?,?,?)'),
  ses: db.prepare('SELECT s.hash,s.tot,p.id,p.naam,p.ww,p.gezien,p.zichtbaar,p.beheer FROM sessie s JOIN speler p ON p.id=s.speler WHERE s.hash=? AND s.tot>?'), sesIn: db.prepare('INSERT INTO sessie VALUES(?,?,?)'),
  sesUit: db.prepare('DELETE FROM sessie WHERE hash=?'), sesAlles: db.prepare('DELETE FROM sessie WHERE speler=?'), sesOud: db.prepare('DELETE FROM sessie WHERE tot<?'),
  gezien: db.prepare('UPDATE speler SET gezien=? WHERE id=?'), nieuwWw: db.prepare('UPDATE speler SET ww=?,herstel=? WHERE id=?'), weg: db.prepare('DELETE FROM speler WHERE id=?'),
  stand: db.prepare('SELECT rev,data FROM stand WHERE speler=?'), standIn: db.prepare('INSERT INTO stand VALUES(?,1,?) ON CONFLICT DO NOTHING'), standBij: db.prepare('UPDATE stand SET rev=rev+1,data=? WHERE speler=? AND rev=?'),
  zicht: db.prepare('UPDATE speler SET zichtbaar=? WHERE id=?'), baas: db.prepare('SELECT id FROM speler WHERE beheer=1'),
  heeft: db.prepare('SELECT gezien FROM bezit WHERE speler=? AND pakket=?'), bezitVan: db.prepare('SELECT pakket,gezien FROM bezit WHERE speler=?'), bezitAlles: db.prepare('SELECT speler,pakket FROM bezit'),
  pkGezien: db.prepare('UPDATE bezit SET gezien=1 WHERE speler=? AND pakket=?'), neem: db.prepare('DELETE FROM bezit WHERE speler=? AND pakket=?'),
  bezitLijst: db.prepare('SELECT p.naam,b.pakket,b.sinds FROM bezit b JOIN speler p ON p.id=b.speler ORDER BY b.sinds DESC LIMIT 5000'),
  aanVan: db.prepare('SELECT pakket FROM aanvraag WHERE speler=?'), aanIn: db.prepare('INSERT INTO aanvraag(speler,pakket,telefoon,tijd) VALUES(?,?,?,?)'), aanEen: db.prepare('SELECT speler,pakket FROM aanvraag WHERE id=?'),
  aanWeg: db.prepare('DELETE FROM aanvraag WHERE id=?'), aanLijst: db.prepare('SELECT a.id,a.pakket,a.telefoon,a.tijd,p.naam FROM aanvraag a JOIN speler p ON p.id=a.speler ORDER BY a.tijd'),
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
const SPEL = path.join(PUB, 'index.html'), PUNT = { 5: 10, 6: 15, 7: 20, 8: 25, 9: 30, 10: 35, 12: 40 }; let zk = { m: -1, lijst: [], prijs: [] }, rang = null;
const tekst = t => t.replace(/\\(.)/g, '$1');
const zaken = () => {
  let m; try { m = fs.statSync(SPEL).mtimeMs } catch { return zk } if (m === zk.m) return zk;
  const t = fs.readFileSync(SPEL, 'utf8'), blok = (/const ZAAK=\[([\s\S]*?)\}\];/.exec(t) || [, t])[1], pb = (/const PRIJS=\[([\s\S]*?)\]\];/.exec(t) || [])[1] || '';
  const lijst = [...blok.matchAll(/\{id:'([\w-]+)',lv:(5|6|7|8|9|10|12)\b([^\n]*)/g)].map(x => ({ id: x[1], lv: +x[2], titel: tekst((/,t:'((?:[^'\\]|\\.)*)'/.exec(x[3]) || [, x[1]])[1]) }));
  const prijs = [...pb.matchAll(/\['(\w+)','[\w-]+','((?:[^'\\]|\\.)*)'/g)].map(x => ({ id: x[1], titel: tekst(x[2]) }));
  const blok2 = re => (re.exec(t) || [])[1] || '', sleutels = (b, re) => new Set([...b.matchAll(re)].map(x => x[1]));
  const vast = { fam: sleutels(blok2(/const FAM=\{([\s\S]*?)\};/), /^ (\w+):\{/gm), kamer: sleutels(blok2(/const ROOM=\{([\s\S]*?)\}\};/), /^ (\w+):\{n:/gm), zit: sleutels(blok2(/^const ZIT=\{(.*)\};$/m), /(\w+):\[/g),
    thuis: sleutels(blok2(/const THUIS=\{([^}]*)\}/), /(\w+):'/g), plaat: sleutels(blok2(/const PLAAT=\{([\s\S]*?)\};/), /^(\w+):'/gm) };
  if (lijst.length) zk = { m, lijst, prijs, vast }; else console.error('Geen zaken gevonden in index.html'); rang = null; return zk;
};
// Alles in de stand komt van de speler zelf: alleen bekende zaken tellen, tijden en aantallen worden begrensd
const obj = v => { if (typeof v === 'string') try { v = JSON.parse(v) } catch { return {} } return v && typeof v === 'object' && !Array.isArray(v) ? v : {} };
const reken = () => {
  const Z = zaken(), P = pakketten(); if (rang && Date.now() - rang.t < 6e4) return rang;
  const alle = [...Z.lijst, ...P.lijst.flatMap(p => p.zaken.map(z => ({ id: z.id, lv: z.lv, titel: z.t, pakket: p.id })))];
  const zs = new Map(alle.map(z => [z.id, { n: 0, t: 0, tn: 0, z: 0, r: 0 }])), ps = new Map(Z.prijs.map(x => [x.id, 0])), rijen = [], eigen = new Map();
  for (const b of q.bezitAlles.all()) { if (!eigen.has(b.speler)) eigen.set(b.speler, []); const p = P.per.get(b.pakket); if (p) eigen.get(b.speler).push(...p.zaken.map(z => ({ id: z.id, lv: z.lv }))) }
  for (const p of q.alles.all()) {
    const op = obj(p.op), uit = obj(p.uit), pr = obj(p.prijs), dg = obj(p.dagen);
    const r = { id: p.id, naam: p.naam, gemaakt: p.gemaakt, gezien: p.gezien, zichtbaar: !!p.zichtbaar, beheer: !!p.beheer, zaken: 0, punten: 0, tijd: 0, zonderHint: 0, raak: 0, keer: 0, prijzen: 0, dagen: 0 };
    for (const z of eigen.has(p.id) ? [...Z.lijst, ...eigen.get(p.id)] : Z.lijst) {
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
  return rang = { t: Date.now(), rijen, per: new Map(rijen.map(r => [r.id, r])), lijst, plek: new Map(lijst.map((r, i) => [r.id, i + 1])), zs, ps, Z, alle };
};
const kaal = r => ({ naam: r.naam, zaken: r.zaken, punten: r.punten, tijd: r.tijd, zonderHint: r.zonderHint, prijzen: r.prijzen });
const dagFmt = (() => { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }) } catch { return null } })();
const dagVan = ms => dagFmt ? dagFmt.format(ms) : new Date(ms).toISOString().slice(0, 10);
const procent = (a, n) => n ? Math.round(100 * a / n) : null;
// Alleen voor de eigenaar: wie dit niet is, krijgt een 403
const beheerder = r => { const s = wie(r); if (!s.beheer) throw new Fout(403, 'Geen toegang.'); if (tel('beheer' + s.id, 60, 6e4)) throw new Fout(429, 'Even rustig aan.'); return s };
const schoon = (t, max) => String(t ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max).trim();
// ---------- pakketten: extra zaken uit een besloten map naast de app ----------
// Elk pakket is <id>.json. Een fout pakket wordt overgeslagen en gemeld, de site blijft draaien.
let pk = { t: 0, sleutel: null, lijst: [], per: new Map() };
const TY = ['bij', 'kamer', 'op', 'naast'], VELD = ['id', 'lv', 'ty', 'x', 'n', 't', 'v', 's', 'b', 'e', 'hond', 'niet', 'sp'], NAAM = /^[a-z]{2,30}$/;
const KLEUR = '#[0-9a-f]{3}(?:[0-9a-f]{3})?', GETAL = ' -?\\d+(?:\\.\\d+)?', PAD = ' [MLHVQCSZ0-9_.-]+';
const PLAATDEEL = new RegExp(`^(c(${GETAL}){3} ${KLEUR}|r(${GETAL}){5} ${KLEUR}|p${PAD} ${KLEUR}|l${PAD} ${KLEUR}${GETAL})$`, 'i');
const zin = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[<>]/.test(v);
const keur = (j, bestand, V, bezet) => {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return 'geen object';
  if (j.id !== bestand) return `id moet "${bestand}" zijn, net als de bestandsnaam`;
  if (![5, 6, 7].includes(j.lv)) return 'lv moet 5, 6 of 7 zijn';
  if (!zin(j.titel, 60) || !zin(j.kort, 200)) return 'titel (hooguit 60 tekens) en kort (hooguit 200) zijn nodig, zonder < of >';
  if (typeof j.prijs !== 'number' || !(j.prijs > 0 && j.prijs <= 100)) return 'prijs moet een getal zijn';
  const pl = j.platen ?? {}; if (typeof pl !== 'object' || Array.isArray(pl)) return 'platen moet een object zijn';
  for (const [k, v] of Object.entries(pl)) { if (!NAAM.test(k) || V.plaat.has(k)) return `plaat "${k}": alleen kleine letters, en geen bestaande plaat overschrijven`; if (typeof v !== 'string' || v.length > 6000 || !v.split('|').every(d => PLAATDEEL.test(d))) return `plaat "${k}" klopt niet`; }
  if (!Array.isArray(j.zaken) || !j.zaken.length || j.zaken.length > 30) return 'zaken moet een lijst van 1 tot 30 zaken zijn';
  const ids = new Set();
  for (const z of j.zaken) {
    if (!z || typeof z !== 'object') return 'een zaak is geen object'; const w = `zaak "${z.id}"`;
    if (typeof z.id !== 'string' || !NAAM.test(z.id)) return `${w}: id alleen kleine letters a-z (2 tot 30)`;
    if (bezet.has(z.id) || ids.has(z.id)) return `${w}: id bestaat al`; ids.add(z.id);
    const raar = Object.keys(z).filter(k => !VELD.includes(k)); if (raar.length) return `${w}: onbekend veld ${raar.join(', ')}`;
    if ('sp' in z && !/^[a-z]{2,20}$/.test(String(z.sp))) return `${w}: ongeldig spoor`;
    if (z.lv !== j.lv) return `${w}: lv moet ${j.lv} zijn, net als het pakket`;
    if (!TY.includes(z.ty)) return `${w}: ty moet bij, kamer, op of naast zijn`;
    if (z.ty === 'kamer' && !V.kamer.has(z.x)) return `${w}: kamer "${z.x}" bestaat niet`;
    if (z.ty === 'op' && !(V.zit.has(z.x) && V.thuis.has(z.x))) return `${w}: "${z.x}" is geen meubel om op te staan`;
    if (z.ty === 'naast' && !V.thuis.has(z.x)) return `${w}: meubel "${z.x}" bestaat niet`;
    if (z.ty === 'bij' && !(z.x === 'bello' || (typeof z.x === 'string' && NAAM.test(z.x) && !V.fam.has(z.x) && !V.thuis.has(z.x) && (V.plaat.has(z.x) || Object.hasOwn(pl, z.x) || ['taart', 'vaas', 'cadeau'].includes(z.x))))) return `${w}: voorwerp "${z.x}" heeft geen tekening`;
    if (z.ty !== 'bij' && !Object.hasOwn(pl, z.id)) return `${w}: plaatje "${z.id}" ontbreekt in platen`;
    if (z.ty === 'bij' && !zin(z.n, 60)) return `${w}: n (naam van het voorwerp) ontbreekt`;
    for (const k of ['t', 'v']) if (!zin(z[k], 100)) return `${w}: ${k} ontbreekt of is te lang`;
    for (const k of ['s', 'b', 'e']) if (!zin(z[k], 600)) return `${w}: ${k} ontbreekt of is te lang`;
    if (z.hond != null && !zin(z.hond, 300)) return `${w}: hond klopt niet`;
    if (z.niet != null && !(Array.isArray(z.niet) && z.niet.every(f => V.fam.has(f)))) return `${w}: niet moet een lijst van familieleden zijn`;
    const mensen = [...V.fam].filter(f => f !== 'bello' && !(z.niet || []).includes(f)).length + (z.hond ? 1 : 0);
    if (mensen < (z.ty === 'bij' ? z.lv - 1 : z.lv)) return `${w}: te weinig figuren over voor een huis van ${z.lv}`;
  }
  return null;
};
const pakketten = () => {
  if (Date.now() - pk.t < 3e4) return pk; pk.t = Date.now();
  let namen = []; try { namen = fs.readdirSync(PAKKET_DIR).filter(n => n.endsWith('.json')).sort() } catch { }
  const Z = zaken(), sleutel = Z.m + '|' + namen.map(n => { try { return n + ':' + fs.statSync(path.join(PAKKET_DIR, n)).mtimeMs } catch { return n } }).join('|');
  if (sleutel === pk.sleutel) return pk;
  const lijst = [], bezet = new Set(Z.lijst.map(z => z.id));
  for (const n of namen) {
    const id = n.slice(0, -5); let j, fout;
    if (!/^[a-z0-9-]{2,30}$/.test(id)) fout = 'bestandsnaam alleen kleine letters, cijfers en -';
    else try { j = JSON.parse(fs.readFileSync(path.join(PAKKET_DIR, n), 'utf8')); fout = keur(j, id, Z.vast, bezet) } catch (e) { fout = 'geen geldige JSON (' + e.message + ')' }
    if (fout) { console.error(`Pakket ${n} overgeslagen: ${fout}`); continue }
    const zk = j.zaken.map(z => Object.fromEntries(VELD.filter(k => z[k] != null).map(k => [k, z[k]]))); zk.forEach(z => bezet.add(z.id));
    lijst.push({ id, lv: j.lv, titel: j.titel, kort: j.kort, prijs: j.prijs, zaken: zk, platen: j.platen ?? {} });
  }
  pk = { t: pk.t, sleutel, lijst, per: new Map(lijst.map(p => [p.id, p])) }; rang = null; return pk;
};
const pkKaal = p => ({ id: p.id, lv: p.lv, titel: p.titel, kort: p.kort, prijs: p.prijs, aantal: p.zaken.length });
// los: cijfers, + en spaties, 10 tot 15 cijfers. Bewaard zonder spaties.
const telOk = v => { const t = String(v ?? '').trim(), n = t.replace(/\D/g, '').length; if (t.length > 25 || !/^\+?[\d ]+$/.test(t) || n < 10 || n > 15) throw new Fout(400, 'Vul een geldig telefoonnummer in, bijvoorbeeld 06 12345678.'); return t.replace(/ /g, '') };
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
  // ---------- pakketten ----------
  'GET pakketten': r => {
    const s = wie(r), P = pakketten(); ruimOp(); const b = new Map(q.bezitVan.all(s.id).map(x => [x.pakket, x])), a = new Set(q.aanVan.all(s.id).map(x => x.pakket));
    return { pakketten: P.lijst.map(p => ({ ...pkKaal(p), bezit: b.has(p.id), aangevraagd: a.has(p.id) })), klaar: P.lijst.filter(p => b.has(p.id) && !b.get(p.id).gezien).map(p => ({ id: p.id, lv: p.lv, titel: p.titel })) };
  },
  'GET pakket/:id': r => {
    const s = wie(r), p = pakketten().per.get(r.pid); if (!p) throw new Fout(404, 'Dit pakket bestaat niet.');
    if (!s.beheer && !q.heeft.get(s.id, p.id)) throw new Fout(403, 'Dit pakket heb je nog niet.'); return p;
  },
  'POST pakket/:id/aanvraag': async r => {
    const s = wie(r), b = await lees(r, 1e3), p = pakketten().per.get(r.pid); if (!p) throw new Fout(404, 'Dit pakket bestaat niet.');
    const t = telOk(b.telefoon); if (b.akkoord !== true) throw new Fout(400, 'Vink eerst aan dat je akkoord gaat.');
    if (tel('pk' + s.id, 10, 36e5) || tel('pkip' + ipVan(r), 30, 36e5)) throw new Fout(429, 'Je hebt het net vaak geprobeerd. Probeer het over een uur weer.');
    if (q.heeft.get(s.id, p.id)) throw new Fout(409, 'Dit pakket heb je al.');
    try { q.aanIn.run(s.id, p.id, t, Date.now()) } catch { throw new Fout(409, 'Je hebt dit pakket al aangevraagd. Je krijgt een bericht.') } return { ok: true };
  },
  'POST pakket/gezien': async r => { const s = wie(r), b = await lees(r, 1e3); q.pkGezien.run(s.id, String(b.id ?? '')); return { ok: true } },
  // De eigenaar zet een pakket klaar (na betaling), trekt het in of gooit een aanvraag weg
  'POST beheer/pakket': async r => {
    beheerder(r); const b = await lees(r, 1e3), P = pakketten(), aanvraag = b.aanvraag != null;
    const doel = () => { if (aanvraag) { const a = q.aanEen.get(Number(b.aanvraag) || 0); if (!a) throw new Fout(404, 'Deze aanvraag bestaat niet meer.'); return a }
      const p = q.zoek.get(sleutelVan(String(b.naam ?? ''))); if (!p) throw new Fout(404, 'Geen speler met die naam.'); return { speler: p.id, pakket: String(b.pakket ?? '') } };
    if (b.actie === 'geef') { const a = doel(); if (!P.per.has(a.pakket)) throw new Fout(404, 'Dat pakket bestaat niet.'); geef(a.speler, a.pakket) }
    else if (b.actie === 'intrekken') { const a = doel(); if (!q.neem.run(a.speler, a.pakket).changes) throw new Fout(404, 'Deze speler heeft dit pakket niet.') }
    else if (b.actie === 'weg' && aanvraag) { if (!q.aanWeg.run(Number(b.aanvraag) || 0).changes) throw new Fout(404, 'Deze aanvraag bestaat niet meer.') }
    else throw new Fout(400, 'Dat begreep de server niet.');
    rang = null; return { ok: true };
  },
  // Overzicht voor de eigenaar. Nooit wachtwoorden, herstelcodes of sessies.
  'GET beheer': r => {
    beheerder(r); ruimOp();
    const P = pakketten(), aantal = new Map(); for (const b of q.bezitAlles.all()) aantal.set(b.pakket, (aantal.get(b.pakket) || 0) + 1);
    const R = reken(), baas = new Set(q.baas.all().map(x => x.id)), nu = Date.now(), vandaag = dagVan(nu), D = 864e5, l = R.rijen, sinds = (k, ms) => l.filter(x => nu - x[k] < ms).length;
    const dagen = Array.from({ length: 30 }, (_, i) => new Date(Date.parse(vandaag) - (29 - i) * D).toISOString().slice(0, 10)), per = new Map(dagen.map(d => [d, 0]));
    for (const x of l) { const d = dagVan(x.gemaakt); if (per.has(d)) per.set(d, per.get(d) + 1) }
    return {
      nu, totaal: {
        accounts: l.length, nieuw: { dag: per.get(vandaag), week: sinds('gemaakt', 7 * D), maand: sinds('gemaakt', 30 * D) }, actief: { dag: sinds('gezien', D), week: sinds('gezien', 7 * D), maand: sinds('gezien', 30 * D) },
        opgelost: l.reduce((a, x) => a + x.zaken, 0), speeltijd: l.reduce((a, x) => a + x.tijd, 0), spelers: l.filter(x => x.zaken > 0).length, ranglijst: R.lijst.length
      },
      perDag: dagen.map(dag => ({ dag, n: per.get(dag) })),
      zaken: R.alle.map(z => { const t = R.zs.get(z.id); return { id: z.id, lv: z.lv, titel: z.titel, ...(z.pakket ? { pakket: z.pakket } : {}), spelers: t.n, gemTijd: t.tn ? Math.round(t.t / t.tn) : null, zonderHint: procent(t.z, t.n), raak: procent(t.r, t.n) } }),
      prijzen: R.Z.prijs.map(x => ({ id: x.id, titel: x.titel, spelers: R.ps.get(x.id) })),
      feedback: q.fbLijst.all(),
      // telefoonnummers staan alleen hier, voor de eigenaar, en verdwijnen na klaarzetten, afwijzen of 60 dagen
      pakketten: P.lijst.map(p => ({ ...pkKaal(p), eigenaars: aantal.get(p.id) || 0 })), aanvragen: q.aanLijst.all(), bezit: q.bezitLijst.all(),
      spelers: [...l].sort((a, b) => b.gezien - a.gezien).slice(0, 5000).map(x => ({ naam: x.naam, gemaakt: x.gemaakt, gezien: x.gezien, zaken: x.zaken, punten: x.punten, tijd: x.tijd, prijzen: x.prijzen, dagen: x.dagen, zichtbaar: x.zichtbaar, beheer: baas.has(x.id) }))
    };
  }
};
// ---------- bestanden ----------
const BEHEERPAGINA = new Set(['/beheer.html']);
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
      let f = API[r.method + ' ' + p.slice(5)]; const m = !f && /^pakket\/([a-z0-9-]{2,30})(\/aanvraag)?$/.exec(p.slice(5));
      if (m) { r.pid = m[1]; f = API[r.method + (m[2] ? ' pakket/:id/aanvraag' : ' pakket/:id')] } if (!f) throw new Fout(404, 'Dat bestaat niet.');
      if (r.method !== 'GET') { const o = r.headers.origin; if (o && o.replace(/^https?:\/\//, '') !== r.headers.host || /cross-site|same-site/.test(r.headers['sec-fetch-site'] || '') || !/^application\/json/.test(r.headers['content-type'] || '')) throw new Fout(403, 'Dat mag niet vanaf een andere website.') }
      const a = await f(r, w); w.end(JSON.stringify(a));
    } catch (e) { if (!(e instanceof Fout)) console.error(new Date().toISOString(), p, e); if (!w.headersSent) w.statusCode = e.code > 99 && e instanceof Fout ? e.code : 500; w.end(JSON.stringify({ fout: e instanceof Fout ? e.message : 'Er ging iets mis op de server. Probeer het zo nog eens.' })) }
    return;
  }
  if (r.method !== 'GET' && r.method !== 'HEAD') { w.statusCode = 405; return w.end() }
  // de beheerpagina bestaat alleen voor een ingelogde beheerder; voor alle anderen is het een gewone 404
  const geheim = BEHEERPAGINA.has(p); if (geheim) { let s = null; try { s = wie(r) } catch { } if (!s?.beheer) { w.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return w.end('Deze pagina bestaat niet.') } }
  const k = bestand(p === '/' ? '/index.html' : p); if (!k) { w.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return w.end('Deze pagina bestaat niet.') }
  w.setHeader('Content-Type', k.soort); w.setHeader('ETag', k.tag); w.setHeader('Cache-Control', geheim ? 'private, no-store' : k.vast ? 'public, max-age=31536000' : 'no-cache'); if (k.csp) w.setHeader('Content-Security-Policy', k.csp);
  if ((r.headers['if-none-match'] || '').includes(k.tag.slice(1, -1))) { w.statusCode = 304; return w.end() }
  let d = k.d; if (k.gz) { w.setHeader('Vary', 'Accept-Encoding'); if (/gzip/.test(r.headers['accept-encoding'] || '')) { d = k.gz; w.setHeader('Content-Encoding', 'gzip') } }
  w.setHeader('Content-Length', d.length); w.end(r.method === 'HEAD' ? undefined : d);
});
const zeker = () => { try { ruimOp(); backup() } catch (e) { console.error('backup mislukt', e) } }; zeker(); setInterval(zeker, 36e5).unref();
const stop = () => { server.close(() => { db.close(); process.exit(0) }); setTimeout(() => process.exit(0), 3e3).unref() }; process.on('SIGTERM', stop); process.on('SIGINT', stop);
server.listen(Number(process.env.PORT) || 8100, process.env.IP || undefined, () => console.log('Huisdoku draait'));
