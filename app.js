(() => {
  "use strict";

  const COLS = 7;
  const ROWS = 6;
  const TOTAL_CELLS = COLS * ROWS;
  const CENTER_ORDER = [3, 2, 4, 1, 5, 0, 6];
  const PLAYER_RED = 1;
  const PLAYER_YELLOW = 2;

  const DIFFICULTIES = {
    "Fácil": {
      timeLimit: 0.15,
      maxSimulations: 90,
      cParam: 1.9,
      tacticalProb: 0.2,
      centerBias: 0.05,
      moveTemp: 0.7,
    },
    "Normal": {
      timeLimit: 0.65,
      maxSimulations: 1400,
      cParam: 1.5,
      tacticalProb: 0.8,
      centerBias: 0.28,
      moveTemp: 0.15,
    },
    "Difícil": {
      timeLimit: 1.6,
      maxSimulations: 8000,
      cParam: 1.414,
      tacticalProb: 1.0,
      centerBias: 0.35,
      moveTemp: 0.0,
    },
    "Experto": {
      timeLimit: 3.2,
      maxSimulations: 25000,
      cParam: 1.35,
      tacticalProb: 1.0,
      centerBias: 0.35,
      moveTemp: 0.0,
    },
  };

  // ============================================================================
  // MOTOR BITBOARD (BigInt, 7 bits por columna: 6 filas + 1 bit centinela)
  // ============================================================================
  function hasWon(bb) {
    let m = bb & (bb >> 7n);
    if ((m & (m >> 14n)) !== 0n) return true;
    m = bb & (bb >> 6n);
    if ((m & (m >> 12n)) !== 0n) return true;
    m = bb & (bb >> 8n);
    if ((m & (m >> 16n)) !== 0n) return true;
    m = bb & (bb >> 1n);
    if ((m & (m >> 2n)) !== 0n) return true;
    return false;
  }

  function topMask(col) {
    return 1n << BigInt(col * 7 + (ROWS - 1));
  }

  function bottomMask(col) {
    return 1n << BigInt(col * 7);
  }

  function canPlay(mask, col) {
    return (mask & topMask(col)) === 0n;
  }

  function playBitboard(position, mask, col) {
    const nextPos = mask ^ position;
    const nextMask = mask | (mask + bottomMask(col));
    return [nextPos, nextMask];
  }

  class Connect4State {
    constructor(position = 0n, mask = 0n, movesPlayed = 0, history = []) {
      this.position = position;
      this.mask = mask;
      this.movesPlayed = movesPlayed;
      this.history = history.slice();
    }

    get currentPlayer() {
      return this.movesPlayed % 2 === 0 ? PLAYER_RED : PLAYER_YELLOW;
    }

    get lastPlayer() {
      return this.movesPlayed % 2 === 0 ? PLAYER_YELLOW : PLAYER_RED;
    }

    isValidCol(col) {
      return col >= 0 && col < COLS && canPlay(this.mask, col);
    }

    columnHeight(col) {
      let colBits = Number((this.mask >> BigInt(col * 7)) & 63n);
      let count = 0;
      while (colBits > 0) {
        count += colBits & 1;
        colBits >>= 1;
      }
      return count;
    }

    play(col) {
      if (!this.isValidCol(col)) {
        throw new Error(`Columna inválida: ${col}`);
      }
      const row = this.columnHeight(col);
      const player = this.currentPlayer;
      const [nextPos, nextMask] = playBitboard(this.position, this.mask, col);
      const nextHistory = this.history.concat([[col, row, player]]);
      return new Connect4State(nextPos, nextMask, this.movesPlayed + 1, nextHistory);
    }

    undo() {
      if (this.history.length === 0) return null;
      let s = new Connect4State();
      for (let i = 0; i < this.history.length - 1; i++) {
        s = s.play(this.history[i][0]);
      }
      return s;
    }

    winner() {
      if (this.movesPlayed >= 7) {
        const lastBb = this.mask ^ this.position;
        if (hasWon(lastBb)) return this.lastPlayer;
      }
      if (this.movesPlayed === TOTAL_CELLS) return 0;
      return null;
    }

    toGrid() {
      const grid = Array.from({ length: COLS }, () => Array(ROWS).fill(0));
      const redBb = this.currentPlayer === PLAYER_RED ? this.position : (this.mask ^ this.position);
      const yellowBb = this.mask ^ redBb;
      for (let c = 0; c < COLS; c++) {
        const base = c * 7;
        for (let r = 0; r < ROWS; r++) {
          const bit = 1n << BigInt(base + r);
          if ((redBb & bit) !== 0n) grid[c][r] = PLAYER_RED;
          else if ((yellowBb & bit) !== 0n) grid[c][r] = PLAYER_YELLOW;
        }
      }
      return grid;
    }

    winningCells() {
      const win = this.winner();
      if (win !== PLAYER_RED && win !== PLAYER_YELLOW) return [];
      const grid = this.toGrid();
      const seen = new Set();
      const dirs = [
        [1, 0],
        [0, 1],
        [1, 1],
        [1, -1],
      ];
      for (let c = 0; c < COLS; c++) {
        for (let r = 0; r < ROWS; r++) {
          if (grid[c][r] !== win) continue;
          for (const [dc, dr] of dirs) {
            const line = [];
            let ok = true;
            for (let k = 0; k < 4; k++) {
              const nc = c + k * dc;
              const nr = r + k * dr;
              if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS || grid[nc][nr] !== win) {
                ok = false;
                break;
              }
              line.push([nc, nr]);
            }
            if (ok) {
              for (const [nc, nr] of line) seen.add(`${nc},${nr}`);
            }
          }
        }
      }
      return Array.from(seen).map((s) => s.split(",").map(Number));
    }
  }

  // ============================================================================
  // WEB WORKER INLINE PARA MCTS (Funciona tanto en GitHub Pages como en file://)
  // ============================================================================
  const workerSource = `
    "use strict";
    const COLS = 7;
    const ROWS = 6;
    const TOTAL_CELLS = 42;
    const CENTER_ORDER = [3, 2, 4, 1, 5, 0, 6];

    function hasWon(bb) {
      let m = bb & (bb >> 7n);
      if ((m & (m >> 14n)) !== 0n) return true;
      m = bb & (bb >> 6n);
      if ((m & (m >> 12n)) !== 0n) return true;
      m = bb & (bb >> 8n);
      if ((m & (m >> 16n)) !== 0n) return true;
      m = bb & (bb >> 1n);
      if ((m & (m >> 2n)) !== 0n) return true;
      return false;
    }

    const TOP_MASKS = Array.from({ length: COLS }, (_, c) => 1n << BigInt(c * 7 + (ROWS - 1)));
    const BOT_MASKS = Array.from({ length: COLS }, (_, c) => 1n << BigInt(c * 7));

    function canPlay(mask, col) {
      return (mask & TOP_MASKS[col]) === 0n;
    }

    function playBitboard(pos, mask, col) {
      return [mask ^ pos, mask | (mask + BOT_MASKS[col])];
    }

    function winningMoves(pos, mask) {
      const wins = [];
      for (let i = 0; i < CENTER_ORDER.length; i++) {
        const col = CENTER_ORDER[i];
        if (canPlay(mask, col)) {
          const nextMask = mask | (mask + BOT_MASKS[col]);
          const moveBit = nextMask ^ mask;
          if (hasWon(pos | moveBit)) wins.push(col);
        }
      }
      return wins;
    }

    class MCTSNode {
      constructor(position, mask, movesPlayed, parent = null, move = -1) {
        this.position = position;
        this.mask = mask;
        this.movesPlayed = movesPlayed;
        this.parent = parent;
        this.move = move;
        this.children = new Map();
        this.wins = 0;
        this.visits = 0;

        const lastBb = mask ^ position;
        if (movesPlayed >= 7 && hasWon(lastBb)) {
          this.terminalOutcome = 1.0;
          this.untriedMoves = [];
        } else if (movesPlayed === TOTAL_CELLS) {
          this.terminalOutcome = 0.5;
          this.untriedMoves = [];
        } else {
          this.terminalOutcome = null;
          this.untriedMoves = CENTER_ORDER.filter((c) => canPlay(mask, c));
        }
      }

      ucb1Select(cParam) {
        const logParent = Math.log(this.visits);
        let bestScore = -1;
        let bestChild = null;
        for (const child of this.children.values()) {
          const exploitation = child.wins / child.visits;
          const exploration = cParam * Math.sqrt(logParent / child.visits);
          const score = exploitation + exploration;
          if (score > bestScore) {
            bestScore = score;
            bestChild = child;
          }
        }
        return bestChild;
      }

      expand() {
        const col = this.untriedMoves.shift();
        const [nextPos, nextMask] = playBitboard(this.position, this.mask, col);
        const child = new MCTSNode(nextPos, nextMask, this.movesPlayed + 1, this, col);
        this.children.set(col, child);
        return child;
      }
    }

    function tacticalRollout(position, mask, movesPlayed, tacticalProb, centerBias) {
      let pos = position;
      let mas = mask;
      let ply = movesPlayed;

      while (ply < TOTAL_CELLS) {
        const checkTactics = tacticalProb >= 1.0 || Math.random() < tacticalProb;
        const legal = [];
        for (let i = 0; i < CENTER_ORDER.length; i++) {
          const col = CENTER_ORDER[i];
          if (canPlay(mas, col)) {
            if (checkTactics) {
              const nextMas = mas | (mas + BOT_MASKS[col]);
              const moveBit = nextMas ^ mas;
              if (hasWon(pos | moveBit)) return ply & 1;
            }
            legal.push(col);
          }
        }
        if (legal.length === 0) return -1;

        let chosenCol = -1;
        if (checkTactics) {
          const oppPos = mas ^ pos;
          for (let i = 0; i < legal.length; i++) {
            const col = legal[i];
            const nextMas = mas | (mas + BOT_MASKS[col]);
            const moveBit = nextMas ^ mas;
            if (hasWon(oppPos | moveBit)) {
              chosenCol = col;
              break;
            }
          }
        }

        if (chosenCol === -1) {
          if (legal.length > 2 && centerBias > 0 && Math.random() < centerBias) {
            chosenCol = legal[Math.floor(Math.random() * Math.min(3, legal.length))];
          } else {
            chosenCol = legal[Math.floor(Math.random() * legal.length)];
          }
        }

        [pos, mas] = playBitboard(pos, mas, chosenCol);
        ply++;
      }
      return -1;
    }

    function buildStats(root, sims, elapsedSec, moveTemp = 0, forcedReason = "") {
      const colStats = {};
      const candidates = [];
      for (const [col, child] of root.children.entries()) {
        const wr = child.visits > 0 ? child.wins / child.visits : 0.5;
        colStats[col] = [child.visits, wr];
        candidates.push([col, child.visits, wr]);
      }

      if (candidates.length === 0) {
        const fallback = CENTER_ORDER.filter((c) => canPlay(root.mask, c));
        return {
          bestCol: fallback.length ? fallback[0] : 0,
          simulations: sims,
          elapsedSec,
          winRate: 0.5,
          colStats,
          forcedReason,
        };
      }

      candidates.sort((a, b) => (b[1] - a[1]) || (b[2] - a[2]));
      let [bestCol, , bestWinRate] = candidates[0];

      if (moveTemp > 0 && candidates.length > 1) {
        const maxChoices = moveTemp >= 0.5 ? 4 : 3;
        const maxDrop = moveTemp >= 0.5 ? 0.18 : 0.14;
        const plausible = candidates
          .slice(0, maxChoices)
          .filter((c) => c[2] >= bestWinRate - maxDrop);
        if (plausible.length > 1) {
          const weights = plausible.map(
            (c) => Math.pow(Math.max(0.05, c[2]), 1.0 / moveTemp) * Math.sqrt(c[1])
          );
          const totalW = weights.reduce((acc, w) => acc + w, 0);
          let r = Math.random() * totalW;
          for (let i = 0; i < plausible.length; i++) {
            r -= weights[i];
            if (r <= 0) {
              bestCol = plausible[i][0];
              bestWinRate = plausible[i][2];
              break;
            }
          }
        }
      }

      return { bestCol, simulations: sims, elapsedSec, winRate: bestWinRate, colStats, forcedReason };
    }

    function runSearch(root, cfg, startMs, forcedReason = "") {
      let sims = 0;
      let lastReport = startMs;
      const limitMs = cfg.timeLimit * 1000;

      while (sims < cfg.maxSimulations) {
        if (sims > 0 && (sims & 63) === 0) {
          const now = performance.now();
          if (now - startMs >= limitMs) break;
          if (now - lastReport >= 80) {
            lastReport = now;
            self.postMessage({
              type: "progress",
              stats: buildStats(root, sims, (now - startMs) / 1000, 0, forcedReason),
            });
          }
        }

        let node = root;
        while (node.untriedMoves.length === 0 && node.children.size > 0) {
          node = node.ucb1Select(cfg.cParam);
        }

        if (node.untriedMoves.length > 0) {
          node = node.expand();
        }

        let winnerParity;
        if (node.terminalOutcome !== null) {
          winnerParity = node.terminalOutcome === 0.5 ? -1 : ((node.movesPlayed - 1) & 1);
        } else {
          winnerParity = tacticalRollout(
            node.position,
            node.mask,
            node.movesPlayed,
            cfg.tacticalProb,
            cfg.centerBias
          );
        }

        let curr = node;
        while (curr !== null) {
          curr.visits++;
          if (curr.parent !== null) {
            const moverParity = (curr.movesPlayed - 1) & 1;
            if (winnerParity === -1) curr.wins += 0.5;
            else if (winnerParity === moverParity) curr.wins += 1.0;
          }
          curr = curr.parent;
        }
        sims++;
      }

      const elapsedSec = (performance.now() - startMs) / 1000;
      return buildStats(root, sims, elapsedSec, cfg.moveTemp, forcedReason);
    }

    self.onmessage = (e) => {
      const { positionStr, maskStr, movesPlayed, cfg } = e.data;
      const position = BigInt(positionStr);
      const mask = BigInt(maskStr);
      const startMs = performance.now();
      const legal = CENTER_ORDER.filter((c) => canPlay(mask, c));

      const winCols = winningMoves(position, mask);
      if (winCols.length > 0) {
        const col = winCols[0];
        self.postMessage({
          type: "done",
          stats: {
            bestCol: col,
            simulations: 1,
            elapsedSec: (performance.now() - startMs) / 1000,
            winRate: 1.0,
            colStats: { [col]: [1, 1.0] },
            forcedReason: "Victoria inmediata",
          },
        });
        return;
      }

      const oppPos = mask ^ position;
      const threats = winningMoves(oppPos, mask);
      if (threats.length === 1) {
        const col = threats[0];
        const forcedRoot = new MCTSNode(position, mask, movesPlayed);
        forcedRoot.untriedMoves = [col];
        const forcedCfg = {
          ...cfg,
          timeLimit: Math.min(cfg.timeLimit, 0.35),
          maxSimulations: Math.min(cfg.maxSimulations, 1200),
          moveTemp: 0,
        };
        const stats = runSearch(forcedRoot, forcedCfg, startMs, "Bloqueo obligatorio");
        self.postMessage({ type: "done", stats });
        return;
      }

      if (legal.length === 1) {
        const col = legal[0];
        self.postMessage({
          type: "done",
          stats: {
            bestCol: col,
            simulations: 1,
            elapsedSec: (performance.now() - startMs) / 1000,
            winRate: 0.5,
            colStats: { [col]: [1, 0.5] },
            forcedReason: "Única jugada legal",
          },
        });
        return;
      }

      const root = new MCTSNode(position, mask, movesPlayed);
      if (threats.length > 1) {
        root.untriedMoves = CENTER_ORDER.filter((c) => threats.includes(c));
      }
      const stats = runSearch(root, cfg, startMs);
      self.postMessage({ type: "done", stats });
    };
  `;

  const workerBlobUrl = URL.createObjectURL(
    new Blob([workerSource], { type: "application/javascript" })
  );

  // ============================================================================
  // INTERFAZ CANVAS + CONTROLES
  // ============================================================================
  const canvas = document.getElementById("board-canvas");
  const ctx = canvas.getContext("2d");

  const CELL = 82;
  const PAD = 14;
  const TOP_SPACE = 74;
  const LOGICAL_W = COLS * CELL + PAD * 2;
  const LOGICAL_H = ROWS * CELL + TOP_SPACE + PAD * 2;
  const BOARD_X = PAD;
  const BOARD_Y = TOP_SPACE;
  const BOARD_W = COLS * CELL;
  const BOARD_H = ROWS * CELL;
  const DISC_R = Math.floor(CELL * 0.39);

  function setupHiDPI() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(LOGICAL_W * dpr);
    canvas.height = Math.round(LOGICAL_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  setupHiDPI();

  // Máscara azul pre-renderizada con agujeros circulares transparentes
  const boardMaskCanvas = document.createElement("canvas");
  boardMaskCanvas.width = BOARD_W + 16;
  boardMaskCanvas.height = BOARD_H + 16;
  const mctx = boardMaskCanvas.getContext("2d");

  function roundRectPath(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function buildBoardMask() {
    const w = boardMaskCanvas.width;
    const h = boardMaskCanvas.height;
    mctx.clearRect(0, 0, w, h);

    roundRectPath(mctx, 0, 0, w, h, 18);
    mctx.fillStyle = "#1d4ed8";
    mctx.fill();
    mctx.lineWidth = 3;
    mctx.strokeStyle = "#173ba8";
    mctx.stroke();

    mctx.save();
    mctx.globalCompositeOperation = "destination-out";
    for (let col = 0; col < COLS; col++) {
      for (let row = 0; row < ROWS; row++) {
        const cx = 8 + col * CELL + CELL / 2;
        const cy = 8 + (ROWS - 1 - row) * CELL + CELL / 2;
        mctx.beginPath();
        mctx.arc(cx, cy, DISC_R, 0, Math.PI * 2);
        mctx.fill();
      }
    }
    mctx.restore();

    for (let col = 0; col < COLS; col++) {
      for (let row = 0; row < ROWS; row++) {
        const cx = 8 + col * CELL + CELL / 2;
        const cy = 8 + (ROWS - 1 - row) * CELL + CELL / 2;
        mctx.beginPath();
        mctx.arc(cx, cy, DISC_R + 1, 0, Math.PI * 2);
        mctx.lineWidth = 2;
        mctx.strokeStyle = "#173ba8";
        mctx.stroke();
      }
    }
  }
  buildBoardMask();

  // Estado de aplicación
  let mode = "vs_ai";
  let humanPlayer = PLAYER_RED;
  let difficulty = "Difícil";
  let showOverlay = true;

  let state = new Connect4State();
  let hoverCol = 3;
  let falling = null;
  let winCells = [];
  let winner = null;

  let aiWorker = null;
  let aiThinking = false;
  let aiLiveStats = null;
  let aiLastStats = null;
  let aiDelayUntil = 0;

  // Referencias DOM
  const statusDot = document.getElementById("status-dot");
  const statusText = document.getElementById("status-text");
  const telSims = document.getElementById("tel-sims");
  const telTime = document.getElementById("tel-time");
  const telBest = document.getElementById("tel-best");
  const telNote = document.getElementById("tel-note");
  const confidenceFill = document.getElementById("confidence-fill");
  const overlayBtn = document.getElementById("overlay-toggle");

  function colCenterX(col) {
    return BOARD_X + col * CELL + CELL / 2;
  }

  function rowCenterY(row) {
    return BOARD_Y + (ROWS - 1 - row) * CELL + CELL / 2;
  }

  function isHumanTurn() {
    if (winner !== null || falling !== null) return false;
    if (mode === "pvp") return true;
    if (mode === "vs_ai") return state.currentPlayer === humanPlayer;
    return false;
  }

  function isAiTurn() {
    if (winner !== null || falling !== null) return false;
    if (mode === "ai_vs_ai") return true;
    if (mode === "vs_ai") return state.currentPlayer !== humanPlayer;
    return false;
  }

  function cancelAi() {
    if (aiWorker) {
      aiWorker.terminate();
      aiWorker = null;
    }
    aiThinking = false;
    aiLiveStats = null;
  }

  function updateTelemetryUI() {
    const stats = aiLiveStats || aiLastStats;
    if (!stats) {
      telSims.textContent = "Simulaciones: —";
      telTime.textContent = "Tiempo: —";
      telBest.textContent = "Confianza estimada: —";
      telNote.textContent = "Esperando turno de la IA...";
      confidenceFill.style.width = "0%";
      return;
    }

    const rate = Math.round(stats.simulations / Math.max(0.001, stats.elapsedSec));
    telSims.textContent = `Simulaciones: ${stats.simulations.toLocaleString("es-MX")}`;
    telTime.textContent = `Tiempo: ${stats.elapsedSec.toFixed(2)} s (${rate.toLocaleString("es-MX")} sim/s)`;
    telBest.textContent = `Mejor columna: #${stats.bestCol + 1} · Confianza: ${(stats.winRate * 100).toFixed(1)}%`;
    telNote.textContent = stats.forcedReason
      ? `Atajo táctico: ${stats.forcedReason}`
      : `Exploración UCT (c = ${DIFFICULTIES[difficulty].cParam}) + playouts`;

    const pct = Math.max(3, Math.min(100, stats.winRate * 100));
    confidenceFill.style.width = `${pct}%`;
    confidenceFill.style.backgroundColor =
      stats.winRate >= 0.55 ? "#22c55e" : stats.winRate >= 0.4 ? "#facc15" : "#ef4444";
  }

  function updateStatusUI(nowMs) {
    statusDot.className = "status-dot";
    if (winner === PLAYER_RED) {
      statusDot.classList.add("red");
      statusText.textContent = "¡Gana Rojo!";
    } else if (winner === PLAYER_YELLOW) {
      statusDot.classList.add("yellow");
      statusText.textContent = "¡Gana Amarillo!";
    } else if (winner === 0) {
      statusDot.classList.add("draw");
      statusText.textContent = "¡Empate!";
    } else {
      const pName = state.currentPlayer === PLAYER_RED ? "Rojo" : "Amarillo";
      statusDot.classList.add(state.currentPlayer === PLAYER_RED ? "red" : "yellow");
      if (aiThinking) {
        const dots = ".".repeat(1 + (Math.floor(nowMs / 250) % 3));
        statusText.textContent = `Turno: ${pName} (IA MCTS pensando${dots})`;
      } else {
        statusText.textContent = `Turno: ${pName} · Jugada #${state.movesPlayed + 1}`;
      }
    }
  }

  function maybeTriggerAi() {
    if (!isAiTurn() || aiThinking) return;
    if (mode === "ai_vs_ai" && performance.now() < aiDelayUntil) return;

    aiThinking = true;
    aiLiveStats = null;
    aiWorker = new Worker(workerBlobUrl);

    aiWorker.onmessage = (e) => {
      const { type, stats } = e.data;
      if (type === "progress") {
        aiLiveStats = stats;
        updateTelemetryUI();
      } else if (type === "done") {
        aiLastStats = stats;
        aiLiveStats = stats;
        aiThinking = false;
        if (aiWorker) {
          aiWorker.terminate();
          aiWorker = null;
        }
        updateTelemetryUI();
        if (falling === null && winner === null) {
          dropPiece(stats.bestCol);
          if (mode === "ai_vs_ai") {
            aiDelayUntil = performance.now() + 220;
          }
        }
      }
    };

    aiWorker.postMessage({
      positionStr: state.position.toString(),
      maskStr: state.mask.toString(),
      movesPlayed: state.movesPlayed,
      cfg: DIFFICULTIES[difficulty],
    });
  }

  function dropPiece(col) {
    if (winner !== null || falling !== null || !state.isValidCol(col)) return;
    falling = {
      col,
      targetRow: state.columnHeight(col),
      player: state.currentPlayer,
      y: BOARD_Y - CELL / 2,
      vy: 0,
    };
  }

  function finishDrop() {
    const col = falling.col;
    falling = null;
    state = state.play(col);
    winner = state.winner();
    winCells = winner === PLAYER_RED || winner === PLAYER_YELLOW ? state.winningCells() : [];
    maybeTriggerAi();
  }

  function resetGame() {
    cancelAi();
    state = new Connect4State();
    falling = null;
    winCells = [];
    winner = null;
    aiLastStats = null;
    updateTelemetryUI();
    maybeTriggerAi();
  }

  function undoMove() {
    if (state.history.length === 0 || falling !== null) return;
    cancelAi();
    const steps =
      mode === "vs_ai" &&
      state.currentPlayer === humanPlayer &&
      state.history.length >= 2
        ? 2
        : 1;
    let next = state;
    for (let i = 0; i < steps; i++) {
      const prev = next.undo();
      if (!prev) break;
      next = prev;
    }
    state = next;
    winner = state.winner();
    winCells = winner === PLAYER_RED || winner === PLAYER_YELLOW ? state.winningCells() : [];
    aiLastStats = null;
    updateTelemetryUI();
    maybeTriggerAi();
  }

  // ============================================================================
  // RENDERIZADO DEL TABLERO
  // ============================================================================
  function drawDisc(cx, cy, radius, player, alpha = 1) {
    const isRed = player === PLAYER_RED;
    const base = isRed ? "#ef4444" : "#facc15";
    const light = isRed ? "#fca5a5" : "#fef08a";
    const dark = isRed ? "#b91c1c" : "#ca8a04";

    ctx.save();
    ctx.globalAlpha = alpha;

    ctx.beginPath();
    ctx.arc(cx, cy + 2, radius, 0, Math.PI * 2);
    ctx.fillStyle = dark;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius - 1, 0, Math.PI * 2);
    ctx.fillStyle = base;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.76, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = light;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.56, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = dark;
    ctx.stroke();

    ctx.restore();
  }

  function renderBoard(nowMs) {
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Sombra y fondo oscuro detrás de los agujeros
    roundRectPath(ctx, BOARD_X - 8, BOARD_Y + 8, BOARD_W + 16, BOARD_H + 16, 20);
    ctx.fillStyle = "#0e0e10";
    ctx.fill();

    roundRectPath(ctx, BOARD_X - 4, BOARD_Y - 4, BOARD_W + 8, BOARD_H + 8, 16);
    ctx.fillStyle = "#0a0a0c";
    ctx.fill();

    // Resaltado de columna y ficha fantasma
    if (isHumanTurn() && state.isValidCol(hoverCol)) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
      ctx.fillRect(BOARD_X + hoverCol * CELL, BOARD_Y, CELL, BOARD_H);
      drawDisc(colCenterX(hoverCol), BOARD_Y - CELL / 2 - 4, DISC_R, state.currentPlayer, 0.6);
    }

    // Ficha cayendo
    if (falling !== null) {
      drawDisc(colCenterX(falling.col), falling.y, DISC_R, falling.player);
    }

    // Fichas colocadas
    const grid = state.toGrid();
    for (let c = 0; c < COLS; c++) {
      for (let r = 0; r < ROWS; r++) {
        if (grid[c][r] !== 0) {
          drawDisc(colCenterX(c), rowCenterY(r), DISC_R, grid[c][r]);
        }
      }
    }

    // Máscara azul del tablero encima
    ctx.drawImage(boardMaskCanvas, BOARD_X - 8, BOARD_Y - 8);

    // Anillo pulsante en 4 en línea ganador
    if (winCells.length > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.008);
      ctx.lineWidth = 3 + 3 * pulse;
      ctx.strokeStyle = "#ffffff";
      for (const [c, r] of winCells) {
        ctx.beginPath();
        ctx.arc(colCenterX(c), rowCenterY(r), DISC_R + 1, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Overlay MCTS sobre columnas
    if (showOverlay) {
      const stats = aiLiveStats || aiLastStats;
      if (stats && stats.colStats) {
        const entries = Object.entries(stats.colStats);
        const maxVisits = Math.max(1, ...entries.map(([, [v]]) => v));
        for (const [colKey, [visits, wr]] of entries) {
          const col = Number(colKey);
          const cx = colCenterX(col);
          const cy = BOARD_Y - 28;
          const pct = Math.round(wr * 100);
          const isBest = col === stats.bestCol;

          roundRectPath(ctx, cx - 26, cy - 11, 52, 22, 6);
          ctx.fillStyle = isBest ? "#166534" : "#2c2c30";
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = isBest ? "#22c55e" : "#525258";
          ctx.stroke();

          ctx.fillStyle = "#f4f4f5";
          ctx.font = "bold 12px Consolas, monospace";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(`${pct}%`, cx, cy);

          const barW = Math.round(44 * (visits / maxVisits));
          if (barW > 0) {
            ctx.fillStyle = isBest ? "#22c55e" : "#38bdf8";
            roundRectPath(ctx, cx - 22, cy + 13, barW, 3, 2);
            ctx.fill();
          }
        }
      }
    }
  }

  let lastFrameMs = performance.now();
  function frame(nowMs) {
    const dt = Math.min((nowMs - lastFrameMs) / 1000, 0.05);
    lastFrameMs = nowMs;

    if (falling !== null) {
      const targetY = rowCenterY(falling.targetRow);
      falling.vy += 3600 * dt;
      falling.y += falling.vy * dt;
      if (falling.y >= targetY) {
        if (Math.abs(falling.vy) > 380) {
          falling.y = targetY;
          falling.vy = -falling.vy * 0.24;
        } else {
          falling.y = targetY;
          finishDrop();
        }
      }
    }

    if (mode === "ai_vs_ai") {
      maybeTriggerAi();
    }

    updateStatusUI(nowMs);
    renderBoard(nowMs);
    requestAnimationFrame(frame);
  }

  // ============================================================================
  // EVENTOS DE USUARIO
  // ============================================================================
  function getCanvasCol(clientX) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * LOGICAL_W;
    const col = Math.floor((x - BOARD_X) / CELL);
    return Math.max(0, Math.min(COLS - 1, col));
  }

  canvas.addEventListener("pointermove", (e) => {
    hoverCol = getCanvasCol(e.clientX);
  });

  canvas.addEventListener("pointerdown", (e) => {
    hoverCol = getCanvasCol(e.clientX);
    if (isHumanTurn()) {
      dropPiece(hoverCol);
    }
  });

  document.querySelectorAll("#mode-buttons .btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.mode;
      if (nextMode === mode) return;
      mode = nextMode;
      document.querySelectorAll("#mode-buttons .btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      resetGame();
    });
  });

  document.querySelectorAll("#color-buttons .btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextColor = Number(btn.dataset.color);
      if (nextColor === humanPlayer) return;
      humanPlayer = nextColor;
      document.querySelectorAll("#color-buttons .btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      resetGame();
    });
  });

  document.querySelectorAll("#diff-buttons .btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      difficulty = btn.dataset.diff;
      document.querySelectorAll("#diff-buttons .btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
    });
  });

  function toggleOverlay() {
    showOverlay = !showOverlay;
    overlayBtn.textContent = `Análisis MCTS: ${showOverlay ? "ON" : "OFF"}`;
    overlayBtn.classList.toggle("active", showOverlay);
  }

  overlayBtn.addEventListener("click", toggleOverlay);
  document.getElementById("undo-btn").addEventListener("click", undoMove);
  document.getElementById("reset-btn").addEventListener("click", resetGame);

  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if (key === "r") resetGame();
    else if (key === "u") undoMove();
    else if (key === "m") toggleOverlay();
    else if (isHumanTurn()) {
      if (e.key === "ArrowLeft") hoverCol = (hoverCol - 1 + COLS) % COLS;
      else if (e.key === "ArrowRight") hoverCol = (hoverCol + 1) % COLS;
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        dropPiece(hoverCol);
      } else if (e.key >= "1" && e.key <= "7") {
        hoverCol = Number(e.key) - 1;
        dropPiece(hoverCol);
      }
    }
  });

  // Arranque inicial
  updateTelemetryUI();
  maybeTriggerAi();
  requestAnimationFrame(frame);
})();
