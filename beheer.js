'use strict';
// Beheer in de terminal:  node beheer.js lijst  |  herstel NAAM  |  weg NAAM  |  beheerder NAAM  |  gewoon NAAM  |  feedback [nieuw|alles]
const { db, maakHash, maakCode, schoonCode, sleutelVan } = require('./db');
(async () => {
  const [wat, ...rest] = process.argv.slice(2), naam = rest.join(' '), p = naam && db.prepare('SELECT * FROM speler WHERE sleutel=?').get(sleutelVan(naam));
  if (wat === 'lijst') { const l = db.prepare('SELECT naam,gemaakt,gezien,beheer FROM speler ORDER BY gezien DESC').all(); console.log(l.length + ' spelers'); l.forEach(s => console.log(s.naam.padEnd(22), 'gemaakt', new Date(s.gemaakt).toLocaleDateString('nl-NL'), ' laatst', new Date(s.gezien).toLocaleDateString('nl-NL'), s.beheer ? ' (beheerder)' : '')) }
  else if (wat === 'feedback') {
    const alles = naam === 'alles', l = db.prepare(`SELECT f.soort,f.status,f.tekst,f.zaak,f.tijd,f.toestel,p.naam FROM feedback f LEFT JOIN speler p ON p.id=f.speler ${alles ? '' : "WHERE f.status='nieuw'"} ORDER BY f.tijd DESC,f.id DESC LIMIT 500`).all();
    console.log(l.length + (alles ? ' berichten' : ' nieuwe berichten')); l.forEach(f => console.log(`[${f.soort}] [${f.status}] ${new Date(f.tijd).toLocaleDateString('nl-NL')} ${f.naam || 'anoniem'} (${f.zaak || 'geen zaak'}${f.toestel ? ', ' + f.toestel : ''}): ${f.tekst.replace(/\s*\n\s*/g, ' / ')}`))
  }
  else if (['herstel', 'weg', 'beheerder', 'gewoon'].includes(wat) && !p) console.log('Geen speler gevonden met die naam.');
  else if (wat === 'herstel') { const c = maakCode(); db.prepare('UPDATE speler SET herstel=? WHERE id=?').run(await maakHash(schoonCode(c)), p.id); console.log(`Nieuwe herstelcode voor ${p.naam}: ${c}`) }
  else if (wat === 'weg') { db.prepare('DELETE FROM speler WHERE id=?').run(p.id); console.log(p.naam + ' is verwijderd.') }
  else if (wat === 'beheerder' || wat === 'gewoon') { db.prepare('UPDATE speler SET beheer=? WHERE id=?').run(wat === 'beheerder' ? 1 : 0, p.id); console.log(p.naam + (wat === 'beheerder' ? ' is nu beheerder en kan beheer.html openen.' : ' is geen beheerder meer.')) }
  else console.log('Gebruik: node beheer.js lijst | herstel NAAM | weg NAAM | beheerder NAAM | gewoon NAAM | feedback [nieuw|alles]');
})();
