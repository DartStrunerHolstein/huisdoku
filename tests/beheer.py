"""Ranglijst, zichtbaarheid, beheerdersrol en de beheerpagina."""
import json, os, re, subprocess, urllib.error, urllib.request
from playwright.sync_api import sync_playwright
from hulp import WORTEL, Server, klaar

fouten, s = [], Server(8823).aan()
WW = "geheim-huis-7"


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


def stand(koek, data, rev=0):
    return api("PUT", "stand", {"rev": rev, "data": data}, koek)[0]


def velden(o):
    """Alle namen van velden in een antwoord, hoe diep ook."""
    if isinstance(o, dict):
        return set(o).union(*map(velden, o.values()))
    return set().union(*map(velden, o)) if isinstance(o, list) else set()


def ruw(url, koek=None, methode="GET"):
    """Een gewoon verzoek naar een pagina: status, kopjes en inhoud."""
    v = urllib.request.Request(url, method=methode, headers={"Cookie": "huisdoku=" + koek} if koek else {})
    try:
        with urllib.request.urlopen(v, timeout=5) as a:
            return a.status, a.headers, a.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read().decode()


def beheerder(naam, wat="beheerder"):
    return subprocess.run(["node", "beheer.js", wat, naam], cwd=WORTEL, env={**os.environ, "DATA_DIR": s.map}, capture_output=True, text=True).stdout


