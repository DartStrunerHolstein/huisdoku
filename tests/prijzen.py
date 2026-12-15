"""Beste tijden per zaak, speeldagen, de nieuwe prijzen en de ranglijst (die laatste met een nagebootste server)."""
import json
from playwright.sync_api import sync_playwright
from hulp import Server, account, klaar, pagina, zet_neer, niveau

fouten, s = [], Server(8773).aan()


def check(goed, wat):
    print("  ok  " if goed else "  FOUT", wat)
    if not goed:
        fouten.append(wat)


o = lambda pg: pg.evaluate("huisdoku.opslag()")
stand = lambda pg: pg.evaluate("fetch('api/stand').then(r=>r.json())")

LIJST = {
    "lijst": [{"naam": f"Speler{i}", "zaken": 20 - i, "punten": 400 - i * 20, "tijd": 4000 - i * 300, "zonderHint": 3, "prijzen": 5, "ik": False} for i in range(1, 6)]
    + [{"naam": "Tester", "zaken": 3, "punten": 60, "tijd": 840, "zonderHint": 2, "prijzen": 1, "ik": True}],
    "ik": {"plek": 6, "naam": "Tester", "zaken": 3, "punten": 60, "tijd": 840, "zonderHint": 2, "prijzen": 1, "zichtbaar": True},
    "totaal": 6,
}

