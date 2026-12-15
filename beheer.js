'use strict';
// Beheer in de terminal:  node beheer.js lijst  |  herstel NAAM  |  weg NAAM  |  beheerder NAAM  |  gewoon NAAM  |  feedback [nieuw|alles]  |  pakketten  |  geef NAAM PAKKET  |  intrekken NAAM PAKKET
// Online eerst de map met gegevens noemen:  DATA_DIR=~/huisdoku-data node beheer.js lijst
const fs = require('node:fs'), path = require('node:path');
const { db, maakHash, maakCode, schoonCode, sleutelVan, PAKKET_DIR, geef, ruimOp } = require('./db');
(async () => {
  const [wat, ...rest] = process.argv.slice(2), naam = rest.join(' '), p = naam && db.prepare('SELECT * FROM speler WHERE sleutel=?').get(sleutelVan(naam));
  if (wat === 'lijst') { const l = db.prepare('SELECT naam,gemaakt,gezien,beheer FROM speler ORDER BY gezien DESC').all(); console.log(l.length + ' spelers'); l.forEach(s => console.log(s.naam.padEnd(22), 'gemaakt', new Date(s.gemaakt).toLocaleDateString('nl-NL'), ' laatst', new Date(s.gezien).toLocaleDateString('nl-NL'), s.beheer ? ' (beheerder)' : '')) }
  else if (wat === 'feedback') {
    const alles = naam === 'alles', l = db.prepare(`SELECT f.soort,f.status,f.tekst,f.zaak,f.tijd,f.toestel,p.naam FROM feedback f LEFT JOIN speler p ON p.id=f.speler ${alles ? '' : "WHERE f.status='nieuw'"} ORDER BY f.tijd DESC,f.id DESC LIMIT 500`).all();
    console.log(l.length + (alles ? ' berichten' : ' nieuwe berichten')); l.forEach(f => console.log(`[${f.soort}] [${f.status}] ${new Date(f.tijd).toLocaleDateString('nl-NL')} ${f.naam || 'anoniem'} (${f.zaak || 'geen zaak'}${f.toestel ? ', ' + f.toestel : ''}): ${f.tekst.replace(/\s*\n\s*/g, ' / ')}`))
  }
  else if (wat === 'pakketten') {
    ruimOp(); let namen = []; try { namen = fs.readdirSync(PAKKET_DIR).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).sort() } catch { }
    const eig = db.prepare('SELECT b.pakket,p.naam FROM bezit b JOIN speler p ON p.id=b.speler ORDER BY p.naam').all(), open = db.prepare('SELECT pakket,count(*) n FROM aanvraag GROUP BY pakket').all();
    console.log(`Pakketten in ${PAKKET_DIR}: ${namen.length ? namen.join(', ') : 'geen'}`);
    for (const id of [...new Set([...namen, ...eig.map(x => x.pakket)])]) { const e = eig.filter(x => x.pakket === id).map(x => x.naam), a = open.find(x => x.pakket === id)?.n || 0; console.log(`${id.padEnd(22)} ${e.length} ${e.length === 1 ? 'eigenaar' : 'eigenaars'}${e.length ? ': ' + e.join(', ') : ''}${a ? `  (${a} open ${a === 1 ? 'aanvraag' : 'aanvragen'}, zie beheer.html)` : ''}${namen.includes(id) ? '' : '  [bestand ontbreekt]'}`) }
  }
  else if (wat === 'geef' || wat === 'intrekken') {
    const pk = rest.at(-1) || '', nm = rest.slice(0, -1).join(' '), s = nm && db.prepare('SELECT * FROM speler WHERE sleutel=?').get(sleutelVan(nm));
    if (!s) console.log('Gebruik: node beheer.js ' + wat + ' NAAM PAKKET (geen speler gevonden met die naam)');
    else if (wat === 'geef' && !(/^[a-z0-9-]{2,30}$/.test(pk) && fs.existsSync(path.join(PAKKET_DIR, pk + '.json')))) console.log(`Geen pakket "${pk}" gevonden in ${PAKKET_DIR}.`);
    else if (wat === 'geef') { geef(s.id, pk); console.log(`${pk} staat klaar voor ${s.naam}. Een eventuele aanvraag met telefoonnummer is gewist.`) }
    else console.log(db.prepare('DELETE FROM bezit WHERE speler=? AND pakket=?').run(s.id, pk).changes ? `${pk} is ingetrokken bij ${s.naam}.` : `${s.naam} heeft ${pk} niet.`);
  }
  else if (['herstel', 'weg', 'beheerder', 'gewoon'].includes(wat) && !p) console.log('Geen speler gevonden met die naam.');
  else if (wat === 'herstel') { const c = maakCode(); db.prepare('UPDATE speler SET herstel=? WHERE id=?').run(await maakHash(schoonCode(c)), p.id); console.log(`Nieuwe herstelcode voor ${p.naam}: ${c}`) }
  else if (wat === 'weg') { db.prepare('DELETE FROM speler WHERE id=?').run(p.id); console.log(p.naam + ' is verwijderd.') }
  else if (wat === 'beheerder' || wat === 'gewoon') { db.prepare('UPDATE speler SET beheer=? WHERE id=?').run(wat === 'beheerder' ? 1 : 0, p.id); console.log(p.naam + (wat === 'beheerder' ? ' is nu beheerder en kan beheer.html openen.' : ' is geen beheerder meer.')) }
  else console.log('Gebruik: node beheer.js lijst | herstel NAAM | weg NAAM | beheerder NAAM | gewoon NAAM | feedback [nieuw|alles] | pakketten | geef NAAM PAKKET | intrekken NAAM PAKKET\nOnline: DATA_DIR=~/huisdoku-data node beheer.js ...');
})();
