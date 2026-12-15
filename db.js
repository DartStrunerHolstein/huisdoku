'use strict';
// Opslag: één SQLite-bestand. Dat kan veel spelers tegelijk aan en raakt niet half geschreven.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), { promisify } = require('node:util');
const waarschuw = process.emitWarning; process.emitWarning = (w, ...r) => /SQLite/.test(String(w)) ? undefined : waarschuw.call(process, w, ...r);
const { DatabaseSync } = require('node:sqlite');
process.umask(0o077); // alleen leesbaar voor dit account
const MAP = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(path.join(MAP, 'backup'), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(MAP, 'huisdoku.db'));
// Geen WAL: de schijf van alwaysdata is een netwerkschijf en de terminal draait op een andere computer dan de site.
// Met een gewoon journaal en volledige sync blijft het bestand ook dan heel.
db.exec(`PRAGMA busy_timeout=8000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS speler(id INTEGER PRIMARY KEY, naam TEXT NOT NULL, sleutel TEXT NOT NULL UNIQUE, ww TEXT NOT NULL, herstel TEXT NOT NULL, gemaakt INTEGER NOT NULL, gezien INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessie(hash TEXT PRIMARY KEY, speler INTEGER NOT NULL REFERENCES speler(id) ON DELETE CASCADE, tot INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessie_speler ON sessie(speler);
CREATE TABLE IF NOT EXISTS stand(speler INTEGER PRIMARY KEY REFERENCES speler(id) ON DELETE CASCADE, rev INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY, speler INTEGER REFERENCES speler(id) ON DELETE SET NULL, soort TEXT NOT NULL CHECK(soort IN ('idee','bug','anders')), tekst TEXT NOT NULL CHECK(length(tekst)<=1000), zaak TEXT, toestel TEXT CHECK(length(toestel)<=120), tijd INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'nieuw' CHECK(status IN ('nieuw','gelezen','opgepakt','afgewezen')));
CREATE INDEX IF NOT EXISTS feedback_tijd ON feedback(tijd);
CREATE TABLE IF NOT EXISTS bezit(speler INTEGER NOT NULL REFERENCES speler(id) ON DELETE CASCADE, pakket TEXT NOT NULL, sinds INTEGER NOT NULL, gezien INTEGER NOT NULL DEFAULT 0, UNIQUE(speler,pakket));
CREATE TABLE IF NOT EXISTS aanvraag(id INTEGER PRIMARY KEY, speler INTEGER NOT NULL REFERENCES speler(id) ON DELETE CASCADE, pakket TEXT NOT NULL, telefoon TEXT NOT NULL CHECK(length(telefoon)<=20), tijd INTEGER NOT NULL, UNIQUE(speler,pakket));
CREATE INDEX IF NOT EXISTS aanvraag_tijd ON aanvraag(tijd);`);
// Nieuwe kolommen voor oude bestanden: zichtbaar op de ranglijst, en beheerder (mag de beheerpagina zien)
for (const [k, def] of [['zichtbaar', 'INTEGER NOT NULL DEFAULT 1'], ['beheer', 'INTEGER NOT NULL DEFAULT 0']])
  if (!db.prepare('PRAGMA table_info(speler)').all().some(c => c.name === k)) try { db.exec(`ALTER TABLE speler ADD COLUMN ${k} ${def}`) } catch (e) { if (!/duplicate column/i.test(e.message)) throw e }
const scrypt = promisify(crypto.scrypt);
// Wachtwoorden staan er alleen als scrypt-afdruk in, elk met eigen zout
const maakHash = async t => { const z = crypto.randomBytes(16), h = await scrypt(t.normalize('NFKC'), z, 32); return z.toString('hex') + ':' + h.toString('hex') };
const klopt = async (t, bewaard) => { const [z, h] = bewaard.split(':'), n = await scrypt(String(t).normalize('NFKC'), Buffer.from(z, 'hex'), 32); return crypto.timingSafeEqual(n, Buffer.from(h, 'hex')) };
const LET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const maakCode = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LET[crypto.randomInt(LET.length)]).join('')).join('-');
const schoonCode = c => String(c).toUpperCase().replace(/[^A-Z0-9]/g, '');
const sleutelVan = n => n.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
// Pakketten: de inhoud staat in een aparte, besloten map naast de app (nooit in deze openbare repo)
const PAKKET_DIR = process.env.PAKKET_DIR || path.join(__dirname, '..', 'huisdoku-pakketten', 'pakketten');
// Pakket klaarzetten: de aanvraag, en daarmee het telefoonnummer, gaat meteen weg
const geef = (speler, pakket) => { db.prepare('INSERT INTO bezit(speler,pakket,sinds,gezien) VALUES(?,?,?,0) ON CONFLICT DO NOTHING').run(speler, pakket, Date.now()); db.prepare('DELETE FROM aanvraag WHERE speler=? AND pakket=?').run(speler, pakket) };
// Telefoonnummers blijven hooguit 60 dagen staan
const ruimOp = () => db.prepare('DELETE FROM aanvraag WHERE tijd<?').run(Date.now() - 60 * 864e5).changes;
const backup = () => {
  const d = path.join(MAP, 'backup'), dag = new Date().toISOString().slice(0, 10), f = path.join(d, `huisdoku-${dag}.db`);
  if (!fs.existsSync(f)) { db.prepare('VACUUM INTO ?').run(f); fs.chmodSync(f, 0o600) }
  fs.readdirSync(d).filter(n => /^huisdoku-\d{4}-\d\d-\d\d\.db$/.test(n)).sort().slice(0, -14).forEach(n => fs.unlinkSync(path.join(d, n)));
};
module.exports = { db, maakHash, klopt, maakCode, schoonCode, sleutelVan, backup, PAKKET_DIR, geef, ruimOp };