try:
    check(api("GET", "ranglijst")[0] == 401, "ranglijst zonder inloggen geeft 401")
    check(api("GET", "beheer")[0] == 401, "beheer zonder inloggen geeft 401")
    k = {n: nieuw(n) for n in ["Anna", "Bram", "Cor", "Dirk", "Eva", "Fien"]}
    # Anna: 3 echte zaken (20 + 20 + 20), 'nep' bestaat niet, tijd 999999 is ongeldig
    stand(k["Anna"], {"op": {"taart": 1, "vaas": 1, "cadeau": 2, "nep": 9}, "uit": {"taart": {"t": 120, "z": 1, "r": 1}, "vaas": {"t": 300, "z": 0, "r": 1}, "cadeau": {"t": 999999}, "nep": {"t": 5, "z": 1, "r": 1}}, "prijs": {"eerste": 1, "alleen": 1}, "dagen": {"2026-12-01": 1}})
    # Bram: 4 zaken, ook 60 punten; alleen de tijd 60 telt (60.5, 0 en '80' niet)
    stand(k["Bram"], {"op": {"koek": 1, "jas": 1, "sok": 1, "wcrol": 1}, "uit": {"koek": {"t": 60, "z": 1, "r": 1}, "jas": {"t": 60.5, "z": 1}, "sok": {"t": 0}, "wcrol": {"t": "80", "r": 1}}})
    # Cor, Eva en Fien: elk 30 punten en 1 zaak, dan beslist de tijd (0 achteraan)
    stand(k["Cor"], {"op": {"pan": 1}, "uit": {"pan": {"t": 50, "z": 1, "r": 1}}, "prijs": {**{f"x{i}": 1 for i in range(80)}, "eerste": 1}})
    stand(k["Eva"], {"op": {"pan": 1}, "uit": {"pan": {"t": 40, "z": 1, "r": 1}}})
    stand(k["Fien"], {"op": {"pan": 1, "taart": 0}, "uit": {"pan": {"z": 1, "r": 1}}})
    stand(k["Dirk"], {"op": {"nep": 4}, "uit": "rommel", "prijs": [1, 2]})

    code, r, _ = api("GET", "ranglijst", koek=k["Bram"])
    namen = [x["naam"] for x in r["lijst"]]
    check(code == 200 and namen == ["Bram", "Anna", "Eva", "Cor", "Fien"], f"volgorde klopt ({namen})")
    per = {x["naam"]: x for x in r["lijst"]}
    check(per["Anna"] == {"naam": "Anna", "zaken": 3, "punten": 60, "tijd": 420, "zonderHint": 1, "prijzen": 2, "ik": False}, f"punten van Anna, onbekende zaak en foute tijd genegeerd ({per['Anna']})")
    check(per["Bram"]["tijd"] == 60 and per["Bram"]["zonderHint"] == 2 and per["Bram"]["ik"] is True, "alleen hele tijden tellen, eigen rij gemarkeerd")
    check(per["Cor"]["prijzen"] == 50, "aantal prijzen is begrensd")
    check(r["ik"] == {"plek": 1, "naam": "Bram", "zaken": 4, "punten": 60, "tijd": 60, "zonderHint": 2, "prijzen": 0, "zichtbaar": True} and r["totaal"] == 5, "eigen plek en totaal")
    d = api("GET", "ranglijst", koek=k["Dirk"])[1]
    check(d["ik"]["plek"] is None and d["ik"]["zaken"] == 0 and "Dirk" not in [x["naam"] for x in d["lijst"]], "zonder opgeloste zaak niet op de lijst")

    check(api("POST", "zichtbaar", {"zichtbaar": "nee"}, k["Anna"])[0] == 400, "zichtbaar moet ja of nee zijn")
    check(api("POST", "zichtbaar", {"zichtbaar": False}, k["Anna"])[1] == {"zichtbaar": False}, "verbergen")
    a = api("GET", "ranglijst", koek=k["Anna"])[1]
    check("Anna" not in [x["naam"] for x in a["lijst"]] and a["ik"]["plek"] is None and a["ik"]["zichtbaar"] is False and a["ik"]["punten"] == 60 and a["totaal"] == 4, "verborgen speler staat niet op de lijst, plek is leeg")
    check(api("GET", "ranglijst", koek=k["Eva"])[1]["ik"]["plek"] == 2, "de rest schuift op")
    api("POST", "zichtbaar", {"zichtbaar": True}, k["Anna"])
    check(api("GET", "ranglijst", koek=k["Anna"])[1]["ik"]["plek"] == 2, "weer zichtbaar")
    stand(k["Fien"], {"op": {"pan": 1, "taart": 1}, "uit": {"pan": {"z": 1, "r": 1}}}, rev=1)
    check(api("GET", "ranglijst", koek=k["Fien"])[1]["ik"]["punten"] == 40, "nieuwe stand telt meteen mee")

    check(api("GET", "beheer", koek=k["Anna"]) [:2] == (403, {"fout": "Geen toegang."}), "beheer geeft 403 voor een gewone speler")
    check(api("GET", "ik", koek=k["Anna"])[1] == {"naam": "Anna"}, "api/ik zonder beheer-veld voor een gewone speler")
    check("beheerder" in beheerder("anna"), "node beheer.js beheerder")
    # beheer.html: alleen een ingelogde beheerder krijgt de pagina, iedereen anders een gewone 404
    gewoon404 = ruw(s.url + "bestaat-niet.html")[2]
    adressen = [s.url + "beheer.html", s.url.replace("/huisdoku/", "/") + "beheer.html", s.url + "beheer.html?x=1"]
    for wie, koek in [("zonder login", None), ("gewone speler", k["Bram"]), ("verzonnen sessie", "x" * 43)]:
        for url in adressen:
            for m in ("GET", "HEAD"):
                code, kop, body = ruw(url, koek, m)
                check(code == 404 and (m == "HEAD" or body == gewoon404) and "no-store" in (kop.get("Cache-Control") or ""), f"beheer.html {m} {wie} ({url.split(':', 2)[2].split('/', 1)[1]}): {code}")
    code, kop, body = ruw(s.url + "beheer.html", k["Anna"])
    check(code == 200 and "<script>" in body and "no-store" in kop.get("Cache-Control", ""), f"beheer.html voor de beheerder: {code}, niet bewaard in een cache")
    # elk verzoek dat beheergegevens ophaalt of wijzigt, controleert op de server of je beheerder bent
    verzoeken = [("GET", "beheer", None), ("POST", "beheer/feedback", {"id": 1, "status": "klaar"}), ("POST", "beheer/pakket", {"actie": "geef", "naam": "Bram", "pakket": "proef"}),
                 ("POST", "beheer/pakket", {"actie": "weg", "aanvraag": 1}), ("POST", "beheer/pakket", {"actie": "intrekken", "naam": "Bram", "pakket": "proef"})]
    for m, pad, body in verzoeken:
        for wie, koek, moet in [("zonder login", None, 401), ("gewone speler", k["Bram"], 403), ("verzonnen sessie", "x" * 43, 401)]:
            code, antw, _ = api(m, pad, body, koek)
            check(code == moet and set(antw) == {"fout"}, f"{m} api/{pad} {wie}: {code}")
    check(api("GET", "ik", koek=k["Anna"])[1] == {"naam": "Anna", "beheer": True}, "api/ik geeft beheer:true")
    check(api("GET", "ik", koek=k["Bram"])[1] == {"naam": "Bram"}, "api/ik zonder beheer voor anderen")
    code, b, _ = api("GET", "beheer", koek=k["Anna"])
    t = b.get("totaal", {})
    check(code == 200 and t.get("accounts") == 6 and t.get("spelers") == 5 and t.get("opgelost") == 11 and t.get("speeltijd") == 570 and t.get("ranglijst") == 5, f"beheer geeft de goede totalen ({t})")
    check(t.get("nieuw") == {"dag": 6, "week": 6, "maand": 6} and t.get("actief", {}).get("dag") == 6, "nieuw en actief")
    check(len(b.get("perDag", [])) == 30 and b["perDag"][-1]["n"] == 6, "accounts per dag")
    z = {x["id"]: x for x in b.get("zaken", [])}
    check(len(z) == 40 and "nep" not in z and z["pan"]["spelers"] == 3 and z["pan"]["gemTijd"] == 45 and z["taart"]["titel"] == "De aangesneden taart", "per zaak, met titels uit het spel")
    check(z["vaas"]["zonderHint"] == 0 and z["vaas"]["raak"] == 100 and z["koek"]["gemTijd"] == 60 and z["sok"]["gemTijd"] is None, "procenten en tijden per zaak")
    p = {x["id"]: x["spelers"] for x in b.get("prijzen", [])}
    check(p.get("eerste") == 2 and p.get("alleen") == 1 and "x1" not in p, "prijzen per soort, onbekende niet")
    sp = b.get("spelers", [])
    check(len(sp) == 6 and all(set(x) == {"naam", "gemaakt", "gezien", "zaken", "punten", "tijd", "prijzen", "dagen", "zichtbaar", "beheer"} for x in sp), "spelerslijst zonder geheime velden")
    check(not {"ww", "herstel", "hash", "sleutel", "tot"} & velden(b) and not re.search(r"[0-9a-f]{32}:[0-9a-f]{64}", json.dumps(b)), "geen wachtwoorden, herstelcodes of sessies")
    check([x["beheer"] for x in sp if x["naam"] == "Anna"] == [True], "beheerder gemarkeerd")
    check("(beheerder)" in beheerder("", "lijst"), "lijst toont beheerders")

    with sync_playwright() as pw:
        br = pw.chromium.launch()

        def open_(koek, breedte=1200, donker=False):
            cx = br.new_context(viewport={"width": breedte, "height": 800}, color_scheme="dark" if donker else "light")
            if koek:
                cx.add_cookies([{"name": "huisdoku", "value": koek, "url": s.url}])
            pg = cx.new_page()
            pg.on("pageerror", lambda e: fouten.append(f"scriptfout: {e}"))
            pg.on("console", lambda m: m.type == "error" and not re.search(r"status of 40[134]", m.text) and fouten.append(f"console: {m.text}"))
            pg.on("request", lambda r: None if r.url.startswith(("http://localhost", "data:")) else fouten.append(f"verzoek naar buiten: {r.url}"))
            pg.on("console", lambda m: "Content Security Policy" in m.text and fouten.append(f"CSP: {m.text}"))
            pg.goto(s.url + "beheer.html")
            pg.wait_for_timeout(500)
            return pg

        check(open_(None).inner_text("body").strip() == "Deze pagina bestaat niet.", "niet ingelogd: in de browser een gewone 404")
        check(open_(k["Bram"]).inner_text("body").strip() == "Deze pagina bestaat niet.", "gewone speler: in de browser een gewone 404")
        pg = open_(k["Anna"])
        tegels = pg.inner_text("#tegels")
        check("6\nAccounts" in tegels and "11\nZaken opgelost" in tegels and "9 min" in tegels, "tegels met de totalen")
        check(pg.locator("#zaken tbody tr").count() == 40 and pg.locator("#staaf div").count() == 30, "zaken en staafjes")
        pg.click("#spelers th button[data-k=naam]")
        check(pg.inner_text("#spelers tbody tr:first-child td:first-child").startswith("Anna"), "sorteren op naam")
        pg.click("#spelers th button[data-k=punten]")
        check(pg.inner_text("#spelers tbody tr:first-child td:nth-child(3)") == "60", "sorteren op punten")
        pg.fill("#zoek", "co")
        check(pg.locator("#spelers tbody tr").count() == 1 and "1 van 6" in pg.inner_text("#telling"), "zoeken")
        beheerder("Cor", "beheerder")
        pg.click("#vers"); pg.wait_for_timeout(500)
        check("★" in pg.inner_text("#spelers tbody"), "vernieuwen toont de nieuwe beheerder")
        smal = open_(k["Anna"], 375, True)
        check(smal.evaluate("document.documentElement.scrollWidth") <= 375, "op 375 breed schuift alleen de tabel, niet de pagina")
        beheerder("Cor", "gewoon")
        check(api("GET", "beheer", koek=k["Cor"])[0] == 403, "node beheer.js gewoon haalt de rol weg")
        check(ruw(s.url + "beheer.html", k["Cor"])[0] == 404, "zonder de rol is beheer.html meteen weer een 404")
        br.close()

    api("POST", "weg", {"wachtwoord": WW}, k["Fien"])
    check(api("GET", "ranglijst", koek=k["Bram"])[1]["totaal"] == 4, "verwijderd account verdwijnt meteen van de lijst")
finally:
    s.uit()
klaar("beheer", fouten)
