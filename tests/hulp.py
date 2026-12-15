"""Gedeelde hulp: start de server op een lege tijdelijke map en bedient het spel in een onzichtbare browser."""
import os, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

WORTEL = Path(__file__).resolve().parent.parent


class Server:
    def __init__(self, poort=8770, pakketten=None, log=None):
        self.poort, self.map = poort, tempfile.mkdtemp(prefix="huisdoku-test-")
        self.url = f"http://localhost:{poort}/huisdoku/"
        # zonder pakketten een lege map, zodat echte pakketten naast de app nooit in een test belanden
        self.env = {**os.environ, "DATA_DIR": self.map, "PORT": str(poort), "IP": "127.0.0.1", "PAKKET_DIR": str(pakketten or os.path.join(self.map, "geen-pakketten"))}
        self.p, self.log = None, log

    def aan(self):
        fout = open(self.log, "w") if self.log else None
        self.p = subprocess.Popen(["node", "server.js"], cwd=WORTEL, env=self.env, stdout=subprocess.DEVNULL, stderr=fout)
        for _ in range(50):
            try:
                urllib.request.urlopen(self.url + "api/gezond", timeout=1)
                return self
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("De server start niet")

    def uit(self):
        if self.p:
            self.p.terminate()
            self.p.wait()
            self.p = None


# Telt los van de oplosser van het spel zelf alle mogelijke opstellingen (brute kracht). Zonder lijst: alle zaken in het spel.
UNIEK = """(zs)=>{const f=huisdoku,fout=[];
// telt alle oplossingen; wie de minste plekken over heeft, komt eerst aan de beurt
const tel=G=>{let t=0;const n=G.n,p=Array(n).fill(-1),rij=new Set(),kol=new Set();
 const dom=G.ids.map((_,i)=>G.vrij.filter(c=>G.ks.every(k=>k.p!==i||k.q!=null||f.test(G,k,c,0))));
 const volg=[...dom.keys()].sort((a,b)=>dom[a].length-dom[b].length),bi=G.ks.filter(k=>k.q!=null);
 const go=d=>{if(t>1)return;if(d===n){if(p.slice(0,G.np).filter((_,j)=>f.isDader(G,p,j)).length===1)t++;return}const i=volg[d];
  for(const c of dom[i]){const r=c/n|0,k=c%n;if(rij.has(r)||kol.has(k))continue;p[i]=c;
   if(bi.every(x=>(x.p!==i&&x.q!==i)||p[x.p]<0||p[x.q]<0||f.test(G,x,p[x.p],p[x.q]))){rij.add(r);kol.add(k);go(d+1);rij.delete(r);kol.delete(k)}p[i]=-1}};go(0);return t};
for(const z of zs||f.ZAAK)for(let s=0;s<20;s++){const G=f.maak(s*7919+13,z),n=G?tel(G):0;if(n!==1)fout.push(`${z.id} zaadje ${s*7919+13}: ${n} oplossingen`)}
return fout}"""


def pakket_platen(map_):
    """De namen van alle plaatjes uit de pakketbestanden in een map."""
    import json
    return [k for f in sorted(Path(map_).glob("*.json")) for k in json.loads(f.read_text(encoding="utf-8")).get("platen", {})]


def pakket_zaken(map_):
    """Alle zaken uit de pakketbestanden in een map (voor de controle op precies één oplossing)."""
    import json
    uit = []
    for f in sorted(Path(map_).glob("*.json")):
        uit += json.loads(f.read_text(encoding="utf-8")).get("zaken", [])
    return uit


def pagina(browser, url, fouten, breedte=393, hoogte=750):
    """Nieuw 'toestel': eigen cookies en opslag. Scriptfouten en verzoeken naar buiten komen in `fouten`."""
    cx = browser.new_context(viewport={"width": breedte, "height": hoogte})
    pg = cx.new_page()
    pg.on("pageerror", lambda e: fouten.append(f"scriptfout: {e}"))
    pg.on("request", lambda r: None if r.url.startswith(("http://localhost", "data:", "blob:")) else fouten.append(f"verzoek naar buiten: {r.url}"))
    pg.goto(url)
    pg.wait_for_timeout(600)
    return pg


def account(pg, naam="Tester", ww="geheim-huis-7"):
    pg.fill("#pnaam", naam)
    pg.fill("#pww", ww)
    pg.click("#pga")
    pg.wait_for_selector("#codevak:visible")
    code = pg.inner_text("#code")
    pg.click("#bewaard")
    pg.wait_for_timeout(400)
    return code


def niveau(pg, lv=5):
    """Klapt op de startpagina het niveau open (een open niveau klik je dicht, dus alleen als het nog dicht is)."""
    kaart = pg.locator(f'[data-lv="{lv}"]')
    if kaart.get_attribute("aria-expanded") == "true":
        return
    ander = pg.locator('#nivo [aria-expanded="true"]')
    if ander.count():
        ander.click()
    kaart.click()


def zet_neer(pg, aantal=None):
    """Zet de eerste `aantal` figuren (of iedereen) op hun goede tegel, door echt te tikken."""
    for i, c in list(enumerate(pg.evaluate("huisdoku.G.sol")))[:aantal]:
        x, y = pg.evaluate("c=>{const n=huisdoku.G.n,q=huisdoku.P(c%n+.5,(c/n|0)+.5),r=document.querySelector('#cv').getBoundingClientRect();return[q[0]+r.left,q[1]+r.top]}", c)
        pg.evaluate("i=>{const b=document.querySelector(`#chips [data-i='${i}']`);if(b.getAttribute('aria-pressed')!=='true')b.click()}", i)
        pg.mouse.click(x, y)


def klaar(naam, fouten):
    print(f"{naam}: " + ("GOED" if not fouten else f"{len(fouten)} FOUT"))
    for f in fouten:
        print("  -", f)
    sys.exit(1 if fouten else 0)
