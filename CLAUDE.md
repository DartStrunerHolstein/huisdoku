# Huisdoku

Nederlandse puzzel: een sudoku met familieleden in een draaibaar poppenhuis. Eén figuur per rij en kolom, aanwijzingen als "stond naast een wasmachine" of "één kolom oostelijker dan haar oma" (stamboom nodig), en aan het eind wijs je de dader aan. 40 zaken: 10 makkelijk (5x5), 10 gemiddeld (6x6), 10 pittig (7x7) en 10 zeer ervaren (2x 8x8 met twee tijdstippen, 2x 9x9, 2x 10x10, 4x 12x12).

## Afspraken met Patrick

- Antwoord altijd in het Nederlands, kort en zonder vaktaal.
- **Pushen mag zonder te vragen, als de tests eerst slagen.** Alleen voor live zetten (naar `main`, want voor hem is `main` = wat online komt) vraag je: ja, nee of wachten. Bij wachten plannen we samen in wanneer het live gaat.
- GitHub en alwaysdata regel je zelf, voor zover je erbij kunt.
- Werk zuinig. Zet alleen een hulpagent in als dat goedkoper is dan het zelf doen (bijvoorbeeld tests draaien of een losse klus die veel lezen kost), met een licht model voor eenvoudig werk. Hoogstens één tegelijk, tenzij het echt sneller en niet duurder is. Zeg vooraf als iets veel gaat kosten. Weinig plaatjes, verzoeken bundelen. Zuinig werken gaat nooit ten koste van kwaliteit: testen, zelf nakijken en de juiste agent voor de klus blijven nodig.
- Deze afspraken gelden alleen voor Huisdoku.
- De site draait al op internet. Draai de tests voor elke push en zeg eerlijk wat je niet hebt getest (bijvoorbeeld een echte telefoon).
- Op het alwaysdata-account staan ook andere sites van hem. Raak die nooit aan.
- Deze repo is openbaar: geen wachtwoorden, spelersgegevens of privéplannen erin.
- Geen lettertypes, scripts of plaatjes van buitenaf laden. Alles staat op de eigen site en is zelf gemaakt of vrij te gebruiken. Neem niets over uit andere spellen.

## Waar staat wat

Geen buildstap en geen npm-pakketten. Wat in de repo staat, staat online.

| Bestand | Wat |
|---|---|
| `public/index.html` | Het hele spel: HTML, CSS en één script. Zoek op `/* ----------` voor de onderdelen |
| `public/beheer.html` | Beheerpagina met cijfers. De server geeft hem alleen aan een ingelogde beheerder (`BEHEERPAGINA` in `server.js`), anderen krijgen een gewone 404. Eigen `<script>`, laadt `api/beheer` |
| `public/sw.js` | Offline werken. De pagina komt eerst van het net, de rest uit de cache. Andere `.html` dan `index.html` laat hij met rust |
| `public/letters/` | Comic Relief (koppen) en Inter (tekst), Open Font License |
| `server.js` | Levert de site en de API (`/api/...`): accounts, inloggen, voortgang |
| `db.js` | SQLite via `node:sqlite`, wachtwoorden met scrypt, dagelijkse reservekopie |
| `beheer.js` | Terminalhulp: `lijst`, `herstel NAAM`, `weg NAAM`, `beheerder NAAM`, `gewoon NAAM`, `feedback`, `pakketten`, `geef NAAM PAKKET`, `intrekken NAAM PAKKET`. Online altijd met `DATA_DIR=~/huisdoku-data` ervoor, anders kijkt hij in een lege database in `~/huisdoku/data` |
| `tests/` | Zie onder. `tests/pakket-voorbeeld/proef.json` is een openbaar proefpakket, alleen voor de tests |

Nodig: Node 22.13 of nieuwer (online draait 24).

## Zo werkt het spel

