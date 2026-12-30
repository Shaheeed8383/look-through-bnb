import { COUNTING, COUNTRIES } from '../lib/countries.js';
import { example, PEOPLE as WHO } from '../lib/example.js';
import { lookThrough } from '../lib/model.js';
import { layout, sky, system } from './orbit.js';

const $ = (id) => document.getElementById(id);
const NAMES = Object.fromEntries(Object.entries(example()).map(([k, v]) => [k, v.name]));
const start = () => Object.fromEntries(Object.entries(example()).map(([k, v]) => [k, v.lines]));
const VIEWS = {
  all: ['Set-up', 'You can see and change everything here. In the real system nobody has this view.'],
  public: ['Public', 'Anyone can see which company owns which, and one answer. The people, the percentages and the money stay encrypted.'],
  alder: ['Alder Holdings', 'Alder sees its own register. It learns nothing about Birch, and not who caused an alarm.'],
  investor: ['Investor', 'The investor sees the answer and their own money. They never see the shareholders.'],
  regulator: ['Regulator', 'The regulator can open only a person who reaches the limit. Everyone else stays closed, even here.'],
};
let regs = start(), view = 'all', result, map;
const law = () => COUNTRIES[$('law').value];
const pct = (bps) => (bps / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '%';
const share = (t) => (Number(t) / 1e10).toLocaleString('en-IN', { maximumFractionDigits: 4 }) + '%';
const limitText = (c) => (c.inclusive ? `${pct(c.limitBps)} or more` : `More than ${pct(c.limitBps)}`);
const check = (c) => lookThrough({ registers: regs, target: 1, ...c });
const bar = (w) => `<span class="bar" style="width:${w}px" role="img" aria-label="Encrypted"></span>`;
const opens = (id) => view === 'all' || (view === 'alder' && id === 2);

function sheet(id) {
  const open = opens(id), edit = view === 'all';
  const rows = regs[id].map((l, i) => {
    const name = l.company ? NAMES[l.company] : WHO[l.person];
    const who = l.company ? `<span class="co">${name}</span>` : open ? name : bar([92, 74, 108][i % 3]);
    const val = edit
      ? `<input type="number" min="0" max="100" step="any" value="${l.stake / 100}" data-c="${id}" data-i="${i}" aria-label="${name}'s share of ${NAMES[id]}, percent"> %`
      : open ? pct(l.stake) : bar(46);
    return `<tr><td>${who}</td><td>${val}</td></tr>`;
  });
  $('c' + id).className = 'sheet' + (open ? '' : ' closed');
  $('c' + id).innerHTML = `<h2 class="who-owns">Who owns ${NAMES[id]}</h2><table><tbody>${rows.join('')}</tbody>${open ? `<tfoot><tr id="sum${id}"></tr></tfoot>` : ''}</table>`;
  if (open) total(id);
}
function total(id) {
  const sum = regs[id].reduce((s, l) => s + l.stake, 0), ok = sum === 10000;
  $('sum' + id).className = ok ? '' : 'bad';
  $('sum' + id).innerHTML = `<th scope="row">${ok ? 'Total' : 'Must be 100%'}</th><td>${pct(sum)}</td>`;
}

function answer() {
  const c = law(), all = view === 'all';
  result = check(c);
  const people = Object.fromEntries(Object.entries(WHO));
  map = layout({ slots: [1, 2, 3], registers: regs, people }, [1, 2, 3].map((i) => NAMES[i]), result);
  const reach = c.inclusive ? `reaches ${pct(c.limitBps)}` : `holds more than ${pct(c.limitBps)}`;
  $('verdict').className = 'verdict ' + (result.cleared ? 'yes' : 'no');
  $('verdict').innerHTML = result.cleared
    ? `<strong>Cleared</strong><p>Nobody ${reach} of Northgate Foods.</p>`
    : `<strong>Not cleared</strong><p>Someone ${reach}, or a register is wrong.</p>`;
  let h = '';
  if (all || view === 'regulator') {
    for (const [p, t] of result.over) {
      h += `<p class="big">${WHO[p]} ${c.rule ? 'counts as holding' : 'holds'} ${share(t)}</p>`;
      if (all) h += `<p>${result.paths.filter((x) => x.person === p && x.weight > 0n).map((x) => `${share(x.weight)} ${x.trail.length ? 'through ' + NAMES[x.trail[0]] : 'directly'}`).join(', plus ')}.</p>`;
    }
    for (const id of result.invalid) h += `<p><b>The ${NAMES[id]} register doesn't add up to 100%.</b></p>`;
    h ||= '<p>No one to report.</p>';
  }
  if (view === 'alder' && result.invalid.includes(2)) h += "<p><b>Your register doesn't add up to 100%.</b></p>";
  const money = result.cleared ? 'released to Northgate Foods' : 'returned to the investor';
  h += all || view === 'investor' ? `<p>The investor's 500,000 test dollars: ${money}.</p>` : `<p>The investment (${bar(52)}): ${money}.</p>`;
  $('detail').innerHTML = h;
  $('lawNote').innerHTML = `${limitText(c)}. ${COUNTING[c.rule]} <a href="${c.url}" target="_blank" rel="noopener">${c.law}</a>`;
  $('compare').innerHTML = Object.values(COUNTRIES).map((k) => {
    const r = check(k);
    const who = r.over.map(([p, t]) => `${WHO[p]} ${share(t)}`).join(', ') || (r.invalid.length ? 'A register is wrong' : 'Nobody');
    return `<tr><th scope="row">${k.name}</th><td>${limitText(k)}</td><td class="${r.cleared ? 'pass' : 'bad'}">${r.cleared ? 'Cleared' : 'Not cleared'}</td><td>${who}</td></tr>`;
  }).join('');
  $('countries').hidden = !all;
  redraw();
}
function draw() {
  [1, 2, 3].forEach(sheet);
  $('note').textContent = VIEWS[view][1];
  for (const id of ['one', 'reset']) $(id).hidden = view !== 'all';
  answer();
}

// The star map shows exactly what the chosen person can open.
const sees = {
  person: (n) => (view === 'all' ? 1 : view === 'alder' ? +regs[2].some((l) => 'p' + l.person === n.key && l.stake) : view === 'regulator' ? +n.over : 0),
  link: (l) => (view === 'all' ? 1 : view === 'alder' ? +(l.to === 'c2') : view === 'regulator' ? 0.55 * +(l.hot && l.from[0] === 'p') : 0),
  // The regulator learns a total, not the shares behind it, and only the people over the limit glow.
  total: () => (view === 'all' || view === 'regulator' ? 1 : 0),
};
const now = new Map();
let spin = 0, last = 0, odd = false;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const ease = (key, want, step) => {
  const v = still.matches ? want : (now.get(key) ?? want) + (want - (now.get(key) ?? want)) * Math.min(1, step * 5);
  now.set(key, v);
  return v;
};
function size(canvas) {
  const d = Math.min(devicePixelRatio || 1, 2), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return [ctx, w, h];
}
function frame(ms) {
  const t = still.matches ? 4 : ms / 1000, step = Math.min(0.05, t - last || 0);
  last = t;
  spin = still.matches ? 0 : spin + step * 0.07;
  if (still.matches || (odd = !odd)) sky(...size($('sky')), t);
  const box = $('orbit').getBoundingClientRect();
  if (map && box.bottom > 0 && box.top < innerHeight) {
    const [ctx, w, h] = size($('orbit'));
    const wide = innerWidth > 900, inner = Math.min(w, 1200);
    const people = new Map(map.nodes.map((n) => [n.key, n.kind === 'person' ? ease(n.key, sees.person(n), step) : 1]));
    const shares = new Map(map.links.map((l) => [l, ease(l.from + l.to, sees.link(l), step)]));
    system(ctx, map, t, {
      cx: wide ? w / 2 + inner * 0.225 : w / 2, cy: h * 0.5, r: wide ? Math.min(inner * 0.275, h * 0.56) : w * 0.4,
      tilt: wide ? 0.62 : 0.92, spin: wide ? spin : spin + 1.25, size: wide ? 15 : 12.5,
      glow: ease('total', sees.total(), step), stakes: wide && view !== 'regulator' ? 0.9 : 0,
      show: (n) => people.get(n.key), link: (l) => shares.get(l),
      sealed: (n) => ease('seal' + n.key, opens(+n.key.slice(1)) ? 0 : 1, step),
    });
  }
  if (!still.matches) requestAnimationFrame(frame);
}
const redraw = () => still.matches && requestAnimationFrame(frame);
addEventListener('resize', redraw);
still.addEventListener('change', () => requestAnimationFrame(frame));

$('views').innerHTML = Object.entries(VIEWS).map(([k, [n]]) => `<label><input type="radio" name="v" value="${k}" ${k === view ? 'checked' : ''}><span>${n}</span></label>`).join('');
$('views').onchange = (e) => { view = e.target.value; draw(); };
document.addEventListener('input', (e) => {
  const { c, i } = e.target.dataset;
  if (!c) return;
  const n = Number(e.target.value);
  regs[c][i].stake = Number.isFinite(n) ? Math.max(0, Math.min(10000, Math.round(n * 100))) : 0;
  total(c);
  answer();
});
$('law').innerHTML = Object.entries(COUNTRIES).map(([k, c]) => `<option value="${k}">${c.name}</option>`).join('');
$('law').onchange = answer;
$('reset').onclick = () => { regs = start(); $('law').value = 'VN'; draw(); };
$('one').onclick = () => { regs = start(); regs[3][0].person = 16; draw(); };
draw();
document.fonts.ready.then(() => requestAnimationFrame(frame));
