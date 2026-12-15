import express from "express";
import http from "http";
import { Server } from "socket.io";
import { Chess } from "chess.js";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const games = new Map();

function freshGame(code) {
  return {
    code, chess: new Chess(), players: new Map(),
    captain: { w: null, b: null },
    approved: null, pendingMove: null,
    turnStarted: Date.now(), log: []
  };
}
function publicState(g) {
  const board = g.chess.board().map(row => row.map(p => p ? {
    type: p.type, color: p.color, square: p.square
  } : null));
  return {
    code: g.code, fen: g.chess.fen(), board,
    turn: g.chess.turn(), inCheck: g.chess.isCheck(),
    gameOver: g.chess.isGameOver(), checkmate: g.chess.isCheckmate(),
    draw: g.chess.isDraw(), stalemate: g.chess.isStalemate(),
    players: [...g.players.values()].map(p => ({
      id: p.id, name: p.name, team: p.team, piece: p.piece,
      captain: g.captain[p.team] === p.id
    })),
    captain: g.captain,
    approved: g.approved,
    pendingMove: g.pendingMove,
    log: g.log.slice(-30)
  };
}
function emitState(g) { io.to(g.code).emit("state", publicState(g)); }
function sendError(socket, message) { socket.emit("notice", message); }
function teamForColor(color) { return color === "w" ? "w" : "b"; }

function chooseComputerMove(g, color) {
  const legal = g.chess.moves({ verbose: true });
  if (!legal.length) return null;
  // A deliberately modest, 500-Elo-style choice: prioritize captures/checks,
  // but add noise so it does not play like a perfect engine.
  const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const scored = legal.map(m => {
    let score = Math.random() * 1.8;
    if (m.captured) score += values[m.captured] * 0.65;
    if (m.san.includes("+") || m.san.includes("#")) score += 0.8;
    if (m.promotion) score += 2.5;
    if (m.flags.includes("k") || m.flags.includes("q")) score += 0.25;
    return { m, score };
  }).sort((a,b) => b.score - a.score);
  const pool = scored.slice(0, Math.min(4, scored.length));
  return pool[Math.floor(Math.random() * pool.length)].m;
}
function pieceAt(g, square) {
  const p = g.chess.get(square);
  return p ? p.color + p.type : null;
}
function playerForPiece(g, color, type) {
  return [...g.players.values()].find(p => p.team === color && p.piece === type);
}
function afterMove(g) {
  g.approved = null;
  g.pendingMove = null;
  g.turnStarted = Date.now();
  if (!g.chess.isGameOver()) {
    const color = g.chess.turn();
    const movableTypes = new Set(g.chess.moves({ verbose: true }).map(m => m.piece));
    const captainId = g.captain[color];
    // If a captain has approved a computer-controlled piece, that computer
    // move is made immediately after approval. Otherwise wait for the captain.
    if (!captainId) {
      const type = [...movableTypes][0];
      const move = chooseComputerMove(g, color);
      if (move) {
        const result = g.chess.move({ from: move.from, to: move.to, promotion: move.promotion });
        g.log.push(`${color === "w" ? "White" : "Black"} computer: ${result.san}`);
        afterMove(g);
      }
    }
  }
  emitState(g);
}
function runApprovedComputer(g) {
  if (!g.approved || g.pendingMove) return;
  const { color, type } = g.approved;
  const owner = playerForPiece(g, color, type);
  if (owner) return; // human owns this piece
  const candidates = g.chess.moves({ verbose: true }).filter(m => m.piece === type);
  if (!candidates.length) { g.approved = null; emitState(g); return; }
  const chosen = chooseComputerMoveFor(candidates);
  const result = g.chess.move({ from: chosen.from, to: chosen.to, promotion: chosen.promotion });
  g.log.push(`${color === "w" ? "White" : "Black"} computer (${type.toUpperCase()}): ${result.san}`);
  afterMove(g);
}
function chooseComputerMoveFor(candidates) {
  const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const scored = candidates.map(m => ({
    m, score: Math.random() * 2 + (m.captured ? values[m.captured] * 0.6 : 0)
      + (m.san.includes("+") ? 0.7 : 0) + (m.promotion ? 2.5 : 0)
  })).sort((a,b) => b.score-a.score);
  return scored[Math.floor(Math.random() * Math.min(4, scored.length))].m;
}

