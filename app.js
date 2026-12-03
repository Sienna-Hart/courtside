// Courtside: volleyball scoring, stats, live view and game film.
// Read README.md for how the pieces fit together.
import { initStore } from './store.js';

/* ---------- small helpers ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const fmt = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return (h ? h + ':' + pad(m) : m) + ':' + pad(s % 60); };
const rid = (n = 20) => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; return [...crypto.getRandomValues(new Uint8Array(n))].map(x => a[x % a.length]).join(''); };
const rcode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return [...crypto.getRandomValues(new Uint8Array(6))].map(x => a[x % a.length]).join(''); };
const local = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('cs-' + k)); localStorage.setItem('cs-' + k, JSON.stringify(v)); } catch (e) { return null; } };
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const niceDate = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 3800); }

const POS = { S: 'Setter', OH: 'Outside hitter', MB: 'Middle blocker', OPP: 'Opposite', L: 'Libero', DS: 'Defensive specialist' };
const COLORS = ['#314E91', '#218EAE', '#4FA3C9', '#D93A4B', '#2E9E6B', '#F08A1C'];
const lum = h => { const n = parseInt(h.slice(1), 16), f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(n >> 16 & 255) + .7152 * f(n >> 8 & 255) + .0722 * f(n & 255); };
function applyColor(c) {
  c = /^#[0-9a-f]{6}$/i.test(c || '') ? c : COLORS[0];
  const r = document.documentElement.style; r.setProperty('--us', c); r.setProperty('--on-us', lum(c) > .3 ? '#0F1B3D' : '#ffffff'); // white or navy text, whichever reads better on the team colour
}
const ORDER = [3, 2, 1, 4, 5, 0]; // court spots drawn left to right: front 4,3,2 then back 5,6,1
const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#FFD34D" stroke="#0F1B3D" stroke-width="2.5"/><path d="M16 2c-3 6-3 12 0 14s9 5 13 3M16 16c-4 2-9 9-8 14M3 12c5-1 10 1 13 4" fill="none" stroke="#0F1B3D" stroke-width="2.5"/></svg>';
const BALL = '<svg id="ball" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#FFD34D" stroke="#0F1B3D" stroke-width="2.5"/><path d="M16 2c-3 6-3 12 0 14s9 5 13 3M16 16c-4 2-9 9-8 14M3 12c5-1 10 1 13 4" fill="none" stroke="#0F1B3D" stroke-width="2"/></svg>';

/* ---------- app state ---------- */
let st, user = null, view = 'loading', authMode = 'in', authErr = '', myTeams = {};
let teamId = null, team = null, role = 'guest', codes = null, teamErr = '';
let games = [], gameId = null, g = null, profiles = {}, editP = null;
let unT = null, unG = null;
let tab = 'game', sel = null, scope = 'game', U = [], confirmKey = '', lastBall = null;
let scoreOnly = !!local('scoreOnly');
let pending = null; // a kill, tip, block or error waiting for "who?"
let hints = local('hints') !== false; // small explanations under the play buttons
let video = null, src = null, fsel = -1, ffilter = 'all', fplayer = '', reel = null, filmOff = 0, clips = [];
let cam = null, wake = null;

const canScore = () => role === 'owner' || role === 'scorer';
const isIn = () => canScore() || role === 'member';
const pl = id => team?.roster?.find(p => p.id === id) || { num: '?', name: 'Open spot', pos: '' };
const first = n => String(n || '').trim().split(/\s+/)[0] || 'Player';
const opp = () => g?.opponent || 'Them';
const wins = (gm, side) => gm.sets.filter(s => s.winner === side).length;
const validLineup = () => team && team.lineup.length === 6 && new Set(team.lineup).size === 6 && team.lineup.every(id => team.roster.some(p => p.id === id));
const ask = (key, label, sure) => confirmKey === key ? sure : label;

/* ---------- game rules ---------- */
const newGame = opponent => ({ opponent: opponent || 'Them', date: today(), created: Date.now(), sets: [{ us: 0, them: 0 }], si: 0, rot: team.lineup.slice(), rotN: 0, serve: 'us', ev: [], last: null, over: false, setDone: false, film0: null });

function point(gm, side) {
  const c = gm.sets[gm.si]; c[side]++;
  if (side === 'us' && gm.serve === 'them') { gm.rot.push(gm.rot.shift()); gm.rotN++; } // side out: rotate clockwise
  gm.serve = side;
  const target = gm.si === team.bestOf - 1 ? 15 : 25;
  if (Math.max(c.us, c.them) >= target && Math.abs(c.us - c.them) >= 2) {
    c.winner = c.us > c.them ? 'us' : 'them'; gm.setDone = true;
    const need = Math.ceil(team.bestOf / 2);
    if (wins(gm, 'us') >= need || wins(gm, 'them') >= need) gm.over = true;
  }
}
function apply(gm, pid, k, v, at, h) {
  if (gm.over || gm.setDone) return;
  const e = { s: gm.si, pid, k, v, r: gm.rotN % 6, at };
  if (h) e.h = h; // how a team-level point was won: ace, kill, block, tip or err
  gm.ev.push(e); if (pid) gm.last = pid;
  const win = (k === 'srv' && v === 'ace') || (k === 'atk' && v === 'kill') || k === 'blk' || (k === 'pt' && v === 'us');
  const lose = (k === 'srv' && v === 'err') || (k === 'atk' && v === 'err') || (k === 'pass' && v === 0) || (k === 'pt' && v === 'them');
  if (win || lose) { e.p = win ? 'us' : 'them'; if (e.p === 'us' && gm.serve === 'them') e.so = true; point(gm, e.p); } // so = side out: we won the serve back and rotated
}
function startSet(gm, serve) {
  gm.si++; gm.sets.push({ us: 0, them: 0 });
  gm.rot = validLineup() ? team.lineup.slice() : gm.rot; gm.rotN = 0; gm.serve = serve; gm.setDone = false; gm.last = null;
}
function snap() { U.push(JSON.stringify(g)); if (U.length > 100) U.shift(); }
function saveGame() { if (!g || !gameId) return; st.set(`teams/${teamId}/games/${gameId}`, g).catch(e => toast('Could not save: ' + e.message)); }
function rec(pid, k, v, h) {
  if (!g || !canScore() || g.over || g.setDone) return;
  pending = null; snap(); apply(g, pid, k, v, Date.now(), h); sel = null;
  if (g.ev.at(-1)?.so && !g.setDone) toast('Side out! Everyone rotates one spot. ' + first(pl(g.rot[0]).name) + ' is now serving.');
  saveGame(); render();
}
// The "point for us / for them by" buttons. Kills, tips and blocks ask "who?" unless a player is already tapped.
const WHOQ = { kill: 'Who got the kill?', tip: 'Who tipped it?', block: 'Who blocked it?', err: 'Whose error was it?' };
function credit(p, how) {
  if (how === 'kill') return rec(p, 'atk', 'kill');
  if (how === 'tip') return rec(p, 'atk', 'kill', 'tip');
  return rec(p, 'blk', null);
}
function quick(how, side = 'us') {
  if (!g || !canScore() || g.over || g.setDone) return;
  const stats = !scoreOnly, p = stats && sel && g.rot.includes(sel) ? sel : null;
  if (side === 'us') {
    if (how === 'ace') { if (g.serve !== 'us') return; return stats ? rec(g.rot[0], 'srv', 'ace') : rec(null, 'pt', 'us', 'ace'); }
    if (how === 'err') return rec(null, 'pt', 'us', 'err');
    if (p) return credit(p, how);
    if (!stats) return rec(null, 'pt', 'us', how);
  } else {
    if (how === 'ace' && g.serve !== 'them') return;
    if (how !== 'err' || !stats) return rec(null, 'pt', 'them', how);
    if (p) return rec(p, 'pt', 'them', 'err');
  }
  pending = { side, how }; sel = null; render(); // ask who
}
function pickWho(id) {
  const q = pending; if (!q) return;
  pending = null;
  if (q.side === 'them') return rec(id, 'pt', 'them', 'err');
  if (id) return credit(id, q.how);
  rec(null, 'pt', 'us', q.how);
}

