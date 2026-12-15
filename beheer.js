'use strict';
// Beheer in de terminal:  node beheer.js lijst  |  node beheer.js herstel NAAM  |  node beheer.js weg NAAM
const { db, maakHash, maakCode, schoonCode, sleutelVan } = require('./db');
(async () => {
  const [wat, ...rest] = process.argv.slice(2), naam = rest.join(' '), p = naam && db.prepare('SELECT * FROM speler WHERE sleutel=?').get(sleutelVan(naam));
  if (wat === 'lijst') { const l = db.prepare('SELECT naam,gemaakt,gezien FROM speler ORDER BY gezien DESC').all(); console.log(l.length + ' spelers'); l.forEach(s => console.log(s.naam.padEnd(22), 'gemaakt', new Date(s.gemaakt).toLocaleDateString('nl-NL'), ' laatst', new Date(s.gezien).toLocaleDateString('nl-NL'))) }
  else if ((wat === 'herstel' || wat === 'weg') && !p) console.log('Geen speler gevonden met die naam.');
  else if (wat === 'herstel') { const c = maakCode(); db.prepare('UPDATE speler SET herstel=? WHERE id=?').run(await maakHash(schoonCode(c)), p.id); console.log(`Nieuwe herstelcode voor ${p.naam}: ${c}`) }
  else if (wat === 'weg') { db.prepare('DELETE FROM speler WHERE id=?').run(p.id); console.log(p.naam + ' is verwijderd.') }
  else console.log('Gebruik: node beheer.js lijst | herstel NAAM | weg NAAM');
})();