io.on("connection", socket => {
  socket.on("joinGame", ({ code, name, team, piece, makeCaptain }) => {
    code = String(code || "").trim().toUpperCase().slice(0, 12);
    name = String(name || "Player").trim().slice(0, 24);
    if (!code || !["w","b"].includes(team) || !/^[pnbrqk]$/.test(piece)) {
      return sendError(socket, "Room, team, or piece selection is invalid.");
    }
    let g = games.get(code);
    if (!g) { g = freshGame(code); games.set(code, g); }
    if (g.chess.history().length) return sendError(socket, "This game has already started. New players cannot join after the first move.");
    const already = [...g.players.values()].some(p => p.team === team && p.piece === piece);
    if (already) return sendError(socket, "That piece already has a player. Choose another piece or use the computer.");
    if (g.players.size >= 32) return sendError(socket, "This room already has 32 players.");
    const player = { id: socket.id, name, team, piece };
    g.players.set(socket.id, player);
    if (makeCaptain && !g.captain[team]) g.captain[team] = socket.id;
    socket.join(code);
    socket.data.gameCode = code;
    socket.emit("joined", { id: socket.id, team, piece });
    emitState(g);
  });

  socket.on("claimCaptain", () => {
    const g = games.get(socket.data.gameCode);
    const p = g?.players.get(socket.id);
    if (!g || !p) return;
    if (g.captain[p.team] && g.captain[p.team] !== socket.id) return sendError(socket, "This team already has a captain.");
    g.captain[p.team] = socket.id;
    emitState(g);
  });

  socket.on("approvePiece", ({ piece }) => {
    const g = games.get(socket.data.gameCode);
    const p = g?.players.get(socket.id);
    if (!g || !p || g.chess.turn() !== p.team) return sendError(socket, "It is not your team's turn.");
    if (g.captain[p.team] !== socket.id) return sendError(socket, "Only the team captain (king) can approve a piece.");
    if (!/^[pnbrqk]$/.test(piece)) return;
    const hasLegal = g.chess.moves({ verbose: true }).some(m => m.piece === piece);
    if (!hasLegal) return sendError(socket, "That piece has no legal moves right now.");
    g.approved = { color: p.team, type: piece };
    const owner = playerForPiece(g, p.team, piece);
    if (!owner) runApprovedComputer(g);
    else emitState(g);
  });

  socket.on("makeMove", ({ from, to, promotion }) => {
    const g = games.get(socket.data.gameCode);
    const p = g?.players.get(socket.id);
    if (!g || !p) return;
    if (g.chess.turn() !== p.team) return sendError(socket, "It is not your team's turn.");
    if (!g.approved || g.approved.color !== p.team) return sendError(socket, "The captain must approve a piece first.");
    const moving = g.chess.get(from);
    if (!moving || moving.color !== p.team || moving.type !== g.approved.type) return sendError(socket, "Only the approved piece may move.");
    if (playerForPiece(g, p.team, moving.type)?.id !== socket.id) return sendError(socket, "You do not control that piece.");
    try {
      const result = g.chess.move({ from, to, promotion: promotion || "q" });
      g.log.push(`${p.team === "w" ? "White" : "Black"} ${p.name}: ${result.san}`);
      afterMove(g);
    } catch {
      sendError(socket, "Illegal move. Choose a legal destination.");
    }
  });

  socket.on("disconnect", () => {
    const code = socket.data.gameCode, g = games.get(code);
    if (!g) return;
    const p = g.players.get(socket.id);
    g.players.delete(socket.id);
    if (p && g.captain[p.team] === socket.id) g.captain[p.team] = null;
    emitState(g);
  });
});

server.listen(PORT, () => console.log(`32-player team chess running on http://localhost:${PORT}`));
