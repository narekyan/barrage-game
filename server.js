import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

// Serve built frontend in production
app.use(express.static(path.join(__dirname, 'dist')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// --------------- Game Constants ---------------

const BOARD_SIZE = 8;
const BLOCKED_CELLS = [
  [3, 2], [3, 5],
  [4, 2], [4, 5],
];

const PIECES_TEMPLATE = [
  { type: 'flag', rank: 0, movable: false },
  { type: 'bomb', rank: 11, movable: false },
  { type: 'spy', rank: 1, movable: true },
  { type: 'scout', rank: 2, movable: true },
  { type: 'scout', rank: 2, movable: true },
  { type: 'miner', rank: 3, movable: true },
  { type: 'mayor', rank: 5, movable: true },
  { type: 'soldier', rank: 4, movable: true },
];

// --------------- Game State ---------------

const games = new Map();

function createGame() {
  const id = uuidv4().slice(0, 8);
  const game = {
    id,
    players: [null, null],
    board: createEmptyBoard(),
    phase: 'waiting',      // waiting -> setup -> playing -> over
    currentTurn: 0,        // player index 0 or 1
    setupReady: [false, false],
    winner: null,
    lastBattle: null,
    moveHistory: [],  // Track moves for two-square rule: [{player, fromR, fromC, toR, toC}]
    drawOffer: [false, false],  // Track draw offers from each player
  };
  games.set(id, game);
  return game;
}

function createEmptyBoard() {
  const board = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    board[r] = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      board[r][c] = null;
    }
  }
  return board;
}

function isBlocked(r, c) {
  return BLOCKED_CELLS.some(([br, bc]) => br === r && bc === c);
}

function isValidSetupPosition(r, player) {
  if (player === 0) return r >= 0 && r <= 2;
  return r >= 5 && r <= 7;
}

// --------------- Combat Resolution ---------------

function resolveBattle(attacker, defender) {
  // Capturing the flag = win
  if (defender.type === 'flag') {
    return { winner: 'attacker', attackerDead: false, defenderDead: true };
  }
  // Attacking a bomb
  if (defender.type === 'bomb') {
    if (attacker.type === 'miner') {
      return { winner: 'attacker', attackerDead: false, defenderDead: true };
    }
    return { winner: 'defender', attackerDead: true, defenderDead: false };
  }
  // Spy attacks the highest rank piece (mayor) - spy wins
  if (attacker.type === 'spy' && defender.type === 'mayor') {
    return { winner: 'attacker', attackerDead: false, defenderDead: true };
  }
  // General attacks Spy (general wins normally by rank)
  // Rank comparison
  if (attacker.rank > defender.rank) {
    return { winner: 'attacker', attackerDead: false, defenderDead: true };
  }
  if (attacker.rank < defender.rank) {
    return { winner: 'defender', attackerDead: true, defenderDead: false };
  }
  // Equal rank - both die
  return { winner: 'draw', attackerDead: true, defenderDead: true };
}

// --------------- Two-Square Rule ---------------
// A piece cannot oscillate between the same two squares more than 3 times in a row.
// Check the last moves by the same player involving the same piece path.

function violatesTwoSquareRule(game, playerIndex, fromR, fromC, toR, toC) {
  const history = game.moveHistory;
  // Get the last moves by this player that involve these two squares
  // We look for a pattern: A->B, B->A, A->B, B->A (the proposed move would be the 4th back-and-forth)
  // Filter moves by this player only
  const playerMoves = history.filter(m => m.player === playerIndex);
  if (playerMoves.length < 3) return false;

  // Check if the last 3 player moves form an oscillation with the proposed move
  const last3 = playerMoves.slice(-3);

  // Pattern: move[-3] = A->B, move[-2] = B->A, move[-1] = A->B, proposed = B->A
  // All must be between the same two squares
  const a = { r: fromR, c: fromC };
  const b = { r: toR, c: toC };

  // The proposed move is from A to B.
  // Check if last 3 moves are: B->A, A->B, B->A (going backwards)
  if (
    last3[2].fromR === b.r && last3[2].fromC === b.c && last3[2].toR === a.r && last3[2].toC === a.c &&
    last3[1].fromR === a.r && last3[1].fromC === a.c && last3[1].toR === b.r && last3[1].toC === b.c &&
    last3[0].fromR === b.r && last3[0].fromC === b.c && last3[0].toR === a.r && last3[0].toC === a.c
  ) {
    return true;
  }

  return false;
}

// --------------- Move Validation ---------------

