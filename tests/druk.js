'use strict';
// N spelers: account maken, pagina laden, 25 keer opslaan zoals tijdens het spelen, opnieuw inloggen en eigen voortgang controleren
const [U, N] = [process.argv[2], +process.argv[3]], slaap = ms => new Promise(r => setTimeout(r, ms)), tijd = {}; let fout = 0;
const doe = async (wat, pad, ip, o = {}) => {
  const a = performance.now(), r = await fetch(U + pad, { ...o, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip, ...o.headers } }), t = await r.text();
  (tijd[wat] ??= []).push(performance.now() - a); if (!r.ok) { fout++; console.log(wat, r.status, t.slice(0, 90)) } return [r, t];
};
const koek = r => r.headers.get('set-cookie').split(';')[0];
(async () => {
  const uit = await Promise.all([...Array(N)].map(async (_, i) => {
    const ip = `10.0.${i >> 8}.${i & 255}`, naam = 'speler' + i + 'x', wachtwoord = 'geheim-huis-' + i + 'q'; await doe('pagina', '', ip);
    const [r] = await doe('account', 'api/account', ip, { method: 'POST', body: JSON.stringify({ naam, wachtwoord }) }), c = koek(r); let rev = 0;
    for (let k = 1; k <= 25; k++) { const [, t] = await doe('opslaan', 'api/stand', ip, { method: 'PUT', headers: { cookie: c }, body: JSON.stringify({ rev, data: { naam, k, vul: 'x'.repeat(9000) } }) }); rev = JSON.parse(t).rev; await slaap(200 + Math.random() * 300) }
    const [l] = await doe('inloggen', 'api/in', ip, { method: 'POST', body: JSON.stringify({ naam, wachtwoord }) }), [, d] = await doe('ophalen', 'api/stand', ip, { headers: { cookie: koek(l) } }), j = JSON.parse(d);
    return j.rev === 25 && j.data.naam === naam && j.data.k === 25;
  }));
  const goed = uit.filter(Boolean).length; console.log(`druk: ${goed} van ${N} spelers hebben hun eigen voortgang terug, ${fout} fouten`);
  for (const k in tijd) { const l = tijd[k].sort((a, b) => a - b); console.log(' ', k.padEnd(9), 'midden', l[l.length >> 1].toFixed(0) + ' ms, traagste', l.at(-1).toFixed(0) + ' ms') }
  process.exit(goed === N && !fout ? 0 : 1);
})();
