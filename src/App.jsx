import { useState, useEffect, useCallback, useRef } from 'react';
import { io } from 'socket.io-client';
import { translations, pieceNames } from './i18n';

const BOARD_SIZE = 8;
const BLOCKED_CELLS = [[3,2],[3,5],[4,2],[4,5]];
const isBlocked = (r, c) => BLOCKED_CELLS.some(([br, bc]) => br === r && bc === c);

const PIECES_TEMPLATE = [
  { type: 'flag', label: 'F', emoji: '\u{1F6A9}' },
  { type: 'bomb', label: 'B', emoji: '\u{1F4A3}' },
  { type: 'spy', label: 'S', emoji: '\u{1F575}' },
  { type: 'scout', label: '2', emoji: '\u{1F3C3}' },
  { type: 'scout', label: '2', emoji: '\u{1F3C3}' },
  { type: 'miner', label: '3', emoji: '\u26CF\uFE0F' },
  { type: 'mayor', label: '5', emoji: '\u{1F396}' },
  { type: 'soldier', label: '4', emoji: '\u{1F482}' },
];

const PIECE_INFO = {
  flag:    { emoji: '\u{1F6A9}', rank: 0 },
  bomb:    { emoji: '\u{1F4A3}', rank: 'X' },
  spy:     { emoji: '\u{1F575}', rank: 1 },
  scout:   { emoji: '\u{1F3C3}', rank: 2 },
  miner:   { emoji: '\u{1F9F0}', rank: 3 },
  mayor:   { emoji: '\u{1F396}', rank: 5 },
  soldier: { emoji: '\u{1F482}', rank: 4 },
};

const LANG_FLAGS = { en: '\u{1F1EC}\u{1F1E7}', hy: '\u{1F1E6}\u{1F1F2}', ru: '\u{1F1F7}\u{1F1FA}' };

