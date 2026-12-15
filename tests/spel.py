"""Alle zaken: precies één oplossing, uit te spelen tot de bekentenis, en geen afgekapte aanwijzingen."""
from playwright.sync_api import sync_playwright
from hulp import Server, account, klaar, niveau, pagina, zet_neer

# Telt los van de oplosser van het spel zelf alle mogelijke opstellingen (brute kracht)
UNIEK = """()=>{const f=huisdoku,fout=[];
const tel=G=>{let t=0;const n=G.n,p=[];const go=i=>{if(i===n){if(p.slice(0,G.np).filter((_,j)=>f.isDader(G,p,j)).length===1)t++;return}
 for(const c of G.vrij){if(p.some(d=>(d/n|0)===(c/n|0)||d%n===c%n))continue;p.push(c);if(G.ks.every(k=>{const h=Math.max(k.p,k.q??0);return h!==i||f.test(G,k,p[k.p],k.q!=null?p[k.q]:0)}))go(i+1);p.pop()}};go(0);return t};
for(const z of f.ZAAK)for(let s=0;s<20;s++){const G=f.maak(s*7919+13,z),n=G?tel(G):0;if(n!==1)fout.push(`${z.id} zaadje ${s*7919+13}: ${n} oplossingen`)}
return fout}"""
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
        fouten += pg.evaluate(UNIEK)
        fouten += pg.evaluate(SPOREN)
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
