/* ===== Socket init (klien) ===== */
const socket = io({
  path: '/socket.io',
  transports: ['websocket'],
  upgrade: true,
  reconnection: true,
  reconnectionAttempts: 5,
  timeout: 10000,
});

/* ===== Helper DOM ===== */
function el(sel, root = document) { return root.querySelector(sel); }
function els(sel, root = document) { return [...root.querySelectorAll(sel)]; }
function h(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  });
  children.forEach(c => e.append(c));
  return e;
}

/* ===== Status badge (debug) ===== */
window.addEventListener('DOMContentLoaded', () => {
  const badge = document.createElement('div');
  badge.id = 'sockStatus';
  badge.className = 'small';
  badge.style.cssText = 'position:fixed;right:12px;bottom:12px;background:#eef2ff;border:1px solid #c7d2fe;padding:6px 10px;border-radius:8px;color:#3730a3;z-index:9999';
  badge.textContent = 'Socket: connecting…';
  document.body.append(badge);
});
socket.on('connect', () => {
  const s = el('#sockStatus'); if (s) s.textContent = 'Socket: connected (' + socket.id + ')';
});
socket.on('connect_error', (err) => {
  const s = el('#sockStatus'); if (s) s.textContent = 'Socket error: ' + (err?.message || err);
});
socket.on('disconnect', (reason) => {
  const s = el('#sockStatus'); if (s) s.textContent = 'Socket disconnected: ' + reason;
});

/* ===== Board ===== */
function numberAt(r, c) { // r:0..9 top->down, c:0..9 left->right
  const row = 9 - r;
  const base = row * 10;
  return row % 2 === 0 ? base + c + 1 : base + (10 - c);
}
function buildBoard(container) {
  container.innerHTML = '';
  const grid = h('div', { class: 'grid' });
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const n = numberAt(r, c);
      const tile = h('div', { class: `tile ${((r + c) % 2) ? 'alt' : ''}` });
      tile.append(String(n));
      tile.dataset.n = n;
      tile.append(h('div', { class: 'pawns' }));
      grid.append(tile);
    }
  }
  container.append(grid);
}

/* ===== State & Painter ===== */
let CURRENT = { code: null, me: null, state: null };

function paintPawns(state) {
  els('.tile .pawns').forEach(p => p.innerHTML = '');
  if (!state?.positions) return;
  Object.entries(state.positions).forEach(([pid, pos]) => {
    const tile = el(`.tile[data-n="${pos}"]`);
    if (!tile) return;
    const player = state.players.find(p => p.id === pid);
    const dot = h('div', { class: 'pawn' });
    if (player) dot.style.background = player.color;
    tile.querySelector('.pawns').append(dot);
  });
}

function paintPlayers(state) {
  const wrap = el('#players');
  if (!wrap) return;
  wrap.innerHTML = '';
  state.players.forEach(p => {
    const chip = h('div', { class: 'player-chip' }, [
      h('span', { class: 'pawn', style: `background:${p.color};width:12px;height:12px;border:1px solid #fff;` }),
      h('strong', {}, [p.name]),
    ]);
    wrap.append(chip);
  });
  const rc = el('#roomCode'); if (rc) rc.textContent = state.code || '-';
}

function paintTurn(state) {
  const turnBox = el('#turnBox');
  const rollBtn = el('#rollBtn');
  if (!state?.players?.length) {
    if (turnBox) turnBox.textContent = 'Giliran: -';
    if (rollBtn) rollBtn.disabled = true;
    return;
  }
  const p = state.players[state.currentTurn];
  const isMyTurn = CURRENT.me && p?.id === CURRENT.me.id;
  if (turnBox) turnBox.textContent = `Giliran: ${p?.name || '-'}` + (isMyTurn ? ' (Kamu)' : '');
  if (rollBtn) rollBtn.disabled = !isMyTurn || !state.started;
}

/* ===== Socket events (common) ===== */
socket.on('room:state', (state) => {
  CURRENT.state = state;
  paintPlayers(state);
  paintPawns(state);
  paintTurn(state);
});

socket.on('game:rolled', ({ playerId, dice, newPos }) => {
  const name = CURRENT.state?.players.find(p => p.id === playerId)?.name || 'Pemain';
  const log = el('#lastAction'); if (log) log.textContent = `🎲 ${name} melempar dadu: ${dice}, maju ke ${newPos}`;
});

