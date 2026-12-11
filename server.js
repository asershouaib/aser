'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent((req.url || '/').split('?')[0]);
  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, service: 'crate-arena-online' }));
    return;
  }
  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    fs.createReadStream(path.join(PUBLIC_DIR, 'index.html')).pipe(res);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

const io = new Server(server, { cors: { origin: true }, pingInterval: 20000, pingTimeout: 30000 });
const rooms = new Map();
const socketRoom = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function playerSpawn(index, round = 0) {
  const spawns = [
    { x: -5, z: 0, yaw: -Math.PI / 2 },
    { x: 5, z: 0, yaw: Math.PI / 2 },
    { x: 0, z: -5, yaw: 0 },
    { x: 0, z: 5, yaw: Math.PI }
  ];
  const offset = (round + index) % spawns.length;
  return { ...spawns[offset] };
}

function cleanState(input) {
  if (!input || typeof input !== 'object') return null;
  const nums = ['x', 'z', 'feetY', 'yaw', 'pitch'];
  if (!nums.every(k => Number.isFinite(input[k]))) return null;
  if (Math.abs(input.x) > 28 || Math.abs(input.z) > 28 || input.feetY < -0.5 || input.feetY > 5) return null;
  return {
    x: input.x, z: input.z, feetY: input.feetY,
    yaw: Math.max(-Math.PI, Math.min(Math.PI, input.yaw)),
    pitch: Math.max(-1.45, Math.min(1.45, input.pitch)),
    weapon: ['ar', 'pistol', 'knife'].includes(input.weapon) ? input.weapon : 'ar',
    crouching: !!input.crouching,
    aiming: !!input.aiming
  };
}

// The room's static cover is checked server-side so shots cannot pass through crates.
const crateCoords = [
  [-21, -21], [-7, -21], [7, -21], [21, -21],
  [-21, -7], [-7, -7], [7, -7], [21, -7],
  [-21, 7], [-7, 7], [7, 7], [21, 7],
  [-21, 21], [-7, 21], [7, 21], [21, 21]
];
const obstacles = crateCoords.map(([x, z]) => ({ min: [x - 1.5, 0, z - 1.5], max: [x + 1.5, 2.3, z + 1.5] }));
obstacles.push(
  { min: [-30, 0, -30.5], max: [30, 4, -29.5] },
  { min: [-30, 0, 29.5], max: [30, 4, 30.5] },
  { min: [-30.5, 0, -30], max: [-29.5, 4, 30] },
  { min: [29.5, 0, -30], max: [30.5, 4, 30] }
);

