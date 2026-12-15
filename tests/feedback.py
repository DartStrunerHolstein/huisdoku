"""Feedback van spelers: versturen, beperkingen, overzicht voor de beheerder, status en terminal."""
import json, os, re, subprocess, urllib.error, urllib.request
from playwright.sync_api import sync_playwright
from hulp import WORTEL, Server, account, klaar, pagina

SCHERM = "/tmp/claude-0/s/661203164154/scratchpad/"
fouten, s = [], Server(8833).aan()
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


def terminal(*args):
    return subprocess.run(["node", "beheer.js", *args], cwd=WORTEL, env={**os.environ, "DATA_DIR": s.map}, capture_output=True, text=True).stdout


try:
    check(api("POST", "feedback", {"soort": "bug", "tekst": "Het werkt niet"})[0] == 401, "feedback zonder inloggen geeft 401")
    check(api("GET", "beheer")[0] == 401, "beheer zonder inloggen geeft 401")
    k = {n: nieuw(n) for n in ["Anna", "Bram", "Cor", "Dirk", "Eva", "Fien", "Gijs"]}
    beheerder = terminal("beheerder", "anna")
    check("beheerder" in beheerder, "Anna is beheerder")

    # Validatie
    check(api("POST", "feedback", {"soort": "bug", "tekst": "ab"}, k["Bram"])[0] == 400, "te korte tekst geeft 400")
    check(api("POST", "feedback", {"soort": "bug", "tekst": "   \n  "}, k["Bram"])[0] == 400, "alleen spaties geeft 400")
    check(api("POST", "feedback", {"soort": "klacht", "tekst": "Een goede tekst"}, k["Bram"])[0] == 400, "onbekende soort geeft 400")
    check(api("POST", "feedback", {"tekst": "Een goede tekst"}, k["Bram"])[0] == 400, "zonder soort geeft 400")
    check(api("POST", "feedback", {"soort": "idee", "tekst": "x" * 1001}, k["Bram"])[0] == 400, "te lange tekst geeft 400")
    check(api("GET", "beheer", koek=k["Anna"])[1]["feedback"] == [], "mislukte berichten worden niet bewaard")
    code, r, _ = api("POST", "feedback", {"soort": "idee", "tekst": "Een zaak op de zolder\n\n\n\n\n\nmet een kist", "zaak": "taart", "toestel": "393x750, Chrome Android"}, k["Bram"])
    check(code == 200 and r == {"ok": True}, "goed bericht geeft ok")
    api("POST", "feedback", {"soort": "bug", "tekst": "x" * 1000, "zaak": "slecht zaak!", "toestel": "y" * 500}, k["Cor"])
    f = {x["naam"]: x for x in api("GET", "beheer", koek=k["Anna"])[1]["feedback"]}
    check(f["Bram"]["tekst"] == "Een zaak op de zolder\n\n\nmet een kist" and f["Bram"]["zaak"] == "taart" and f["Bram"]["status"] == "nieuw" and f["Bram"]["soort"] == "idee", f"tekst getrimd en bewaard ({f['Bram']})")
    check(len(f["Cor"]["tekst"]) == 1000 and f["Cor"]["zaak"] is None and len(f["Cor"]["toestel"]) == 120, "1000 tekens mag, slechte zaak weg, toestel kort")

    # Grens per speler: 10 per uur
    codes = [api("POST", "feedback", {"soort": "anders", "tekst": f"Bericht nummer {i}"}, k["Dirk"])[0] for i in range(11)]
    check(codes == [200] * 10 + [429], f"na 10 berichten per uur volgt 429 ({codes})")
    check(api("POST", "feedback", {"soort": "anders", "tekst": "Een ander mag nog wel"}, k["Eva"])[0] == 200, "de grens geldt per speler")

    # Gewone speler heeft geen toegang tot het beheer
    check(api("POST", "beheer/feedback", {"id": 1, "status": "gelezen"}, k["Bram"])[:2] == (403, {"fout": "Geen toegang."}), "gewone speler krijgt 403 bij status wijzigen")
    check(api("POST", "beheer/feedback", {"id": 1, "status": "gelezen"})[0] == 401, "zonder inloggen 401 bij status wijzigen")
    check(api("GET", "beheer", koek=k["Bram"])[0] == 403, "gewone speler krijgt 403 op beheer")

    with sync_playwright() as pw:
        br = pw.chromium.launch()
        # Echt versturen via het scherm
        pg = pagina(br, s.url, fouten, 393, 750)
        pg.on("console", lambda m: "Content Security Policy" in m.text and fouten.append(f"CSP: {m.text}"))
        account(pg, "Hanna")
        pg.click("#fbknop")
        check(pg.is_visible("#fbvorm") and pg.inner_text("#fbsoort").count("Een nieuw soort zaak") == 1 and "Iets werkt niet of ziet er raar uit" in pg.inner_text("#fbsoort"), "paneel opent met drie keuzes")
        pg.click("#fbstuur")
        check("Kies eerst" in pg.inner_text("#fbvorm .fout"), "zonder keuze komt er een vriendelijke melding")
        pg.click("#fbsoort [data-s=bug]")
        pg.fill("#fbtekst", "De wasmachine staat boven in beeld")
        check(pg.inner_text("#fbtel") == "34 / 1000", "teller telt mee")
        pg.screenshot(path=SCHERM + "feedback-393.png")
        pg.click("#fbstuur")
        pg.wait_for_selector("#fbdank:visible")
        check("Dank je! We lezen alles." in pg.inner_text("#fbdank"), "bedankt na versturen")
        pg.click("#fbtoe")
        check(not pg.is_visible("#fb"), "paneel sluit")
        # Tijdens een zaak, vanuit het dossier
        pg.evaluate("huisdoku.laad(huisdoku.ZAAK[0])")
        zaak = pg.evaluate("huisdoku.ZAAK[0].id")
        pg.click("#open")
        pg.click("#fbdos")
        pg.click("#fbsoort [data-s=idee]")
        pg.fill("#fbtekst", "Meer zaken in de keuken graag")
        pg.click("#fbstuur")
        pg.wait_for_selector("#fbdank:visible")
        pg.click("#fbtoe")
        pg.click("#fbdos")
        pg.keyboard.press("Escape")
        check(not pg.is_visible("#fb") and pg.is_visible("#dossier"), "Escape sluit alleen het paneel")
        pg.context.close()

        b = api("GET", "beheer", koek=k["Anna"])[1]
        h = [x for x in b["feedback"] if x["naam"] == "Hanna"]
        check(len(h) == 2 and h[0]["zaak"] == zaak and h[0]["soort"] == "idee" and h[1]["soort"] == "bug" and h[1]["zaak"] is None, f"admin ziet beide berichten van Hanna ({h})")
        check(re.match(r"^\d{3,4}x\d{3,4}, \w+", h[0]["toestel"] or "") is not None, f"toestel is kort ({h[0]['toestel']})")
        check(set(b["feedback"][0]) == {"id", "soort", "tekst", "zaak", "toestel", "tijd", "status", "naam"}, "velden per bericht")
        check(b["feedback"] == sorted(b["feedback"], key=lambda x: (-x["tijd"], -x["id"])), "nieuwste eerst")

        # Status wijzigen
        bid = h[0]["id"]
        check(api("POST", "beheer/feedback", {"id": bid, "status": "bezig"}, k["Anna"])[0] == 400, "onbekende status geeft 400")
        check(api("POST", "beheer/feedback", {"id": 99999, "status": "gelezen"}, k["Anna"])[0] == 404, "onbekend bericht geeft 404")
        check(api("POST", "beheer/feedback", {"id": bid, "status": "opgepakt"}, k["Anna"])[1] == {"ok": True}, "admin zet status")
        check([x["status"] for x in api("GET", "beheer", koek=k["Anna"])[1]["feedback"] if x["id"] == bid] == ["opgepakt"], "status is bewaard")

        # Een paar extra voor de beheerpagina
        api("POST", "feedback", {"soort": "bug", "tekst": "Op mijn telefoon past de kast niet in de kamer. Soms valt de figuur door de vloer.", "zaak": "vaas", "toestel": "375x667, Safari iOS"}, k["Fien"])
        api("POST", "feedback", {"soort": "anders", "tekst": "Leuk spel!\nMijn oma speelt het ook."}, k["Gijs"])
        api("POST", "beheer/feedback", {"id": b["feedback"][-1]["id"], "status": "gelezen"}, k["Anna"])

        # Beheerpagina
        def open_(koek, breedte=1200, donker=False):
            cx = br.new_context(viewport={"width": breedte, "height": 900}, color_scheme="dark" if donker else "light")
            cx.add_cookies([{"name": "huisdoku", "value": koek, "url": s.url}])
            p = cx.new_page()
            p.on("pageerror", lambda e: fouten.append(f"scriptfout: {e}"))
            p.on("console", lambda m: m.type == "error" and fouten.append(f"console: {m.text}"))
            p.on("console", lambda m: "Content Security Policy" in m.text and fouten.append(f"CSP: {m.text}"))
            p.on("request", lambda r: None if r.url.startswith(("http://localhost", "data:")) else fouten.append(f"verzoek naar buiten: {r.url}"))
            p.goto(s.url + "beheer.html")
            p.wait_for_selector("#fbl li")
            return p

        pa = open_(k["Anna"])
        check(pa.locator("#feedback").is_visible() and pa.locator("#fbl li").count() == len(api("GET", "beheer", koek=k["Anna"])[1]["feedback"]), "beheerpagina toont de feedback")
        check("Bug" in pa.inner_text("#fbtel") and "Opgepakt" in pa.inner_text("#fbtel"), "tellers per soort en status")
        pa.select_option("#fbs", "bug")
        check(pa.locator("#fbl li").count() == 3 and "van" in pa.inner_text("#fbaantal"), "filter op soort")
        pa.select_option("#fbs", "idee")
        pa.select_option("#fbt", "opgepakt")
        check(pa.locator("#fbl li").count() == 1, "filter op soort en status")
        pa.select_option("#fbs", "")
        pa.select_option("#fbt", "")
        pa.select_option("#fbl li:first-child select", "afgewezen")
        pa.wait_for_timeout(400)
        check(api("GET", "beheer", koek=k["Anna"])[1]["feedback"][0]["status"] == "afgewezen", "status wijzigen op de pagina bewaart")
        pa.evaluate("window.__tekst='';navigator.clipboard.writeText=async t=>{window.__tekst=t}")
        pa.click("#fbkopie")
        pa.wait_for_timeout(200)
        tekst = pa.evaluate("window.__tekst")
        regels = tekst.split("\n")
        check(len(regels) == pa.locator("#fbl li").count() and all(re.match(r"^\[(idee|bug|anders)\] \[(nieuw|gelezen|opgepakt|afgewezen)\] .+ \(.+\): .+", r) for r in regels), f"kopieer als tekst: een regel per bericht ({regels[:2]})")
        check("Fien" in tekst and "(De afgewogen vaas" not in tekst and "[bug] [nieuw]" in tekst, "gekopieerde tekst heeft naam en zaaktitel")
        pa.set_viewport_size({"width": 1200, "height": 1300})
        a, z = pa.locator("#feedback").bounding_box(), pa.locator("#fbl li").nth(4).bounding_box()
        pa.screenshot(path=SCHERM + "beheer-feedback-1200.png", clip={"x": 0, "y": a["y"] - 8, "width": 1200, "height": z["y"] + z["height"] - a["y"] + 16}, full_page=True)
        pa.context.close()
        smal = open_(k["Anna"], 375, True)
        check(smal.evaluate("document.documentElement.scrollWidth") <= 375, "beheer op 375 breed schuift niet opzij")
        smal.context.close()
        br.close()

    # Terminal
    uit = terminal("feedback")
    check("nieuwe berichten" in uit and "[bug] [nieuw]" in uit and "Hanna" in uit and "opgepakt" not in uit, f"node beheer.js feedback toont alleen nieuwe ({uit.splitlines()[:2]})")
    uit = terminal("feedback", "alles")
    check("berichten" in uit and "[idee] [opgepakt]" in uit, "node beheer.js feedback alles toont alles")
    check("Gebruik" in terminal("onzin") and "feedback" in terminal("onzin"), "gebruiksregel noemt feedback")

    # Account weg: feedback blijft, naamloos
    voor = len(api("GET", "beheer", koek=k["Anna"])[1]["feedback"])
    api("POST", "weg", {"wachtwoord": WW}, k["Fien"])
    na = api("GET", "beheer", koek=k["Anna"])[1]["feedback"]
    fien = [x for x in na if "kast niet" in x["tekst"]]
    check(len(na) == voor and len(fien) == 1 and fien[0]["naam"] is None, "feedback blijft na verwijderen van het account, zonder naam")
finally:
    s.uit()
klaar("feedback", fouten)