/* ---------- stats ---------- */
function statsFor(evs) {
  const m = {};
  (team?.roster || []).forEach(p => m[p.id] = { sa: 0, ace: 0, se: 0, k: 0, e: 0, ta: 0, pn: 0, ps: 0, blk: 0, dig: 0, ast: 0 });
  evs.forEach(e => {
    const o = m[e.pid]; if (!o) return;
    if (e.k === 'srv') { o.sa++; if (e.v === 'ace') o.ace++; if (e.v === 'err') o.se++; }
    else if (e.k === 'atk') { o.ta++; if (e.v === 'kill') o.k++; if (e.v === 'err') o.e++; }
    else if (e.k === 'pass') { o.pn++; o.ps += e.v; }
    else if (e.k in o) o[e.k]++;
  });
  return m;
}
const hit = (k, e, ta) => ta ? ((k - e) / ta).toFixed(3).replace(/^(-?)0\./, '$1.') : '–';
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '–';
const avg = (s, n) => n ? (s / n).toFixed(2) : '–';
const ACT = { srv: { ace: 'Ace', in: 'Serve in', err: 'Serve error' }, atk: { kill: 'Kill', in: 'Attack in play', err: 'Attack error' } };
const PASSW = { 3: ['Perfect', 'Setter can run any play'], 2: ['Good', 'Setter has to move a little'], 1: ['Poor', 'Only a high, easy ball'], 0: ['Aced', 'Not returned, point to them'] };
function desc(e) {
  if (e.k === 'pt') return e.v === 'us' ? 'Point for us: ' + howText(e) : 'Point to ' + opp() + (e.h ? ': ' + howText(e) : '');
  const p = pl(e.pid), who = '#' + p.num + ' ' + first(p.name) + ': ';
  if (ACT[e.k]) return who + ACT[e.k][e.v];
  if (e.k === 'pass') return who + 'Pass rated ' + e.v + ' (' + (PASSW[e.v]?.[0] ?? '') + ')';
  return who + ({ blk: 'Block', dig: 'Dig', ast: 'Assist' }[e.k] || e.k);
}
// How a point was won (for us) or lost, read from the play that ended it
const WON = { ace: 'Ace', kill: 'Kill', block: 'Block', tip: 'Tip', err: 'Their error', point: 'Point' };
const wonKey = e => e.k === 'srv' ? 'ace' : e.k === 'atk' ? (e.h === 'tip' ? 'tip' : 'kill') : e.k === 'blk' ? 'block' : (e.h || 'point');
const loseKey = e => e.k === 'srv' ? 'srverr' : e.k === 'atk' ? 'atkerr' : e.k === 'pass' ? 'aced' : ({ ace: 'tace', kill: 'tkill', block: 'tblock', tip: 'ttip', err: 'oerr' }[e.h] || 'theirs');
const LOST = { srv: 'Our serve error', atk: 'Our attack error', pass: 'Aced pass' };
const THEM = { ace: 'Ace', kill: 'Kill', block: 'Block', tip: 'Tip', err: 'Our error' };
const howText = e => e.p === 'us' ? WON[wonKey(e)] : e.k === 'pt' ? (THEM[e.h] || 'Point') : (LOST[e.k] || 'Point');
const touchText = e => ACT[e.k]?.[e.v] || ({ pass: 'Pass rated ' + e.v + ' (' + (PASSW[e.v]?.[0] ?? '') + ')', dig: 'Dig', ast: 'Assist', blk: 'Block' }[e.k] || e.k);
const seasonGames = () => { const list = games.filter(x => x.id !== gameId); if (g) list.push({ id: gameId, ...g }); return list; };

/* ---------- loading data ---------- */
function cleanup() { unT?.(); unG?.(); unT = unG = null; }
async function loadMyTeams() {
  if (!user) { myTeams = {}; return; }
  try { myTeams = (await st.get('users/' + user.uid))?.teams || {}; } catch (e) { myTeams = {}; }
}
async function goHome() {
  cleanup(); closeCam(); view = 'home'; teamId = team = null; applyColor(); try { history.replaceState(null, '', location.pathname); } catch (e) { }
  await loadMyTeams();
  if (st.mode === 'demo' && !Object.keys(myTeams).length && !local('demoSeeded')) { await seedDemo(); return; }
  render();
}
async function openTeam(id) {
  cleanup(); teamId = id; team = null; teamErr = ''; role = 'guest'; codes = null; g = null; gameId = null; games = [];
  profiles = {}; U = []; sel = null; tab = 'game'; src = null; fsel = -1; reel = null; editP = null; view = 'team';
  try { history.replaceState(null, '', '?t=' + encodeURIComponent(id)); } catch (e) { } render();
  if (user) { try { const m = await st.get(`teams/${id}/members/${user.uid}`); if (m) role = m.role; } catch (e) { } }
  unT = st.watch(`teams/${id}`, d => {
    if (!d) { teamErr = 'missing'; render(); return; }
    const firstLoad = !team, prevCur = team?.curGame; team = d;
    if (user && d.owner === user.uid) role = 'owner';
    if (firstLoad) { afterTeamLoad(); watchGame(d.curGame); }
    else if (d.curGame !== prevCur && gameId === prevCur) { watchGame(d.curGame); loadGames(); } // follow the new current game
    if (tab !== 'team' && tab !== 'players') render(); else renderTop();
  }, () => { teamErr = 'private'; render(); });
}
async function afterTeamLoad() {
  applyColor(team.color);
  if (role === 'owner') { try { codes = await st.get(`teams/${teamId}/private/codes`); } catch (e) { } }
  loadGames(); if (isIn()) loadProfiles();
  render();
}
async function loadGames() { try { games = await st.list(`teams/${teamId}/games`, { order: 'created', limit: 40 }); } catch (e) { games = []; } render(); }
async function loadProfiles() {
  try { const l = await st.list(`teams/${teamId}/profiles`); profiles = Object.fromEntries(l.map(p => [p.id, p])); } catch (e) { profiles = {}; }
  if (tab === 'players') render();
}
function watchGame(gid) {
  unG?.(); unG = null; gameId = gid || null; g = null; U = []; sel = null; lastBall = null; src = null; fsel = -1; reel = null;
  refreshClips();
  if (!gid) { render(); return; }
  unG = st.watch(`teams/${teamId}/games/${gid}`, d => {
    g = d; updateCam();
    if (tab !== 'team' && tab !== 'players') render();
  }, e => toast('Could not load game: ' + e.message));
}

/* ---------- teams: create, join, leave ---------- */
async function createTeam(name, extra = {}) {
  const id = rid(), code = rcode(), scorerCode = rcode();
  await st.set('codes/' + code, { teamId: id, scorer: false, owner: user.uid });
  await st.set('codes/' + scorerCode, { teamId: id, scorer: true, owner: user.uid });
  await st.set('teams/' + id, { name, color: COLORS[0], bestOf: 5, public: false, owner: user.uid, roster: [], lineup: ['', '', '', '', '', ''], curGame: null, created: Date.now(), ...extra });
  await st.set(`teams/${id}/private/codes`, { code, scorerCode });
  await st.set('users/' + user.uid, { teams: { [id]: { name, role: 'owner' } } }, true);
  return id;
}
async function joinTeam(code) {
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) throw new Error('Team codes are 6 letters and numbers.');
  const c = await st.get('codes/' + code);
  if (!c) throw new Error('No team has that code. Check it with your coach.');
  const r = c.scorer ? 'scorer' : 'member';
  if (c.owner !== user.uid) await st.set(`teams/${c.teamId}/members/${user.uid}`, { code, role: r, name: user.name, at: Date.now() });
  const t = await st.get('teams/' + c.teamId);
  await st.set('users/' + user.uid, { teams: { [c.teamId]: { name: t?.name || 'Team', role: c.owner === user.uid ? 'owner' : r } } }, true);
  return c.teamId;
}
async function leaveTeam() {
  await st.del(`teams/${teamId}/members/${user.uid}`);
  const u = (await st.get('users/' + user.uid)) || { teams: {} };
  delete u.teams[teamId]; await st.set('users/' + user.uid, u);
  goHome();
}
const saveTeam = patch => { Object.assign(team, patch); return st.set('teams/' + teamId, patch, true).catch(e => toast('Could not save: ' + e.message)); };