- **Zaken** staan in `ZAAK`. `ty` bepaalt wie de dader is: `bij` (als enige in de kamer met voorwerp of hond `x`), `kamer` (als enige in kamer `x`), `op` (als enige op meubel `x`), `naast` (als enige direct naast meubel `x`). Het script legt de velden uit boven de lijst.
- **Huizen worden gemaakt, niet opgeslagen.** `maak(zaadje, zaak)` verzint kamers, meubels, oplossing en aanwijzingen. `streep` lost op zoals een speler: alleen wegstrepen, nooit gokken. Komt die eruit, dan is er precies één oplossing. Nieuwe aanwijzingssoorten moeten dus in `test`, `tekst` én de oplosser kloppen.
- Verander je iets in `maak`, `PLAN` of `ROOM`, dan verandert bij hetzelfde zaadje ook het huis. Spelers die midden in een zaak zitten, zien dan een ander huis met hun oude zetten. Vermijd dat, of verhoog dan de zaadjes van lopende zaken.
- **Tekst** per figuur staat in `KAR`, bekentenissen in `BEKEN` en `SCHULD`. Ballonnen zijn sfeer en mogen nooit verklappen of iemand goed staat.
- **Meubels** worden met code getekend in `meubel()`, voorwerpen in `PLAAT` (vel van 100x100), figuren in `pop()`. De voorkant kijkt altijd naar de speler.
- **Zeer ervaren**: `lv` is de grootte van het huis (8, 9, 10 of 12). Op de startpagina staan ze samen onder kaart 8 (`NIV`). Grote huizen gebruiken ook de familie en kamers met `v:8` in `FAM` en `ROOM` (Kees, Bep, Noor, Daan, Fien; zolderkamer, werkkamer, eetkamer, logeerkamer). Die doen in kleinere huizen nooit mee, zodat die precies gelijk blijven. De stamboom wordt groot vanaf 8x8 (`boom`). Vanaf 9x9 zijn er knoppen om in te zoomen; knijpen en het scrollwiel werken ook, ingezoomd schuif je met slepen.
- **Twee tijdstippen** (`tw:1`, alleen bij `ty:'bij'`): iedereen staat er om 8 uur en om 9 uur, per tijdstip één per rij en kolom; het voorwerp blijft staan. De dader is de enige die om 9 uur in de kamer met het voorwerp was en om 8 uur nog niet. Een aanwijzing heeft `w`: 0 = 8 uur, 1 = 9 uur, 2 = over zichzelf (bleef in dezelfde kamer, stond om 9 uur noordelijker dan om 8 uur). De oplosser rekent met 2n figuren (`VA`, `VB`, `LAGEN`); de stand bewaart beide tijdstippen in `S.lp`/`S.ln`, `S.nu` is het tijdstip dat je ziet.
- `window.huisdoku` is er voor de tests.

### Nieuwe zaak toevoegen

1. Voeg een regel toe aan `ZAAK` met een unieke `id`. Begin altijd met `{id:'...',lv:N,`: de server leest de zaken in die volgorde uit `index.html`. Verander of hergebruik bestaande `id`'s nooit: de voortgang van spelers hangt eraan.
1. Voeg een tekening toe in `PLAAT` met dezelfde `id` (of met de waarde van `x`).
2. Nieuw meubel? Dan ook in `HOOG`, `D` in `meubel()`, `ROOM` en `THUIS`.
3. Op een paar plekken staat nog "van 10" en 10 zaken per niveau vast: zoek op `van 10` en `>9` (prijzen). Een nieuwe huisgrootte heeft ook `PLAN` nodig, een plek in `PUNT` en de regex in `server.js`, en `LV` in `beheer.html`.
4. Draai `python3 tests/spel.py`.

Toon: huiselijk, droog, zonder geweld. Noem geen voornaam in het verhaal als die persoon de dader kan zijn, en zet de eigenaar van een voorwerp in `niet`.

## Accounts

- Alleen spelersnaam en wachtwoord, bewust geen e-mail. Wie zijn wachtwoord kwijt is, gebruikt de herstelcode.
- Voortgang staat op het toestel en op de server. `PUT /api/stand` met een verouderd `rev` geeft 409 met de nieuwste stand; de app voegt samen (`voegSamen`). Opgelost blijft opgelost, per zaak wint de laatste zet.
- **Zet SQLite niet terug op WAL.** De schijf van de hosting is een netwerkschijf en de terminal draait op een andere computer dan de site.
- De inhoud van het `<script>` krijgt automatisch een hash in de beveiligingsregels (CSP). Gebruik daarom één `<script>`-blok zonder attributen en geen `onclick="..."` in de HTML.
- Verander je wat er wordt bewaard, pas dan ook "Wat bewaren we van je?" op het inlogscherm aan.
- **Ranglijst** (`GET /api/ranglijst`): de server rekent punten uit de stand (`op`, `uit`, `prijs`). Die komt van de speler zelf, dus alleen bekende zaken tellen en tijden en aantallen worden begrensd. De zaken leest de server uit `ZAAK` in `index.html`; daar staat geen tweede lijst van. Per opgeloste zaak 10/15/20 punten (zeer ervaren: 25/30/35/40 voor 8/9/10/12), plus 5 zonder hint en 5 als de eerste beschuldiging raak was. Wie niet op de lijst wil, zet `zichtbaar` uit (`POST /api/zichtbaar`). De lijst staat hooguit een minuut in het geheugen.
- **Beheerder**: kolom `beheer` in `speler`, alleen te zetten met `node beheer.js beheerder NAAM`. Die ziet `beheer:true` in `api/ik` en mag `beheer.html` en `api/beheer` openen. Anderen krijgen bij `beheer.html` een 404 en bij `api/beheer...` 401 of 403 (getest in `tests/beheer.py`). Nooit wachtwoorden, herstelcodes of sessies in `api/beheer`.
- Nieuwe kolommen komen er bij het starten vanzelf bij (`PRAGMA table_info`, dan `ALTER TABLE`). Na een verandering in `server.js` of `db.js` moet de site opnieuw starten (Restart in alwaysdata).