function App() {
  const [lang, setLang] = useState(() => localStorage.getItem('barrage-lang') || 'en');
  const t = translations[lang];
  const pn = pieceNames[lang];

  const [socket, setSocket] = useState(null);
  const [screen, setScreen] = useState('home');
  const [gameId, setGameId] = useState('');
  const [joinId, setJoinId] = useState('');
  const [playerIndex, setPlayerIndex] = useState(null);
  const [gameState, setGameState] = useState(null);
  const [error, setError] = useState('');

  const [setupBoard, setSetupBoard] = useState(() => createEmptySetup());
  const [selectedSetupCell, setSelectedSetupCell] = useState(null);
  const [setupInitialized, setSetupInitialized] = useState(false);

  const [selectedCell, setSelectedCell] = useState(null);
  const [battleDisplay, setBattleDisplay] = useState(null);
  // { dead: [{row,col,type,player}], revealed: [{row,col,type,player}] }

  const socketRef = useRef(null);

  const switchLang = (l) => { setLang(l); localStorage.setItem('barrage-lang', l); };

  function createEmptySetup() {
    const board = [];
    for (let r = 0; r < 3; r++) {
      board[r] = [];
      for (let c = 0; c < BOARD_SIZE; c++) board[r][c] = null;
    }
    return board;
  }

  useEffect(() => {
    const s = io(window.location.hostname === 'localhost' ? 'http://localhost:3001' : undefined);
    setSocket(s);
    socketRef.current = s;
    s.on('game-state', (state) => {
      setGameState(state);
      if (state.phase === 'setup' && (screen === 'home' || screen === 'lobby')) setScreen('setup');
      if (state.phase === 'playing' || state.phase === 'over') setScreen('game');
      if (state.lastBattle) {
        const b = state.lastBattle;
        const dead = [];
        const revealed = [];
        revealed.push({ row: b.attacker.row, col: b.attacker.col, type: b.attacker.type, player: b.attacker.player });
        revealed.push({ row: b.defender.row, col: b.defender.col, type: b.defender.type, player: b.defender.player });
        if (b.result === 'attacker') {
          dead.push({ row: b.defender.row, col: b.defender.col, type: b.defender.type, player: b.defender.player });
        } else if (b.result === 'defender') {
          dead.push({ row: b.attacker.row, col: b.attacker.col, type: b.attacker.type, player: b.attacker.player });
        } else {
          dead.push({ row: b.attacker.row, col: b.attacker.col, type: b.attacker.type, player: b.attacker.player });
          dead.push({ row: b.defender.row, col: b.defender.col, type: b.defender.type, player: b.defender.player });
        }

        // Scout long-range attack: show scout moving to adjacent square first
        const dist = Math.abs(b.attacker.row - b.defender.row) + Math.abs(b.attacker.col - b.defender.col);
        if (b.attacker.type === 'scout' && dist > 1) {
          const dr = b.defender.row > b.attacker.row ? 1 : b.defender.row < b.attacker.row ? -1 : 0;
          const dc = b.defender.col > b.attacker.col ? 1 : b.defender.col < b.attacker.col ? -1 : 0;
          const adjR = b.defender.row - dr;
          const adjC = b.defender.col - dc;
          // Phase 1: scout at adjacent, defender revealed, no dead yet
          setBattleDisplay({
            dead: [],
            revealed: [
              { row: adjR, col: adjC, type: b.attacker.type, player: b.attacker.player },
              { row: b.defender.row, col: b.defender.col, type: b.defender.type, player: b.defender.player },
            ],
            scoutAdj: { row: adjR, col: adjC, type: b.attacker.type, player: b.attacker.player },
          });
          // Phase 2: battle animation after delay
          setTimeout(() => {
            // Update revealed to show attacker at adjacent position for battle
            const phase2Revealed = [
              { row: adjR, col: adjC, type: b.attacker.type, player: b.attacker.player },
              { row: b.defender.row, col: b.defender.col, type: b.defender.type, player: b.defender.player },
            ];
            // If attacker dies in battle, dead at adjacent position
            const phase2Dead = dead.map(d =>
              d.row === b.attacker.row && d.col === b.attacker.col
                ? { ...d, row: adjR, col: adjC }
                : d
            );
            setBattleDisplay({ dead: phase2Dead, revealed: phase2Revealed, scoutAdj: null });
          }, 800);
          setTimeout(() => setBattleDisplay(null), 2800);
        } else {
          setBattleDisplay({ dead, revealed });
          setTimeout(() => setBattleDisplay(null), 2000);
        }
      }
    });
    const params = new URLSearchParams(window.location.search);
    const urlGameId = params.get('game');
    if (urlGameId) setJoinId(urlGameId);
    return () => s.disconnect();
  }, []);

  const createGame = useCallback(() => {
    socket.emit('create-game', ({ gameId, playerIndex: pi }) => {
      setGameId(gameId); setPlayerIndex(pi); setScreen('lobby'); setError('');
    });
  }, [socket]);

  const joinGame = useCallback(() => {
    const id = joinId.trim();
    if (!id) return;
    socket.emit('join-game', id, (resp) => {
      if (resp.error) { setError(resp.error); return; }
      setGameId(resp.gameId); setPlayerIndex(resp.playerIndex); setScreen('setup'); setError('');
    });
  }, [socket, joinId]);

  const submitSetup = useCallback(() => {
    const placements = [];
    const startRow = playerIndex === 0 ? 0 : 5;
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < BOARD_SIZE; c++)
        if (setupBoard[r][c]) placements.push({ type: setupBoard[r][c].type, row: startRow + r, col: c });
    if (placements.length !== 8) { setError(t.placeAll); return; }
    socket.emit('place-pieces', placements, (resp) => {
      if (resp.error) { setError(resp.error); return; }
      setError('');
    });
  }, [socket, setupBoard, playerIndex, t]);

  const makeMove = useCallback((toR, toC) => {
    if (!selectedCell) return;
    const [fromR, fromC] = selectedCell;
    socket.emit('make-move', { fromR, fromC, toR, toC }, (resp) => {
      if (resp.error) { setError(resp.error); setTimeout(() => setError(''), 2000); }
    });
    setSelectedCell(null);
  }, [socket, selectedCell]);

  const startNewGame = useCallback(() => {
    setScreen('home'); setGameState(null); setGameId(''); setJoinId(''); setPlayerIndex(null);
    setError(''); setSetupBoard(createEmptySetup()); setSelectedSetupCell(null);
    setSetupInitialized(false); setSelectedCell(null); setBattleDisplay(null);
    window.history.replaceState({}, '', window.location.pathname);
  }, []);

  const offerDraw = useCallback(() => {
    socket.emit('offer-draw', (resp) => {
      if (resp.error) { setError(resp.error); setTimeout(() => setError(''), 2000); }
    });
  }, [socket]);

  const randomizePieces = useCallback(() => {
    const isP1 = playerIndex === 0;
    const newBoard = createEmptySetup();
    const pieces = [...PIECES_TEMPLATE];
    for (let i = pieces.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pieces[i], pieces[j]] = [pieces[j], pieces[i]]; }
    const cells = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < BOARD_SIZE; c++) { const realRow = isP1 ? r : r + 5; if (!isBlocked(realRow, c)) cells.push([r, c]); }
    for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
    pieces.forEach((piece, i) => { const [r, c] = cells[i]; newBoard[r][c] = piece; });
    setSetupBoard(newBoard); setSelectedSetupCell(null);
  }, [playerIndex]);

  // Helper: piece label with rank
  const pieceLabel = (type) => {
    const name = pn[type];
    const rank = PIECE_INFO[type].rank;
    if (typeof rank === 'number' && rank > 0) return `${name} (${rank})`;
    return name;
  };

  // Language picker component
  const LangPicker = () => (
    <div className="lang-picker">
      {Object.entries(LANG_FLAGS).map(([l, flag]) => (
        <button key={l} className={`lang-btn ${l === lang ? 'active' : ''}`} onClick={() => switchLang(l)}>{flag}</button>
      ))}
    </div>
  );

  // ---------- RENDER ----------

  if (screen === 'home') {
    return (
      <div className="container">
        <LangPicker />
        <h1>{t.title}</h1>
        <p className="subtitle">{t.subtitle}</p>
        <div className="home-actions">
          <button className="btn primary" onClick={createGame}>{t.createGame}</button>
          <div className="join-row">
            <input placeholder={t.gameIdPlaceholder} value={joinId} onChange={(e) => setJoinId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && joinGame()} />
            <button className="btn" onClick={joinGame}>{t.join}</button>
          </div>
          {error && <p className="error">{error}</p>}
        </div>
        <div className="rules">
          <h3>{t.piecesHeader}</h3>
          <table>
            <thead><tr><th></th><th>{t.piece}</th><th>{t.rank}</th><th>{t.special}</th></tr></thead>
            <tbody>
              <tr><td>{PIECE_INFO.mayor.emoji}</td><td>{pn.mayor}</td><td>5</td><td>{t.highestRank}</td></tr>
              <tr><td>{PIECE_INFO.soldier.emoji}</td><td>{pn.soldier}</td><td>4</td><td>-</td></tr>
              <tr><td>{PIECE_INFO.miner.emoji}</td><td>{pn.miner}</td><td>3</td><td>{t.defusesBombs}</td></tr>
              <tr><td>{PIECE_INFO.scout.emoji}</td><td>{pn.scout} (x2)</td><td>2</td><td>{t.movesMultiple}</td></tr>
              <tr><td>{PIECE_INFO.spy.emoji}</td><td>{pn.spy}</td><td>1</td><td>{t.beatsSoldier}</td></tr>
              <tr><td>{PIECE_INFO.bomb.emoji}</td><td>{pn.bomb}</td><td>-</td><td>{t.immovableDestroysAttackers}</td></tr>
              <tr><td>{PIECE_INFO.flag.emoji}</td><td>{pn.flag}</td><td>-</td><td>{t.immovableCaptureWin}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (screen === 'lobby') {
    const shareUrl = `${window.location.origin}?game=${gameId}`;
    return (
      <div className="container">
        <LangPicker />
        <h1>{t.waitingForOpponent}</h1>
        <p>{t.shareLink}</p>
        <div className="share-link">
          <input readOnly value={shareUrl} onClick={(e) => e.target.select()} />
          <button className="btn" onClick={() => navigator.clipboard.writeText(shareUrl)}>{t.copy}</button>
        </div>
        <p className="game-id">{t.gameId}: <strong>{gameId}</strong></p>
      </div>
    );
  }

  if (screen === 'setup') {
    if (!setupInitialized && playerIndex !== null) { randomizePieces(); setSetupInitialized(true); }
    const ready = gameState?.setupReady?.[playerIndex];
    const opponentReady = gameState?.setupReady?.[1 - playerIndex];
    const isP1 = playerIndex === 0;

    return (
      <div className="container">
        <LangPicker />
        <h2>{t.arrangeYourPieces}</h2>
        <p>{t.youArePlayer(playerIndex + 1)} ({t.blue})</p>
        <p className="hint">{t.setupHint}</p>

        <div className="board setup-board">
          {Array.from({ length: 3 }, (_, viewR) => {
            const r = isP1 ? (2 - viewR) : viewR;
            return (
            <div key={viewR} className="board-row">
              {Array.from({ length: BOARD_SIZE }, (_, viewC) => {
                const c = isP1 ? (BOARD_SIZE - 1 - viewC) : viewC;
                const realRow = isP1 ? r : r + 5;
                const blocked = isBlocked(realRow, c);
                const piece = setupBoard[r][c];
                const isSelected = selectedSetupCell && selectedSetupCell[0] === r && selectedSetupCell[1] === c;
                return (
                  <div key={viewC} className={`cell ${blocked ? 'blocked' : ''} ${piece ? 'me' : ''} ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      if (ready || blocked) return;
                      if (selectedSetupCell) {
                        const [sr, sc] = selectedSetupCell;
                        if (sr === r && sc === c) { setSelectedSetupCell(null); return; }
                        const newBoard = setupBoard.map(row => [...row]);
                        const temp = newBoard[r][c]; newBoard[r][c] = newBoard[sr][sc]; newBoard[sr][sc] = temp;
                        setSetupBoard(newBoard); setSelectedSetupCell(null);
                      } else if (piece) { setSelectedSetupCell([r, c]); }
                    }}>
                    {blocked ? <span className="water">~</span> :
                     piece ? (<span className="piece-display">{PIECE_INFO[piece.type].emoji}<small>{pieceLabel(piece.type)}</small></span>) : null}
                  </div>
                );
              })}
            </div>);
          })}
        </div>

        <div className="setup-actions">
          <button className="btn" onClick={randomizePieces} disabled={ready}>{t.shuffle}</button>
          {' '}
          <button className="btn primary" onClick={submitSetup} disabled={ready}>{ready ? t.waitingForOpponentReady : t.ready}</button>
          {opponentReady && <p className="hint">{t.opponentReady}</p>}
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  // ---------- GAME SCREEN ----------
  if (screen === 'game' && gameState) {
    const board = gameState.board;
    const isMyTurn = gameState.currentTurn === playerIndex;
    const isOver = gameState.phase === 'over';
    const shouldFlip = playerIndex === 0;
    const displayRow = (r) => shouldFlip ? (BOARD_SIZE - 1 - r) : r;
    const displayCol = (c) => shouldFlip ? (BOARD_SIZE - 1 - c) : c;

    const checkTwoSquareRule = (fromR, fromC, toR, toC) => {
      const history = gameState.moveHistory || [];
      const playerMoves = history.filter(m => m.player === playerIndex);
      if (playerMoves.length < 3) return false;
      const last3 = playerMoves.slice(-3);
      const a = { r: fromR, c: fromC }; const b = { r: toR, c: toC };
      return (
        last3[2].fromR === b.r && last3[2].fromC === b.c && last3[2].toR === a.r && last3[2].toC === a.c &&
        last3[1].fromR === a.r && last3[1].fromC === a.c && last3[1].toR === b.r && last3[1].toC === b.c &&
        last3[0].fromR === b.r && last3[0].fromC === b.c && last3[0].toR === a.r && last3[0].toC === a.c
      );
    };

    const validMoves = new Set();
    if (selectedCell && !isOver) {
      const [sr, sc] = selectedCell;
      const piece = board[sr][sc];
      if (piece && piece.player === playerIndex && piece.movable !== false) {
        const addIfValid = (nr, nc) => {
          if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) return false;
          if (isBlocked(nr, nc)) return false;
          if (checkTwoSquareRule(sr, sc, nr, nc)) return false;
          const target = board[nr][nc];
          if (target && target.player === playerIndex) return false;
          validMoves.add(`${nr},${nc}`); return !target;
        };
        if (piece.type === 'scout') {
          for (const [dr, dc] of [[0,1],[0,-1],[1,0],[-1,0]]) {
            let nr = sr + dr, nc = sc + dc;
            while (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
              if (isBlocked(nr, nc)) break;
              const target = board[nr][nc];
              if (target) { if (target.player !== playerIndex && !checkTwoSquareRule(sr, sc, nr, nc)) validMoves.add(`${nr},${nc}`); break; }
              if (!checkTwoSquareRule(sr, sc, nr, nc)) validMoves.add(`${nr},${nc}`);
              nr += dr; nc += dc;
            }
          }
        } else {
          for (const [dr, dc] of [[0,1],[0,-1],[1,0],[-1,0]]) addIfValid(sr + dr, sc + dc);
        }
      }
    }

    // Get opponent's last move - only show when it's my turn (opponent just finished)
    const history = gameState.moveHistory || [];
    const opponentMoves = history.filter(m => m.player !== playerIndex);
    const lastOppMove = (isMyTurn && !isOver && opponentMoves.length > 0) ? opponentMoves[opponentMoves.length - 1] : null;

    return (
      <div className="container game-container">
        <div className="game-main">
        <LangPicker />
        <div className="game-header">
          <div className="game-header-row">
            <div>
              <h2>{t.title}</h2>
              <div className="status">
                {isOver ? (
                  gameState.winner === -1
                    ? t.gameDrawn
                    : gameState.disconnected !== undefined
                      ? `${t.playerDisconnected(gameState.disconnected + 1)} ${gameState.winner === playerIndex ? t.youWin : t.youLose}`
                      : gameState.winner === playerIndex ? `${t.youWin} \u{1F389}` : `${t.youLose} \u{1F614}`
                ) : (isMyTurn ? t.yourTurn : t.opponentTurn)}
              </div>
              <div className="player-label">{t.youAreBlue} &bull; {t.opponentIsRed}</div>
            </div>
            {isOver ? (
              <button className="btn primary" onClick={startNewGame}>{t.newGame}</button>
            ) : (
              <button
                className={`btn ${gameState.drawOffer?.[playerIndex] ? 'draw-offered' : ''}`}
                onClick={offerDraw}
                disabled={gameState.drawOffer?.[playerIndex]}
              >
                {gameState.drawOffer?.[playerIndex] ? t.drawOffered : t.offerDraw}
              </button>
            )}
          </div>
        </div>

        <div className="board game-board">
          {Array.from({ length: BOARD_SIZE }, (_, viewR) => {
            const r = displayRow(viewR);
            return (
            <div key={viewR} className="board-row">
              {Array.from({ length: BOARD_SIZE }, (_, viewC) => {
                const c = displayCol(viewC);
                const cell = board[r][c];
                const blocked = isBlocked(r, c);
                const isSelected = selectedCell && selectedCell[0] === r && selectedCell[1] === c;
                const isOwn = cell && cell.player === playerIndex && !cell.hidden;
                const canSelect = !isOver && isMyTurn && isOwn && cell.movable !== false;
                const isValidTarget = validMoves.has(`${r},${c}`);
                const isImmovable = isOwn && (cell.type === 'flag' || cell.type === 'bomb');
                const isLastMoveFrom = lastOppMove && lastOppMove.fromR === r && lastOppMove.fromC === c;
                const isLastMoveTo = lastOppMove && lastOppMove.toR === r && lastOppMove.toC === c;
                const deadPiece = battleDisplay?.dead.find(d => d.row === r && d.col === c);
                const revealedPiece = battleDisplay?.revealed.find(d => d.row === r && d.col === c);
                // During animation: hide the real cell content - revealed overlay takes over
                const maskCell = !!deadPiece || !!revealedPiece;

                let cellClass = 'cell';
                if (blocked) cellClass += ' blocked';
                if (isSelected) cellClass += ' selected';
                if (isValidTarget) cellClass += ' valid-move';
                if (!maskCell && cell) cellClass += cell.player === playerIndex ? ' me' : ' opp';
                else if (revealedPiece) cellClass += revealedPiece.player === playerIndex ? ' me' : ' opp';
                if (isImmovable && !maskCell) cellClass += ' immovable';
                if (isLastMoveFrom) cellClass += ' last-move-from';
                if (isLastMoveTo) cellClass += ' last-move-to';

                return (
                  <div key={viewC} className={cellClass}
                    onClick={() => {
                      if (isOver || blocked) return;
                      if (isSelected) { setSelectedCell(null); return; }
                      if (selectedCell) {
                        if (!isOwn) { makeMove(r, c); } else { if (canSelect) setSelectedCell([r, c]); else setSelectedCell(null); }
                        return;
                      }
                      if (canSelect) setSelectedCell([r, c]);
                    }}>
                    {blocked ? (
                      <span className="water">~</span>
                    ) : (maskCell && !deadPiece && revealedPiece) ? (
                      <span className="piece-display">
                        {PIECE_INFO[revealedPiece.type]?.emoji}
                        <small>{pieceLabel(revealedPiece.type)}</small>
                      </span>
                    ) : maskCell ? (
                      null /* ghost overlay handles it */
                    ) : cell ? (
                      cell.hidden ? (<span className="hidden-piece">{'\u{1F6E1}\uFE0F'}</span>) : (
                        <span className={`piece-display ${isImmovable ? 'immovable-piece' : ''}`}>
                          {PIECE_INFO[cell.type].emoji}
                          <small>{pieceLabel(cell.type)}</small>
                        </span>
                      )
                    ) : revealedPiece ? (
                      <span className="piece-display">
                        {PIECE_INFO[revealedPiece.type]?.emoji}
                        <small>{pieceLabel(revealedPiece.type)}</small>
                      </span>
                    ) : isValidTarget ? (<span className="valid-dot"></span>) : null}
                    {deadPiece && (
                      <span className={`dead-ghost ${deadPiece.player === playerIndex ? 'me' : 'opp'}`}>
                        <span className="ghost-half left">{PIECE_INFO[deadPiece.type]?.emoji}</span>
                        <span className="ghost-half right">{PIECE_INFO[deadPiece.type]?.emoji}</span>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>);
          })}
        </div>

        {error && <p className="error">{error}</p>}
        </div>

        <div className="side-rules">
          <h4>{t.howToPlay}</h4>
          <ul>
            <li>{t.clickPiece}</li>
            <li>{t.higherRankWins}</li>
            <li>{t.captureFlag}</li>
          </ul>
          <h4>{t.pieces}</h4>
          <div className="side-pieces-list">
            <div>{PIECE_INFO.mayor.emoji} {t.mayorDesc}</div>
            <div>{PIECE_INFO.soldier.emoji} {t.soldierDesc}</div>
            <div>{PIECE_INFO.miner.emoji} {t.minerDesc}</div>
            <div>{PIECE_INFO.scout.emoji} {t.scoutDesc}</div>
            <div>{PIECE_INFO.spy.emoji} {t.spyDesc}</div>
            <div>{PIECE_INFO.bomb.emoji} {t.bombDesc}</div>
            <div>{PIECE_INFO.flag.emoji} {t.flagDesc}</div>
          </div>
          <h4>{t.specialRules}</h4>
          <ul>
            <li>{t.spyBeatsSoldier}</li>
            <li>{t.minerDefusesBombs}</li>
            <li>{t.equalRank}</li>
            <li>{t.bombFlagCantMove}</li>
          </ul>
        </div>
      </div>
    );
  }

  return <div className="container"><h2>{t.loading}</h2></div>;
}

export default App;
