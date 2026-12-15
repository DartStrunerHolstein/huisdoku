"""Account maken, twee toestellen, zonder internet, herstelcode, uitloggen en verwijderen."""
from playwright.sync_api import sync_playwright
from hulp import Server, account, klaar, niveau, pagina, zet_neer

fouten, s = [], Server(8771).aan()


def check(goed, wat):
    print("  ok  " if goed else "  FOUT", wat)
    if not goed:
        fouten.append(wat)


def inloggen(pg, naam, ww):
    pg.click("[data-k=in]")
    pg.fill("#pnaam", naam)
    pg.fill("#pww", ww)
    pg.click("#pga")
    pg.wait_for_timeout(900)


def status(pg, z):
    niveau(pg)
    return pg.inner_text(f'[data-z="{z}"] small')


try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        een = pagina(b, s.url, fouten)
        een.fill("#pnaam", "Tester")
        een.fill("#pww", "kort")
        een.click("#pga")
        een.wait_for_timeout(300)
        check("8 tekens" in een.inner_text("#inlog .fout"), "te kort wachtwoord wordt geweigerd")
        code = account(een)
        niveau(een); een.click('[data-z="koek"]'); een.click("#start"); zet_neer(een); een.wait_for_timeout(300)
        een.click(f'[data-w="{een.evaluate("huisdoku.G.dader")}"]'); een.click("#alz")
        een.click('[data-z="jas"]'); een.click("#start"); zet_neer(een, 2); een.wait_for_timeout(4000)

        twee = pagina(b, s.url, fouten)
        inloggen(twee, "tester", "fout-wachtwoord")
        check(twee.locator("#poort").is_visible(), "verkeerd wachtwoord komt niet binnen")
        inloggen(twee, "tester", "geheim-huis-7")
        check("Opgelost" in status(twee, "koek") and "2 van 5" in status(twee, "jas"), "voortgang staat op het tweede toestel")
        twee.click('[data-z="melk"]'); twee.click("#start"); zet_neer(twee, 2); twee.wait_for_timeout(3500)
        een.click("#huis"); een.click('[data-z="jas"]'); zet_neer(een, 3); een.wait_for_timeout(4000); een.click("#huis"); een.wait_for_timeout(200)
        check("2 van 5" in status(een, "melk") and "3 van 5" in status(een, "jas"), "twee toestellen worden samengevoegd")

        s.uit(); een.reload(); een.wait_for_timeout(1500)
        een.click('[data-z="sok"]'); een.click("#start"); zet_neer(een, 1); een.wait_for_timeout(3000); een.click("#huis"); een.wait_for_timeout(200)
        check("Geen verbinding" in een.inner_text("#accstat"), "spelen zonder verbinding")
        s.aan(); een.reload(); een.wait_for_timeout(4500)
        twee.click("#huis"); twee.reload(); twee.wait_for_timeout(1500)
        check("1 van 5" in status(twee, "sok"), "voortgang van zonder internet komt later mee")

        een.click("#uit"); een.wait_for_timeout(900)
        check(een.locator("#poort").is_visible() and een.evaluate("Object.keys(localStorage).length") == 0, "uitloggen wist het toestel")
        een.click("#vergeten"); een.fill("#pnaam", "Tester"); een.fill("#pcode", code.lower()); een.fill("#pww", "nieuw-huis-88"); een.click("#pga")
        een.wait_for_selector("#codevak:visible"); een.click("#bewaard"); een.wait_for_timeout(900)
        check("Opgelost" in status(een, "koek"), "herstelcode geeft weer toegang")
        twee.reload(); twee.wait_for_timeout(1200)
        check(twee.locator("#poort").is_visible(), "andere toestellen worden uitgelogd na herstel")
        een.click("#weg"); een.fill("#wegww", "nieuw-huis-88"); een.click("#wegvak button"); een.wait_for_timeout(900)
        check(een.locator("#poort").is_visible(), "account verwijderen")
        inloggen(een, "Tester", "nieuw-huis-88")
        check(een.locator("#poort").is_visible(), "verwijderd account bestaat niet meer")
        b.close()
finally:
    s.uit()
klaar("accounts", fouten)
