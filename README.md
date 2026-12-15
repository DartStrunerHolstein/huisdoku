# Huisdoku

Familiemysterie als puzzel. `public` is de website, `server.js` bewaart accounts en voortgang.

## Op alwaysdata
Site van het type Node.js: command `node server.js`, working directory `huisdoku`, environment `DATA_DIR=/home/dartstruners/huisdoku-data`.

- Bijwerken: `cd ~/huisdoku && git pull`, daarna Restart bij de site.
- Spelers bekijken: `cd ~/huisdoku && DATA_DIR=~/huisdoku-data node beheer.js lijst`
- Iemand is wachtwoord en herstelcode kwijt: `... node beheer.js herstel NAAM`
- Elke dag komt er een reservekopie in `~/huisdoku-data/backup` (de laatste 14 blijven).

Uitleg voor verder bouwen staat in `CLAUDE.md`.

Lettertypes: Comic Relief en Inter, SIL Open Font License (zie `public/letters/LICENTIE.txt`).