function isValidMove(game, playerIndex, fromR, fromC, toR, toC) {
  const piece = game.board[fromR][fromC];
  if (!piece) return false;
  if (piece.player !== playerIndex) return false;
  if (!piece.movable) return false;
  if (isBlocked(toR, toC)) return false;
  if (toR < 0 || toR >= BOARD_SIZE || toC < 0 || toC >= BOARD_SIZE) return false;

  // Can't move onto own piece
  const target = game.board[toR][toC];
  if (target && target.player === playerIndex) return false;

  // Two-square rule
  if (violatesTwoSquareRule(game, playerIndex, fromR, fromC, toR, toC)) return false;

  // Scout can move multiple squares in a straight line
  if (piece.type === 'scout') {
    return isValidScoutMove(game, fromR, fromC, toR, toC);
  }

  // Normal pieces: one square orthogonally
  const dr = Math.abs(toR - fromR);
  const dc = Math.abs(toC - fromC);
  return (dr + dc === 1);
}

function isValidScoutMove(game, fromR, fromC, toR, toC) {
  // Must move in straight line (orthogonal)
  if (fromR !== toR && fromC !== toC) return false;
  if (fromR === toR && fromC === toC) return false;

  const dr = toR > fromR ? 1 : toR < fromR ? -1 : 0;
  const dc = toC > fromC ? 1 : toC < fromC ? -1 : 0;

  let r = fromR + dr;
  let c = fromC + dc;
  while (r !== toR || c !== toC) {
    if (isBlocked(r, c) || game.board[r][c] !== null) return false;
    r += dr;
    c += dc;
  }
  // Destination can be empty or enemy piece (not own - checked earlier)
  return true;
}

// --------------- Board view for a player (hides opponent pieces) ---------------

function getBoardView(game, playerIndex) {
  const view = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    view[r] = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = game.board[r][c];
      if (!cell) {
        view[r][c] = null;
      } else if (cell.player === playerIndex) {
        view[r][c] = { ...cell };
      } else {
        // Opponent piece - hide type and rank
        view[r][c] = { player: cell.player, hidden: true };
      }
    }
  }
  return view;
}

function getFullBoardView(game) {
  const view = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    view[r] = [];
    for (let c = 0; c < BOARD_SIZE; c++) {
      view[r][c] = game.board[r][c] ? { ...game.board[r][c] } : null;
    }
  }
  return view;
}

// Check if a player has any movable pieces
function hasMovablePieces(game, playerIndex) {
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const piece = game.board[r][c];
      if (piece && piece.player === playerIndex && piece.movable) {
        // Check if piece can move anywhere
        const dirs = [[0,1],[0,-1],[1,0],[-1,0]];
        for (const [dr, dc] of dirs) {
          const nr = r + dr, nc = c + dc;
          if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
            if (!isBlocked(nr, nc)) {
              const target = game.board[nr][nc];
              if (!target || target.player !== playerIndex) return true;
            }
          }
        }
      }
    }
  }
  return false;
}

// --------------- Socket.IO ---------------

