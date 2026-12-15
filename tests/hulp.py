"""Gedeelde hulp: start de server op een lege tijdelijke map en bedient het spel in een onzichtbare browser."""
import os, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

WORTEL = Path(__file__).resolve().parent.parent


class Server:
    def __init__(self, poort=8770):
        self.poort, self.map = poort, tempfile.mkdtemp(prefix="huisdoku-test-")
        self.url = f"http://localhost:{poort}/huisdoku/"
        self.env = {**os.environ, "DATA_DIR": self.map, "PORT": str(poort), "IP": "127.0.0.1"}
        self.p = None

    def aan(self):
        self.p = subprocess.Popen(["node", "server.js"], cwd=WORTEL, env=self.env, stdout=subprocess.DEVNULL)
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
        pg.evaluate("i=>document.querySelector(`#chips [data-i='${i}']`).click()", i)
        pg.mouse.click(x, y)


def klaar(naam, fouten):
    print(f"{naam}: " + ("GOED" if not fouten else f"{len(fouten)} FOUT"))
    for f in fouten:
        print("  -", f)
    sys.exit(1 if fouten else 0)
