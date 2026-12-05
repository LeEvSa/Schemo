// Tests du moteur de disposition (hors navigateur, mesure approximative du texte).
import { createTab, createNode, createEdge, createGroup, canLink, deleteItems, normalizeDoc, serializeDoc } from '../src/model.js';
import { computeLayout } from '../src/layout/engine.js';
import { timelineGeometry } from '../src/render/draw.js';
import { approxMeasurer } from '../src/layout/sizing.js';
import { parseDate, parseSpan, chronoOrder } from '../src/layout/dates.js';

const measure = approxMeasurer();
let failures = 0;
const check = (cond, msg) => { if (!cond) { failures++; console.log('  ÉCHEC :', msg); } };

function overlaps(L) {
  const ns = [...L.nodes.values()];
  const bad = [];
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    const a = ns[i], b = ns[j];
    if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 0.5 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 - 0.5) bad.push([a.id, b.id]);
  }
  return bad;
}

function build(spec) {
  const t = createTab('test');
  const ids = {};
  for (const name of spec.nodes) ids[name] = createNode(t, { title: name }).id;
  for (const [a, b] of spec.edges || []) createEdge(t, ids[a], ids[b]);
  return { t, ids };
}

async function run(name, spec, expect) {
  const { t, ids } = build(spec);
  if (spec.setup) spec.setup(t, ids);
  const t0 = performance.now();
  const L = await computeLayout(t, measure, {});
  const ms = (performance.now() - t0).toFixed(0);
  const roles = {};
  for (const [nm, id] of Object.entries(ids)) { const n = L.nodes.get(id); roles[nm] = n ? n.ctx.role : '(caché)'; }
  const ov = overlaps(L);
  console.log(`• ${name} (${ms} ms) bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(ov.length === 0, `${name} : ${ov.length} chevauchements`);
  if (expect) expect(L, ids, roles);
  return { L, ids, roles, t };
}

await run('cycle de l’exemple (1→3, 3→2, 2→1)', { nodes: ['Case 1', 'Case 2', 'Case 3'], edges: [['Case 1', 'Case 3'], ['Case 3', 'Case 2'], ['Case 2', 'Case 1']] },
  (L, ids, r) => {
    check(Object.values(r).every((x) => x === 'cycle'), 'tout en cycle : ' + JSON.stringify(r));
    const arcs = [...L.edges.values()].filter((e) => e.hint && e.hint.kind === 'arc').length;
    check(arcs === 3, 'trois arcs, trouvé ' + arcs);
  });

await run('cycle + case 4 sous case 3', { nodes: ['Case 1', 'Case 2', 'Case 3', 'Case 4'], edges: [['Case 1', 'Case 3'], ['Case 3', 'Case 2'], ['Case 2', 'Case 1'], ['Case 3', 'Case 4']] },
  (L, ids, r) => {
    check(r['Case 4'] === 'ray', 'case 4 en rayon : ' + r['Case 4']);
    const c = ['Case 1', 'Case 2', 'Case 3'].map((n) => L.nodes.get(ids[n]));
    const cx = c.reduce((s, n) => s + n.x, 0) / 3, cy = c.reduce((s, n) => s + n.y, 0) / 3;
    const n3 = L.nodes.get(ids['Case 3']), n4 = L.nodes.get(ids['Case 4']);
    check(Math.hypot(n4.x - cx, n4.y - cy) > Math.hypot(n3.x - cx, n3.y - cy), 'case 4 plus loin du centre que case 3');
  });

await run('chaîne → processus', { nodes: ['A', 'B', 'C', 'D'], edges: [['A', 'B'], ['B', 'C'], ['C', 'D']] },
  (L, ids, r) => {
    check(Object.values(r).every((x) => x === 'chain'), 'tout en chaîne');
    check(L.nodes.get(ids.A).x < L.nodes.get(ids.B).x, 'A à gauche de B');
  });

await run('long processus (12) → serpentin', { nodes: Array.from({ length: 12 }, (_, i) => 'Étape ' + (i + 1)), edges: Array.from({ length: 11 }, (_, i) => ['Étape ' + (i + 1), 'Étape ' + (i + 2)]) },
  (L, ids) => { check(L.bbox.w < 1300, 'largeur raisonnable : ' + L.bbox.w); });

await run('arbre → hiérarchie', { nodes: ['Patron', 'A', 'B', 'C', 'A1', 'A2', 'B1'], edges: [['Patron', 'A'], ['Patron', 'B'], ['Patron', 'C'], ['A', 'A1'], ['A', 'A2'], ['B', 'B1']] },
  (L, ids, r) => {
    check(Object.values(r).every((x) => x === 'tree'), 'tout en arbre');
    check(L.nodes.get(ids.Patron).y < L.nodes.get(ids.A).y, 'patron au-dessus');
  });

await run('arbre large (10 feuilles) → suspendu', { nodes: ['Chef', ...Array.from({ length: 10 }, (_, i) => 'Membre ' + i)], edges: Array.from({ length: 10 }, (_, i) => ['Chef', 'Membre ' + i]) },
  (L) => { const hang = [...L.edges.values()].filter((e) => e.hint && e.hint.kind === 'hang').length; check(hang === 10, 'feuilles suspendues : ' + hang); });

await run('losange (DAG) → couches ELK', { nodes: ['Début', 'Gauche', 'Droite', 'Fin'], edges: [['Début', 'Gauche'], ['Début', 'Droite'], ['Gauche', 'Fin'], ['Droite', 'Fin']] },
  (L, ids, r) => { check(Object.values(r).every((x) => x === 'layered'), 'couches : ' + JSON.stringify(r)); });

await run('mélange : processus avec une boucle', { nodes: ['Début', 'Vérifier', 'Corriger', 'Retester', 'Fin'], edges: [['Début', 'Vérifier'], ['Vérifier', 'Corriger'], ['Corriger', 'Retester'], ['Retester', 'Vérifier'], ['Retester', 'Fin']] },
  (L, ids, r) => { check(r['Vérifier'] === 'cycle' || r['Vérifier'] === 'layered', 'rôle vérifier : ' + r['Vérifier']); console.log('   rôles', JSON.stringify(r)); });

await run('deux cycles reliés', { nodes: ['a1', 'a2', 'a3', 'b1', 'b2', 'b3'], edges: [['a1', 'a2'], ['a2', 'a3'], ['a3', 'a1'], ['b1', 'b2'], ['b2', 'b3'], ['b3', 'b1'], ['a2', 'b1']] },
  (L, ids, r) => { console.log('   rôles', JSON.stringify(r)); });

await run('cases isolées', { nodes: ['x', 'y', 'z'] });

const framed = {};
await run('cadres', { nodes: ['p1', 'p2', 'p3', 'q1', 'q2', 'r'], edges: [['p1', 'p2'], ['p2', 'p3'], ['q1', 'q2'], ['p3', 'q1'], ['r', 'p1']],
  setup: (t, ids) => {
    const g1 = createGroup(t, { title: 'Phase 1' }), g2 = createGroup(t, { title: 'Phase 2' });
    t.nodes[ids.p1].group = g1.id; t.nodes[ids.p2].group = g1.id; t.nodes[ids.p3].group = g1.id;
    t.nodes[ids.q1].group = g2.id; t.nodes[ids.q2].group = g2.id;
    framed[g1.id] = ['p1', 'p2', 'p3'];
    framed[g2.id] = ['q1', 'q2'];
  } },
  (L, ids) => {
    check(L.groups.size === 2, 'deux cadres');
    for (const [gid, names] of Object.entries(framed)) {
      const g = L.groups.get(gid);
      for (const nm of names) {
        const n = L.nodes.get(ids[nm]);
        check(n.x - n.w / 2 >= g.x && n.x + n.w / 2 <= g.x + g.w && n.y - n.h / 2 >= g.y && n.y + n.h / 2 <= g.y + g.h, `${nm} dans son cadre`);
      }
    }
  });

await run('cadre replié', { nodes: ['a', 'b', 'c', 'd'], edges: [['a', 'b'], ['b', 'c'], ['c', 'd']],
  setup: (t, ids) => { const g = createGroup(t, { title: 'Milieu', collapsed: true }); t.nodes[ids.b].group = g.id; t.nodes[ids.c].group = g.id; } },
  (L, ids, r) => { check(r.b === '(caché)', 'b caché'); check(L.edges.size === 2, 'flèches remappées : ' + L.edges.size); });

await run('épinglée', { nodes: ['A', 'B', 'C'], edges: [['A', 'B'], ['B', 'C']], setup: (t, ids) => { t.nodes[ids.B].pin = { x: 500, y: 400 }; } },
  (L, ids) => { const b = L.nodes.get(ids.B); check(b.x === 500 && b.y === 400, 'B reste à sa place'); });

for (const shape of ['cycle', 'hierarchy', 'process', 'list', 'pyramid', 'radial', 'timeline']) {
  await run('forme imposée ' + shape, { nodes: ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq'], edges: [['Un', 'Deux'], ['Un', 'Trois'], ['Trois', 'Quatre']], setup: (t) => { t.settings.shape = shape; } });
}

// gros diagramme : 220 cases, structure mixte
{
  const t = createTab('gros');
  const ids = [];
  for (let i = 0; i < 220; i++) ids.push(createNode(t, { title: 'Case numéro ' + i, desc: i % 7 === 0 ? '- détail un\n- détail deux' : '' }).id);
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 1; i < 220; i++) if (rnd() < 0.85) createEdge(t, ids[Math.floor(rnd() * i)], ids[i]);
  for (let k = 0; k < 8; k++) { const a = Math.floor(rnd() * 220), b = Math.floor(rnd() * 220); if (a !== b) createEdge(t, ids[a], ids[b]); }
  const t0 = performance.now();
  const L = await computeLayout(t, measure, {});
  const ov = overlaps(L);
  console.log(`• gros diagramme 220 cases (${(performance.now() - t0).toFixed(0)} ms) bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(ov.length === 0, 'gros : ' + ov.length + ' chevauchements');
  // stabilité : on recalcule avec les positions précédentes, rien ne doit bouger
  const { positionsOf } = await import('../src/layout/engine.js');
  t.positions = positionsOf(L);
  const L2 = await computeLayout(t, measure, {});
  let moved = 0;
  for (const [id, n] of L2.nodes) { const p = L.nodes.get(id); if (Math.hypot(p.x - n.x, p.y - n.y) > 1) moved++; }
  check(moved === 0, 'stabilité : ' + moved + ' cases ont bougé');
}

// dates et chronologie
{
  const earlier = (a, b) => check(parseDate(a) < parseDate(b), `date : ${a} avant ${b}`);
  for (const [a, b] of [
    ['2026-03-15', '2026-03-16'], ['2026-03', '2026-04-01'], ['1967', '2026'], ['2025-12-31', '2026'], ['15/03/2026', '16/03/2026'], ['31/12/2025', '01/01/2026'],
    ['12/25/2025', '01/01/2026'], ['mars 2026', 'avril 2026'], ['15 mars 2026', '2 avril 2026'], ['1er mai 2026', '2 mai 2026'], ['March 15, 2026', 'April 2, 2026'], ['Sept. 2026', 'Octobre 2026'],
    ['Décembre 2025', 'janvier 2026'], ['T1 2026', 'T2 2026'], ['Q4 2025', 'Q1 2026'], ['printemps 2026', 'été 2026'], ['500 av. J.-C.', '100 av. J.-C.'], ['100 av. J.-C.', '100'], ['-500', '1967'],
    ['Jour 2', 'Jour 10'], ['Semaine 9', 'Semaine 12'], ['9h30', '14h'], ['2026-03-15 9h', '2026-03-15 14:30'],
  ]) earlier(a, b);
  for (const none of ['', '   ', 'bientôt', 'plus tard']) check(parseDate(none) === null, `pas une date : « ${none} »`);
  // périodes : [texte, même début que, même fin que]
  const K = (y, m = 1, d = 1) => parseSpan(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`).start;
  const yearEnd = (y) => K(y, 12, 31);
  for (const [txt, s, e] of [
    ['de l\'an 2000 à l\'an 2010', K(2000), yearEnd(2010)], ['De l’an 2000 à l’an 2010', K(2000), yearEnd(2010)], ['l\'an 2000 à l\'an 2010', K(2000), yearEnd(2010)],
    ['de 2000 à 2010', K(2000), yearEnd(2010)], ['2000 à 2010', K(2000), yearEnd(2010)], ['2000-2010', K(2000), yearEnd(2010)], ['2000–2010', K(2000), yearEnd(2010)], ['2000 - 2010', K(2000), yearEnd(2010)],
    ['2000 au 2010', K(2000), yearEnd(2010)], ['de 2000 jusqu\'à 2010', K(2000), yearEnd(2010)], ['de 2000 jusqu’en 2010', K(2000), yearEnd(2010)], ['entre 2000 et 2010', K(2000), yearEnd(2010)],
    ['from 2000 to 2010', K(2000), yearEnd(2010)], ['between 2000 and 2010', K(2000), yearEnd(2010)], ['2000 → 2010', K(2000), yearEnd(2010)], ['2000..2010', K(2000), yearEnd(2010)], ['2010 à 2000', K(2000), yearEnd(2010)],
    ['1990-95', K(1990), yearEnd(1995)], ['de 1995 à 02', K(1995), yearEnd(2002)],
    ['du 3 au 15 mars 2026', K(2026, 3, 3), K(2026, 3, 15)], ['3 au 15 mars 2026', K(2026, 3, 3), K(2026, 3, 15)], ['du 3 mars au 15 avril 2026', K(2026, 3, 3), K(2026, 4, 15)],
    ['mars à juin 2026', K(2026, 3), K(2026, 6, 31)], ['mars-juin 2026', K(2026, 3), K(2026, 6, 31)], ['de mars 2020 à juin 2021', K(2020, 3), K(2021, 6, 31)], ['T1 à T3 2026', K(2026, 1), K(2026, 9, 31)],
    ['2026-03-15 au 2026-04-02', K(2026, 3, 15), K(2026, 4, 2)], ['15/03/2026 - 02/04/2026', K(2026, 3, 15), K(2026, 4, 2)],
    ['années 1990', K(1990), yearEnd(1999)], ['les années 90', K(1990), yearEnd(1999)], ['1990s', K(1990), yearEnd(1999)], ['XXe siècle', K(1901), yearEnd(2000)], ['20e siècle', K(1901), yearEnd(2000)], ['xixe siècle', K(1801), yearEnd(1900)],
  ]) {
    const sp = parseSpan(txt);
    check(sp && sp.start === s && Math.floor(sp.end) === Math.floor(e), `période « ${txt} » : ${JSON.stringify(sp)}, voulu ${s} → ${e}`);
  }
  for (const txt of ['depuis 2010', 'since 2010', '2010 à aujourd\'hui', '2010 à maintenant', '2010 - présent', '2010 to now', '2010 -', '2010 à nos jours']) {
    const sp = parseSpan(txt);
    check(sp && sp.start === K(2010) && sp.end === Infinity, `période en cours « ${txt} » : ${JSON.stringify(sp)}`);
  }
  check(parseSpan('500 à 400 av. J.-C.').start < parseSpan('400 av. J.-C.').start && parseSpan('500 à 400 av. J.-C.').end > parseSpan('400 av. J.-C.').start, 'période avant J.-C.');
  check(parseSpan('100 av. J.-C. à 100').start < 0 && parseSpan('100 av. J.-C. à 100').end > 0, 'période de part et d\'autre de l\'an 1');
  check(parseSpan('de 14h à 16h').start < parseSpan('de 14h à 16h').end && parseSpan('de 14h à 16h').end < 1, 'période d\'heures');
  check(Math.floor(parseSpan('15 mars 2026 de 9h à 11h').start) === K(2026, 3, 15), 'heures d\'une journée');
  const P = (t) => parseSpan(t).start;
  check(P('An 2') < P('été An 2') && P('été An 2') < P('An 3') && P('juin an 2') === P('été An 2') && P('15 juin an 2') > P('juin an 2'), 'saison / mois de l’an 2 : entre l’an 2 et l’an 3');
  check(P('T2 an 3') > P('An 3') && P('summer year 2') === P('été an 2') && P('juin de l’année 3') > P('An 3') && P('mai de l\'an 2000') > P('2000'), 'année annoncée par un mot (an, année, year)');
  check(parseSpan('Jour 3 à 5').start < parseSpan('Jour 4').start && parseSpan('Jour 3 à 5').end > parseSpan('Jour 4').start, 'jours');
  // ce qui ne doit surtout pas devenir une période
  for (const one of ['2026-03', '2026-03-15', '2000-10', 'mars 2026', '1967', '15 mars 2026', 'T1 2026', '500 av. J.-C.', 'Sept. 2026', '2026-03-15 14:30']) check(parseSpan(one) && parseSpan(one).end === null, `date simple : « ${one} » : ${JSON.stringify(parseSpan(one))}`);
  for (const none of ['il y a longtemps', 'une date à la main', 'de temps en temps']) check(parseSpan(none) === null, `pas une date : « ${none} »`);
  // mois/année, jour/mois, année à deux chiffres, milliers avec une espace, heures
  check(parseDate('03/2026') === parseDate('mars 2026') && parseDate('3/2026') === parseDate('mars 2026'), 'mois/année');
  for (const [a, b] of [['12/2025', '01/2026'], ['1967', '03/2026'], ['15/03', '16/03'], ['31/01', '01/02'], ['5 000 av. J.-C.', '500 av. J.-C.']]) earlier(a, b);
  const q = parseSpan('03/2026 à 06/2026');
  check(q && q.start === K(2026, 3) && Math.floor(q.end) === K(2026, 6, 31), 'période mois/année : ' + JSON.stringify(q));
  check(parseDate('03/15') === parseDate('15/03'), 'mois/jour quand le 2e nombre n\'est pas un mois');
  check(parseDate('mai 68') === parseDate('mai 1968'), 'année à deux chiffres');
  check(parseDate('5 000 av. J.-C.') === parseDate('5000 av. J.-C.'), 'milliers avec une espace');
  check(parseDate('8 hommes') === parseDate('8'), 'un mot en h n\'est pas une heure');
  check(parseDate('10 heures 30') === parseDate('10h30') && parseDate('10 heures') === parseDate('10h'), 'heures écrites en toutes lettres');
  const ord = (list) => chronoOrder(list.map((_, i) => i), (i) => list[i]).map((i) => list[i]).join('|');
  check(ord(['de 2000 à 2010', '2005', '1999', 'de 2000 à 2003']) === '1999|de 2000 à 2003|de 2000 à 2010|2005', 'périodes : par début puis fin : ' + ord(['de 2000 à 2010', '2005', '1999', 'de 2000 à 2003']));
  const order = (list) => chronoOrder(list.map((_, i) => i), (i) => list[i]).map((i) => list[i]).join('|');
  check(order(['2026', '1967', '2000']) === '1967|2000|2026', 'classé par date');
  check(order(['2000', '', '1967']) === '1967|2000|', 'sans date : reste après la précédente');
  check(order(['', 'a', '']) === '|a|', 'aucune date : ordre gardé');

  const t = createTab('chrono');
  t.settings.shape = 'timeline';
  const dates = ['2026-05-04', '2026-03-02', '', '2026-04-15', 'une très longue date écrite à la main', '2026-06-01'];
  const ids = dates.map((date, i) => createNode(t, { title: 'Étape ' + i, date }).id);
  let L = await computeLayout(t, measure, {});
  const xOf = (i) => L.nodes.get(ids[i]).x;
  check(xOf(1) < xOf(3) && xOf(3) < xOf(0) && xOf(0) < xOf(5), 'chronologie : ordre des dates de gauche à droite');
  check(overlaps(L).length === 0, 'chronologie : pas de chevauchement');
  check(L.timelines.length === 1 && L.timelines[0].members.length === dates.length, 'chronologie : une ligne, tous les points');
  const inBox = (bb, n) => n.x - n.w / 2 >= bb.x - 0.5 && n.x + n.w / 2 <= bb.x + bb.w + 0.5 && n.y - n.h / 2 >= bb.y - 0.5 && n.y + n.h / 2 <= bb.y + bb.h + 0.5;
  check([...L.nodes.values()].every((n) => inBox(L.bbox, n)), 'chronologie : tout dans le cadre de vue');
  const tb = L.timelines[0].bb;
  check(tb.x >= L.bbox.x - 0.5 && tb.x + tb.w <= L.bbox.x + L.bbox.w + 0.5, 'chronologie : dates dans le cadre de vue');
  t.settings.direction = 'TB';
  L = await computeLayout(t, measure, {});
  const yOf = (i) => L.nodes.get(ids[i]).y;
  check(L.timelines[0].axis === 'TB' && yOf(1) < yOf(3) && yOf(3) < yOf(0), 'chronologie verticale');
  check(overlaps(L).length === 0, 'chronologie verticale : pas de chevauchement');
  // dans un cadre, et cadre replié (pas de ligne)
  const t2 = createTab('chrono cadre');
  const g = createGroup(t2, { title: 'Phases', shape: 'timeline' });
  for (let i = 0; i < 4; i++) createNode(t2, { title: 'P' + i, group: g.id, date: String(2020 + i) });
  L = await computeLayout(t2, measure, {});
  check(L.timelines.length === 1, 'chronologie dans un cadre');
  const fr = L.groups.get(g.id), tbb = L.timelines[0].bb;
  check(tbb.x >= fr.x && tbb.x + tbb.w <= fr.x + fr.w && tbb.y >= fr.y && tbb.y + tbb.h <= fr.y + fr.h, 'la ligne reste dans son cadre');
  t2.groups[g.id].collapsed = true;
  L = await computeLayout(t2, measure, {});
  check(L.timelines.length === 0, 'cadre replié : pas de ligne');
  const big = createTab('longue');
  big.settings.shape = 'timeline';
  for (let i = 0; i < 40; i++) createNode(big, { title: 'Évt ' + i, date: String(1900 + i) });
  L = await computeLayout(big, measure, {});
  check(L.timelines[0].axis === 'TB', 'longue chronologie : verticale');
  // bande d'une période : entre ses voisines, et sur des rangs différents si deux périodes se chevauchent
  {
    const tp = createTab('périodes');
    tp.settings.shape = 'timeline';
    const list = ['1990', 'de l\'an 2000 à l\'an 2010', '2005', 'de 2004 à 2008', '2020', 'depuis 2022'];
    const pid = list.map((date, i) => createNode(tp, { title: 'P' + i, date }).id);
    const LP = await computeLayout(tp, measure, {});
    check(overlaps(LP).length === 0, 'périodes : pas de chevauchement malgré les longues dates');
    const box = (id) => { const n = LP.nodes.get(id); return { x: n.x, y: n.y, w: n.w, h: n.h }; };
    const geo = timelineGeometry(LP.timelines[0], box);
    const b = (id) => geo.bands.find((x) => x.id === id);
    check(geo.bands.length === 3, 'trois bandes : ' + geo.bands.length);
    check(b(pid[1]).from === Math.round(LP.nodes.get(pid[1]).x * 100) / 100, 'la bande part de sa case');
    check(b(pid[1]).to > LP.nodes.get(pid[2]).x && b(pid[1]).to < LP.nodes.get(pid[4]).x, 'de 2000 à 2010 : dépasse 2005, s\'arrête avant 2020');
    check(b(pid[3]).off !== b(pid[1]).off, 'deux périodes qui se chevauchent : rangs différents');
    check(b(pid[5]).to === geo.end, 'période en cours : jusqu\'au bout de la ligne');
  }
  // un fichier garde la date
  const back = normalizeDoc(JSON.parse(serializeDoc({ tabs: [t], active: t.id }))).tabs[0];
  check(back.settings.shape === 'timeline' && back.nodes[ids[1]].date === '2026-03-02', 'chronologie relue du fichier');
}

// flèches avec un cadre à un bout
{
  const t = createTab('cadres');
  const g1 = createGroup(t, { title: 'A' }), g2 = createGroup(t, { title: 'B' });
  const a = createNode(t, { title: 'a', group: g1.id }), b = createNode(t, { title: 'b', group: g2.id }), c = createNode(t, { title: 'c' }), d = createNode(t, { title: 'd' });
  const toBox = createEdge(t, g1.id, c.id), toFrame = createEdge(t, d.id, g1.id), frames = createEdge(t, g1.id, g2.id);
  const inner = createEdge(t, g1.id, a.id); // un cadre et son contenu : pas dessinée
  let L = await computeLayout(t, measure, {});
  check(L.edges.get(toBox.id)?.from === g1.id && L.edges.get(toBox.id)?.to === c.id, 'cadre → case');
  check(L.edges.get(toFrame.id)?.to === g1.id, 'case → cadre');
  check(L.edges.get(frames.id)?.to === g2.id, 'cadre → cadre');
  check(!L.edges.has(inner.id), 'cadre → son contenu : pas dessinée');
  const gc = L.groups.get(g1.id), nc = L.nodes.get(c.id), nd = L.nodes.get(d.id);
  const out = (n) => n.x + n.w / 2 <= gc.x || n.x - n.w / 2 >= gc.x + gc.w || n.y + n.h / 2 <= gc.y || n.y - n.h / 2 >= gc.y + gc.h;
  check(out(nc) && out(nd), 'cases reliées hors du cadre');
  // cadre replié : la flèche reste, sur le cadre replié ; celle du cadre parent aussi
  t.groups[g1.id].collapsed = true;
  L = await computeLayout(t, measure, {});
  check(L.nodes.get(g1.id)?.kind === 'cgroup' && L.edges.get(toBox.id)?.from === g1.id, 'cadre replié → case');
  t.groups[g1.id].collapsed = false;
  // chargement et suppression
  const back = normalizeDoc(JSON.parse(serializeDoc({ tabs: [t], active: t.id }))).tabs[0];
  check(back.edges[toBox.id] && back.edges[frames.id], 'relu du fichier');
  check(!canLink(t, g1.id, a.id) && !canLink(t, a.id, g1.id) && !canLink(t, g1.id, g1.id), 'cadre et contenu : refusé');
  check(canLink(t, g1.id, c.id) && canLink(t, b.id, g1.id) && canLink(t, g1.id, g2.id), 'autres liens : permis');
  deleteItems(t, [g1.id], false);
  check(!t.edges[toBox.id] && !t.edges[frames.id] && t.nodes[a.id], 'cadre dissous : ses flèches partent, ses cases restent');
}

// Fils narratifs : un cadre = une bande, colonnes communes, une flèche d'une bande à l'autre pousse la scène suivante
{
  const t = createTab('fils');
  t.settings.shape = 'threads';
  const alice = createGroup(t, { title: 'Alice' }), bob = createGroup(t, { title: 'Bob' });
  const S = (title, g) => createNode(t, { title, group: g.id });
  const a1 = S('Départ', alice), a2 = S('La forêt', alice), a3 = S('Le château', alice);
  const b1 = S('Au village', bob), b2 = S('Rencontre', bob);
  const loose = createNode(t, { title: 'Idée en vrac' });
  createEdge(t, a2.id, b2.id);
  const L = await computeLayout(t, measure, {});
  const n = (x) => L.nodes.get(x.id), ga = L.groups.get(alice.id), gb = L.groups.get(bob.id);
  console.log(`• fils narratifs bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'fils : chevauchements');
  check(n(a1).x < n(a2).x && n(a2).x < n(a3).x, 'fils : scènes d’Alice de gauche à droite');
  check(n(b2).x > n(a2).x + 1, 'fils : « Rencontre » après « La forêt » (flèche entre bandes)');
  check(Math.abs(n(b1).x - n(a1).x) < 1, 'fils : 1re colonne commune');
  check(Math.abs(ga.w - gb.w) < 1 && Math.abs(ga.x - gb.x) < 1, 'fils : bandes de même largeur, alignées');
  check(gb.y >= ga.y + ga.h - 1, 'fils : Bob sous Alice');
  check(n(a1).ctx.role === 'lane' && n(a1).ctx.branch !== n(b1).ctx.branch, 'fils : une couleur par bande');
  check(n(loose).y > gb.y + gb.h, 'fils : case hors bande sous les bandes');
  for (const x of [a1, a2, a3]) {
    const p = n(x);
    check(p.x - p.w / 2 >= ga.x && p.x + p.w / 2 <= ga.x + ga.w && p.y - p.h / 2 >= ga.y && p.y + p.h / 2 <= ga.y + ga.h, 'fils : scène dans sa bande');
  }
}

// Réseau : pas de chevauchement, les cases reliées plus proches que les autres, stable quand on ajoute une case
{
  const t = createTab('réseau');
  t.settings.shape = 'network';
  const P = ['Élise', 'Tomas', 'La reine', 'Le roi', 'Mara', 'Le garde', 'Le marchand', 'Ilo'].map((title) => createNode(t, { title }));
  const link = (a, b, label = '') => createEdge(t, P[a].id, P[b].id, { arrows: 'none', label });
  const linked = [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [3, 5], [2, 6]];
  for (const [a, b] of linked) link(a, b);
  const L = await computeLayout(t, measure, {});
  console.log(`• réseau bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'réseau : chevauchements');
  const d = (M, a, b) => Math.hypot(M.nodes.get(P[a].id).x - M.nodes.get(P[b].id).x, M.nodes.get(P[a].id).y - M.nodes.get(P[b].id).y);
  const avgL = linked.reduce((s, [a, b]) => s + d(L, a, b), 0) / linked.length;
  let sum = 0, cnt = 0;
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) if (!linked.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) { sum += d(L, a, b); cnt++; }
  check(avgL < sum / cnt, `réseau : reliées plus proches (${Math.round(avgL)} contre ${Math.round(sum / cnt)})`);
  check(L.bbox.w < 3000 && L.bbox.h < 3000, 'réseau : reste compact');
  // ajout d'une case : les autres gardent à peu près leur place les unes par rapport aux autres
  t.positions = {};
  for (const [id, n] of L.nodes) t.positions[id] = { x: n.x, y: n.y };
  const extra = createNode(t, { title: 'Nouveau' });
  createEdge(t, P[0].id, extra.id, { arrows: 'none' });
  const L2 = await computeLayout(t, measure, {});
  check(overlaps(L2).length === 0, 'réseau : chevauchements après ajout');
  let worst = 0;
  for (const [a, b] of linked) worst = Math.max(worst, Math.abs(d(L2, a, b) - d(L, a, b)));
  console.log('  écart max des distances après ajout : ' + Math.round(worst));
}

// Arc dramatique : courbe classique sans niveau, puis niveaux choisis et moyenne des voisines
{
  const t = createTab('arc');
  t.settings.shape = 'arc';
  const S = ['Exposition', 'Incident', 'Montée', 'Crise', 'Climax', 'Chute', 'Fin'].map((title) => createNode(t, { title }));
  let L = await computeLayout(t, measure, {});
  const y = (i) => L.nodes.get(S[i].id).y, x = (i) => L.nodes.get(S[i].id).x;
  console.log(`• arc bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'arc : chevauchements');
  check([1, 2, 3, 4, 5, 6].every((i) => x(i) > x(i - 1)), 'arc : de gauche à droite');
  const top = [0, 1, 2, 3, 4, 5, 6].reduce((b, i) => (y(i) < y(b) ? i : b), 0);
  check(top === 4, 'arc : sommet aux 2/3 (scène 5), trouvé ' + (top + 1));
  check(y(6) < y(0), 'arc : la fin plus haute que le début');
  check(L.timelines.some((tl) => tl.kind === 'arc' && tl.ids.length === 7), 'arc : courbe dessinée');
  t.nodes[S[0].id].tension = 1; t.nodes[S[2].id].tension = 5; t.nodes[S[5].id].tension = 2;
  L = await computeLayout(t, measure, {});
  const step = Math.abs(y(2) - y(0)) / 4;
  check(Math.abs((y(0) - y(1)) / step - 2) < 0.01, 'arc : scène sans niveau = moyenne de ses voisines (3)');
  check(Math.abs(y(4) - y(3)) > 0 && y(3) < y(4) && y(4) < y(5), 'arc : redescend de 5 vers 2');
  check(Math.abs(y(6) - y(5)) < 0.01, 'arc : après la dernière scène réglée, même niveau');
}

// Tableau : un cadre = une colonne, côte à côte, même taille ; scènes empilées
{
  const t = createTab('tableau');
  t.settings.shape = 'board';
  const acts = ['Acte 1', 'Acte 2', 'Acte 3'].map((title) => createGroup(t, { title }));
  const sc = [[3, acts[0]], [1, acts[1]], [4, acts[2]]].map(([k, g]) => Array.from({ length: k }, (_, i) => createNode(t, { title: `${g.title} — scène ${i + 1}`, group: g.id })));
  const loose = createNode(t, { title: 'À placer' });
  const L = await computeLayout(t, measure, {});
  console.log(`• tableau bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'tableau : chevauchements');
  const G = acts.map((g) => L.groups.get(g.id));
  check(G[0].x < G[1].x && G[1].x < G[2].x, 'tableau : colonnes de gauche à droite');
  check(G.every((g) => Math.abs(g.w - G[0].w) < 1 && Math.abs(g.h - G[0].h) < 1 && Math.abs(g.y - G[0].y) < 1), 'tableau : colonnes de même taille, alignées');
  const ys = sc[2].map((n) => L.nodes.get(n.id).y);
  check(ys.every((y, i) => i === 0 || y > ys[i - 1]), 'tableau : scènes empilées de haut en bas');
  check(sc[0].every((n) => L.nodes.get(n.id).ctx.branch === 0) && L.nodes.get(sc[1][0].id).ctx.branch === 1, 'tableau : une couleur par colonne');
  check(L.nodes.get(loose.id).x > G[2].x + G[2].w, 'tableau : case hors colonne à droite');
}

// Arbre généalogique : couples côte à côte, enfants sous le milieu du couple, une génération par rangée
{
  const t = createTab('famille');
  t.settings.shape = 'family';
  const P = {};
  for (const n of ['Grand-père', 'Grand-mère', 'Père', 'Tante', 'Mère', 'Élise', 'Tomas', 'Oncle']) P[n] = createNode(t, { title: n });
  const couple = (a, b) => createEdge(t, P[a].id, P[b].id, { arrows: 'none' });
  const child = (p, c) => createEdge(t, P[p].id, P[c].id);
  couple('Grand-père', 'Grand-mère'); child('Grand-père', 'Père'); child('Grand-mère', 'Père'); child('Grand-père', 'Tante'); child('Grand-mère', 'Tante');
  couple('Père', 'Mère'); child('Père', 'Élise'); child('Mère', 'Élise'); child('Père', 'Tomas'); child('Mère', 'Tomas');
  couple('Tante', 'Oncle');
  const L = await computeLayout(t, measure, {});
  const n = (k) => L.nodes.get(P[k].id);
  console.log(`• famille bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'famille : chevauchements');
  check(Math.abs(n('Père').y - n('Mère').y) < 1 && Math.abs(n('Tante').y - n('Oncle').y) < 1, 'famille : couples sur la même rangée');
  check(n('Père').y > n('Grand-père').y && n('Élise').y > n('Père').y, 'famille : générations de haut en bas');
  const mid = (n('Père').x + n('Mère').x) / 2, kids = (n('Élise').x + n('Tomas').x) / 2;
  check(Math.abs(mid - kids) < 2, `famille : enfants centrés sous le couple (${Math.round(mid)} / ${Math.round(kids)})`);
  check(Math.abs(Math.abs(n('Père').x - n('Mère').x) - (n('Père').w + n('Mère').w) / 2) < 40, 'famille : couple côte à côte');
  check(n('Élise').ctx.branch === 2 && n('Père').ctx.branch === 1 && n('Mère').ctx.branch === 1, 'famille : une couleur par génération');
  const hint = [...L.edges.values()].find((e) => e.from === P['Père'].id && e.to === P['Élise'].id).hint;
  check(hint && hint.kind === 'tree', 'famille : lien parent → enfant à angle droit');
}

// Arbre généalogique, cas de LeEvSa : deux parents sans trait entre eux, et un couple dont chacun vient d'une famille
{
  const t = createTab('famille 2');
  t.settings.shape = 'family';
  const P = {};
  for (const n of ['1', '2', '3', 'A', 'B', 'X', '4', '5']) P[n] = createNode(t, { title: n });
  const child = (p, c) => createEdge(t, P[p].id, P[c].id);
  child('1', '2'); child('3', '2'); child('A', 'X'); child('B', 'X');
  createEdge(t, P['2'].id, P['X'].id, { arrows: 'none' });
  child('2', '4'); child('X', '4'); child('2', '5'); child('X', '5');
  const L = await computeLayout(t, measure, {});
  const n = (k) => L.nodes.get(P[k].id), mid = (a, b) => (n(a).x + n(b).x) / 2;
  console.log(`• famille (deux familles) bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'famille 2 : chevauchements');
  check(['1', '3', 'A', 'B'].every((k) => Math.abs(n(k).y - n('1').y) < 1), 'famille 2 : les quatre grands-parents sur une rangée');
  check(Math.abs(n('2').y - n('X').y) < 1 && n('2').y > n('1').y && n('4').y > n('2').y, 'famille 2 : trois générations');
  check(Math.abs(Math.abs(n('1').x - n('3').x) - (n('1').w + n('3').w) / 2) < 40, 'famille 2 : 1 et 3 côte à côte (co-parents)');
  check(mid('1', '3') < mid('A', 'B') && n('2').x < n('X').x, 'famille 2 : 2 du côté de ses parents, X du côté des siens');
  check(Math.abs(mid('1', '3') - n('2').x) < n('2').w && Math.abs(mid('A', 'B') - n('X').x) < n('X').w, 'famille 2 : chacun sous ses parents');
  check(Math.abs(mid('4', '5') - mid('2', 'X')) < 2, 'famille 2 : enfants sous le couple');
}

// Chronologie parallèle : bandes = cadres, scènes placées par date sur un temps commun, règle au-dessus
{
  const t = createTab('parallèle');
  t.settings.shape = 'parallel';
  const alice = createGroup(t, { title: 'Alice' }), bob = createGroup(t, { title: 'Bob' });
  const S = (title, date, g) => createNode(t, { title, date, group: g.id });
  const a1 = S('Naissance', '2000', alice), a2 = S('Départ', '2005', alice), a3 = S('Retour', '2010', alice), a4 = S('Sans date', '', alice);
  const b2 = S('Rencontre', '2020', bob), b1 = S('Arrivée', '2005', bob), b3 = S('Même année', '2005', bob);
  let L = await computeLayout(t, measure, {});
  const x = (n) => L.nodes.get(n.id).x, y = (n) => L.nodes.get(n.id).y;
  console.log(`• chronologie parallèle bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'parallèle : chevauchements');
  check(Math.abs(x(a2) - x(b1)) < 1, 'parallèle (régulier) : 2005 aligné dans les deux bandes');
  check(x(a1) < x(a2) && x(a2) < x(a3) && x(a3) < x(a4), 'parallèle : Alice par date, la scène sans date après la précédente');
  check(x(b2) > x(a3) && x(b3) > x(b1), 'parallèle : 2020 après 2010 ; deux scènes de 2005 d’une bande côte à côte');
  const ga = L.groups.get(alice.id), gb = L.groups.get(bob.id);
  check(Math.abs(ga.w - gb.w) < 1 && gb.y > ga.y, 'parallèle : bandes alignées, empilées');
  const box = (id) => { const n = L.nodes.get(id) || L.groups.get(id); return n && (L.nodes.get(id) ? { x: n.x, y: n.y, w: n.w, h: n.h } : { x: n.x + n.w / 2, y: n.y + n.h / 2, w: n.w, h: n.h }); };
  let geo = timelineGeometry(L.timelines.find((tl) => tl.kind === 'ruler'), box);
  check(geo && geo.at < ga.y && geo.marks.map((m) => m.label).join(' ') === '2000 2005 2010 2020', 'parallèle : règle au-dessus avec les dates (' + (geo && geo.marks.map((m) => m.label).join(' ')) + ')');
  const stems = geo ? geo.stems : [];
  check(stems.length === 6 && !stems.some((s) => s.id === a4.id), 'parallèle : un pointillé par scène datée, aucun pour la scène sans date');
  check(stems.every((s) => Math.abs(s.p - x({ id: s.id })) < 1 && s.to > geo.at), 'parallèle : chaque pointillé descend de la règle jusqu’à sa case');
  t.settings.timeScale = 'scale';
  L = await computeLayout(t, measure, {});
  check(overlaps(L).length === 0, 'parallèle (échelle) : chevauchements');
  const r = (x(b2) - x(a1)) / (x(a3) - x(a1));
  check(Math.abs(r - 2) < 0.05, 'parallèle (échelle) : 2000→2020 = 2 × 2000→2010, trouvé ' + r.toFixed(2));
  check(Math.abs(x(a2) - x(b1)) < 1 && Math.abs(x(b1) - x(b3)) < 1 && Math.abs(y(b1) - y(b3)) > 1, 'parallèle (échelle) : même année = même x, l’une sous l’autre');
  geo = timelineGeometry(L.timelines.find((tl) => tl.kind === 'ruler'), box);
  check(geo.marks.some((m) => m.label === '2010'), 'parallèle (échelle) : repères (' + geo.marks.map((m) => m.label).join(' ') + ')');
}

// Cible : centre = case sans flèche entrante, cercles par distance, case isolée sur le dernier cercle
{
  const t = createTab('cible');
  t.settings.shape = 'target';
  const P = {};
  for (const n of ['Le royaume', 'La capitale', 'Les montagnes', 'La forêt', 'Le temple', 'Les mines', 'Le village', 'Terres lointaines']) P[n] = createNode(t, { title: n });
  const ln = (a, b) => createEdge(t, P[a].id, P[b].id);
  ln('Le royaume', 'La capitale'); ln('Le royaume', 'Les montagnes'); ln('Le royaume', 'La forêt');
  ln('La capitale', 'Le temple'); ln('Les montagnes', 'Les mines'); ln('La forêt', 'Le village');
  const L = await computeLayout(t, measure, {});
  const c = L.nodes.get(P['Le royaume'].id);
  const r = (k) => Math.hypot(L.nodes.get(P[k].id).x - c.x, L.nodes.get(P[k].id).y - c.y);
  console.log(`• cible bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'cible : chevauchements');
  check(Math.abs(r('La capitale') - r('La forêt')) < 1 && r('La capitale') > 0, 'cible : 1er cercle');
  check(r('Le temple') > r('La capitale') + 10 && Math.abs(r('Le temple') - r('Le village')) < 1, 'cible : 2e cercle plus loin');
  check(r('Terres lointaines') > r('Le temple') + 10, 'cible : case isolée sur le dernier cercle');
  const tl = L.timelines.find((x) => x.kind === 'rings');
  check(tl && tl.radii.length === 3 && tl.loose, 'cible : 3 cercles dessinés, le dernier « à part »');
  check(L.bbox.w >= 2 * tl.radii[2] - 1, 'cible : les cercles comptent dans la taille du diagramme');
}

// Chronologie à l'échelle : écarts proportionnels au temps, cases proches empilées, repères sur la ligne
{
  const t = createTab('échelle');
  t.settings.shape = 'timeline';
  t.settings.timeScale = 'scale';
  const D = ['2000', '2001', '2010', 'mars 2010', 'juin 2010', '2020'].map((date) => createNode(t, { title: 'Événement ' + date, date }));
  let L = await computeLayout(t, measure, {});
  const x = (i) => L.nodes.get(D[i].id).x, y = (i) => L.nodes.get(D[i].id).y;
  console.log(`• chronologie à l'échelle bbox ${Math.round(L.bbox.w)}×${Math.round(L.bbox.h)}`);
  check(overlaps(L).length === 0, 'échelle : chevauchements');
  const r = (x(2) - x(0)) / (x(1) - x(0));
  check(Math.abs(r - 10) < 0.2, 'échelle : 10 ans = 10 fois 1 an, trouvé ' + r.toFixed(2));
  check(Math.abs((x(5) - x(2)) - (x(2) - x(0))) < 1, 'échelle : 2000→2010 = 2010→2020');
  check(new Set([2, 3, 4].map(y)).size === 3, 'échelle : les cases de 2010 sur des rangées différentes');
  const tl = L.timelines[0];
  const box = (id) => { const n = L.nodes.get(id); return n && { x: n.x, y: n.y, w: n.w, h: n.h }; };
  const geo = timelineGeometry(tl, box);
  check(geo.grads.length >= 3 && geo.grads.some((g) => g.label === '2010'), 'échelle : repères automatiques (' + geo.grads.map((g) => g.label).join(' ') + ')');
  check(geo.ticks.every((tk) => Math.abs(tk.x - box(tk.id).x) < 0.01), 'échelle : chaque point sous sa case');
  // unité choisie : années, 110 px par an
  t.settings.timeUnit = 'year';
  L = await computeLayout(t, measure, {});
  check(Math.abs((x(1) - x(0)) - 110) < 0.5, 'échelle : 1 an = 110 px avec l’unité Années, trouvé ' + Math.round(x(1) - x(0)));
  check(overlaps(L).length === 0, 'échelle (années) : chevauchements');
  // relu du fichier
  const back = normalizeDoc(JSON.parse(serializeDoc({ tabs: [t], active: t.id }))).tabs[0];
  check(back.settings.timeScale === 'scale' && back.settings.timeUnit === 'year', 'échelle : réglage relu du fichier');
}

console.log(failures ? `\n${failures} échec(s)` : '\nTous les tests passent.');
process.exit(failures ? 1 : 0);