socket.on('game:finished', ({ winnerId }) => {
  const name = CURRENT.state?.players.find(p => p.id === winnerId)?.name || 'Pemain';
  const log = el('#lastAction'); if (log) log.textContent = `🏆 ${name} menang!`;
});

socket.on('room:closed', () => {
  alert('Room ditutup Admin.');
  location.reload();
});

socket.on('player:kicked', () => {
  alert('Anda dikeluarkan oleh Admin.');
  location.reload();
});

socket.on('admin:error', (msg) => {
  const log = el('#lastAction'); if (log) log.textContent = '⚠️ ' + msg;
  alert(msg);
});
socket.on('player:error', (msg) => {
  const log = el('#lastAction'); if (log) log.textContent = '⚠️ ' + msg;
  alert(msg);
});

/* ===== Page inits ===== */
function initPlayerPage() {
  const board = el('#board');
  buildBoard(board);

  const joinForm = el('#joinForm');
  if (joinForm) {
    joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = el('#joinCode').value.trim().toUpperCase();
      const name = el('#joinName').value.trim();
      CURRENT.code = code;
      socket.emit('player:join', { code, name });
    });
  }

  socket.on('player:joined', ({ code, player }) => {
    CURRENT.code = code; CURRENT.me = player;
    el('#joinCard').style.display = 'none';
    el('#gameCard').style.display = 'block';
    const rc = el('#roomCode'); if (rc) rc.textContent = code;
  });

  const rollBtn = el('#rollBtn');
  if (rollBtn) {
    rollBtn.addEventListener('click', () => {
      socket.emit('player:roll', { code: CURRENT.code });
    });
  }
}

function initAdminPage() {
  const board = el('#board');
  buildBoard(board);

  const createBtn = el('#createBtn');
  if (createBtn) {
    createBtn.addEventListener('click', () => {
      createBtn.disabled = true; createBtn.textContent = 'Membuat…';
      socket.emit('admin:createRoom', (res) => {
        console.log('[ADMIN] createRoom ACK:', res);
        if (!res?.ok) {
          alert('Gagal membuat room: ' + (res?.error || 'unknown'));
          createBtn.disabled = false; createBtn.textContent = 'Buat Room';
          return;
        }
        const adminControls = el('#adminControls');
        if (adminControls) adminControls.style.display = 'block';
        const badge = el('#codeBadge');
        if (badge && badge.textContent === '-') badge.textContent = res.code;
        setTimeout(() => { createBtn.disabled = false; createBtn.textContent = 'Buat Room'; }, 300);
      });
    });
  }

  const startBtn = el('#startBtn');
  if (startBtn) {
    startBtn.addEventListener('click', () => {
      const code = el('#codeBadge').textContent.trim();
      socket.emit('admin:start', { code });
    });
  }

  const resetBtn = el('#resetBtn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      const code = el('#codeBadge').textContent.trim();
      socket.emit('admin:reset', { code });
    });
  }

  // Delegasi klik Kick
  const playersWrap = el('#players');
  if (playersWrap) {
    playersWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-kick]');
      if (!btn) return;
      const pid = btn.getAttribute('data-kick');
      const code = el('#codeBadge').textContent.trim();
      if (confirm('Keluarkan pemain ini?')) {
        socket.emit('admin:kick', { code, playerId: pid });
      }
    });
  }
}

/* ===== Admin render helper (tampilkan tombol Kick) ===== */
function renderAdminPlayers(state) {
  const wrap = el('#players');
  if (!wrap) return;
  wrap.innerHTML = '';
  state.players.forEach(p => {
    const chip = h('div', { class: 'player-chip' }, [
      h('span', { class: 'pawn', style: `background:${p.color};width:12px;height:12px;border:1px solid #fff;` }),
      h('strong', {}, [p.name]),
      h('button', { class: 'btn ghost small', 'data-kick': p.id }, ['Kick']),
    ]);
    wrap.append(chip);
  });
}

/* ===== Expose global ===== */
window.UT = { initPlayerPage, initAdminPage, renderAdminPlayers };
window.CURRENT = CURRENT;
window.socket = socket;
