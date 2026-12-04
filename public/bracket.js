const MATCH_H = 88;
const GAP = 18;
const CHAMP_H = 76;
const ROUND_NAME = { 1: 'Final', 2: 'Semifinal', 4: 'Cuartos', 8: 'Octavos', 16: 'Dieciseisavos' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

function matchRounds(size) {
  return Math.round(Math.log2(size));
}

function roundName(size, round) {
  const matches = size / 2 ** (round + 1);
  return ROUND_NAME[matches] ?? `Ronda ${round + 1}`;
}

function columnHeight(size) {
  const n = size / 2;
  return n * MATCH_H + (n - 1) * GAP;
}

/** Alinea cada partido con el centro de los dos que lo alimentan. */
function matchTop(round, match) {
  const span = 2 ** round;
  const block = MATCH_H + GAP;
  return (match * span + (span - 1) / 2) * block;
}

function hue(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/**
 * Cuadro de eliminatorias.
 * `editable`: el boss arrastra equipos. Si no, es la vista pública en vivo.
 */
export function mountBracket(root, { editable }) {
  let state = null;
  let teamsById = new Map();
  let slotMap = new Map();
  let drag = null;
  let queued = null;
  let liveOn = true;
  let toastTimer = 0;
  let publicRound = 0;
  let openTeamId = null;

  const teamAt = (round, match, side) => slotMap.get(`${round}:${match}:${side}`) ?? null;

  function index(next) {
    teamsById = new Map(next.teams.map((t) => [t.id, t]));
    slotMap = new Map(next.slots.map((s) => [`${s.round}:${s.match}:${s.side}`, s.teamId]));
  }

  function apply(next) {
    if (drag) {
      queued = next;
      return;
    }
    state = next;
    index(state);
    render();
  }

  function toast(message) {
    const el = root.querySelector('.toast');
    if (!el) return;
    el.hidden = false;
    el.textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  function setLive(on) {
    liveOn = on;
    const el = root.querySelector('[data-live]');
    const text = root.querySelector('[data-live-text]');
    if (!el || !text) return;
    el.classList.toggle('off', !on);
    text.textContent = on ? 'En vivo' : 'Reconectando';
  }

  async function send(url, options) {
    const res = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options?.headers },
    });
    if (res.status === 401 && editable) {
      location.href = '/boss/login';
      throw new Error('Sesión expirada');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar');
    apply(data);
  }

  function face(name, url) {
    if (url) return `<img class="face" draggable="false" src="${esc(url)}" alt="" />`;
    return `<span class="face" style="background:hsl(${hue(name)} 42% 46%)">${esc((name || '?').charAt(0).toUpperCase())}</span>`;
  }

  function faces(team) {
    if (!team.members.length) return face(team.name, null);
    return team.members.slice(0, 2).map((m) => face(m.name, m.photoUrl)).join('');
  }

  function fateOf(round, match, teamId) {
    const rounds = matchRounds(state.size);
    if (round >= rounds) return 'champ';
    const winner = teamAt(round + 1, Math.floor(match / 2), match % 2);
    if (!winner) return '';
    return winner === teamId ? 'in' : 'out';
  }

  function where(from) {
    if (!from) return 'por ubicar';
    const rounds = matchRounds(state.size);
    if (from.round >= rounds) return 'campeón';
    return roundName(state.size, from.round);
  }

  function chip(teamId, from, fate) {
    const team = teamsById.get(teamId);
    const fromAttr = from
      ? ` data-from-round="${from.round}" data-from-match="${from.match}" data-from-side="${from.side}"`
      : '';
    const label = fate === 'in'
      ? '<span class="fate">Pasa</span>'
      : fate === 'out'
        ? '<span class="fate">Fuera</span>'
        : fate === 'champ'
          ? '<span class="fate">Campeón</span>'
          : '';
    const name = team ? team.name : 'Equipo eliminado';
    const pics = team ? `<span class="faces">${faces(team)}</span>` : '';
    const role = editable
      ? ` role="button" draggable="true" aria-label="${esc(`${name}, ${where(from)}`)}"`
      : ` role="button" tabindex="0" aria-label="${esc(name)}"`;
    return `<div class="chip"${role} data-team="${esc(teamId)}"${fromAttr}>${pics}<span class="tname">${esc(name)}</span>${label}</div>`;
  }

  function leadersHtml() {
    const rounds = matchRounds(state.size);
    const champId = teamAt(rounds, 0, 0);
    if (champId) {
      const rival = [0, 1].map((side) => teamAt(rounds - 1, 0, side)).find((id) => id && id !== champId);
      return card(champId, 'Campeón', true) + (rival ? card(rival, 'Finalista', false) : '');
    }
    for (let round = rounds - 1; round >= 1; round--) {
      const ids = teamsInRound(round);
      if (!ids.length) continue;
      const title = round === rounds - 1 ? 'En la final' : 'Va ganando';
      return ids.map((id) => card(id, title, false)).join('');
    }
    const started = state.slots.some((s) => s.teamId);
    const message = started
      ? 'Primera ronda en juego'
      : (editable ? 'Arrastra los equipos para armar el cuadro' : 'El cuadro todavía no empieza');
    return `<p class="quiet">${message}</p>`;
  }

  function teamsInRound(round) {
    const ids = [];
    for (const slot of state.slots) {
      if (slot.round === round && slot.teamId && !ids.includes(slot.teamId)) ids.push(slot.teamId);
    }
    return ids;
  }

  function card(teamId, title, champion) {
    const team = teamsById.get(teamId);
    if (!team) return '';
    const open = editable ? '' : ` type="button" data-team="${esc(teamId)}"`;
    const tag = editable ? 'article' : 'button';
    return `<${tag} class="leader${champion ? ' champ' : ''}"${open}>
      <span class="faces">${faces(team)}</span>
      <div><p class="who">${esc(title)}</p><div class="tname">${esc(team.name)}</div></div>
    </${tag}>`;
  }

  function liveTables() {
    const rounds = matchRounds(state.size);
    for (let round = 0; round < rounds; round++) {
      const matches = state.size / 2 ** (round + 1);
      const pending = [];
      for (let match = 0; match < matches; match++) {
        const advanced = teamAt(round + 1, Math.floor(match / 2), match % 2);
        if (advanced) continue;
        const home = teamAt(round, match, 0);
        const away = teamAt(round, match, 1);
        if (!home && !away) continue;
        pending.push({ home, away });
      }
      if (pending.length) {
        return {
          label: roundName(state.size, round),
          tables: pending.slice(0, 4),
          waiting: Math.max(0, pending.length - 4),
        };
      }
    }
    return { label: '', tables: [], waiting: 0 };
  }

  function sideRow(teamId) {
    if (!teamId) return '<p class="sim-empty">Por definir</p>';
    return chip(teamId, null, '');
  }

  function simHtml() {
    if (editable || !state) return '';
    const { label, tables, waiting } = liveTables();
    const cards = tables.length
      ? tables.map((table, index) => (
        `<article class="mesa"><p class="mesa-k">Mesa ${index + 1}</p>${sideRow(table.home)}${sideRow(table.away)}</article>`
      )).join('')
      : [1, 2, 3, 4].map((mesa) => (
        `<article class="mesa is-empty"><p class="mesa-k">Mesa ${mesa}</p><p class="quiet">Libre</p></article>`
      )).join('');
    const wait = waiting
      ? `<p class="quiet sim-wait">Quedan ${waiting} ${waiting === 1 ? 'partido' : 'partidos'} para la siguiente tanda.</p>`
      : '';
    return `<section class="sim" aria-label="Simulador">
      <div class="sim-head">
        <div>
          <h2>Simulador</h2>
          <p>Se juegan 3 o 4 partidas a la vez. Cada mesa es una pareja contra otra.</p>
        </div>
        ${label ? `<p class="sim-round">${esc(label)}</p>` : ''}
      </div>
      <div class="mesas">${cards}</div>
      ${wait}
    </section>`;
  }

  function roundsHtml() {
    if (editable || !state) return '';
    const rounds = matchRounds(state.size);
    if (publicRound > rounds) publicRound = 0;
    const labels = Array.from({ length: rounds }, (_, round) => roundName(state.size, round));
    labels.push('Campeón');
    const tabs = labels.map((label, index) => (
      `<button type="button" data-round-tab="${index}" class="${index === publicRound ? 'on' : ''}">${esc(label)}</button>`
    )).join('');
    let body = '';
    if (publicRound >= rounds) {
      const champId = teamAt(rounds, 0, 0);
      body = champId ? card(champId, 'Campeón', true) : '<p class="quiet">Por definir</p>';
    } else {
      const matches = state.size / 2 ** (publicRound + 1);
      const items = [];
      for (let match = 0; match < matches; match++) {
        items.push(`<article class="phone-match"><p class="phone-kicker">Partido ${match + 1}</p>${slotHtml(publicRound, match, 0)}${slotHtml(publicRound, match, 1)}</article>`);
      }
      body = items.join('');
    }
    return `<section class="rounds" aria-label="Rondas"><div class="round-tabs">${tabs}</div><div class="round-body">${body}</div></section>`;
  }

  function howHtml() {
    if (editable) return '';
    return `<section class="how" aria-label="Cómo se lee el cuadro">
      <article><h2>Entran en parejas</h2><p>Cada equipo son dos jugadores. Toca el nombre para verlos.</p></article>
      <article><h2>De a 3 o 4 mesas</h2><p>En el simulador no juegan todos juntos: salen hasta cuatro partidas a la vez.</p></article>
      <article><h2>Quien gana, pasa</h2><p>El que clasifica sigue en el cuadro. La última casilla es el campeón.</p></article>
    </section>`;
  }

  function paintDialog() {
    root.querySelector('.team-dialog')?.remove();
    if (editable || !openTeamId) return;
    const team = teamsById.get(openTeamId);
    if (!team) {
      openTeamId = null;
      return;
    }
    const members = team.members.length
      ? team.members.map((member) => `<li>${face(member.name, member.photoUrl)}<span>${esc(member.name)}</span></li>`).join('')
      : '<li class="quiet">Esta pareja todavía no tiene jugadores cargados.</li>';
    const dialog = document.createElement('div');
    dialog.className = 'team-dialog';
    dialog.innerHTML = `<button type="button" class="team-back" data-close-team aria-label="Cerrar"></button>
      <div class="team-card" role="dialog" aria-modal="true" aria-labelledby="team-dialog-title">
        <div class="team-card-top">
          <div>
            <h2 id="team-dialog-title">${esc(team.name)}</h2>
            <p>Los dos jugadores de la pareja.</p>
          </div>
          <button type="button" class="team-x" data-close-team aria-label="Cerrar">×</button>
        </div>
        <ul>${members}</ul>
      </div>`;
    root.append(dialog);
  }

  function slotLabel(round, match, side) {
    const rounds = matchRounds(state.size);
    if (round >= rounds) return 'Casilla de campeón';
    const pos = side === 0 ? 'arriba' : 'abajo';
    return `${roundName(state.size, round)}, partido ${match + 1}, ${pos}`;
  }

  function slotHtml(round, match, side) {
    const teamId = teamAt(round, match, side);
    const fate = teamId ? fateOf(round, match, teamId) : '';
    const inside = teamId
      ? chip(teamId, { round, match, side }, fate)
      : `<span class="hint">${editable ? 'Soltar' : 'Por definir'}</span>`;
    const role = editable ? ` role="button" aria-label="${esc(slotLabel(round, match, side))}"` : '';
    return `<div class="slot ${fate}"${role} data-drop="slot" data-round="${round}" data-match="${match}" data-side="${side}">${inside}</div>`;
  }

  function boardHtml() {
    const rounds = matchRounds(state.size);
    const height = columnHeight(state.size);
    let html = '';
    for (let round = 0; round < rounds; round++) {
      const matches = state.size / 2 ** (round + 1);
      let matchesHtml = '';
      for (let match = 0; match < matches; match++) {
        matchesHtml += `<div class="match" data-round="${round}" data-match="${match}" style="top:${matchTop(round, match)}px">${slotHtml(round, match, 0)}${slotHtml(round, match, 1)}</div>`;
      }
      html += `<div class="col"><div class="col-title">${roundName(state.size, round)}</div><div class="col-body" style="height:${height}px">${matchesHtml}</div></div>`;
    }
    const champId = teamAt(rounds, 0, 0);
    const champTop = matchTop(rounds - 1, 0) + MATCH_H / 2 - CHAMP_H / 2;
    const inside = champId
      ? chip(champId, { round: rounds, match: 0, side: 0 }, 'champ')
      : `<span class="hint">${editable ? 'Soltar campeón' : 'Por definir'}</span>`;
    const champRole = editable ? ' role="button" aria-label="Casilla de campeón"' : '';
    html += `<div class="col"><div class="col-title">Campeón</div><div class="col-body" style="height:${height}px"><div class="champ${champId ? ' filled' : ''}"${champRole} data-drop="slot" data-round="${rounds}" data-match="0" data-side="0" style="top:${champTop}px">${inside}</div></div></div>`;
    return html;
  }

  function toolsHtml() {
    if (!editable) return '';
    const placed = new Set(state.slots.filter((s) => s.round === 0 && s.teamId).map((s) => s.teamId));
    const pool = state.teams.filter((t) => !placed.has(t.id));
    const sizes = [4, 8, 16, 32].map((size) => (
      `<button type="button" data-size="${size}" class="${size === state.size ? 'on' : ''}">${size}</button>`
    )).join('');
    const chips = pool.length
      ? pool.map((t) => chip(t.id, null, '')).join('')
      : '<span class="pool-empty">Todos los equipos ya están en la primera ronda.</span>';
    return `<div class="tools">
      <div class="sizes"><span class="sizes-label">Equipos</span><div class="sizes-btns">${sizes}</div></div>
      <p class="help">Arrastra un equipo a la primera ronda. Arrástralo al partido siguiente para clasificarlo, o suéltalo en «No clasifica» para sacarlo.</p>
      <button type="button" class="texty" data-reset>Vaciar cuadro</button>
    </div>
    <div class="pool">${chips}</div>
    <div class="outzone" data-drop="out" role="button" aria-label="No clasifica">No clasifica</div>`;
  }

  function render() {
    const mode = editable ? 'editable' : 'is-public';
    const eyebrow = editable ? 'Cuarentazo' : 'Eventos Oland';
    const title = editable ? 'Eliminatorias' : 'Cuarentazo';
    const sub = editable
      ? 'Arrastra quién clasifica y quién no.'
      : 'Eliminatorias en vivo. En el simulador se juegan 3 o 4 partidas a la vez. Toca una pareja para ver quiénes son.';
    root.innerHTML = `<div class="bracket-app ${mode}">
      <header class="top">
        <div>
          <p class="eyebrow">${eyebrow}</p>
          <h1>${title}</h1>
          <p class="sub">${sub}</p>
        </div>
        <span class="live" data-live><i></i><span data-live-text>En vivo</span></span>
      </header>
      ${state ? simHtml() : ''}
      <div class="leaders">${state ? leadersHtml() : ''}</div>
      ${state && editable ? toolsHtml() : ''}
      <p class="toast" hidden></p>
      ${state ? roundsHtml() : ''}
      ${state ? `<div class="frame"><div class="board"><svg class="lines"></svg><div class="columns">${boardHtml()}</div></div></div>` : '<p class="quiet">Cargando el cuadro…</p>'}
      ${state ? howHtml() : ''}
    </div>`;
    if (state) requestAnimationFrame(drawLines);
    setLive(liveOn);
    paintDialog();
  }

  function drawLines() {
    const board = root.querySelector('.board');
    const svg = root.querySelector('.lines');
    if (!board || !svg || !state) return;
    const origin = board.getBoundingClientRect();
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return {
        left: r.left - origin.left,
        right: r.right - origin.left,
        mid: r.top - origin.top + r.height / 2,
      };
    };
    const crisp = (n) => Math.round(n) + 0.5;
    const paths = [];
    const link = (fromEl, toEl) => {
      if (!fromEl || !toEl) return;
      const a = box(fromEl);
      const b = box(toEl);
      const mid = crisp((a.right + b.left) / 2);
      paths.push(`M ${crisp(a.right)} ${crisp(a.mid)} H ${mid} V ${crisp(b.mid)} H ${crisp(b.left)}`);
    };

    const rounds = matchRounds(state.size);
    for (let round = 0; round < rounds - 1; round++) {
      const matches = state.size / 2 ** (round + 1);
      for (let match = 0; match < matches; match += 2) {
        const a = board.querySelector(`.match[data-round="${round}"][data-match="${match}"]`);
        const b = board.querySelector(`.match[data-round="${round}"][data-match="${match + 1}"]`);
        const next = board.querySelector(`.match[data-round="${round + 1}"][data-match="${match / 2}"]`);
        link(a, next);
        link(b, next);
      }
    }
    link(
      board.querySelector(`.match[data-round="${rounds - 1}"][data-match="0"]`),
      board.querySelector('.champ'),
    );

    const width = board.scrollWidth;
    const height = board.scrollHeight;
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.replaceChildren(...paths.map((d) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', d);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', editable ? '#d4d4d8' : '#d9cbb6');
      path.setAttribute('stroke-width', '1.5');
      return path;
    }));
  }

  function teamsIn(round, match) {
    return [0, 1].map((side) => teamAt(round, match, side)).filter(Boolean);
  }

  function canDrop(target) {
    if (!drag) return false;
    if (target.kind === 'out') return drag.from != null;
    if (target.round === 0) return drag.from == null || drag.from.round === 0;
    const feederRound = target.round - 1;
    const feederMatch = target.match * 2 + target.side;
    return teamsIn(feederRound, feederMatch).includes(drag.teamId);
  }

  function targetFrom(node) {
    if (!node) return null;
    const el = node.closest('[data-drop]');
    if (!el || !root.contains(el)) return null;
    if (el.dataset.drop === 'out') return { kind: 'out', el };
    return {
      kind: 'slot',
      el,
      round: Number(el.dataset.round),
      match: Number(el.dataset.match),
      side: Number(el.dataset.side),
    };
  }

  function clearMarks() {
    root.querySelectorAll('.can-drop, .over, .lifting').forEach((el) => {
      el.classList.remove('can-drop', 'over', 'lifting');
    });
    root.querySelector('.bracket-app')?.classList.remove('is-dragging');
    document.body.classList.remove('dragging-team');
  }

  function markTargets() {
    root.querySelector('.bracket-app')?.classList.add('is-dragging');
    document.body.classList.add('dragging-team');
    root.querySelectorAll('[data-drop]').forEach((el) => {
      const target = targetFrom(el);
      if (target && canDrop(target)) el.classList.add('can-drop');
    });
  }

  let dropped = false;

  root.addEventListener('dragstart', (event) => {
    if (!editable) return;
    const chipEl = event.target.closest?.('.chip');
    if (!chipEl || !root.contains(chipEl)) return;
    const from = chipEl.dataset.fromRound == null ? null : {
      round: Number(chipEl.dataset.fromRound),
      match: Number(chipEl.dataset.fromMatch),
      side: Number(chipEl.dataset.fromSide),
    };
    drag = { teamId: chipEl.dataset.team, from };
    dropped = false;
    event.dataTransfer?.setData('text/plain', chipEl.dataset.team);
    event.dataTransfer.effectAllowed = 'move';
    chipEl.classList.add('lifting');
    markTargets();
  });

  root.addEventListener('dragover', (event) => {
    const target = targetFrom(event.target);
    if (!target || !canDrop(target)) return;
    event.preventDefault();
    root.querySelectorAll('.over').forEach((el) => el.classList.remove('over'));
    target.el.classList.add('over');
  });

  root.addEventListener('drop', async (event) => {
    event.preventDefault();
    const target = targetFrom(event.target);
    const current = drag;
    const sameSlot = Boolean(target && current?.from && target.kind === 'slot'
      && current.from.round === target.round
      && current.from.match === target.match
      && current.from.side === target.side);
    const allowed = Boolean(current && target && canDrop(target) && !sameSlot);
    dropped = true;
    drag = null;
    clearMarks();
    if (!allowed || !current || !target) {
      if (queued) {
        const next = queued;
        queued = null;
        apply(next);
      }
      return;
    }
    queued = null;
    try {
      if (target.kind === 'out') {
        await send('/api/bracket/slot', {
          method: 'PUT',
          body: JSON.stringify({
            round: current.from.round,
            match: current.from.match,
            side: current.from.side,
            teamId: null,
          }),
        });
      } else {
        await send('/api/bracket/slot', {
          method: 'PUT',
          body: JSON.stringify({
            round: target.round,
            match: target.match,
            side: target.side,
            teamId: current.teamId,
          }),
        });
      }
    } catch (err) {
      toast(err.message);
    }
  });

  root.addEventListener('dragend', () => {
    if (dropped) {
      dropped = false;
      return;
    }
    drag = null;
    clearMarks();
    if (queued) {
      const next = queued;
      queued = null;
      apply(next);
    }
  });

  root.addEventListener('pointerdown', (event) => {
    // En el escritorio se arrastra con el gesto nativo. En el dedo, con el puntero.
    if (!editable || drag || event.pointerType !== 'touch') return;
    const chipEl = event.target.closest?.('.chip');
    if (!chipEl || !root.contains(chipEl)) return;
    if (event.button != null && event.button !== 0) return;
    event.preventDefault();

    const from = chipEl.dataset.fromRound == null ? null : {
      round: Number(chipEl.dataset.fromRound),
      match: Number(chipEl.dataset.fromMatch),
      side: Number(chipEl.dataset.fromSide),
    };
    drag = { teamId: chipEl.dataset.team, from };
    const ghost = chipEl.cloneNode(true);
    ghost.classList.add('ghost');
    document.body.append(ghost);
    const placeGhost = (ev) => {
      ghost.style.left = `${ev.clientX + 14}px`;
      ghost.style.top = `${ev.clientY - 18}px`;
    };
    placeGhost(event);
    chipEl.classList.add('lifting');
    markTargets();

    const frame = root.querySelector('.frame');
    const move = (ev) => {
      placeGhost(ev);
      ghost.style.visibility = 'hidden';
      const under = targetFrom(document.elementFromPoint(ev.clientX, ev.clientY));
      ghost.style.visibility = '';
      root.querySelectorAll('.over').forEach((el) => el.classList.remove('over'));
      if (under && canDrop(under)) under.el.classList.add('over');
      if (frame) {
        const rect = frame.getBoundingClientRect();
        if (ev.clientX > rect.right - 56) frame.scrollLeft += 18;
        else if (ev.clientX < rect.left + 56) frame.scrollLeft -= 18;
      }
    };
    const up = async (ev) => {
      chipEl.removeEventListener('pointermove', move);
      chipEl.removeEventListener('pointerup', up);
      chipEl.removeEventListener('pointercancel', up);
      ghost.style.visibility = 'hidden';
      const target = targetFrom(document.elementFromPoint(ev.clientX, ev.clientY));
      ghost.remove();
      const current = drag;
      const sameSlot = Boolean(target && current?.from && target.kind === 'slot'
        && current.from.round === target.round
        && current.from.match === target.match
        && current.from.side === target.side);
      const allowed = Boolean(target && canDrop(target) && !sameSlot);
      drag = null;
      clearMarks();
      if (!allowed || !current || !target) {
        if (queued) {
          const next = queued;
          queued = null;
          apply(next);
        }
        return;
      }
      queued = null;
      try {
        if (target.kind === 'out') {
          await send('/api/bracket/slot', {
            method: 'PUT',
            body: JSON.stringify({
              round: current.from.round,
              match: current.from.match,
              side: current.from.side,
              teamId: null,
            }),
          });
        } else {
          await send('/api/bracket/slot', {
            method: 'PUT',
            body: JSON.stringify({
              round: target.round,
              match: target.match,
              side: target.side,
              teamId: current.teamId,
            }),
          });
        }
      } catch (err) {
        toast(err.message);
        if (queued) {
          const next = queued;
          queued = null;
          apply(next);
        }
      }
    };
    chipEl.addEventListener('pointermove', move);
    chipEl.addEventListener('pointerup', up);
    chipEl.addEventListener('pointercancel', up);
    chipEl.setPointerCapture?.(event.pointerId);
  });

  root.addEventListener('click', async (event) => {
    const tab = event.target.closest?.('[data-round-tab]');
    if (tab && !editable && root.contains(tab)) {
      publicRound = Number(tab.dataset.roundTab);
      render();
      return;
    }
    if (event.target.closest?.('[data-close-team]')) {
      openTeamId = null;
      root.querySelector('.team-dialog')?.remove();
      return;
    }
    const teamEl = event.target.closest?.('[data-team]');
    if (!editable && teamEl && root.contains(teamEl)) {
      openTeamId = teamEl.dataset.team;
      paintDialog();
      return;
    }
    if (!editable || drag) return;
    const sizeBtn = event.target.closest?.('[data-size]');
    if (sizeBtn) {
      const size = Number(sizeBtn.dataset.size);
      if (!state || size === state.size) return;
      const occupied = state.slots.some((s) => s.teamId);
      if (occupied && !confirm('Cambiar el tamaño vacía el cuadro. ¿Seguimos?')) return;
      try {
        await send('/api/bracket/size', { method: 'PUT', body: JSON.stringify({ size }) });
      } catch (err) {
        toast(err.message);
      }
      return;
    }
    if (event.target.closest?.('[data-reset]')) {
      if (!state?.slots.some((s) => s.teamId)) return;
      if (!confirm('¿Vaciar todo el cuadro?')) return;
      try {
        await send('/api/bracket', { method: 'DELETE' });
      } catch (err) {
        toast(err.message);
      }
    }
  });

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openTeamId) {
      openTeamId = null;
      root.querySelector('.team-dialog')?.remove();
    }
  });

  new ResizeObserver(() => requestAnimationFrame(drawLines)).observe(root);

  const events = new EventSource('/api/bracket/events');
  events.onopen = () => setLive(true);
  events.onmessage = (event) => {
    setLive(true);
    try { apply(JSON.parse(event.data)); } catch { /* un latido no trae datos */ }
  };
  events.onerror = () => setLive(false);

  render();
}
