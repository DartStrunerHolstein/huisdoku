"""Pakketten met extra zaken: aanvragen met telefoonnummer, klaarzetten in beheer, spelen, ranglijst, intrekken en opruimen."""
import json, os, re, shutil, sqlite3, subprocess, tempfile, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from hulp import UNIEK, WORTEL, Server, klaar, niveau, pakket_zaken, zet_neer

VOORBEELD = WORTEL / "tests" / "pakket-voorbeeld"
SCHERM = Path(os.environ.get("SCHERM", tempfile.gettempdir()))
WW = "geheim-huis-7"

# Het proefpakket, met drie kapotte pakketten ernaast die overgeslagen moeten worden
MAP = Path(tempfile.mkdtemp(prefix="huisdoku-pakketten-"))
shutil.copy(VOORBEELD / "proef.json", MAP)
(MAP / "kapot.json").write_text("{", encoding="utf-8")
p = json.loads((VOORBEELD / "proef.json").read_text(encoding="utf-8"))
(MAP / "dubbel.json").write_text(json.dumps({**p, "id": "dubbel", "zaken": [{**p["zaken"][0], "id": "koek"}]}), encoding="utf-8")
(MAP / "scheef.json").write_text(json.dumps({**p, "id": "scheef", "zaken": [{**p["zaken"][1], "id": "scheefplant", "lv": 6}]}), encoding="utf-8")
(MAP / "vreemd.json").write_text(json.dumps({**p, "id": "vreemd", "zaken": [{**p["zaken"][1], "id": "vreemdplant", "x": "zwembad"}]}), encoding="utf-8")

LOG = MAP / "server.log"
fouten, s = [], Server(8843, pakketten=MAP, log=LOG).aan()
DB = Path(s.map) / "huisdoku.db"


def check(goed, wat):
    print("  ok  " if goed else "  FOUT", wat)
    if not goed:
        fouten.append(wat)


def api(methode, pad, body=None, koek=None):
    kop = {"Content-Type": "application/json"} if body is not None else {}
    if koek:
        kop["Cookie"] = "huisdoku=" + koek
    v = urllib.request.Request(s.url + "api/" + pad, method=methode, headers=kop, data=None if body is None else json.dumps(body).encode())
    try:
        with urllib.request.urlopen(v, timeout=5) as a:
            return a.status, json.loads(a.read()), a.headers.get("Set-Cookie") or ""
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}"), ""


def nieuw(naam):
    code, _, k = api("POST", "account", {"naam": naam, "wachtwoord": WW})
    assert code == 200, (naam, code)
    return k.split("huisdoku=")[1].split(";")[0]


def inlog(naam):
    code, _, k = api("POST", "in", {"naam": naam, "wachtwoord": WW})
    assert code == 200, (naam, code)
    return k.split("huisdoku=")[1].split(";")[0]


def beheer_js(*args):
    env = {**os.environ, "DATA_DIR": s.map, "PAKKET_DIR": str(MAP)}
    return subprocess.run(["node", "beheer.js", *args], cwd=WORTEL, env=env, capture_output=True, text=True).stdout


def sql(q, *a):
    with sqlite3.connect(DB) as c:
        return c.execute(q, a).fetchall()


