"""Veel spelers tegelijk. Gebruik: python3 tests/druk.py [aantal], standaard 20."""
import subprocess, sys
from hulp import WORTEL, Server

s = Server(8772).aan()
try:
    sys.exit(subprocess.run(["node", str(WORTEL / "tests/druk.js"), s.url, sys.argv[1] if len(sys.argv) > 1 else "20"]).returncode)
finally:
    s.uit()