## Pakketten

Extra zaken, 10 per pakket en per niveau, voor €5. Geen betaalsysteem: de speler laat een telefoonnummer achter, Patrick stuurt een bericht met hoe je betaalt en zet het pakket na betaling klaar.

- **Pakketten horen nooit in deze openbare repo.** Ze staan in de besloten repo `huisdoku-pakketten`, online gekloond als `~/huisdoku-pakketten` naast `~/huisdoku`. Bijwerken: `cd ~/huisdoku-pakketten && git pull`. De server leest de map uit `PAKKET_DIR` (standaard `../huisdoku-pakketten/pakketten`) en kijkt hooguit elke 30 seconden of er iets is veranderd. Geen Restart nodig.
- Eén bestand per pakket, `<id>.json`: `{id, lv, titel, kort, prijs: 5, zaken: [...], platen: {...}}`. `id` is gelijk aan de bestandsnaam (kleine letters, cijfers, `-`). `zaken` heeft dezelfde velden als `ZAAK` (`id lv ty x n t v s b e hond niet`); zaak-`id` alleen kleine letters a-z en nergens anders in gebruik. Alleen bestaande kamers en meubels. Een voorwerp (`ty:'bij'`) heeft een tekening nodig in `PLAAT` of in `platen` (zelfde notatie als `PLAAT`, bestaande plaatjes overschrijven mag niet). Elke andere zaak heeft in `platen` een plaatje met de eigen zaak-`id` (het icoontje in het dossier) en een `sp` uit `SPOOR`. Een nieuw spoor teken je in `SPOOR` in `index.html`: alleen de tekening, het verhaal blijft in het pakket. Geen `<` of `>` in teksten.
- Een fout pakket (kapotte JSON, dubbel `id`, verkeerd `lv`, onbekend meubel) wordt overgeslagen en gemeld in het logboek van de site. De rest blijft werken.
- Controleer nieuwe zaken met `PAKKET_DIR=~/huisdoku-pakketten/pakketten python3 tests/spel.py`: dan rekent hij ook die zaken na op precies één oplossing.
- Tabellen `bezit` (wie heeft welk pakket, `gezien` voor de eenmalige melding "staat klaar") en `aanvraag` (met telefoonnummer, één open aanvraag per speler per pakket). Beide gaan weg met het account.
- **Telefoonnummers** staan alleen in `aanvraag` en alleen de beheerder ziet ze (`api/beheer`). Klaarzetten of afwijzen wist de aanvraag; na 60 dagen gaat hij vanzelf weg (`ruimOp` in `db.js`). In reservekopieën blijven ze hooguit 14 dagen.
- API: `GET /api/pakketten` (lijst met `bezit`, `aangevraagd`, en `klaar` = nog niet gemelde), `GET /api/pakket/<id>` (inhoud, alleen als je het hebt, anders 403), `POST /api/pakket/<id>/aanvraag {telefoon, akkoord:true}`, `POST /api/pakket/gezien {id}`, `POST /api/beheer/pakket {actie:'geef'|'intrekken'|'weg', aanvraag | naam+pakket}`.
- In het spel komen de zaken achter de vaste zaken van dat niveau, met "Uit je pakket" erboven. De inhoud staat per speler op het toestel (`huisdoku:<naam>:pk`) en gaat weg bij uitloggen. Voortgang van zaken die nog niet geladen zijn, wacht in `opslag.wacht` en gaat mee naar de server.
- Prijzen "Alle 10 …" en "Meesterspeurder" en "x van 10 opgelost" gaan alleen over de vaste zaken (`BASIS`). Op de ranglijst telt een pakketzaak alleen voor wie het pakket heeft.
- **Zo zet Patrick een pakket klaar:** `beheer.html`, kopje Pakketten. Per aanvraag: "WhatsApp" opent een bericht aan de speler (zet er zelf bij hoe ze kunnen betalen), na betaling "Klaarzetten", of "Afwijzen/verwijderen". Met de hand kan ook, zonder aanvraag, en daar staat wie wat heeft, met "Intrekken". In de terminal: `DATA_DIR=~/huisdoku-data node beheer.js geef NAAM PAKKET` (en `intrekken`, `pakketten`).