function rayAabbDistance(origin, dir, box, maxDistance) {
  let tMin = 0;
  let tMax = maxDistance;
  for (let axis = 0; axis < 3; axis++) {
    const o = origin[axis], d = dir[axis], lo = box.min[axis], hi = box.max[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let a = (lo - o) / d, b = (hi - o) / d;
    if (a > b) [a, b] = [b, a];
    tMin = Math.max(tMin, a);
    tMax = Math.min(tMax, b);
    if (tMin > tMax) return null;
  }
  return tMin <= maxDistance ? tMin : null;
}

function raySphereDistance(origin, dir, center, radius, maxDistance) {
  const ox = origin[0] - center[0], oy = origin[1] - center[1], oz = origin[2] - center[2];
  const b = ox * dir[0] + oy * dir[1] + oz * dir[2];
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  let t = -b - Math.sqrt(disc);
  if (t < 0) t = -b + Math.sqrt(disc);
  return t >= 0 && t <= maxDistance ? t : null;
}

function sendInitialState(room, toSocket) {
  for (const player of room.players) {
    if (!player || player.socketId === toSocket.id || !player.state) continue;
    toSocket.emit('player:state', { id: player.socketId, playerIndex: player.index, state: player.state });
  }
}

function leaveRoom(socket, notify = true) {
  const membership = socketRoom.get(socket.id);
  if (!membership) return;
  const room = rooms.get(membership.code);
  socketRoom.delete(socket.id);
  socket.leave(membership.code);
  if (!room) return;
  room.players[membership.index] = null;
  const other = room.players.find(Boolean);
  if (other && notify) io.to(other.socketId).emit('room:opponentLeft');
  if (!room.players.some(Boolean)) rooms.delete(membership.code);
  else if (!room.started) {
    const remaining = room.players.find(Boolean);
    if (remaining) io.to(remaining.socketId).emit('room:status', { message: 'Friend left. Room is still open; waiting for player 2…' });
  }
}

io.on('connection', socket => {
  socket.on('room:create', callback => {
    if (socketRoom.has(socket.id)) leaveRoom(socket, false);
    const code = makeCode();
    const player = { socketId: socket.id, index: 0, state: null, hp: 100, kills: 0, lastShot: 0, respawning: false };
    const room = { code, players: [player, null], started: false, respawnRound: 0 };
    rooms.set(code, room);
    socketRoom.set(socket.id, { code, index: 0 });
    socket.join(code);
    if (typeof callback === 'function') callback({ ok: true, code, playerIndex: 0 });
    socket.emit('room:status', { message: 'Room created. Share the code and wait for player 2…' });
  });

  socket.on('room:join', (payload, callback) => {
    const code = String(payload && payload.code || '').trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return typeof callback === 'function' && callback({ ok: false, message: 'Room not found. Check the code.' });
    if (room.started || room.players[1]) return typeof callback === 'function' && callback({ ok: false, message: 'That room is already full.' });
    if (socketRoom.has(socket.id)) leaveRoom(socket, false);
    const player = { socketId: socket.id, index: 1, state: null, hp: 100, kills: 0, lastShot: 0, respawning: false };
    room.players[1] = player;
    room.started = true;
    socketRoom.set(socket.id, { code, index: 1 });
    socket.join(code);
    if (typeof callback === 'function') callback({ ok: true, code, playerIndex: 1 });
    for (const p of room.players) {
      if (p) io.to(p.socketId).emit('room:ready', { code, playerIndex: p.index });
    }
  });

  socket.on('room:leave', () => leaveRoom(socket));

  socket.on('player:state', input => {
    const membership = socketRoom.get(socket.id);
    if (!membership) return;
    const room = rooms.get(membership.code);
    if (!room || !room.started) return;
    const player = room.players[membership.index];
    const state = cleanState(input);
    if (!player || player.respawning || !state) return;
    player.state = state;
    socket.to(room.code).emit('player:state', { id: socket.id, playerIndex: player.index, state });
  });

  socket.on('player:shot', payload => {
    const membership = socketRoom.get(socket.id);
    if (!membership) return;
    const room = rooms.get(membership.code);
    if (!room || !room.started) return;
    const shooter = room.players[membership.index];
    const target = room.players[1 - membership.index];
    if (!shooter || !target || shooter.respawning || target.respawning || !shooter.state || !target.state) return;
    const weapon = String(payload && payload.weapon || shooter.state.weapon);
    if (!['ar', 'pistol', 'knife'].includes(weapon)) return;
    const now = Date.now();
    const cooldown = weapon === 'ar' ? 105 : weapon === 'pistol' ? 260 : 480;
    if (now - shooter.lastShot < cooldown) return;
    shooter.lastShot = now;

    const s = shooter.state;
    const origin = [s.x, s.feetY + (s.crouching ? 1.08 : 1.63), s.z];
    const cp = Math.cos(s.pitch);
    const dir = [-Math.sin(s.yaw) * cp, Math.sin(s.pitch), -Math.cos(s.yaw) * cp];
    const maxRange = weapon === 'knife' ? 2.65 : weapon === 'pistol' ? 55 : 72;
    const centerY = target.state.feetY + (target.state.crouching ? .86 : 1.05);
    const targetCenter = [target.state.x, centerY, target.state.z];
    const targetRadius = target.state.crouching ? .49 : .62;
    const targetT = raySphereDistance(origin, dir, targetCenter, targetRadius, maxRange);
    let wallT = null;
    for (const box of obstacles) {
      const hit = rayAabbDistance(origin, dir, box, maxRange);
      if (hit !== null && (wallT === null || hit < wallT)) wallT = hit;
    }
    const hitPlayer = targetT !== null && (wallT === null || targetT < wallT);
    const visibleLength = hitPlayer ? targetT : wallT === null ? maxRange : wallT;
    socket.to(room.code).emit('player:shotFx', {
      shooterIndex: shooter.index,
      origin: { x: origin[0], y: origin[1], z: origin[2] },
      direction: { x: dir[0], y: dir[1], z: dir[2] },
      length: Math.max(.3, visibleLength), weapon
    });

    if (!hitPlayer) return;
    const damage = weapon === 'knife' ? 55 : weapon === 'pistol' ? 38 : 20;
    target.hp = Math.max(0, target.hp - damage);
    io.to(target.socketId).emit('player:hit', { hp: target.hp, damage, from: { x: s.x, z: s.z } });
    if (target.hp > 0) return;

    shooter.kills += 1;
    io.to(shooter.socketId).emit('player:score', { kills: shooter.kills });
    io.to(room.code).emit('player:eliminated', { victimIndex: target.index, killerIndex: shooter.index });
    target.respawning = true;
    const respawnRound = ++room.respawnRound;
    setTimeout(() => {
      const currentRoom = rooms.get(room.code);
      if (!currentRoom || currentRoom.players[target.index] !== target || !io.sockets.sockets.has(target.socketId)) return;
      const spawn = playerSpawn(target.index, respawnRound);
      target.hp = 100;
      target.respawning = false;
      target.lastShot = 0;
      target.state = { x: spawn.x, z: spawn.z, feetY: 0, yaw: spawn.yaw, pitch: 0, weapon: 'ar', crouching: false, aiming: false };
      io.to(target.socketId).emit('player:respawned', { playerIndex: target.index, spawn });
      socket.to(room.code).emit('player:state', { id: target.socketId, playerIndex: target.index, state: target.state });
    }, 2300);
  });

  socket.on('disconnect', () => leaveRoom(socket));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Crate Arena multiplayer server listening on port ${PORT}`);
});
