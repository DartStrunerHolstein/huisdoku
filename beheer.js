'use strict';
// Beheer in de terminal:  node beheer.js lijst  |  herstel NAAM  |  weg NAAM  |  beheerder NAAM  |  gewoon NAAM
const { db, maakHash, maakCode, schoonCode, sleutelVan } = require('./db');
(async () => {
  const [wat, ...rest] = process.argv.slice(2), naam = rest.join(' '), p = naam && db.prepare('SELECT * FROM speler WHERE sleutel=?').get(sleutelVan(naam));
  if (wat === 'lijst') { const l = db.prepare('SELECT naam,gemaakt,gezien,beheer FROM speler ORDER BY gezien DESC').all(); console.log(l.length + ' spelers'); l.forEach(s => console.log(s.naam.padEnd(22), 'gemaakt', new Date(s.gemaakt).toLocaleDateString('nl-NL'), ' laatst', new Date(s.gezien).toLocaleDateString('nl-NL'), s.beheer ? ' (beheerder)' : '')) }
  else if (['herstel', 'weg', 'beheerder', 'gewoon'].includes(wat) && !p) console.log('Geen speler gevonden met die naam.');
  else if (wat === 'herstel') { const c = maakCode(); db.prepare('UPDATE speler SET herstel=? WHERE id=?').run(await maakHash(schoonCode(c)), p.id); console.log(`Nieuwe herstelcode voor ${p.naam}: ${c}`) }
  else if (wat === 'weg') { db.prepare('DELETE FROM speler WHERE id=?').run(p.id); console.log(p.naam + ' is verwijderd.') }
  else if (wat === 'beheerder' || wat === 'gewoon') { db.prepare('UPDATE speler SET beheer=? WHERE id=?').run(wat === 'beheerder' ? 1 : 0, p.id); console.log(p.naam + (wat === 'beheerder' ? ' is nu beheerder en kan beheer.html openen.' : ' is geen beheerder meer.')) }
  else console.log('Gebruik: node beheer.js lijst | herstel NAAM | weg NAAM | beheerder NAAM | gewoon NAAM');
})();