try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = pagina(b, s.url, fouten)
        account(pg)

        # 1. een zaak oplossen vult uit en dagen, en die gaan mee naar de server
        niveau(pg, 5); pg.click('[data-z="koek"]'); pg.click("#start"); pg.wait_for_timeout(1300); zet_neer(pg); pg.wait_for_timeout(300)
        pg.click(f'[data-w="{pg.evaluate("huisdoku.G.dader")}"]')
        d = o(pg)
        u = d.get("uit", {}).get("koek", {})
        check(u.get("t", 0) > 0 and u.get("z") == 1 and u.get("r") == 1, f"uitslag van de zaak staat erin: {u}")
        vandaag = pg.evaluate("(()=>{const d=new Date();return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`})()")
        check(d.get("dagen") == {vandaag: 1}, f"vandaag staat bij de speeldagen: {d.get('dagen')}")
        pg.wait_for_timeout(3500)
        sd = stand(pg)["data"]
        check(sd.get("uit", {}).get("koek") == u and vandaag in sd.get("dagen", {}), "uit en dagen gaan mee naar de server")
        check(pg.evaluate("Object.keys(huisdoku.pakket())").count("uit") == 1, "pakket bevat uit")

        # 2. samenvoegen: laagste tijd, eens gelukt blijft gelukt, rommel telt niet
        pg.evaluate("huisdoku.voegSamen({uit:{jas:{t:500,z:0,r:1}}})")
        pg.evaluate("huisdoku.voegSamen({uit:{jas:{t:900,z:0,r:0}}})")
        check(o(pg)["uit"]["jas"] == {"t": 500, "z": 0, "r": 1}, "hogere tijd van elders verandert niets")
        pg.evaluate("huisdoku.voegSamen({uit:{jas:{t:200,z:1,r:0},onzin:{t:3},melk:{t:2.5,z:'1',r:7},sok:[1]},dagen:{'2026-01-02':1,'gisteren':1,'2026-1-3':1}})")
        d = o(pg)
        check(d["uit"]["jas"] == {"t": 200, "z": 1, "r": 1}, f"laagste tijd en hoogste vlaggen winnen: {d['uit']['jas']}")
        check("onzin" not in d["uit"] and d["uit"].get("melk", {}).get("t", 0) == 0 and d["uit"].get("melk", {}).get("z", 0) == 0, "onbekende zaken en rare getallen worden genegeerd")
        check(sorted(d["dagen"]) == sorted(["2026-01-02", vandaag]), f"alleen echte datums komen bij de dagen: {d['dagen']}")
        check(d["uit"]["koek"]["t"] == u["t"], "eigen tijd blijft staan")

        # 3. prijzen die je al verdiend hebt komen ook na samenvoegen
        check(not d.get("prijs", {}).get("tien") and not d.get("prijs", {}).get("trouw"), "tien en trouw nog niet verdiend")
        ids = pg.evaluate("huisdoku.ZAAK.slice(0,10).map(z=>z.id)")
        pg.evaluate("ids=>huisdoku.voegSamen({op:Object.fromEntries(ids.map(i=>[i,1])),dagen:Object.fromEntries([1,2,3,4,5,6,7].map(n=>['2026-02-0'+n,1]))})", ids)
        d = o(pg)
        check(d["prijs"].get("tien") == 1 and d["prijs"].get("trouw") == 1 and not d["prijs"].get("alles"), f"tien en trouw verdiend, alles nog niet: {d['prijs']}")
        pg.click("#huis"); pg.wait_for_timeout(300)
        check("van 16" in pg.inner_text("#prijzen h2") and pg.locator("#prijs figure").count() == 16, "prijzenkast toont 16 prijzen")
        pg.wait_for_timeout(3500)
        check(stand(pg)["data"].get("prijs", {}).get("trouw") == 1, "nieuwe prijzen gaan mee naar de server")

        # oude spelers: een opgeloste zaak zonder uitslag krijgt er een
        pg.evaluate("""()=>{const k='huisdoku:tester',d=JSON.parse(localStorage[k]);d.st.melk={seed:1,S:{p:[0,1,2,3,4],nt:[{},{},{},{},{}],h:[],klaar:2,t:Date.parse('2026-03-04T12:00:00'),tijd:321,hi:1}};delete d.uit.melk;localStorage[k]=JSON.stringify(d)}""")
        pg.reload(); pg.wait_for_timeout(1500)
        d = o(pg)
        check(d["uit"].get("melk") == {"t": 321, "z": 0, "r": 1} and "2026-03-04" in d["dagen"], f"oude opgeloste zaak wordt aangevuld: {d['uit'].get('melk')}")

        # 4. ranglijst: als de server even faalt, blijft het netjes
        pg.route('**/api/ranglijst', lambda r: r.fulfill(status=500, content_type='application/json', body='{"fout":"stuk"}'))
        pg.reload(); pg.wait_for_timeout(1500)
        check(pg.locator("#rang table").count() == 0 and "ranglijst" in pg.inner_text("#rangl").lower(), f"zonder ranglijst op de server een vriendelijke regel: {pg.inner_text('#rangl')}")
        check(pg.locator("#rangzie").is_hidden(), "schakelaar verborgen zonder ranglijst")

        # en met een nagebootste server
        posts = []
        pg.route("**/api/ranglijst", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(LIJST)))
        pg.route("**/api/zichtbaar", lambda r: (posts.append(r.request.post_data_json), r.fulfill(status=200, content_type="application/json", body=json.dumps({"zichtbaar": r.request.post_data_json["zichtbaar"]}))))
        pg.reload(); pg.wait_for_timeout(1500)
        check(pg.locator("#rang tbody tr").count() == 6, "zes rijen in de ranglijst")
        check("Tester" in pg.inner_text("#rang tr.ik") and "14 min" in pg.inner_text("#rang tr.ik"), "eigen rij gemarkeerd, tijd netjes")
        check("1 u 2 min" in pg.inner_text("#rang tbody tr:first-child"), "uren en minuten")
        pg.click("#rangzie")
        pg.wait_for_timeout(400)
        check(posts == [{"zichtbaar": False}], f"schakelaar stuurt zichtbaar: {posts}")
        # niet in de top: eigen rij eronder met plek
        buiten = {**LIJST, "lijst": LIJST["lijst"][:5], "ik": {**LIJST["ik"], "plek": 77}, "totaal": 90}
        pg.unroute("**/api/ranglijst")
        pg.route("**/api/ranglijst", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(buiten)))
        pg.reload(); pg.wait_for_timeout(1500)
        check(pg.inner_text("#rang tr.ik td").strip() == "77" and pg.locator("#rang tr.gat").count() == 1, "buiten de top staat je eigen plek eronder")
        check("90" in pg.inner_text("#rangl p"), "totaal staat eronder")
        if pg.evaluate("document.documentElement.scrollWidth>innerWidth"):
            fouten.append("pagina te breed")
        b.close()
finally:
    s.uit()
klaar("prijzen", fouten)
