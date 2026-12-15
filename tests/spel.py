"""Alle zaken: precies één oplossing, uit te spelen tot de bekentenis, en geen afgekapte aanwijzingen.
Met PAKKET_DIR=map ook precies één oplossing voor de zaken in die pakketten."""
from playwright.sync_api import sync_playwright
import os
from hulp import UNIEK, Server, account, klaar, niveau, pagina, pakket_platen, pakket_zaken, zet_neer

AFGEKAPT = """()=>{const q=s=>document.querySelector(s),uit=[];for(const z of huisdoku.ZAAK)for(let k=0;k<3;k++){huisdoku.laad(z,k>0);q('#start')?.click();
for(const c of q('#chips').children){c.click();const e=q('#clue');if(e.scrollHeight>e.clientHeight+1)uit.push(z.id+': '+e.innerText.slice(0,80))}}return uit}"""

# Elk verhaal heeft een spoor in het huis, en elk huis is te tekenen: schuin, gedraaid en van boven
SPOREN = """()=>{const f=huisdoku,uit=[],c=f.cam,o=[c.y,c.p,c.ty,c.tp];
for(const z of f.ZAAK){if(['kamer','op','naast'].includes(z.ty)&&!z.sp)uit.push(z.id+': geen sp');if(z.sp&&!f.SPOOR[z.sp])uit.push(z.id+': spoor '+z.sp+' bestaat niet');
 f.laad(z);for(const[y,p]of[[-.42,.92],[1.2,.92],[2.9,.6],[-2,1.5707]]){c.y=c.ty=y;c.p=c.tp=p;try{f.beeld(performance.now())}catch(e){uit.push(z.id+': tekenen mislukt: '+e.message)}}}
[c.y,c.p,c.ty,c.tp]=o;return uit}"""

fouten, s = [], Server().aan()
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = pagina(b, s.url, fouten)
        account(pg)
        fouten += pg.evaluate(UNIEK, None)
        fouten += pg.evaluate(SPOREN)
        # nog eens op het gekozen figuur tikken laat het los; tikken op een tegel zet dan niemand neer
        fouten += pg.evaluate("""()=>{const f=huisdoku,uit=[];f.laad(f.ZAAK[0]);const b=()=>document.querySelector('#chips [data-i="1"]');
          b().click();if(b().getAttribute('aria-pressed')!=='true')uit.push('figuur niet gekozen');b().click();
          if(b().getAttribute('aria-pressed')!=='false')uit.push('figuur niet losgelaten');
          if(!/Tik op een figuur/.test(document.querySelector('#clue').innerText))uit.push('geen uitleg zonder figuur');return uit}""")
        # met PAKKET_DIR=... ook de zaken uit die pakketten nagerekend (de pakketten zelf staan niet in deze repo)
        if os.environ.get("PAKKET_DIR"):
            extra = pakket_zaken(os.environ["PAKKET_DIR"])
            fouten += [f"pakket: {f}" for f in pg.evaluate(UNIEK, extra)]
            # elke pakketzaak heeft een bestaand spoor (behalve bij een voorwerp) en een plaatje
            platen = pakket_platen(os.environ["PAKKET_DIR"])
            fouten += [f"pakket: {f}" for f in pg.evaluate("""([zs,pl])=>zs.flatMap(z=>[
              ...(z.ty!=='bij'&&!z.sp?[z.id+': geen sp']:[]),...(z.sp&&!huisdoku.SPOOR[z.sp]?[z.id+': spoor '+z.sp+' bestaat niet']:[]),
              ...(z.ty!=='bij'&&!pl.includes(z.id)?[z.id+': geen plaatje']:[])])""", [extra, platen])]
            print(len(extra), "pakketzaken,", len(extra) * 20, "huizen nagerekend")
        zaken = pg.evaluate("huisdoku.ZAAK.map(z=>[z.id,z.lv])")
        print(len(zaken), "zaken,", len(zaken) * 20, "huizen nagerekend")
        for zid, lv in zaken:
            if pg.locator("#home").is_hidden():
                pg.click("#huis")
                pg.wait_for_timeout(120)
            niveau(pg, min(lv, 8))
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
