# Famdoku

Familiemysterie als puzzel. `public` is de website, `server.js` bewaart accounts en voortgang.

## Op alwaysdata
Site van het type Node.js: command `node server.js`, working directory `famdoku`, environment `DATA_DIR=/home/dartstruners/famdoku-data`.

- Bijwerken: `cd ~/famdoku && git pull`, daarna Restart bij de site.
- Spelers bekijken: `cd ~/famdoku && DATA_DIR=~/famdoku-data node beheer.js lijst`
- Iemand is wachtwoord en herstelcode kwijt: `... node beheer.js herstel NAAM`
- Elke dag komt er een reservekopie in `~/famdoku-data/backup` (de laatste 14 blijven).

Lettertypes: Comic Relief en Inter, SIL Open Font License (zie `public/letters/LICENTIE.txt`).