/* ---------- demo data ---------- */
function simulate(gm, t0, seed, stopAt) {
  const R = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const at = p => gm.rot[p - 1], pick = a => a[Math.floor(R() * a.length)];
  let t = t0, guard = 0;
  const A = (pid, k, v) => { apply(gm, pid, k, v, t); t += (5 + Math.floor(R() * 7)) * 1000; };
  while (guard++ < 4000) {
    if (gm.setDone) { if (gm.over || (stopAt && gm.si >= 1)) break; startSet(gm, gm.sets[gm.si].winner === 'us' ? 'them' : 'us'); t += 150000; continue; }
    if (stopAt && gm.si === 1 && gm.sets[1].us + gm.sets[1].them >= stopAt) break;
    let done = false;
    if (gm.serve === 'us') { const r = R(); if (r < .09) { A(at(1), 'srv', 'ace'); continue; } if (r < .18) { A(at(1), 'srv', 'err'); continue; } A(at(1), 'srv', 'in'); }
    else { const r = R(), v = r < .07 ? 0 : r < .3 ? 1 : r < .62 ? 2 : 3; A(pick([at(1), at(5), at(6)]), 'pass', v); if (v === 0) continue; }
    for (let i = 0; i < 4 && !done; i++) {
      const front = [at(2), at(3), at(4)], hs = front.filter(id => pl(id).pos !== 'S'), h = pick(hs.length ? hs : front), r = R();
      if (r < .42) { const s = gm.rot.find(id => pl(id).pos === 'S' && id !== h); if (s) A(s, 'ast', null); A(h, 'atk', 'kill'); done = true; break; }
      if (r < .55) { A(h, 'atk', 'err'); done = true; break; }
      A(h, 'atk', 'in');
      const r2 = R();
      if (r2 < .1) { A(pick(front), 'blk', null); done = true; }
      else if (r2 < .48) { A(null, 'pt', 'them'); done = true; }
      else if (r2 < .6) { A(null, 'pt', 'us'); done = true; }
      else A(pick([at(1), at(5), at(6)]), 'dig', null);
    }
    if (!done) A(null, 'pt', 'them');
  }
  return gm;
}
async function seedDemo() {
  local('demoSeeded', true);
  const r = [[2, 'Maya Chen', 'S'], [7, 'Ava Patel', 'OH'], [11, 'Jordan Lee', 'MB'], [4, 'Sofia Rossi', 'OPP'], [9, 'Emma Brooks', 'OH'], [15, 'Nia Okafor', 'MB'], [3, 'Lily Tran', 'L'], [12, 'Grace Kim', 'OH'], [5, 'Zoe Martin', 'DS'], [14, 'Hana Ali', 'MB']];
  const roster = r.map((x, i) => ({ id: 'p' + (i + 1), num: String(x[0]), name: x[1], pos: x[2] }));
  const id = await createTeam('Northview Hawks', { roster, lineup: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'], sample: true });
  team = await st.get('teams/' + id); teamId = id;
  const shift = (gm, end) => { const d = end - gm.ev.at(-1).at; gm.ev.forEach(e => e.at += d); gm.film0 = gm.ev[0].at - 30000; return gm; };
  const old = shift(simulate(newGame('Westdale Wolves'), 0, 11), Date.now() - 6 * 864e5);
  const d = new Date(Date.now() - 6 * 864e5); old.date = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); old.created = Date.now() - 6 * 864e5;
  const cur = shift(simulate(newGame('Eastside Eagles'), 0, 7, 27), Date.now() - 60000);
  await st.set(`teams/${id}/games/g-old`, old);
  await st.set(`teams/${id}/games/g-now`, cur);
  await st.set('teams/' + id, { curGame: 'g-now' }, true);
  await st.set(`teams/${id}/profiles/p2`, { height: "5'10\"", vertical: '24 in', school: 'Northview Secondary', club: 'Thunder 16U', hand: 'Right', goals: 'Get my hitting % over .300 by playoffs', claimedBy: null });
  openTeam(id);
}

/* ---------- views: header ---------- */
function renderTop() {
  const brand = `<div class="logo"><img src="logo.svg" alt="Courtside"></div>`;
  if (view !== 'team' || !team) {
    $('#top').innerHTML = brand + (user ? `<div class="hr">${view === 'team' ? '<button class="link" data-home>Your teams</button>' : ''}${st.mode === 'cloud' ? `<span>${esc(user.name)}</span><button class="link" data-signout>Sign out</button>` : ''}</div>` : '');
  } else {
    const tabs = [['game', canScore() ? 'Game' : 'Live'], ['stats', 'Stats'], ...(isIn() ? [['film', 'Film']] : []), ['rot', 'Rotations'], ['players', 'Players'], ['team', 'Team']];
    $('#top').innerHTML = brand + (user ? `<button class="teambtn" data-home aria-label="Switch team">${esc(team?.name || 'Team')} ▾</button>` : `<button class="act" data-signin>Sign in</button>`)
      + `<nav aria-label="Sections">${tabs.map(([k, l]) => `<button data-tab="${k}" ${tab === k ? 'aria-current="page"' : ''}>${l}</button>`).join('')}</nav>`;
  }
  $('#banner').innerHTML = st?.mode === 'demo' ? '<div class="demo"><b>Demo mode.</b> Everything saves on this device only. Open this page in a second tab to test the live view. Add your Firebase settings to go online (see README).</div>' : '';
}

/* ---------- views: sign in and home ---------- */
function viewSignin() {
  const up = authMode === 'up';
  return `<section class="auth"><div class="authcard"><img src="logo.svg" alt="" style="width:220px;max-width:70%;display:block;margin:0 auto 8px">
    <h1>${up ? 'Create your account' : 'Sign in to Courtside'}</h1>
    <p>Keep score, track every player and let families follow the game live.</p>
    <button class="gbtn" data-google><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M45 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2 5.1-4.4 6.7v5.6h7.1c4.2-3.8 6.5-9.5 6.5-16.3z"/><path fill="#34A853" d="M24 46c5.9 0 10.9-2 14.5-5.3l-7.1-5.6c-2 1.3-4.5 2.1-7.4 2.1-5.7 0-10.6-3.9-12.3-9.1H4.4v5.7C8 41.1 15.4 46 24 46z"/><path fill="#FBBC05" d="M11.7 28.1c-.4-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1v-5.7H4.4C2.9 17.2 2 20.5 2 24s.9 6.8 2.4 9.8l7.3-5.7z"/><path fill="#EA4335" d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C34.9 4.2 29.9 2 24 2 15.4 2 8 6.9 4.4 14.2l7.3 5.7c1.7-5.2 6.6-9.1 12.3-9.1z"/></svg>Continue with Google</button>
    <div class="or">or use email</div>
    <form id="authform">
      ${up ? '<label for="aname">Your name<input id="aname" autocomplete="name" required maxlength="40"></label>' : ''}
      <label for="aemail">Email<input id="aemail" type="email" autocomplete="email" required></label>
      <label for="apw">Password<input id="apw" type="password" autocomplete="${up ? 'new-password' : 'current-password'}" required minlength="6"></label>
      ${authErr ? `<p class="err">${esc(authErr)}</p>` : ''}
      <button class="act good" type="submit">${up ? 'Create account' : 'Sign in'}</button>
    </form>
    <p>${up ? 'Already have an account?' : 'New here?'} <button class="link" data-authmode="${up ? 'in' : 'up'}">${up ? 'Sign in' : 'Create an account'}</button>${up ? '' : ' · <button class="link" data-reset>Forgot password</button>'}</p>
  </div></section>`;
}
function viewHome() {
  const list = Object.entries(myTeams);
  return `<section class="sec"><h2>${list.length ? 'Your teams' : 'Welcome to Courtside'}</h2>
  ${list.length ? `<div class="teams">${list.map(([id, t]) => `<button class="tcard" data-open="${esc(id)}"><b>${esc(t.name)}</b><span>${{ owner: 'Coach (owner)', scorer: 'Scorer', member: 'Player or family' }[t.role] || ''}</span></button>`).join('')}</div>` : '<p class="lead">Join your team with the code your coach gave you, or create a new team if you run the stats.</p>'}
  <div class="two">
    <form class="card" id="joinform"><h3>Join a team</h3><p class="note" style="margin:0">Ask the coach for the team code. A scorer code lets you keep score too.</p>
      <div class="inline"><input id="jcode" aria-label="Team code" placeholder="e.g. HK7P2Q" maxlength="8" autocapitalize="characters" required><button class="act good" type="submit">Join</button></div></form>
    <form class="card" id="createform"><h3>Create a team</h3><p class="note" style="margin:0">You become the owner and get codes to share with players and families.</p>
      <div class="inline"><input id="cname" aria-label="Team name" placeholder="Team name" maxlength="40" required><button class="act" type="submit">Create</button></div></form>
  </div></section>`;
}

/* ---------- views: game (scorer) and live (everyone else) ---------- */
const UNDOSVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3 2.5 6.5 6 10M3 6.5h6.5a4 4 0 0 1 0 8H7"/></svg>';
function scoreboard(edit) {
  const c = g.sets[g.si], lock = !edit || g.setDone || g.over ? 'disabled' : '';
  const lastAt = g.ev.at(-1)?.at || g.created, live = !g.over && Date.now() - lastAt < 15 * 60000;
  const badge = g.over ? '<span class="final">Final</span>' : live ? '<span class="live"><i></i>Live</span>' : '';
  const HOWU = [['ace', 'Ace'], ['kill', 'Kill'], ['block', 'Block'], ['tip', 'Tip'], ['err', 'Their error']];
  const HOWT = [['ace', 'Ace'], ['kill', 'Kill'], ['block', 'Block'], ['tip', 'Tip'], ['err', 'Our error']];
  const chips = (list, attr, side) => list.map(([k, l]) => `<button class="chip ${side}" ${attr}="${k}" ${lock || (k === 'ace' && g.serve !== side) ? 'disabled' : ''}>${l}</button>`).join('');
  const how = !edit ? '' : `<div class="hows"><div class="how"><small>Point for us by</small><div class="chips" role="group" aria-label="Point for us, scored by">${chips(HOWU, 'data-how', 'us')}</div></div>
    <div class="how"><small>Point for them by</small><div class="chips" role="group" aria-label="Point for them, scored by">${chips(HOWT, 'data-howt', 'them')}</div></div></div>`;
  const dots = Array.from({ length: team.bestOf }, (_, i) => `<i class="${g.sets[i]?.winner || (i === g.si ? 'cur' : '')}"></i>`).join('');
  const sv = side => g.serve === side && !g.over ? '<span class="srv">Serving</span>' : '';
  return `<section class="sb" aria-label="Scoreboard">
    <div class="info">${badge}<b>Set ${g.si + 1}</b><span>Sets ${wins(g, 'us')}–${wins(g, 'them')}</span><span class="dots">${dots}</span><span>Rotation ${g.rotN % 6 + 1}</span></div>
    <div class="blks">
      <div class="blk us"><div class="tn">${esc(team.name)}</div><div class="sv">${sv('us')}</div><div class="sc">${c.us}</div>${edit ? `<button class="pt" data-pt="us" ${lock}>+1 Us</button>` : ''}</div>
      <div class="blk them"><div class="tn">${esc(opp())}</div><div class="sv">${sv('them')}</div><div class="sc">${c.them}</div>${edit ? `<button class="pt" data-pt="them" ${lock}>+1 Them</button>` : ''}</div>
    </div>${how}</section>`;
}
function court(edit) {
  const lock = g.setDone || g.over;
  const spots = ORDER.map(i => {
    const id = g.rot[i], p = pl(id), inner = `<b>${esc(p.num)}</b><span>${esc(first(p.name))}</span>${i === 0 && g.serve === 'us' && !lock ? '<i>Serve</i>' : ''}`;
    return edit ? `<button class="pl${sel === id ? ' on' : ''}" data-sel="${esc(id)}" aria-label="Number ${esc(p.num)} ${esc(p.name)}, position ${i + 1}">${inner}</button>`
      : `<div class="pl ro" data-sel="${esc(id)}" role="img" aria-label="Number ${esc(p.num)} ${esc(p.name)}, position ${i + 1}">${inner}</div>`;
  }).join('');
  return `<div class="floor"><div class="court${pending ? ' ask' : ''}"><div class="net"></div><div class="atk"></div><span class="lbl" style="top:6px">Front row</span><span class="lbl" style="bottom:6px">Back row</span><div class="spots">${spots}${BALL}</div></div></div>`;
}
// Newest first. Every row says which set and point it belongs to; a point row says who won it and how.
// Taps that don't end a point (passes, digs, serves in) are listed quietly under the point being played.
function logRows() {
  const done = {};
  return g.ev.map(e => { if (e.p) done[e.s] = (done[e.s] || 0) + 1; return { e, n: (done[e.s] || 0) + (e.p ? 0 : 1) }; });
}
function logRow({ e, n }, noWho) {
  const who = e.pid && !noWho ? `<span class="who2">#${esc(pl(e.pid).num)} ${esc(first(pl(e.pid).name))}</span>` : '<span></span>';
  const ls = `<span class="ls">Set ${e.s + 1} · Pt ${n}</span>`;
  if (!e.p) return `<li class="touch">${ls}<span>${esc(touchText(e))}</span>${who}</li>`;
  const so = e.so ? '<span class="so">Side out, rotated</span>' : '';
  return `<li class="won ${e.p}">${ls}<b>${esc(e.p === 'us' ? first(team.name) : first(opp()))}</b><span>${esc(howText(e))} ${who} ${so}</span></li>`;
}
function logList(n, all = true) {
  const li = logRows().filter(r => all || r.e.p).slice(-n).reverse().map(r => logRow(r)).join('');
  return li ? `<ul class="log">${li}</ul>` : '<p>No plays yet.</p>';
}
function gameBar() {
  const opts = games.slice().sort((a, b) => (b.created || 0) - (a.created || 0));
  if (gameId && !opts.some(x => x.id === gameId) && g) opts.unshift({ id: gameId, ...g });
  return `<div class="gamebar">${opts.length ? `<label for="gpick">Game<select id="gpick">${opts.map(x => `<option value="${esc(x.id)}" ${x.id === gameId ? 'selected' : ''}>${esc(niceDate(x.date))} vs ${esc(x.opponent || 'Them')}${x.id === team.curGame ? ' (current)' : ''}</option>`).join('')}</select></label>` : ''}
    ${canScore() ? `<form id="newgame" class="inline" style="flex:1 1 18em"><input id="opp" aria-label="Opponent" placeholder="Opponent name" maxlength="40"><button class="act" type="submit" ${validLineup() ? '' : 'disabled'}>${ask('newgame', 'New game', 'Tap again to start')}</button></form>` : ''}</div>`;
}
function viewGame() {
  if (!team) return '';
  if (!g) return gameBar() + `<div class="empty"><h2>${canScore() ? 'Start your first game' : 'No game yet'}</h2><p>${canScore() ? (validLineup() ? 'Type the opponent above and tap New game.' : 'Add at least 6 players and pick a starting lineup in Team first.') : 'When the scorer starts a game, the score shows up here live.'}</p>${canScore() && !validLineup() ? '<button class="act good" data-tab="team">Go to Team</button>' : ''}</div>`;
  const edit = canScore() && gameId === team.curGame;
  if (!edit) return gameBar() + scoreboard(false) + `<div class="play">${court(false)}<div class="panel"><div class="loghead"><h4>Play by play</h4></div>${logList(12, false)}</div></div>`;
  const c = g.sets[g.si], lock = g.setDone || g.over;
  const srv = pl(g.rot[0]);
  const serving = g.over || g.setDone ? '' : g.serve === 'us' ? `<span class="serving"><i></i>Serving: <b>#${esc(srv.num)} ${esc(srv.name)}</b></span>` : `<span class="serving off">${esc(opp())} serving</span>`;
  const mode = `<div class="recbar"><div class="mode" role="group" aria-label="Scoring mode"><button data-mode="stats" aria-pressed="${!scoreOnly}">Stats</button><button data-mode="score" aria-pressed="${scoreOnly}">Score only</button></div>${serving}
    ${g.film0 ? `<span class="note">Camera start marked at ${new Date(g.film0).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</span>` : `<button class="rec" data-film0 title="Using a normal camera app? Tap this the moment it starts filming."><i></i>Mark camera start</button>`}<button class="undo" data-undo ${U.length ? '' : 'disabled'}>${UNDOSVG}Undo</button></div>`;
  const askbar = pending ? `<div class="askbar"><b>${esc(WHOQ[pending.how])}</b><span>Tap their circle on the court.</span><button class="act" data-who="">Skip</button><button class="act ghost" data-cancelhow>Cancel</button></div>` : '';
  let panel;
  if (g.over) { const w = wins(g, 'us') > wins(g, 'them'); panel = `<div class="ban"><h3>${esc(w ? team.name : opp())} win the match ${Math.max(wins(g, 'us'), wins(g, 'them'))}–${Math.min(wins(g, 'us'), wins(g, 'them'))}</h3><p>The full box score is in Stats.</p></div><div class="row"><button class="act good" data-tab="stats">See stats</button></div>`; }
  else if (g.setDone) panel = `<div class="ban"><h3>${esc(c.winner === 'us' ? team.name : opp())} win set ${g.si + 1}, ${c.us}–${c.them}</h3><p>Who serves first in set ${g.si + 2}?</p></div><div class="row"><button class="act good" data-start="us">We serve</button><button class="act" data-start="them">They serve</button></div>`;
  else if (pending) panel = `<div class="ban"><h3>${esc(WHOQ[pending.how])}</h3><p style="margin-top:6px">Tap their circle on the court. Skip it if you're not sure.</p></div>`;
  else if (sel && g.rot.includes(sel) && !scoreOnly) {
    const p = pl(sel), bench = team.roster.filter(x => !g.rot.includes(x.id)), m = statsFor(g.ev)[sel] || {};
    const opt = (d, t, s) => `<button class="opt" data-a="${d}"><b>${t}</b>${hints ? `<small>${s}</small>` : ''}</button>`;
    const mine = logRows().filter(r => r.e.pid === sel).slice(-6).reverse().map(r => logRow(r, true)).join('');
    panel = `<div class="who"><b>#${esc(p.num)}</b><strong>${esc(p.name)}</strong><span>${esc(POS[p.pos] || '')}</span><button class="x" data-close aria-label="Close">×</button></div>
    <div class="pst">${[['Serves', m.sa], ['Aces', m.ace], ['Kills', m.k], ['Blocks', m.blk], ['Passes', m.pn], ['Pass avg', avg(m.ps, m.pn)], ['Digs', m.dig], ['Assists', m.ast]].map(([l, v]) => `<div><b>${v ?? 0}</b><small>${l}</small></div>`).join('')}</div>
    <p class="cap">${esc(first(p.name))}'s totals this game. Tap what they just did:</p>
    <div class="grp"><h4>Serve</h4><div class="opts o3">${opt('srv:ace', 'Ace', 'Point for us')}${opt('srv:in', 'In', 'Rally goes on')}${opt('srv:err', 'Error', 'Point for them')}</div></div>
    <div class="grp"><h4>Pass <span>(receiving a serve)</span></h4><div class="opts o4">${[3, 2, 1, 0].map(n => opt('pass:' + n, n + ' · ' + PASSW[n][0], PASSW[n][1])).join('')}</div></div>
    <div class="grp"><h4>Attack <span>(hitting the ball over)</span></h4><div class="opts o4">${opt('atk:kill', 'Kill', 'Point for us')}${opt('atk:tip', 'Tip', 'Soft shot, point for us')}${opt('atk:in', 'In play', 'Rally goes on')}${opt('atk:err', 'Error', 'Point for them')}</div></div>
    <div class="grp"><h4>Other</h4><div class="opts o3">${opt('blk:', 'Block', 'Point for us')}${opt('dig:', 'Dig', 'Keeps the rally alive')}${opt('ast:', 'Assist', 'Sets up a kill')}</div></div>
    ${bench.length ? `<details class="subs"><summary>Substitute ${esc(first(p.name))}</summary><div class="row">${bench.map(b => `<button class="act" data-sub="${esc(b.id)}">#${esc(b.num)} ${esc(first(b.name))}</button>`).join('')}</div></details>` : ''}
    <div class="grp"><h4>${esc(first(p.name))}'s plays this game</h4>${mine ? `<ul class="log">${mine}</ul>` : '<p class="note" style="margin:0">Nothing yet.</p>'}</div>
    <label class="hintsw" for="hintsw"><input type="checkbox" id="hintsw" ${hints ? 'checked' : ''}> Show hints under the buttons</label>`;
  }
  else panel = scoreOnly ? `<div><h3>Score only</h3><p style="margin-top:6px">Tap the big buttons when a point ends. Rotations and serving still update, and families see it live.</p></div>`
    : `<div><h3>Tap a player on the court</h3><p style="margin-top:6px">Tap a player to log what they did, like a serve, pass, hit or block. Or use the buttons under the scoreboard to give a point without picking anyone. Aces go to the server automatically.</p></div>
    ${g.ev.length ? '' : `<div class="grp"><h4>Who serves first?</h4><div class="row"><button class="act ${g.serve === 'us' ? 'good' : ''}" data-first="us">We do</button><button class="act ${g.serve === 'them' ? 'good' : ''}" data-first="them">They do</button></div></div>`}`;
  const big = scoreOnly ? `<div class="bigpts"><button data-pt="us" ${lock ? 'disabled' : ''}>+1 Us</button><button class="t" data-pt="them" ${lock ? 'disabled' : ''}>+1 Them</button></div>` : '';
  const logBox = `<div class="loghead"><h4>Last plays</h4></div>${logList(8)}`;
  return gameBar() + scoreboard(true) + mode + askbar + big
    + (scoreOnly ? `<div class="panel" style="margin-top:18px">${panel}${logBox}</div>` : `<div class="play">${court(true)}<div class="panel">${panel}${logBox}</div></div>`);
}

/* ---------- views: stats ---------- */
function viewStats() {
  if (!team) return '';
  if (!g && !games.length) return `<div class="empty"><h2>No games yet</h2><p>Stats show up here once a game is logged.</p></div>`;
  const sg = seasonGames();
  if (scope !== 'season' && !g) scope = 'season';
  const evs = scope === 'season' ? sg.flatMap(x => x.ev || []) : g.ev.filter(e => scope === 'game' || e.s === +scope);
  const m = statsFor(evs), ids = team.roster.map(p => p.id);
  const T = { sa: 0, ace: 0, se: 0, k: 0, e: 0, ta: 0, pn: 0, ps: 0, blk: 0, dig: 0, ast: 0 }; ids.forEach(id => { for (const k in T) T[k] += m[id][k]; });
  const best = (f, ok) => ids.filter(id => ok(m[id])).sort((a, b) => f(m[b]) - f(m[a]))[0];
  const th = best(o => o.k * 1000 + (o.ta ? (o.k - o.e) / o.ta : 0), o => o.k > 0), bp = best(o => o.ps / o.pn, o => o.pn >= 3), ac = best(o => o.ace, o => o.ace > 0);
  const nm = id => '#' + esc(pl(id).num) + ' ' + esc(first(pl(id).name));
  const cnt = f => evs.filter(f).length;
  const won = [['Kills', 'kill'], ['Aces', 'ace'], ['Blocks', 'block'], ['Tips', 'tip'], ['Their errors', 'err'], ['Other points', 'point']].map(([l, k]) => [l, cnt(e => e.p === 'us' && wonKey(e) === k)]).filter(x => x[1]);
  const lost = [['Their aces', 'tace'], ['Their kills', 'tkill'], ['Their blocks', 'tblock'], ['Their tips', 'ttip'], ['Our attack errors', 'atkerr'], ['Our serve errors', 'srverr'], ['Aced passes', 'aced'], ['Our other errors', 'oerr'], ['Other points', 'theirs']].map(([l, k]) => [l, cnt(e => e.p === 'them' && loseKey(e) === k)]).filter(x => x[1]);
  const mx = Math.max(1, ...won.concat(lost).map(x => x[1])), sw = won.reduce((a, x) => a + x[1], 0), sl = lost.reduce((a, x) => a + x[1], 0);
  const bars = (a, t) => a.map(([l, v]) => `<div class="br ${t}"><span>${l}</span><div style="width:${Math.max(v / mx * 100, 1)}%"></div><b>${v}</b></div>`).join('');
  const rows = team.roster.slice().sort((a, b) => (+a.num || 99) - (+b.num || 99)).map(p => {
    const o = m[p.id], any = o.sa + o.ta + o.pn + o.blk + o.dig + o.ast;
    return `<tr class="${any ? '' : 'quiet'}"><td>${esc(p.num)}</td><td>${esc(p.name)}</td><td>${o.sa}</td><td>${o.ace}</td><td>${o.se}</td><td>${pct(o.sa - o.se, o.sa)}</td><td>${o.k}</td><td>${o.e}</td><td>${o.ta}</td><td>${hit(o.k, o.e, o.ta)}</td><td>${avg(o.ps, o.pn)}${o.pn ? ` <small>(${o.pn})</small>` : ''}</td><td>${o.blk}</td><td>${o.dig}</td><td>${o.ast}</td></tr>`;
  }).join('');
  const sets = g ? g.sets.map((s, i) => i).filter(i => g.ev.some(e => e.s === i)) : [];
  const where = scope === 'season' ? ` over ${sg.length} game${sg.length === 1 ? '' : 's'}` : scope === 'game' ? ` vs ${esc(opp())}` : ` in set ${+scope + 1}`;
  return `<section class="sec"><h2>${sw >= sl ? 'Winning' : 'Trailing'} the point battle ${sw}–${sl}${where}</h2>
  <div class="tabs" role="group" aria-label="Show stats for">${g ? `<button data-scope="game" aria-pressed="${scope === 'game'}">This game</button>${sets.map(i => `<button data-scope="${i}" aria-pressed="${scope === String(i)}">Set ${i + 1} (${g.sets[i].us}–${g.sets[i].them})</button>`).join('')}` : ''}<button data-scope="season" aria-pressed="${scope === 'season'}">Season (${sg.length})</button></div>
  <div class="figs">
    <div class="fig"><small>Top hitter</small><big>${th ? nm(th) : '–'}</big><span>${th ? `${m[th].k} kills, ${hit(m[th].k, m[th].e, m[th].ta)} hitting` : 'No kills yet'}</span></div>
    <div class="fig"><small>Best passer (3+ passes)</small><big>${bp ? nm(bp) : '–'}</big><span>${bp ? `${avg(m[bp].ps, m[bp].pn)} average on ${m[bp].pn} passes` : 'Not enough passes yet'}</span></div>
    <div class="fig"><small>Ace leader</small><big>${ac ? nm(ac) : '–'}</big><span>${ac ? `${m[ac].ace} aces in ${m[ac].sa} serves` : 'No aces yet'}</span></div>
    <div class="fig"><small>Team hitting</small><big>${hit(T.k, T.e, T.ta)}</big><span>${T.k} kills, ${T.e} errors, ${T.ta} attempts</span></div>
  </div>
  <div class="bars"><div><h3>How we scored (${sw})</h3>${bars(won, '') || '<p class="note" style="margin:0">None yet</p>'}</div><div><h3>How they scored (${sl})</h3>${bars(lost, 't') || '<p class="note" style="margin:0">None yet</p>'}</div></div>
  <div class="scroll"><table><thead><tr><th>#</th><th>Player</th><th>Serves</th><th>Aces</th><th>Srv err</th><th>Srv %</th><th>Kills</th><th>Att err</th><th>Att</th><th>Hit %</th><th>Pass avg</th><th>Blk</th><th>Digs</th><th>Ast</th></tr></thead>
  <tbody>${rows}<tr class="tot"><td></td><td>Team</td><td>${T.sa}</td><td>${T.ace}</td><td>${T.se}</td><td>${pct(T.sa - T.se, T.sa)}</td><td>${T.k}</td><td>${T.e}</td><td>${T.ta}</td><td>${hit(T.k, T.e, T.ta)}</td><td>${avg(T.ps, T.pn)}</td><td>${T.blk}</td><td>${T.dig}</td><td>${T.ast}</td></tr></tbody></table></div>
  <p class="note">Hit % is (kills − attack errors) ÷ attempts. Pass average uses the 0–3 scale, where 2.0 and up is solid.</p></section>`;
}

/* ---------- views: rotations ---------- */
function viewRot() {
  if (!team) return '';
  if (!validLineup()) return `<div class="empty"><h2>No starting lineup yet</h2><p>Rotations are built from the 6 starters picked in Team.</p></div>`;
  const rs = [0, 1, 2, 3, 4, 5].map(() => ({ w: 0, l: 0 })); (g?.ev || []).forEach(e => { if (e.p) rs[e.r][e.p === 'us' ? 'w' : 'l']++; });
  const net = rs.map(r => r.w - r.l), played = rs.some(r => r.w + r.l), bi = net.indexOf(Math.max(...net)), wi = net.indexOf(Math.min(...net));
  const cur = g && !g.over ? g.rotN % 6 : -1;
  const cards = rs.map((r, i) => {
    const lu = team.lineup.slice(i).concat(team.lineup.slice(0, i));
    return `<div class="rot${i === cur ? ' cur' : ''}"><header><h3>Rotation ${i + 1}</h3><span class="pm">${r.w + r.l ? `+${r.w} / −${r.l}` : 'no points yet'}</span></header>
    <div class="mini">${ORDER.map(j => { const p = pl(lu[j]); return `<span class="${j === 0 ? 's' : ''}">${esc(p.num)} ${esc(first(p.name))}</span>`; }).join('')}</div></div>`;
  }).join('');
  return `<section class="sec"><h2>${played ? `Rotation ${bi + 1} is strongest, rotation ${wi + 1} needs work` : 'Your six rotations'}</h2>
  <p class="lead">Rotation 1 is the starting lineup. Each time the team wins back the serve, everyone moves one spot clockwise and the player in the yellow spot (right back) serves. The numbers count points won and lost in each rotation this game.${cur >= 0 ? ' The yellow outline is the rotation on the court right now.' : ''}</p>
  <div class="rots">${cards}</div></section>`;
}

/* ---------- views: players (private profiles) ---------- */
function viewPlayers() {
  if (!team) return '';
  if (!isIn()) return `<div class="empty"><h2>Player profiles are private</h2><p>Only people with the team code can see heights, schools and other details. ${user ? 'Join with the code from your coach.' : 'Sign in and join with the code from your coach.'}</p>${user ? '<button class="act good" data-home>Join a team</button>' : '<button class="act good" data-signin>Sign in</button>'}</div>`;
  const m = statsFor(seasonGames().flatMap(x => x.ev || []));
  const myClaim = Object.values(profiles).find(p => p.claimedBy === user.uid);
  const F = [['height', 'Height'], ['vertical', 'Vertical'], ['school', 'School'], ['club', 'Club team'], ['hand', 'Hitting hand'], ['goals', 'Goals']];
  const cards = team.roster.slice().sort((a, b) => (+a.num || 99) - (+b.num || 99)).map(p => {
    const pr = profiles[p.id] || {}, o = m[p.id], mine = pr.claimedBy === user.uid, canEdit = role === 'owner' || mine;
    const head = `<header><b>${esc(p.num)}</b><div><strong>${esc(p.name)}</strong><span>${esc(POS[p.pos] || '')}</span></div></header>`;
    if (editP === p.id && canEdit) return `<div class="pcard">${head}<form data-prof="${esc(p.id)}">${F.map(([k, l]) => k === 'goals'
      ? `<label for="pf-${k}">${l}<textarea id="pf-${k}" name="${k}" maxlength="300">${esc(pr[k])}</textarea></label>`
      : `<label for="pf-${k}">${l}<input id="pf-${k}" name="${k}" value="${esc(pr[k])}" maxlength="60"></label>`).join('')}
      <div class="row"><button class="act good" type="submit">Save</button><button class="act ghost" type="button" data-editp="">Cancel</button></div></form></div>`;
    const facts = F.filter(([k]) => pr[k]).map(([k, l]) => `<dt>${l}</dt><dd>${esc(pr[k])}</dd>`).join('');
    return `<div class="pcard">${head}
      <div class="pstats"><div><b>${o.k}</b><small>Kills</small></div><div><b>${hit(o.k, o.e, o.ta)}</b><small>Hit %</small></div><div><b>${avg(o.ps, o.pn)}</b><small>Pass</small></div><div><b>${o.ace}</b><small>Aces</small></div></div>
      ${facts ? `<dl>${facts}</dl>` : '<p class="note" style="margin:0">No profile details yet.</p>'}
      <div class="row">${mine ? '<span class="tag">This is you</span>' : pr.claimedBy ? '<span class="tag">Claimed</span>' : ''}
      ${canEdit ? `<button class="act" data-editp="${esc(p.id)}">Edit profile</button>` : ''}
      ${!pr.claimedBy && !myClaim && role !== 'owner' ? `<button class="act ghost" data-claim="${esc(p.id)}">This is me</button>` : ''}</div></div>`;
  }).join('');
  return `<section class="sec"><h2>Players</h2><p class="lead">Players tap "This is me" to add their own height, vertical, school and goals. Season stats count every game logged. Only people with the team code can see this page.</p><div class="players">${cards}</div></section>`;
}

/* ---------- views: team settings ---------- */
function viewTeam() {
  if (!team) return '';
  const link = location.origin + location.pathname + '?t=' + teamId;
  if (!canScore()) return `<section class="sec"><h2>${esc(team.name)}</h2><div class="card"><h3>Share the live score</h3><p class="note" style="margin:0">${team.public ? 'Anyone with this link can watch the score and stats.' : 'This team is private. People need to sign in and enter the team code from the coach.'}</p>
    <div class="inline"><input readonly value="${esc(link)}" aria-label="Team link"><button class="act" data-copy="${esc(link)}">Copy link</button></div></div>
    ${isIn() ? `<div class="card"><h3>Leave team</h3><p class="note" style="margin:0">You can rejoin later with the team code.</p><div><button class="act bad" data-leave>${ask('leave', 'Leave this team', 'Tap again to leave')}</button></div></div>` : ''}</section>`;
  const opts = id => `<option value="">Choose…</option>` + team.roster.map(p => `<option value="${esc(p.id)}" ${p.id === id ? 'selected' : ''}>#${esc(p.num)} ${esc(p.name || 'New player')}</option>`).join('');
  const names = ['1 · Right back, serves', '2 · Right front', '3 · Middle front', '4 · Left front', '5 · Left back', '6 · Middle back'];
  return `<section class="sec"><h2>${esc(team.name)}</h2><div class="form">
  ${role === 'owner' ? `<div class="card"><h3>Share with your team</h3><div class="codes">
    <div><small>Team code: players and families</small><span class="code">${esc(codes?.code || '······')}</span><button class="act" data-copy="${esc(codes?.code || '')}">Copy</button></div>
    <div><small>Scorer code: lets someone keep score</small><span class="code">${esc(codes?.scorerCode || '······')}</span><button class="act" data-copy="${esc(codes?.scorerCode || '')}">Copy</button></div></div>
    <label for="pub" style="display:flex;align-items:center;gap:10px;font-size:16px"><input id="pub" type="checkbox" style="min-height:0;width:22px;height:22px" ${team.public ? 'checked' : ''}> Public: anyone with the link can watch the score and stats without a code</label>
    <div class="inline"><input readonly value="${esc(link)}" aria-label="Team link"><button class="act" data-copy="${esc(link)}">Copy link</button></div>
    <p class="note" style="margin:0">Player profiles (height, school and so on) always need the team code, even on a public team. Many teams list players by first name and last initial.</p></div>` : ''}
  <div class="card"><h3>Team</h3><div class="two">
    <label for="tname">Team name<input id="tname" value="${esc(team.name)}" maxlength="40"></label>
    <label for="bestof">Match format<select id="bestof"><option value="3" ${team.bestOf === 3 ? 'selected' : ''}>Best of 3 sets</option><option value="5" ${team.bestOf === 5 ? 'selected' : ''}>Best of 5 sets</option></select></label></div>
    <div><div style="font-weight:600;font-size:14px;margin-bottom:6px">Team colour</div><div class="sw2">${COLORS.map(c => `<button data-color="${c}" style="background:${c}" aria-label="Colour ${c}" aria-pressed="${team.color === c}"></button>`).join('')}</div></div></div>
  <div class="card"><h3>Roster (${team.roster.length})</h3><div class="ros">${team.roster.map(p => `<div class="rr">
    <input aria-label="Jersey number" inputmode="numeric" data-f="num" data-id="${esc(p.id)}" value="${esc(p.num)}" placeholder="#">
    <input aria-label="Player name" data-f="name" data-id="${esc(p.id)}" value="${esc(p.name)}" placeholder="Player name" maxlength="40">
    <select aria-label="Position" data-f="pos" data-id="${esc(p.id)}">${Object.entries(POS).map(([k, v]) => `<option value="${k}" ${p.pos === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <button data-del="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">×</button></div>`).join('') || '<p class="note">No players yet.</p>'}</div>
    <div><button class="act" data-add>+ Add player</button></div></div>
  <div class="card"><h3>Starting lineup</h3><div class="lu">${team.lineup.map((id, i) => `<label for="lu${i}">Position ${names[i]}<select id="lu${i}" data-lu="${i}">${opts(id)}</select></label>`).join('')}</div>
    ${validLineup() ? '' : '<p class="warn">Pick 6 different players to start a game.</p>'}</div>
  </div></section>`;
}

/* ---------- film: recording and watching ---------- */
const idb = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((res, rej) => {
      const r = indexedDB.open('courtside-film', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('clips', { keyPath: 'id' }); d.createObjectStore('chunks', { autoIncrement: true }).createIndex('clip', 'clipId'); };
      r.onsuccess = () => { this.db = r.result; res(r.result); }; r.onerror = () => rej(r.error);
    });
  },
  async run(store, mode, fn) {
    const d = await this.open();
    return new Promise((res, rej) => { const t = d.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); });
  },
  put: (s, v) => idb.run(s, 'readwrite', o => o.put(v)),
  add: (s, v) => idb.run(s, 'readwrite', o => o.add(v)),
  all: s => idb.run(s, 'readonly', o => o.getAll()),
  chunks: id => idb.run('chunks', 'readonly', o => o.index('clip').getAll(id)),
  async remove(id) {
    await idb.run('clips', 'readwrite', o => o.delete(id));
    const d = await idb.open();
    await new Promise(res => { const t = d.transaction('chunks', 'readwrite'); const q = t.objectStore('chunks').index('clip').openCursor(IDBKeyRange.only(id)); q.onsuccess = () => { const c = q.result; if (c) { c.delete(); c.continue(); } }; t.oncomplete = res; t.onerror = res; });
  }
};
async function refreshClips() {
  try { clips = (await idb.all('clips')).filter(c => c.teamId === teamId && c.gameId === gameId).sort((a, b) => a.start - b.start); } catch (e) { clips = []; }
  if (tab === 'film') render();
}
const pickMime = () => ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => window.MediaRecorder?.isTypeSupported?.(t)) || '';
async function openCam() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast("This browser can't record video. Try Chrome or Safari on a phone."); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true });
    cam = { stream, rec: null, clip: null, pending: Promise.resolve() };
    const el = document.createElement('div'); el.id = 'cam';
    el.innerHTML = `<video id="camv" muted playsinline autoplay></video><div class="bug" id="bug"></div>
      <div class="ctl"><button class="x2" data-camclose>Close</button><span class="tm" id="camtm">0:00</span><button class="recb" data-camrec aria-label="Start recording"><i></i></button></div>`;
    document.body.appendChild(el); $('#camv').srcObject = stream; updateCam();
  } catch (e) { toast('Camera blocked. Allow camera access for this site in your browser settings, then try again.'); }
}
function updateCam() {
  if (!cam || !$('#bug')) return;
  if (g) { const c = g.sets[g.si]; $('#bug').innerHTML = `<span>${esc(first(team.name))}</span><b>${c.us}</b><b class="t">${c.them}</b><span>${esc(first(opp()))}</span><em>Set ${g.si + 1}</em>`; }
  const b = document.querySelector('[data-camrec]'); if (b) { b.classList.toggle('on', !!cam.rec); b.setAttribute('aria-label', cam.rec ? 'Stop recording' : 'Start recording'); }
}
async function camRec() {
  if (!cam) return;
  if (cam.rec) { cam.rec.stop(); return; }
  if (!gameId) { toast('Start a game first, so the video can line up with the plays.'); return; }
  const mime = pickMime();
  const clip = { id: rid(12), teamId, gameId, start: Date.now(), end: null, mime: mime.split(';')[0] || 'video/webm', size: 0, label: `Set ${g ? g.si + 1 : 1} clip` };
  try { await idb.put('clips', clip); } catch (e) { toast('This browser blocked saving video.'); return; }
  const r = new MediaRecorder(cam.stream, mime ? { mimeType: mime, videoBitsPerSecond: 2500000 } : undefined);
  let i = 0;
  // Video is saved in small pieces every 4 seconds, so a long game doesn't fill up the phone's memory.
  r.ondataavailable = ev => { if (ev.data.size) { const n = i++; clip.size += ev.data.size; cam.pending = cam.pending.then(() => idb.add('chunks', { clipId: clip.id, i: n, blob: ev.data })); } };
  r.onstop = async () => { await cam?.pending; clip.end = Date.now(); await idb.put('clips', clip); if (cam) cam.rec = null; updateCam(); refreshClips(); toast('Clip saved on this phone. Find it in Film.'); };
  r.start(4000); cam.rec = r; cam.clip = clip; updateCam();
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) { }
}
function closeCam() {
  if (!cam) return;
  const c = cam;
  const finish = () => { c.stream.getTracks().forEach(t => t.stop()); $('#cam')?.remove(); wake?.release?.().catch(() => { }); wake = null; };
  if (c.rec) { c.rec.addEventListener('stop', () => setTimeout(finish, 50), { once: true }); c.rec.stop(); } else finish();
  cam = null;
}
setInterval(() => { const t = $('#camtm'); if (t && cam?.rec && cam.clip) t.textContent = fmt((Date.now() - cam.clip.start) / 1000); }, 500);

const FILT = { all: ['All plays', () => true], points: ['Points', e => e.p], kills: ['Kills', e => e.p === 'us' && ['kill', 'tip'].includes(wonKey(e))], aces: ['Aces', e => e.p === 'us' && wonKey(e) === 'ace'], blocks: ['Blocks', e => e.p === 'us' && wonKey(e) === 'block'], errors: ['Points lost', e => e.p === 'them'] };
const tOf = e => (e.at - src.start) / 1000 + filmOff;
function filmList() {
  if (!g || !src) return [];
  const dur = video?.duration || Infinity;
  return g.ev.map((e, i) => i).filter(i => { const e = g.ev[i], t = tOf(e); return e.at && t >= -5 && t <= dur + 5 && FILT[ffilter][1](e) && (!fplayer || e.pid === fplayer); });
}
function getVideo() {
  if (!video) {
    video = document.createElement('video'); video.controls = true; video.playsInline = true; video.preload = 'metadata';
    video.addEventListener('loadedmetadata', () => { if (tab === 'film') render(); });
    video.addEventListener('timeupdate', () => {
      if (!reel || !src) return;
      const e = g.ev[reel.list[reel.i]];
      if (video.currentTime >= tOf(e) + 2.5) {
        reel.i++;
        if (reel.i >= reel.list.length) { reel = null; video.pause(); if (tab === 'film') render(); return; }
        fsel = reel.list[reel.i]; seek(fsel); mark();
      }
    });
  }
  return video;
}
function setSource(s) { if (src?.url) URL.revokeObjectURL(src.url); src = s; reel = null; fsel = -1; filmOff = 0; getVideo().src = s.url; render(); }
function seek(i) { const e = g.ev[i]; if (!src || !e) return; const v = getVideo(); v.currentTime = Math.max(0, tOf(e) - 4); v.play().catch(() => { }); }
function mark() { document.querySelectorAll('[data-jump]').forEach(b => b.classList.toggle('on', +b.dataset.jump === fsel)); }
async function watchClip(id) {
  const c = clips.find(x => x.id === id); if (!c) return;
  const parts = (await idb.chunks(id)).sort((a, b) => a.i - b.i);
  if (!parts.length) { toast('This clip is empty.'); return; }
  setSource({ kind: 'clip', id, start: c.start, name: c.label, url: URL.createObjectURL(new Blob(parts.map(p => p.blob), { type: c.mime })), mime: c.mime });
}
function viewFilm() {
  if (!team) return '';
  if (!g) return `<div class="empty"><h2>No game yet</h2><p>Start a game first. Then record it here, or load a video afterwards.</p></div>`;
  const list = filmList(), dur = video?.duration || 0;
  const clipRows = clips.map(c => `<div class="clip ${src?.id === c.id ? 'on' : ''}"><div><b>${esc(c.label)}</b><br><span>${new Date(c.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · ${c.end ? fmt((c.end - c.start) / 1000) : 'recording or unfinished'} · ${(c.size / 1048576).toFixed(0)} MB</span></div>
    <div class="row"><button class="act good" data-clip="${esc(c.id)}">Watch</button>${src?.id === c.id ? `<a class="act" href="${src.url}" download="courtside-${esc(c.id)}.${c.mime.includes('mp4') ? 'mp4' : 'webm'}">Save to phone</a>` : ''}<button class="act ghost" data-delclip="${esc(c.id)}">${ask('del' + c.id, 'Delete', 'Tap again')}</button></div></div>`).join('');
  const left = src ? `<div class="vbox" id="vslot"></div>
    <div class="tl" aria-label="Points on the video timeline">${dur ? list.filter(i => g.ev[i].p).map(i => { const e = g.ev[i], x = tOf(e) / dur * 100; return x >= 0 && x <= 100 ? `<button class="${e.p}${i === fsel ? ' on' : ''}" style="left:${x}%" data-jump="${i}" aria-label="${esc(desc(e))}"></button>` : ''; }).join('') : ''}</div>
    <div class="sync"><span>Line up the video:</span><button class="act" data-off="-5">−5s</button><button class="act" data-off="-1">−1s</button><button class="act" data-off="1">+1s</button><button class="act" data-off="5">+5s</button><b>${filmOff > 0 ? '+' : ''}${filmOff}s</b>
    ${fsel >= 0 ? '<button class="act" data-syncnow>The selected play is happening now</button>' : ''}</div>`
    : `<div class="drop"><h3>Film this game</h3><ol>
      <li>Put this phone on a tripod or the bleachers, pointed at the court.</li>
      <li>Tap Record with Courtside. The video saves on this phone in small pieces, so long games are safe.</li>
      <li>The scorer logs plays on their own phone. Every play lines up with your video automatically.</li>
      <li>Afterwards, tap any play to jump straight to it.</li></ol>
      <div class="row"><button class="act good" data-cam>Record with Courtside</button>
      <label class="pick act">Load a video file<input type="file" id="vid" accept="video/*"></label></div>
      <span style="font-size:14px;color:#c8cfdb">Video never leaves your phone. Phone clocks can differ by a second or two, so use the sync buttons if a play looks early or late.</span></div>`;
  const plays = list.map(i => { const e = g.ev[i]; return `<li><button data-jump="${i}" class="${i === fsel ? 'on' : ''}"><time>${fmt(tOf(e))}</time><span>${esc(desc(e))}</span>${e.p ? `<em class="${e.p}">${e.p === 'us' ? '+1 us' : '+1 them'}</em>` : ''}</button></li>`; }).join('');
  return `<section class="sec"><h2>${src ? `${list.length} play${list.length === 1 ? '' : 's'} in this video` : 'Game film'}</h2>
  ${clipRows ? `<div class="clips">${clipRows}</div>` : ''}
  ${src ? `<div class="row"><button class="act" data-cam>Record another clip</button><label class="pick act ghost">Load a different video<input type="file" id="vid" accept="video/*"></label></div>` : ''}
  <div class="film"><div>${left}</div>
  <div class="side2"><div class="tabs" role="group" aria-label="Show">${Object.entries(FILT).map(([k, [l]]) => `<button data-ff="${k}" aria-pressed="${ffilter === k}">${l}</button>`).join('')}</div>
    <label for="fplayer">Player<select id="fplayer"><option value="">Everyone</option>${team.roster.map(p => `<option value="${esc(p.id)}" ${fplayer === p.id ? 'selected' : ''}>#${esc(p.num)} ${esc(p.name)}</option>`).join('')}</select></label>
    ${src && list.length ? `<div class="row"><button class="act good" data-reel>${reel ? 'Stop highlight reel' : `Play highlight reel (${list.length})`}</button></div>` : ''}
    ${plays ? `<ul class="plays">${plays}</ul>` : `<p class="note">${src ? 'No plays match, or the video and plays are from different times.' : 'Record or load a video to see the plays on it.'}</p>`}
  </div></div></section>`;
}

/* ---------- render ---------- */
function placeBall(anim) {
  const b = $('#ball'); if (!b) return;
  const id = g?.last, t = id && [...document.querySelectorAll('.pl')].find(x => x.dataset.sel === id);
  if (!t) { b.style.opacity = 0; return; }
  const x = t.offsetLeft + t.offsetWidth - 20, y = t.offsetTop - 8;
  if (lastBall && anim) { b.style.transition = 'none'; b.style.transform = `translate(${lastBall.x}px,${lastBall.y}px)`; b.style.opacity = 1; b.getBoundingClientRect(); b.style.transition = ''; }
  else if (!anim) b.style.transition = 'none';
  requestAnimationFrame(() => { b.style.transform = `translate(${x}px,${y}px)`; b.style.opacity = 1; if (!anim) requestAnimationFrame(() => b.style.transition = ''); });
  lastBall = { x, y };
}
function render() {
  renderTop();
  const sc = $('.plays')?.scrollTop || 0;
  let html;
  if (view === 'loading') html = '<p class="note">Loading Courtside…</p>';
  else if (view === 'signin') html = viewSignin();
  else if (view === 'home') html = viewHome();
  else if (teamErr === 'private') html = `<div class="empty"><h2>This team is private</h2><p>${user ? 'Join with the team code from your coach to see it.' : 'Sign in, then enter the team code from your coach.'}</p><button class="act good" data-${user ? 'home' : 'signin'}>${user ? 'Enter a code' : 'Sign in'}</button></div>`;
  else if (teamErr === 'missing') html = `<div class="empty"><h2>Team not found</h2><p>The link may be old, or the team was deleted.</p>${user ? '<button class="act good" data-home>Your teams</button>' : ''}</div>`;
  else if (!team) html = '<p class="note">Loading team…</p>';
  else html = { game: viewGame, stats: viewStats, film: viewFilm, rot: viewRot, players: viewPlayers, team: viewTeam }[tab]();
  const before = {}; // where each player's circle was, so a rotation slides instead of jumping
  if (view === 'team' && tab === 'game') document.querySelectorAll('.pl[data-sel]').forEach(el => { before[el.dataset.sel] = el.getBoundingClientRect(); });
  $('#view').innerHTML = html;
  if (view === 'team' && tab === 'game') {
    placeBall(true);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) document.querySelectorAll('.pl[data-sel]').forEach(el => {
      const b = before[el.dataset.sel]; if (!b) return;
      const a = el.getBoundingClientRect(), dx = b.left - a.left, dy = b.top - a.top;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(.3,.9,.3,1)' });
    });
  }
  if (view === 'team' && tab === 'film') { const s = $('#vslot'); if (s) s.appendChild(getVideo()); const p = $('.plays'); if (p) p.scrollTop = sc; }
}

/* ---------- events ---------- */
document.addEventListener('click', async ev => {
  const t = ev.target.closest('button'); if (!t || t.disabled || (t.type === 'submit' && t.form)) return;
  const d = t.dataset, prevKey = confirmKey;
  const twoTap = key => { if (prevKey === key) { confirmKey = ''; return true; } confirmKey = key; render(); return false; };
  confirmKey = '';
  if (pending && !('who' in d || 'cancelhow' in d || d.sel || d.how || d.howt)) pending = null;
  if (d.tab) { tab = d.tab; sel = null; editP = null; if (tab === 'stats' || tab === 'players') loadGames(); if (tab === 'players') loadProfiles(); if (tab === 'film') refreshClips(); render(); scrollTo(0, 0); return; }
  if ('home' in d) { goHome(); return; }
  if ('signin' in d) { cleanup(); view = 'signin'; render(); return; }
  if ('signout' in d) { await st.signOut(); return; }
  if ('google' in d) { authErr = ''; try { await st.signInGoogle(); } catch (e) { authErr = friendly(e); render(); } return; }
  if (d.authmode) { authMode = d.authmode; authErr = ''; render(); return; }
  if ('reset' in d) { const em = $('#aemail')?.value.trim(); if (!em) { authErr = 'Type your email first, then tap Forgot password.'; render(); return; } try { await st.resetPassword(em); toast('Password reset email sent.'); } catch (e) { authErr = friendly(e); render(); } return; }
  if (d.open) { openTeam(d.open); return; }
  if (d.sel) { if (pending) { pickWho(d.sel); return; } sel = sel === d.sel ? null : d.sel; render(); return; }
  if ('who' in d) { pickWho(d.who || null); return; }
  if ('cancelhow' in d) { pending = null; render(); return; }
  if ('close' in d) { sel = null; render(); return; }
  if (d.a) { const [k, v] = d.a.split(':'); if (k === 'atk' && v === 'tip') rec(sel, 'atk', 'kill', 'tip'); else rec(sel, k, k === 'pass' ? +v : (v || null)); return; }
  if (d.how) { quick(d.how); return; }
  if (d.howt) { quick(d.howt, 'them'); return; }
  if (d.pt) { rec(null, 'pt', d.pt); return; }
  if (d.mode) { scoreOnly = d.mode === 'score'; local('scoreOnly', scoreOnly); sel = null; render(); return; }
  if ('undo' in d) { if (U.length) { g = JSON.parse(U.pop()); sel = null; saveGame(); render(); } return; }
  if (d.sub) { const i = g.rot.indexOf(sel); if (i >= 0) { snap(); g.rot[i] = d.sub; sel = d.sub; saveGame(); render(); } return; }
  if (d.start) { snap(); startSet(g, d.start); sel = null; saveGame(); render(); return; }
  if (d.first) { g.serve = d.first; saveGame(); render(); return; }
  if ('film0' in d) { snap(); g.film0 = Date.now(); saveGame(); render(); toast('Camera start marked.'); return; }
  if (d.scope) { scope = d.scope; render(); return; }
  if (d.color) { saveTeam({ color: d.color }); applyColor(d.color); render(); return; }
  if ('add' in d) { const id = 'p' + Date.now().toString(36); team.roster.push({ id, num: '', name: '', pos: 'OH' }); saveTeam({ roster: team.roster }); render(); document.querySelector(`input[data-f="name"][data-id="${id}"]`)?.focus(); return; }
  if (d.del) { saveTeam({ roster: team.roster.filter(p => p.id !== d.del), lineup: team.lineup.map(x => x === d.del ? '' : x) }); render(); return; }
  if (d.copy != null) { try { await navigator.clipboard.writeText(d.copy); toast('Copied.'); } catch (e) { toast('Copy failed. Press and hold to copy instead.'); } return; }
  if ('leave' in d) { if (twoTap('leave')) leaveTeam(); return; }
  if (d.editp != null) { editP = d.editp || null; render(); return; }
  if (d.claim) { const pr = { ...(profiles[d.claim] || {}), claimedBy: user.uid }; delete pr.id; try { await st.set(`teams/${teamId}/profiles/${d.claim}`, pr); profiles[d.claim] = pr; editP = d.claim; render(); } catch (e) { toast('Could not claim: ' + e.message); } return; }
  if ('cam' in d) { openCam(); return; }
  if ('camrec' in d) { camRec(); return; }
  if ('camclose' in d) { closeCam(); return; }
  if (d.clip) { watchClip(d.clip); return; }
  if (d.delclip) { if (twoTap('del' + d.delclip)) { if (src?.id === d.delclip) { src = null; video?.removeAttribute('src'); } await idb.remove(d.delclip); refreshClips(); } return; }
  if (d.jump != null) { fsel = +d.jump; reel = null; render(); seek(fsel); return; }
  if (d.ff) { ffilter = d.ff; reel = null; render(); return; }
  if (d.off) { filmOff = Math.round((filmOff + +d.off) * 10) / 10; render(); return; }
  if ('syncnow' in d) { const e = g.ev[fsel]; if (e && video) { filmOff = Math.round((video.currentTime - (e.at - src.start) / 1000) * 10) / 10; render(); } return; }
  if ('reel' in d) { if (reel) { reel = null; video?.pause(); } else { const l = filmList(); if (l.length) { reel = { list: l, i: 0 }; fsel = l[0]; seek(fsel); } } render(); return; }
  if (prevKey) render();
});
document.addEventListener('submit', async ev => {
  ev.preventDefault(); const f = ev.target;
  try {
    if (f.id === 'authform') {
      authErr = ''; const em = $('#aemail').value.trim(), pw = $('#apw').value;
      if (authMode === 'up') { const u = await st.signUpEmail(em, pw, $('#aname').value.trim()); if (u) { user = { ...u, name: $('#aname')?.value.trim() || u.name }; } }
      else await st.signInEmail(em, pw);
    } else if (f.id === 'joinform') { const id = await joinTeam($('#jcode').value); openTeam(id); }
    else if (f.id === 'createform') { const id = await createTeam($('#cname').value.trim() || 'My Team'); openTeam(id); tab = 'team'; }
    else if (f.id === 'newgame') {
      if (!validLineup()) return;
      const o = $('#opp').value.trim();
      if (g && !g.over && g.ev.length && confirmKey !== 'newgame') { confirmKey = 'newgame'; render(); $('#opp').value = o; return; }
      confirmKey = '';
      const gid = rid(); const ng = newGame(o);
      await st.set(`teams/${teamId}/games/${gid}`, ng); await saveTeam({ curGame: gid }); watchGame(gid); loadGames(); toast('Game started. Good luck!');
    } else if (f.dataset.prof) {
      const pid = f.dataset.prof, pr = { ...(profiles[pid] || {}) }; delete pr.id;
      new FormData(f).forEach((v, k) => pr[k] = String(v).trim().slice(0, 300));
      if (role !== 'owner') pr.claimedBy = user.uid; else if (!('claimedBy' in pr)) pr.claimedBy = null;
      await st.set(`teams/${teamId}/profiles/${pid}`, pr); profiles[pid] = pr; editP = null; render(); toast('Profile saved.');
    }
  } catch (e) { if (f.id === 'authform') { authErr = friendly(e); render(); } else toast(friendly(e)); }
});
document.addEventListener('change', ev => {
  const t = ev.target, d = t.dataset;
  if (t.id === 'hintsw') { hints = t.checked; local('hints', hints); render(); return; }
  if (t.id === 'vid') { const fl = t.files?.[0]; if (fl) setSource({ kind: 'file', id: 'file', start: g.film0 || ((g.ev[0]?.at || Date.now()) - 15000), name: fl.name, url: URL.createObjectURL(fl) }); if (!g.film0) toast('No camera start was marked, so the timing is a guess. Use the sync buttons to line it up.'); return; }
  if (t.id === 'fplayer') { fplayer = t.value; reel = null; render(); return; }
  if (t.id === 'gpick') { watchGame(t.value); return; }
  if (!team || !canScore()) return;
  if (t.id === 'tname') { saveTeam({ name: t.value.trim() || 'My Team' }); if (user) st.set('users/' + user.uid, { teams: { [teamId]: { name: t.value.trim() || 'My Team', role } } }, true); }
  else if (t.id === 'pub') saveTeam({ public: t.checked });
  else if (t.id === 'bestof') saveTeam({ bestOf: +t.value });
  else if (d.f) { const p = team.roster.find(x => x.id === d.id); if (p) { p[d.f] = d.f === 'num' ? t.value.replace(/\D/g, '').slice(0, 2) : t.value.trim(); saveTeam({ roster: team.roster }); } }
  else if (d.lu != null) { team.lineup[+d.lu] = t.value; saveTeam({ lineup: team.lineup }); if (g && !g.ev.length && gameId === team.curGame && validLineup()) { g.rot = team.lineup.slice(); saveGame(); } }
  else return;
  render();
});
let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => view === 'team' && tab === 'game' && placeBall(false), 120); });

function friendly(e) {
  const c = e?.code || '';
  return ({
    'auth/invalid-credential': 'That email and password don\'t match.', 'auth/wrong-password': 'That email and password don\'t match.', 'auth/user-not-found': 'No account with that email yet. Create one instead.',
    'auth/email-already-in-use': 'There\'s already an account with that email. Sign in instead.', 'auth/weak-password': 'Use at least 6 characters for your password.',
    'auth/invalid-email': 'That email address doesn\'t look right.', 'auth/popup-closed-by-user': 'Sign-in window was closed.', 'auth/unauthorized-domain': 'This website isn\'t on the list of allowed sites in Firebase yet (see README step 4).',
    'permission-denied': 'You don\'t have permission to do that on this team.'
  })[c] || e?.message || 'Something went wrong.';
}

/* ---------- start ---------- */
(async () => {
  st = await initStore();
  const tparam = new URLSearchParams(location.search).get('t');
  let started = false;
  st.onUser(u => {
    user = u;
    if (!started) { started = true; if (tparam) { openTeam(tparam); return; } }
    if (!user) { if (view === 'team' && team) { role = 'guest'; render(); return; } cleanup(); view = 'signin'; render(); return; }
    if (teamId) { openTeam(teamId); return; } // came back from signing in while looking at a team
    goHome();
  });
})();
