import { useRef, useEffect, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import { Chess } from 'chess.js';

function computeBoardWidth() {
  return Math.min(window.innerWidth - 80, 440);
}

export default function ChessGame({ white, black, myColor, fen, gameStatus, winner, endReason, onMove, onEnd, onResign, onMinimize, onClose }) {
  const engineRef = useRef(null);
  const [displayFen, setDisplayFen] = useState('start');
  const [infoText, setInfoText] = useState('');
  const [isOver, setIsOver] = useState(false);
  const [boardWidth, setBoardWidth] = useState(computeBoardWidth);

  if (!engineRef.current) engineRef.current = new Chess();

  useEffect(() => {
    function onResize() { setBoardWidth(computeBoardWidth()); }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Sync engine with incoming FEN (opponent move or initial state)
  useEffect(() => {
    const g = engineRef.current;
    try {
      if (!fen || fen === 'start') g.reset();
      else g.load(fen);
    } catch {}
    setDisplayFen(g.fen());
    if (gameStatus !== 'ended') refreshInfo(g);
  }, [fen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle game-over from server (resign / disconnect)
  useEffect(() => {
    if (gameStatus !== 'ended') return;
    setIsOver(true);
    if (endReason === 'resign') setInfoText(`${winner} gana por rendición`);
    else if (endReason === 'disconnect') setInfoText(`${winner} gana (rival desconectado)`);
  }, [gameStatus, endReason, winner]);

  function refreshInfo(g) {
    if (g.isCheckmate()) {
      const w = g.turn() === 'w' ? black : white;
      setInfoText(`Jaque mate — gana ${w}`);
      setIsOver(true);
    } else if (g.isStalemate()) {
      setInfoText('Ahogado — tablas');
      setIsOver(true);
    } else if (g.isDraw()) {
      setInfoText('Tablas');
      setIsOver(true);
    } else if (g.isCheck()) {
      setInfoText('¡Jaque!');
    } else {
      const turnName = g.turn() === 'w' ? white : black;
      const myTurn = myColor && g.turn() === myColor;
      setInfoText(myTurn ? 'Tu turno' : `Turno de ${turnName}`);
    }
  }

  function onPieceDrop(fromSq, toSq) {
    const g = engineRef.current;
    if (!myColor || g.turn() !== myColor || isOver) return false;
    try {
      const move = g.move({ from: fromSq, to: toSq, promotion: 'q' });
      if (!move) return false;
      const newFen = g.fen();
      setDisplayFen(newFen);
      onMove(newFen);
      if (g.isGameOver()) {
        refreshInfo(g);
        const reason = g.isCheckmate() ? 'checkmate' : 'draw';
        const w = g.isCheckmate() ? (g.turn() === 'w' ? black : white) : null;
        onEnd(reason, w);
      } else {
        refreshInfo(g);
      }
      return true;
    } catch { return false; }
  }

  const orientation = myColor === 'b' ? 'black' : 'white';
  const isMyTurn = !!myColor && !isOver && engineRef.current.turn() === myColor;

  return (
    <div className="chess-overlay">
      <div className="chess-modal">
        <div className="chess-modal-topbar">
          {onMinimize && (
            <button className="chess-topbar-btn btn-ghost" onClick={onMinimize} title="Minimizar">−</button>
          )}
        </div>
        <div className="chess-header">
          <div className="chess-players-row">
            <span className={`chess-chip${orientation === 'black' ? ' chess-chip-me' : ''}`}>♟ {black}</span>
            <span className="chess-chip-vs">vs</span>
            <span className={`chess-chip${orientation === 'white' ? ' chess-chip-me' : ''}`}>♔ {white}</span>
          </div>
          <div className={`chess-info${isOver ? ' chess-info-over' : isMyTurn ? ' chess-info-myturn' : ''}`}>
            {infoText}
          </div>
        </div>

        <div className="chess-board-wrap">
          <Chessboard
            position={displayFen}
            onPieceDrop={onPieceDrop}
            boardOrientation={orientation}
            arePiecesDraggable={isMyTurn}
            boardWidth={boardWidth}
          />
        </div>

        <div className="chess-footer">
          {!isOver && myColor && (
            <button className="btn-ghost" onClick={onResign}>Rendirse</button>
          )}
          {!isOver && !myColor && (
            <button onClick={onMinimize}>Minimizar</button>
          )}
          {isOver && (
            <button onClick={onClose}>Cerrar</button>
          )}
        </div>
      </div>
    </div>
  );
}