## Feedback

- Spelers sturen een idee, bug of iets anders via "Feedback geven" (beginscherm en dossier). `POST /api/feedback` bewaart soort, tekst (3-1000), zaak en een korte toestelregel in tabel `feedback`; 10 per uur per speler, 30 per uur per IP. Verwijdert een speler zijn account, dan blijft het bericht staan zonder naam.
- De beheerder ziet alles in `GET /api/beheer` (`feedback`), zet de status met `POST /api/beheer/feedback` en kopieert het als tekst op `beheer.html`. In de terminal: `node beheer.js feedback [nieuw|alles]`.

## Testen

```
python3 tests/spel.py       # 800 huizen nagerekend, alle 40 zaken uitgespeeld, aanwijzingen passen
python3 tests/accounts.py   # accounts, twee toestellen, offline, herstelcode, verwijderen
python3 tests/beheer.py     # ranglijst, punten, zichtbaar, beheerdersrol, beheer.html
python3 tests/feedback.py   # feedback versturen, beheer, status, terminal
python3 tests/pakketten.py  # pakketten: aanvragen, beheer, klaarzetten, spelen, ranglijst, intrekken, 60 dagen
python3 tests/prijzen.py    # beste tijden, speeldagen, prijzen, ranglijst in de app
python3 tests/druk.py 100   # 100 spelers tegelijk (zonder getal: 20)
```

Nodig: Python met Playwright en Chromium. De tests starten zelf een server op een lege tijdelijke map. Bekijk veranderingen aan het uiterlijk ook zelf op 375, 393 en 1200 breed, schuin en van boven (knop `#plan`), licht en donker.

Los proberen: `DATA_DIR=/tmp/huisdoku node server.js` en dan http://localhost:8100/

## Online zetten (alwaysdata)

Site van het type Node.js, command `node server.js`, map `~/huisdoku`, opslag `~/huisdoku-data`. Online op https://dartstruners.alwaysdata.net/huisdoku/ ; hetzelfde spel werkt ook op de hoofdmap van een eigen domein.

1. Akkoord vragen en pushen naar `main`.
2. Patrick (of jij, als je bij zijn terminal kunt): `cd ~/huisdoku && git pull`
3. Alleen als `server.js` of `db.js` is veranderd: Restart bij de site in alwaysdata.
   Nieuwe of veranderde pakketten: `cd ~/huisdoku-pakketten && git pull`. Geen Restart nodig.
4. Zijn letters, icoontjes of `manifest.json` veranderd, verhoog dan ook `VERSIE` in `public/sw.js`.

## Open punten

1. Nog niet getest op een echte telefoon: slepen, geluid, installeren op het beginscherm, kantelen, figuur loslaten, pakketten, en voor zeer ervaren: knijpen om te zoomen, 12x12 en de 8 uur/9 uur-knoppen.
2. De naam is nog niet definitief. Bij een nieuwe naam: zoek op `huisdoku` (ook het testadres `VOOR` in `server.js`, de cookie, de cache en de databasenaam in `db.js`). Laat bestaande spelers hun gegevens houden.
3. Eigen domein koppelen zodra de naam vaststaat.
4. Contactadres in "Wat bewaren we van je?".
5. Pakketten: `huiselijk` (makkelijk), `huisregels` (gemiddeld) en `logeerweekend` (pittig) staan in `huisdoku-pakketten`. Nog geen pakket voor zeer ervaren (de server accepteert alleen lv 5, 6 en 7).
   Online haalt `~/huisdoku-pakketten` op met een eigen leessleutel (`~/.ssh/pakketten`, deploy key "alwaysdata" op GitHub, `core.sshCommand` met `-F /dev/null` omdat de standaardsleutel bij `huisdoku` hoort). `git pull` werkt zonder wachtwoord.