try:
    # ---------- zonder inloggen ----------
    check(api("GET", "pakketten")[0] == 401, "pakketten zonder inloggen geeft 401")
    check(api("GET", "pakket/proef")[0] == 401, "inhoud zonder inloggen geeft 401")
    check(api("POST", "pakket/proef/aanvraag", {"telefoon": "0612345678", "akkoord": True})[0] == 401, "aanvragen zonder inloggen geeft 401")

    k = {n: nieuw(n) for n in ["Anna", "Bram", "Cor", "Dirk", "Eva"]}
    beheer_js("beheerder", "Anna")

    # ---------- welke pakketten er zijn; kapotte worden overgeslagen ----------
    code, d, _ = api("GET", "pakketten", koek=k["Bram"])
    check(code == 200 and [x["id"] for x in d["pakketten"]] == ["proef"] and d["klaar"] == [], f"alleen het goede pakket staat in de lijst ({d})")
    check(d["pakketten"][0] == {"id": "proef", "lv": 5, "titel": p["titel"], "kort": p["kort"], "prijs": 5, "aantal": 2, "bezit": False, "aangevraagd": False}, "velden per pakket")
    log = LOG.read_text()
    check(all(f"Pakket {n}.json overgeslagen" in log for n in ["kapot", "dubbel", "scheef", "vreemd"]), f"kapotte pakketten gemeld in het logboek:\n{log}")
    check(api("GET", "gezond")[0] == 200, "server draait gewoon door")

    # ---------- inhoud alleen voor wie het heeft ----------
    check(api("GET", "pakket/proef", koek=k["Bram"])[0] == 403, "inhoud zonder pakket geeft 403")
    check(api("GET", "pakket/bestaatniet", koek=k["Bram"])[0] == 404, "onbekend pakket geeft 404")
    code, d, _ = api("GET", "pakket/proef", koek=k["Anna"])
    check(code == 200 and len(d.get("zaken", [])) == 2 and "proefplant" in d.get("platen", {}), "beheerder mag de inhoud zien")

    # ---------- aanvragen ----------
    A = lambda body, n="Bram": api("POST", "pakket/proef/aanvraag", body, k[n])
    check(A({"telefoon": "0612345678"})[0] == 400, "zonder akkoord geweigerd")
    check(A({"telefoon": "0612345678", "akkoord": "ja"})[0] == 400, "akkoord moet echt aangevinkt zijn")
    for fout in ["", "abc", "06-12345678", "12345", "+31 6 1234 5678 9012 34", "06 1234 5678+"]:
        check(A({"telefoon": fout, "akkoord": True})[0] == 400, f"telefoonnummer {fout!r} geweigerd")
    check(A({"telefoon": "06 1234 5678", "akkoord": True})[:2] == (200, {"ok": True}), "aanvraag met 06-nummer lukt")
    code, d, _ = A({"telefoon": "06 9999 9999", "akkoord": True})
    check(code == 409 and "al aangevraagd" in d["fout"], "maar één open aanvraag per pakket")
    check(api("POST", "pakket/bestaatniet/aanvraag", {"telefoon": "0612345678", "akkoord": True}, k["Bram"])[0] == 404, "onbekend pakket aanvragen geeft 404")
    code, d, _ = api("GET", "pakketten", koek=k["Bram"])
    check(d["pakketten"][0]["aangevraagd"] is True and "0612345678" not in json.dumps(d) and "telefoon" not in json.dumps(d), "speler ziet 'aangevraagd' maar niet het nummer")
    check(sql("SELECT telefoon FROM aanvraag") == [("0612345678",)], "nummer zonder spaties bewaard, alleen in de aanvraag")

    # ---------- alleen de beheerder ziet het nummer ----------
    check(api("GET", "beheer", koek=k["Bram"])[0] == 403, "gewone speler: beheer geeft 403")
    check(api("POST", "beheer/pakket", {"actie": "geef", "naam": "Bram", "pakket": "proef"}, k["Bram"])[0] == 403, "gewone speler kan zichzelf geen pakket geven")
    code, b, _ = api("GET", "beheer", koek=k["Anna"])
    check(code == 200 and [(a["naam"], a["pakket"], a["telefoon"]) for a in b["aanvragen"]] == [("Bram", "proef", "0612345678")], "beheerder ziet naam, pakket en nummer")
    check([(x["id"], x["eigenaars"]) for x in b["pakketten"]] == [("proef", 0)], "pakketten met aantal eigenaars")

    with sync_playwright() as pw:
        br = pw.chromium.launch()

        def open_(naam, pad="", breedte=393, hoogte=750, koek=None):
            cx = br.new_context(viewport={"width": breedte, "height": hoogte})
            cx.add_cookies([{"name": "huisdoku", "value": koek or k[naam], "url": s.url}])
            pg = cx.new_page()
            pg.on("pageerror", lambda e: fouten.append(f"scriptfout: {e}"))
            pg.on("console", lambda m: "Content Security Policy" in m.text and fouten.append(f"CSP: {m.text}"))
            pg.on("request", lambda r: None if r.url.startswith(("http://localhost", "data:", "blob:")) else fouten.append(f"verzoek naar buiten: {r.url}"))
            pg.goto(s.url + pad)
            pg.wait_for_timeout(900)
            return pg

        # ---------- Cor vraagt het aan in het spel ----------
        pg = open_("Cor")
        niveau(pg, 5)
        pg.wait_for_timeout(900)
        kaart = pg.locator('#lijst [data-pk="proef"]')
        check(kaart.count() == 1 and "Pakket: Proefpakket" in kaart.inner_text() and "2 nieuwe makkelijke zaken, €5" in kaart.inner_text(), f"pakketkaart onder de zaken ({kaart.inner_text() if kaart.count() else '-'})")
        check(pg.locator("#lijst > button").last.get_attribute("data-pk") == "proef", "pakketkaart staat achteraan")
        kaart.scroll_into_view_if_needed()
        pg.evaluate("document.querySelector('#home').scrollBy(0,140)")
        pg.wait_for_timeout(200)
        pg.screenshot(path=str(SCHERM / "pakket-kaart-393.png"))
        kaart.click()
        check(pg.locator("#pkv").is_visible() and "Pakket: Proefpakket" in pg.inner_text("#pkkop") and "2 nieuwe makkelijke zaken voor €5" in pg.inner_text("#pkwat"), "paneel toont wat je krijgt")
        check("Laat je telefoonnummer achter" in pg.inner_text("#pkvorm") and "alleen hiervoor wordt gebruikt en daarna wordt gewist" in pg.inner_text("#pkvorm"), "uitleg en akkoordregel staan erin")
        pg.click("#pkstuur")
        check("geldig telefoonnummer" in pg.inner_text("#pkvorm .fout"), "leeg nummer: nette fout")
        pg.fill("#pktel", "+32 470 12 34 56")
        pg.click("#pkstuur")
        check("Vink eerst aan" in pg.inner_text("#pkvorm .fout"), "zonder vinkje: nette fout")
        pg.screenshot(path=str(SCHERM / "pakket-aanvraag-393.png"))
        pg.check("#pkok")
        pg.click("#pkstuur")
        pg.wait_for_timeout(500)
        check(pg.locator("#pkaf").is_visible() and "Aangevraagd. Je krijgt een bericht." in pg.inner_text("#pkaf"), "na versturen: aangevraagd")
        pg.click("#pktoe")
        check("Aangevraagd. Je krijgt een bericht." in pg.inner_text('#lijst [data-pk="proef"]'), "kaart toont dat het is aangevraagd")
        check(pg.evaluate("Object.keys(localStorage).every(k=>!localStorage[k].includes('470'))"), "nummer staat niet op het toestel")
        check(pg.evaluate("document.documentElement.scrollWidth<=innerWidth"), "niet te breed op 393")

        # ---------- de beheerpagina ----------
        bh = open_("Anna", "beheer.html", 1200, 900)
        check(bh.locator("#pakketten").is_visible() and bh.locator("#pka li").count() == 2, "sectie Pakketten met twee aanvragen")
        links = bh.eval_on_selector_all("#pka a", "l=>l.map(a=>a.href)")
        bram = next(u for u in links if "Bram" in urllib.parse.unquote(u))
        cor = next(u for u in links if "Cor" in urllib.parse.unquote(u))
        tekst = urllib.parse.unquote(bram.split("?text=")[1])
        check(bram.startswith("https://wa.me/31612345678?text="), f"06-nummer wordt 316… ({bram[:40]})")
        check(cor.startswith("https://wa.me/32470123456?text="), f"buitenlands nummer zonder + ({cor[:40]})")
        check("Bram" in tekst and "Proefpakket" in tekst and "€5" in tekst and "Na betaling zet ik het voor je klaar." in tekst, f"berichttekst: {tekst}")
        check(not re.search(r"IBAN|NL\d\d[A-Z]{4}|rekening", tekst), "geen rekeningnummer in het bericht")
        check(bh.eval_on_selector("#pka a", "a=>a.target==='_blank'&&a.rel.includes('noopener')"), "WhatsApp opent buiten de site")
        bh.locator("#pakketten").scroll_into_view_if_needed()
        bh.locator("#pakketten").screenshot(path=str(SCHERM / "beheer-pakketten-1200.png"))
        rij = bh.locator("#pka li", has_text="Bram")
        rij.locator("button", has_text="Klaarzetten").click()
        bh.wait_for_timeout(600)
        check(sql("SELECT count(*) FROM aanvraag a JOIN speler p ON p.id=a.speler WHERE p.naam='Bram'") == [(0,)], "klaarzetten wist het nummer")
        check("Bram" in bh.inner_text("#pkb") and bh.locator("#pka li", has_text="Bram").count() == 0, "Bram staat bij de eigenaars")
        bh.locator("#pka li", has_text="Cor").locator("button", has_text="Afwijzen").click()
        bh.wait_for_timeout(600)
        check(sql("SELECT count(*) FROM aanvraag") == [(0,)] and "Geen open aanvragen" in bh.inner_text("#pka"), "afwijzen wist de aanvraag en het nummer")
        bh.fill("#pkn", "cor")
        bh.click("#pkgeef button")
        bh.wait_for_timeout(600)
        check("Cor" in bh.inner_text("#pkb") and "staat klaar voor cor" in bh.inner_text("#pkzeg"), "met de hand een pakket geven")
        bh.locator("#pkb tr", has_text="Cor").locator("button", has_text="Intrekken").click()
        bh.wait_for_timeout(600)
        check("Cor" not in bh.inner_text("#pkb"), "intrekken in beheer")
        check(bh.locator("#pkt tbody tr").count() == 1 and bh.inner_text("#pkt tbody tr td:last-child") == "1", "overzicht: proef heeft 1 eigenaar")

        # ---------- Bram: eenmalig 'staat klaar', zaken in de lijst ----------
        code, d, _ = api("GET", "pakketten", koek=k["Bram"])
        check(d["pakketten"][0]["bezit"] is True and [x["id"] for x in d["klaar"]] == ["proef"], "Bram heeft het pakket, nog niet gezien")
        check(A({"telefoon": "0612345678", "akkoord": True})[0] == 409, "aanvragen terwijl je het al hebt geeft 409")
        pg = open_("Bram")
        pg.wait_for_timeout(800)
        check(pg.locator("#pkmeld").is_visible() and "Je pakket ‘Proefpakket (alleen voor de tests)’ staat klaar!" in pg.inner_text("#pkmeld"), "melding: je pakket staat klaar")
        pg.wait_for_timeout(500)
        check(api("GET", "pakketten", koek=k["Bram"])[1]["klaar"] == [], "server weet dat de melding gezien is")
        pg.reload()
        pg.wait_for_timeout(1200)
        check(pg.locator("#pkmeld").is_hidden(), "de melding komt maar één keer")
        kaart5 = pg.inner_text('[data-lv="5"]')
        check("0 van 10 opgelost" in kaart5 and "+ pakket: 0 van 2" in kaart5, f"niveaukaart: vaste 10 en het pakket apart ({kaart5!r})")
        niveau(pg, 5)
        pg.wait_for_timeout(900)
        check(pg.locator('#lijst [data-z="proefkaart"] .pkm').count() == 1 and pg.locator('#lijst [data-z="proefplant"] .pkm').count() == 1, "pakketzaken staan in de lijst, gemarkeerd")
        check(pg.locator('#lijst [data-pk]').count() == 0 and pg.locator('#lijst [data-z="taart"] .pkm').count() == 0, "geen koopkaart meer, gewone zaken niet gemarkeerd")

        # spelen en oplossen
        pg.click('[data-z="proefplant"]')
        pg.click("#start")
        pg.wait_for_timeout(1300)
        zet_neer(pg)
        pg.wait_for_timeout(300)
        check(pg.evaluate("huisdoku.S.klaar") == 1, "goede opstelling in de pakketzaak wordt goedgekeurd")
        pg.click(f'[data-w="{pg.evaluate("huisdoku.G.dader")}"]')
        check("Het was" in pg.inner_text("#slot h2"), "bekentenis in de pakketzaak")
        pg.wait_for_timeout(3500)
        sd = api("GET", "stand", koek=k["Bram"])[1]["data"]
        check(sd["op"].get("proefplant") == 1 and sd["uit"].get("proefplant", {}).get("t", 0) > 0, "voortgang van de pakketzaak staat op de server")
        r = api("GET", "ranglijst", koek=k["Bram"])[1]["ik"]
        check(r["zaken"] == 1 and r["punten"] == 20, f"ranglijst telt de pakketzaak ({r})")
        z = {x["id"]: x for x in api("GET", "beheer", koek=k["Anna"])[1]["zaken"]}
        check(z.get("proefplant", {}).get("spelers") == 1 and z["proefplant"].get("pakket") == "proef" and len(z) == 32, "beheer: pakketzaken bij de zaken")
        api("PUT", "stand", {"rev": 0, "data": {"op": {"proefplant": 1}, "uit": {"proefplant": {"t": 50, "z": 1, "r": 1}}}}, k["Dirk"])
        check(api("GET", "ranglijst", koek=k["Dirk"])[1]["ik"]["zaken"] == 0, "zonder het pakket telt de pakketzaak niet")

        # ---------- tweede toestel: de voortgang komt binnen vóór het pakket ----------
        p2 = open_("Bram", koek=inlog("Bram"))
        p2.wait_for_timeout(1500)
        o = p2.evaluate("huisdoku.opslag()")
        check(o["op"].get("proefplant") == 1 and o["uit"].get("proefplant", {}).get("t", 0) > 0 and not o.get("wacht"), "samenvoegen gooit pakketvoortgang niet weg")
        p2.wait_for_timeout(3000)
        check(api("GET", "stand", koek=k["Bram"])[1]["data"]["op"].get("proefplant") == 1, "en de server houdt hem ook")
        p2.evaluate("huisdoku.voegSamen({op:{nogniet:2},uit:{nogniet:{t:9,z:1,r:1}}})")
        check(p2.evaluate("huisdoku.pakket().op.nogniet") == 2 and p2.evaluate("huisdoku.opslag().op.nogniet") is None, "onbekende zaken wachten en gaan mee terug naar de server")
        # offline: de inhoud staat op het toestel
        p2.route("**/api/pakket*", lambda r: r.abort())
        p2.route("**/api/pakket/**", lambda r: r.abort())
        p2.reload()
        p2.wait_for_timeout(1200)
        niveau(p2, 5)
        p2.wait_for_timeout(900)
        check(p2.locator('#lijst [data-z="proefplant"]').count() == 1, "zonder verbinding met de server staan de pakketzaken er nog")
        p2.unroute("**/api/pakket*")
        p2.unroute("**/api/pakket/**")

        # ---------- prijzen: 'alle makkelijke' en 'alles' gaan over de vaste zaken ----------
        basis5 = pg.evaluate("huisdoku.ZAAK.filter(z=>z.lv===5&&huisdoku.BASIS.has(z.id)).map(z=>z.id)")
        check(len(basis5) == 10 and pg.evaluate("huisdoku.ZAAK.length") == 32 and pg.evaluate("huisdoku.BASIS.size") == 30, "30 vaste zaken plus 2 uit het pakket")
        pg.evaluate("ids=>huisdoku.voegSamen({op:Object.fromEntries(ids.map(i=>[i,1]))})", basis5[:8] + ["proefkaart"])
        pr = pg.evaluate("huisdoku.opslag().prijs||{}")
        check(not pr.get("lv5"), "8 vaste + 2 pakketzaken is nog geen 'Alle 10 makkelijke zaken'")
        pg.evaluate("ids=>huisdoku.voegSamen({op:Object.fromEntries(ids.map(i=>[i,1]))})", basis5[8:])
        pr = pg.evaluate("huisdoku.opslag().prijs||{}")
        check(pr.get("lv5") == 1 and not pr.get("alles"), "met alle 10 vaste zaken wel")
        pg.click("#huis")
        pg.wait_for_timeout(400)
        check("Los alle 30 zaken op" in pg.inner_text("#prijs"), "Meesterspeurder blijft 'alle 30 zaken'")

        # ---------- uitloggen wist de pakketinhoud op het toestel ----------
        check(p2.evaluate("!!localStorage['huisdoku:bram:pk']"), "pakketinhoud staat per speler op het toestel")
        p2.click("#uit")
        p2.wait_for_timeout(800)
        check(p2.evaluate("!localStorage['huisdoku:bram:pk']") and p2.evaluate("huisdoku.ZAAK.length") == 30, "na uitloggen is de pakketinhoud weg")

        # ---------- intrekken ----------
        check(api("POST", "beheer/pakket", {"actie": "intrekken", "naam": "Bram", "pakket": "proef"}, k["Anna"])[0] == 200, "intrekken via de API")
        check(api("GET", "pakket/proef", koek=k["Bram"])[0] == 403, "na intrekken geen inhoud meer")
        pg.evaluate("huisdoku.pkHaal(1)")
        pg.wait_for_timeout(800)
        niveau(pg, 5)
        pg.wait_for_timeout(900)
        check(pg.locator('#lijst [data-z="proefplant"]').count() == 0 and pg.locator('#lijst [data-pk="proef"]').count() == 1, "ingetrokken: zaken weg, koopkaart terug")
        check(pg.evaluate("huisdoku.pakket().op.proefplant") == 1, "de oude voortgang blijft bewaard voor als het terugkomt")
        pg.wait_for_timeout(3000)
        rangna = api("GET", "ranglijst", koek=k["Bram"])[1]["ik"]
        check(rangna["zaken"] == 10, f"ranglijst telt de ingetrokken pakketzaak niet meer ({rangna['zaken']})")

        # ---------- precies één oplossing per pakketzaak ----------
        uniek = pg.evaluate(UNIEK, pakket_zaken(VOORBEELD))
        check(uniek == [], f"elke pakketzaak heeft precies één oplossing ({uniek[:3]})")
        br.close()

    # ---------- 60 dagen, en account verwijderen ----------
    A({"telefoon": "0611111111", "akkoord": True}, "Dirk")
    A({"telefoon": "0622222222", "akkoord": True}, "Eva")
    sql("UPDATE aanvraag SET tijd=tijd-61*86400000 WHERE telefoon='0611111111'")
    sql("UPDATE aanvraag SET tijd=tijd-59*86400000 WHERE telefoon='0622222222'")
    api("GET", "beheer", koek=k["Anna"])
    check(sql("SELECT telefoon FROM aanvraag") == [("0622222222",)], "na 60 dagen is het nummer weg, daarvoor niet")
    beheer_js("geef", "Eva", "proef")
    check(sql("SELECT count(*) FROM aanvraag") == [(0,)], "beheer.js geef wist ook de aanvraag")
    A({"telefoon": "0633333333", "akkoord": True}, "Cor")
    api("POST", "weg", {"wachtwoord": WW}, k["Eva"])
    api("POST", "weg", {"wachtwoord": WW}, k["Cor"])
    check(sql("SELECT count(*) FROM aanvraag") == [(0,)] and sql("SELECT count(*) FROM bezit b WHERE NOT EXISTS (SELECT 1 FROM speler p WHERE p.id=b.speler)") == [(0,)], "account weg: aanvraag en bezit ook weg")

    # ---------- beheer.js ----------
    check("proef" in beheer_js("pakketten") and "0 eigenaars" in beheer_js("pakketten"), "node beheer.js pakketten")
    check("staat klaar voor Dirk" in beheer_js("geef", "Dirk", "proef") and "1 eigenaar: Dirk" in beheer_js("pakketten"), "node beheer.js geef")
    check("Geen pakket" in beheer_js("geef", "Dirk", "bestaatniet"), "beheer.js weigert een onbekend pakket")
    check("ingetrokken" in beheer_js("intrekken", "Dirk", "proef") and "0 eigenaars" in beheer_js("pakketten"), "node beheer.js intrekken")
finally:
    s.uit()
    shutil.rmtree(MAP, ignore_errors=True)
klaar("pakketten", fouten)