io.on('connection', (socket) => {
  let currentGameId = null;
  let playerIndex = null;

  socket.on('create-game', (callback) => {
    const game = createGame();
    currentGameId = game.id;
    playerIndex = 0;
    game.players[0] = socket.id;
    socket.join(game.id);
    callback({ gameId: game.id, playerIndex: 0 });
  });

  socket.on('join-game', (gameId, callback) => {
    const game = games.get(gameId);
    if (!game) return callback({ error: 'Game not found' });
    if (game.players[0] && game.players[1]) return callback({ error: 'Game is full' });

    const idx = game.players[0] ? 1 : 0;
    game.players[idx] = socket.id;
    currentGameId = game.id;
    playerIndex = idx;
    socket.join(game.id);

    if (game.players[0] && game.players[1]) {
      game.phase = 'setup';
    }

    callback({ gameId: game.id, playerIndex: idx });

    // Notify both players
    emitGameState(game);
  });

  socket.on('place-pieces', (placements, callback) => {
    const game = games.get(currentGameId);
    if (!game || game.phase !== 'setup') return callback({ error: 'Invalid state' });

    // Validate placements: array of { type, row, col }
    if (!Array.isArray(placements) || placements.length !== 8) {
      return callback({ error: 'Must place exactly 8 pieces' });
    }

    // Validate piece types match template
    const typeCounts = {};
    PIECES_TEMPLATE.forEach(p => { typeCounts[p.type] = (typeCounts[p.type] || 0) + 1; });
    const placedCounts = {};
    for (const p of placements) {
      placedCounts[p.type] = (placedCounts[p.type] || 0) + 1;
    }
    for (const type of Object.keys(typeCounts)) {
      if ((placedCounts[type] || 0) !== typeCounts[type]) {
        return callback({ error: `Wrong count for ${type}` });
      }
    }

    // Validate positions
    for (const p of placements) {
      if (!isValidSetupPosition(p.row, playerIndex)) {
        return callback({ error: `Invalid position for player ${playerIndex}` });
      }
      if (isBlocked(p.row, p.col)) {
        return callback({ error: 'Cannot place on blocked cell' });
      }
    }

    // Check for duplicate positions
    const posSet = new Set(placements.map(p => `${p.row},${p.col}`));
    if (posSet.size !== placements.length) {
      return callback({ error: 'Duplicate positions' });
    }

    // Clear existing pieces for this player
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (game.board[r][c]?.player === playerIndex) {
          game.board[r][c] = null;
        }
      }
    }

    // Place pieces
    const templateMap = {};
    PIECES_TEMPLATE.forEach(p => {
      if (!templateMap[p.type]) templateMap[p.type] = { ...p };
    });

    for (const p of placements) {
      const template = PIECES_TEMPLATE.find(t => t.type === p.type);
      game.board[p.row][p.col] = {
        type: p.type,
        rank: template.rank,
        movable: template.movable,
        player: playerIndex,
      };
    }

    game.setupReady[playerIndex] = true;
    callback({ ok: true });

    // If both ready, start playing
    if (game.setupReady[0] && game.setupReady[1]) {
      game.phase = 'playing';
      game.currentTurn = 0;
    }

    emitGameState(game);
  });

  socket.on('make-move', ({ fromR, fromC, toR, toC }, callback) => {
    const game = games.get(currentGameId);
    if (!game || game.phase !== 'playing') return callback({ error: 'Not in playing phase' });
    if (game.currentTurn !== playerIndex) return callback({ error: 'Not your turn' });

    if (!isValidMove(game, playerIndex, fromR, fromC, toR, toC)) {
      return callback({ error: 'Invalid move' });
    }

    const attacker = game.board[fromR][fromC];
    const defender = game.board[toR][toC];
    game.lastBattle = null;

    // Record move for two-square rule
    game.moveHistory.push({ player: playerIndex, fromR, fromC, toR, toC });

    if (defender) {
      // Battle!
      const result = resolveBattle(attacker, defender);

      game.lastBattle = {
        attacker: { type: attacker.type, rank: attacker.rank, player: attacker.player, row: fromR, col: fromC },
        defender: { type: defender.type, rank: defender.rank, player: defender.player, row: toR, col: toC },
        result: result.winner,
      };

      if (defender.type === 'flag') {
        // Game over - keep flag on board revealed, attacker stays
        game.phase = 'over';
        game.winner = playerIndex;
        callback({ ok: true });
        emitGameState(game);
        return;
      }

      if (result.attackerDead && result.defenderDead) {
        game.board[fromR][fromC] = null;
        game.board[toR][toC] = null;
      } else if (result.attackerDead) {
        game.board[fromR][fromC] = null;
      } else {
        game.board[fromR][fromC] = null;
        game.board[toR][toC] = attacker;
      }
    } else {
      // Move to empty cell
      game.board[fromR][fromC] = null;
      game.board[toR][toC] = attacker;
    }

    // Check if either or both players have no movable pieces
    const opponent = 1 - playerIndex;
    const oppCanMove = hasMovablePieces(game, opponent);
    const meCanMove = hasMovablePieces(game, playerIndex);

    if (!oppCanMove && !meCanMove) {
      // Neither can move = draw
      game.phase = 'over';
      game.winner = -1; // draw
    } else if (!oppCanMove) {
      game.phase = 'over';
      game.winner = playerIndex;
    } else if (!meCanMove) {
      game.phase = 'over';
      game.winner = opponent;
    } else {
      game.currentTurn = opponent;
    }

    // Reset draw offers after a move
    game.drawOffer = [false, false];

    callback({ ok: true });
    emitGameState(game);
  });

  socket.on('offer-draw', (callback) => {
    const game = games.get(currentGameId);
    if (!game || game.phase !== 'playing') return callback({ error: 'Invalid state' });

    game.drawOffer[playerIndex] = true;

    if (game.drawOffer[0] && game.drawOffer[1]) {
      // Both agreed to draw
      game.phase = 'over';
      game.winner = -1; // draw
    }

    callback({ ok: true });
    emitGameState(game);
  });

  socket.on('disconnect', () => {
    if (currentGameId) {
      const game = games.get(currentGameId);
      if (game && game.phase !== 'over') {
        game.phase = 'over';
        game.winner = playerIndex === 0 ? 1 : 0;
        game.disconnected = playerIndex;
        emitGameState(game);
      }
    }
  });

  function emitGameState(game) {
    // Send personalized view to each player
    for (let i = 0; i < 2; i++) {
      const sid = game.players[i];
      if (!sid) continue;
      const playerSocket = io.sockets.sockets.get(sid);
      if (!playerSocket) continue;

      const state = {
        id: game.id,
        phase: game.phase,
        currentTurn: game.currentTurn,
        playerIndex: i,
        setupReady: game.setupReady,
        board: game.phase === 'over' ? getFullBoardView(game) : getBoardView(game, i),
        winner: game.winner,
        lastBattle: game.lastBattle,
        disconnected: game.disconnected,
        moveHistory: game.moveHistory,
        drawOffer: game.drawOffer,
      };
      playerSocket.emit('game-state', state);
    }
  }
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
