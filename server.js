const express = require('express');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
  allowEIO3: true,
  path: '/socket.io',
});

const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// ====== Game State ======
const rooms = {};
const COLORS = ['#e74c3c','#3498db','#2ecc71','#f1c40f','#9b59b6','#e67e22','#1abc9c','#34495e'];

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms[code] ? genRoomCode() : code;
}

function defaultBoard() {
  return {
    snakes: {16:6,47:26,49:11,56:53,62:19,64:60,87:24,93:73,95:75,98:78},
    ladders: {1:38,4:14,9:31,21:42,28:84,36:44,51:67,71:91,80:100},
  };
}

function broadcastRoom(code) {
  const room = rooms[code];
  if (!room) return;
  io.to(code).emit('room:state', {
    code,
    adminId: room.adminId,
    players: room.players,
    started: room.started,
    currentTurn: room.currentTurn,
    positions: room.positions,
  });
}

function nextTurn(code) {
  const room = rooms[code];
  if (!room || room.players.length === 0) return;
  room.currentTurn = (room.currentTurn + 1) % room.players.length;
  broadcastRoom(code);
}

// ================== SEMUA HANDLER ADA DI DALAM BLOK INI ==================
io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);

  // ===== Admin: buat room (ACK)
  socket.on('admin:createRoom', (cb) => {
    try {
      const code = genRoomCode();
      rooms[code] = {
        adminId: socket.id,
        players: [],
        started: false,
        currentTurn: 0,
        positions: {},
        ...defaultBoard(),
      };
      socket.join(code);
      console.log('[ROOM] dibuat', code, 'oleh', socket.id);
      if (typeof cb === 'function') cb({ ok: true, code });
      socket.emit('admin:roomCreated', { code });
      broadcastRoom(code);
    } catch (e) {
      console.error('Gagal membuat room:', e);
      if (typeof cb === 'function') cb({ ok: false, error: e?.message || 'unknown' });
      socket.emit('admin:error', 'Gagal membuat room.');
    }
  });

  // ===== Admin: reset
  socket.on('admin:reset', ({ code }) => {
    const room = rooms[code];
    if (!room || room.adminId !== socket.id) return;
    room.started = false;
    room.currentTurn = 0;
    room.positions = {};
    broadcastRoom(code);
  });

  // ===== Admin: start (boleh 1 pemain untuk uji coba)
  socket.on('admin:start', ({ code }) => {
    const room = rooms[code];
    if (!room || room.adminId !== socket.id) return;
    if (room.players.length < 1) {
      socket.emit('admin:error', 'Minimal 1 pemain untuk mulai (tambah pemain lain untuk mode ramai).');
      return;
    }
    room.positions = {};
    room.players.forEach((p) => { room.positions[p.id] = 0; });
    room.currentTurn = 0;
    room.started = true;
    broadcastRoom(code);
  });

  // ===== Admin: kick
  socket.on('admin:kick', ({ code, playerId }) => {
    const room = rooms[code];
    if (!room || room.adminId !== socket.id) return;
    room.players = room.players.filter(p => p.id !== playerId);
    delete room.positions[playerId];
    io.to(playerId).emit('player:kicked');
    broadcastRoom(code);
  });

  // ===== Pemain: join
  socket.on('player:join', ({ code, name }) => {
    const room = rooms[code];
    if (!room) { socket.emit('player:error', 'Room tidak ditemukan.'); return; }
    if (room.started) { socket.emit('player:error', 'Permainan sudah berjalan.'); return; }

    const used = new Set(room.players.map(p => p.color));
    const color = COLORS.find(c => !used.has(c)) || COLORS[Math.floor(Math.random() * COLORS.length)];
    const player = { id: socket.id, name: name?.trim() || 'Pemain', color };
    room.players.push(player);
    room.positions[socket.id] = 0;

    socket.join(code);
    socket.emit('player:joined', { code, player });
    broadcastRoom(code);
  });

  // ===== Pemain: roll
  socket.on('player:roll', ({ code }) => {
    const room = rooms[code];
    if (!room || !room.started) { socket.emit('player:error', 'Permainan belum dimulai.'); return; }
    const turnPlayer = room.players[room.currentTurn];
    if (!turnPlayer) { socket.emit('player:error', 'Tidak ada pemain pada giliran ini.'); return; }
    if (turnPlayer.id !== socket.id) { socket.emit('player:error', 'Belum giliranmu.'); return; }

    const dice = Math.floor(Math.random() * 6) + 1;
    let pos = room.positions[socket.id] || 0;
    pos += dice;
    if (pos > 100) pos = 100 - (pos - 100); // pantul

    if (room.ladders[pos]) pos = room.ladders[pos];
    else if (room.snakes[pos]) pos = room.snakes[pos];

    room.positions[socket.id] = pos;
    io.to(code).emit('game:rolled', { playerId: socket.id, dice, newPos: pos });

    if (pos === 100) {
      io.to(code).emit('game:finished', { winnerId: socket.id });
      room.started = false;
      broadcastRoom(code);
      return;
    }

    nextTurn(code);
  });

  // ===== Disconnect
  socket.on('disconnect', () => {
    for (const code of Object.keys(rooms)) {
      const room = rooms[code];
      if (!room) continue;
      if (room.adminId === socket.id) {
        io.to(code).emit('room:closed');
        delete rooms[code];
        continue;
      }
      const before = room.players.length;
      room.players = room.players.filter(p => p.id !== socket.id);
      if (before !== room.players.length) {
        delete room.positions[socket.id];
        if (room.players.length === 0) {
          delete rooms[code];
        } else {
          room.currentTurn = room.currentTurn % room.players.length;
          broadcastRoom(code);
        }
      }
    }
  });
}); // ================== PENUTUP BLOK io.on('connection',...) ==================

// Health check
app.get('/health', (req, res) => res.status(200).json({ ok: true }));

server.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
});
