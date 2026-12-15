"""Alle zaken: precies één oplossing, uit te spelen tot de bekentenis, en geen afgekapte aanwijzingen.
Met PAKKET_DIR=map ook precies één oplossing voor de zaken in die pakketten."""
from playwright.sync_api import sync_playwright
import os
from hulp import UNIEK, Server, account, klaar, niveau, pagina, pakket_zaken, zet_neer

AFGEKAPT = """()=>{const q=s=>document.querySelector(s),uit=[];for(const z of huisdoku.ZAAK)for(let k=0;k<3;k++){huisdoku.laad(z,k>0);q('#start')?.click();
for(const c of q('#chips').children){c.click();const e=q('#clue');if(e.scrollHeight>e.clientHeight+1)uit.push(z.id+': '+e.innerText.slice(0,80))}}return uit}"""

fouten, s = [], Server().aan()
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = pagina(b, s.url, fouten)
        account(pg)
        fouten += pg.evaluate(UNIEK, None)
        # met PAKKET_DIR=... ook de zaken uit die pakketten nagerekend (de pakketten zelf staan niet in deze repo)
        if os.environ.get("PAKKET_DIR"):
            extra = pakket_zaken(os.environ["PAKKET_DIR"])
            fouten += [f"pakket: {f}" for f in pg.evaluate(UNIEK, extra)]
            print(len(extra), "pakketzaken,", len(extra) * 20, "huizen nagerekend")
        zaken = pg.evaluate("huisdoku.ZAAK.map(z=>[z.id,z.lv])")
        print(len(zaken), "zaken,", len(zaken) * 20, "huizen nagerekend")
        for zid, lv in zaken:
            if pg.locator("#home").is_hidden():
                pg.click("#huis")
                pg.wait_for_timeout(120)
            niveau(pg, lv)
            pg.click(f'[data-z="{zid}"]')
            pg.click("#start")
            pg.wait_for_timeout(100)
            zet_neer(pg)
            if not pg.evaluate("huisdoku.S.klaar"):
                fouten.append(f"{zid}: goede opstelling wordt niet goedgekeurd")
                continue
            pg.click(f'[data-w="{pg.evaluate("huisdoku.G.dader")}"]')
            if "Het was" not in pg.inner_text("#slot h2"):
                fouten.append(f"{zid}: geen bekentenis")
        for w, h in ((375, 667), (393, 750), (1200, 800)):
            pg.set_viewport_size({"width": w, "height": h})
            fouten += [f"afgekapt bij {w} breed: {t}" for t in pg.evaluate(AFGEKAPT)]
            if pg.evaluate("document.documentElement.scrollWidth>innerWidth"):
                fouten.append(f"pagina te breed bij {w}")
        b.close()
finally:
    s.uit()
klaar("spel", fouten)
