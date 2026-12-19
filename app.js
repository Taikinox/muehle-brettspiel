const SVG_NS = "http://www.w3.org/2000/svg";
const dom = window.document;

const points = [
  [0, 0], [3, 0], [6, 0], [6, 3], [6, 6], [3, 6], [0, 6], [0, 3],
  [1, 1], [3, 1], [5, 1], [5, 3], [5, 5], [3, 5], [1, 5], [1, 3],
  [2, 2], [3, 2], [4, 2], [4, 3], [4, 4], [3, 4], [2, 4], [2, 3]
];

const mills = [
  [0, 1, 2], [2, 3, 4], [4, 5, 6], [6, 7, 0],
  [8, 9, 10], [10, 11, 12], [12, 13, 14], [14, 15, 8],
  [16, 17, 18], [18, 19, 20], [20, 21, 22], [22, 23, 16],
  [1, 9, 17], [3, 11, 19], [5, 13, 21], [7, 15, 23]
];

const state = {
  mode: "ai",
  board: Array(24).fill(null),
  currentPlayer: "white",
  phase: "placement",
  reserves: { white: 9, black: 9 },
  captured: { white: 0, black: 0 },
  selected: null,
  mustRemove: false,
  aiPlannedRemoval: null,
  gameOver: false,
  winner: null,
  gameOverReason: null,
  aiThinking: false,
  lastMove: null,
  aiExperience: readExperience(),
  aiTimer: null,
  restartTimer: null,
  moveAnimation: null,
  moveAnimationTarget: null,
  moveAnimationFrame: null,
  onlineNames: {
    white: readOnlineName("white"),
    black: readOnlineName("black")
  }
};

const PEER_SCRIPT_URL = "https://unpkg.com/peerjs@1.5.5/dist/peerjs.min.js";
const QR_SCRIPT_URL = "https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js";
const LOBBY_PEER_ID = "muehle-brettspiel-lobby-v1";
const PEER_SCRIPT_TIMEOUT_MS = 15000;
const PEER_OPEN_TIMEOUT_MS = 20000;
const ONLINE_CONNECTION_TIMEOUT_MS = 20000;
let onlinePeer = null;
let onlineConnection = null;
let onlineRole = null;
let peerScriptPromise = null;
let qrScriptPromise = null;
let onlineMatchMode = "invite";
let onlinePeerOpenTimer = null;
let onlineConnectionTimer = null;

const ui = {
  mode: dom.getElementById("game-mode"),
  whiteCaption: dom.getElementById("white-caption"),
  whiteName: dom.getElementById("white-name"),
  blackCaption: dom.getElementById("black-caption"),
  blackName: dom.getElementById("black-name"),
  aiLearning: dom.getElementById("ai-learning"),
  onlinePanel: dom.getElementById("online-panel"),
  onlineStatus: dom.getElementById("online-status"),
  createInvite: dom.getElementById("create-invite"),
  inviteDetails: dom.getElementById("invite-details"),
  inviteLink: dom.getElementById("invite-link"),
  copyInvite: dom.getElementById("copy-invite"),
  inviteQr: dom.getElementById("invite-qr"),
  onlineName: dom.getElementById("online-name"),
  aiLevelSelect: dom.getElementById("ai-level-select"),
  board: dom.getElementById("positions"),
  status: dom.getElementById("status"),
  result: dom.getElementById("game-result"),
  winner: dom.getElementById("winner"),
  resultDetail: dom.getElementById("result-detail"),
  humanReserve: dom.getElementById("human-reserve"),
  aiReserve: dom.getElementById("ai-reserve"),
  humanOnBoard: dom.getElementById("human-on-board"),
  aiOnBoard: dom.getElementById("ai-on-board"),
  humanCaptured: dom.getElementById("human-captured"),
  aiCaptured: dom.getElementById("ai-captured"),
  aiLevel: dom.getElementById("ai-level"),
  aiProgress: dom.getElementById("ai-progress"),
  aiDescription: dom.getElementById("ai-description")
};

const adjacent = points.map((_, index) => {
  const ring = Math.floor(index / 8);
  const offset = index % 8;
  const start = ring * 8;
  const neighbors = [start + ((offset + 7) % 8), start + ((offset + 1) % 8)];
  if (offset % 2 === 1) {
    if (ring > 0) neighbors.push(index - 8);
    if (ring < 2) neighbors.push(index + 8);
  }
  return neighbors;
});

function readOnlineName(player) {
  const saved = localStorage.getItem(`muhle-online-name-${player}`);
  return typeof saved === "string" && saved.trim()
    ? saved.trim().slice(0, 18)
    : player === "white" ? "Gastgeber" : "Mitspieler";
}

function sanitizeOnlineName(name) {
  return typeof name === "string"
    ? name.trim().replace(/\s+/g, " ").slice(0, 18)
    : "";
}

function readExperience() {
  const levelThreeInitialized = localStorage.getItem("muhle-ai-level-3-initialized");
  if (levelThreeInitialized !== "true") {
    localStorage.setItem("muhle-ai-experience", "30");
    localStorage.setItem("muhle-ai-level-3-initialized", "true");
    return 30;
  }

  const savedValue = localStorage.getItem("muhle-ai-experience");
  const stored = savedValue === null ? 30 : Number(savedValue);
  return Number.isFinite(stored) ? Math.max(0, Math.min(145, stored)) : 30;
}

function getAiLevel() {
  if (state.aiExperience < 12) return { level: 1, skill: 0.08, label: "Noch sehr unerfahren" };
  if (state.aiExperience < 30) return { level: 2, skill: 0.22, label: "Beginnt zu lernen" };
  if (state.aiExperience < 55) return { level: 3, skill: 0.42, label: "Wird vorsichtiger" };
  if (state.aiExperience < 85) return { level: 4, skill: 0.82, label: "Anspruchsvoll" };
  if (state.aiExperience < 115) return { level: 5, skill: 0.98, label: "Schwer" };
  return { level: 6, skill: 1, label: "Mühlen-Taktik · bis zu 6 Halbzüge voraus" };
}

function updateExperience(amount) {
  state.aiExperience = Math.max(0, Math.min(145, state.aiExperience + amount));
  localStorage.setItem("muhle-ai-experience", String(state.aiExperience));
  renderExperience();
}

function renderExperience() {
  const ai = getAiLevel();
  const thresholds = [0, 12, 30, 55, 85, 115, 145];
  const levelIndex = ai.level - 1;
  const progress = (levelIndex + (state.aiExperience - thresholds[levelIndex]) /
    (thresholds[levelIndex + 1] - thresholds[levelIndex])) / 6 * 100;
  ui.aiLevel.textContent = ai.level === 6 ? "HARDCORE" : `Stufe ${ai.level}`;
  ui.aiLevelSelect.value = String(ai.level);
  ui.aiProgress.style.width = `${Math.round(progress)}%`;
  ui.aiDescription.textContent = ai.label;
}

function countPieces(player, board = state.board) {
  return board.filter(piece => piece === player).length;
}

function getMills(player, board = state.board) {
  return mills.filter(line => line.every(index => board[index] === player));
}

function hasMillAt(index, player, board = state.board) {
  return mills.some(line => line.includes(index) && line.every(point => board[point] === player));
}

function getRemovablePieces(player, board = state.board) {
  const pieces = board
    .map((piece, index) => piece === player ? index : -1)
    .filter(index => index !== -1);
  return pieces.filter(index => !hasMillAt(index, player, board));
}

function getLegalMoves(player, board = state.board, phase = state.phase, reserves = state.reserves) {
  if (phase === "placement") {
    if (reserves[player] === 0) return [];
    return board.flatMap((piece, to) => piece === null ? [{ from: null, to }] : []);
  }

  const pieces = board
    .map((piece, index) => piece === player ? index : -1)
    .filter(index => index !== -1);
  const canFly = pieces.length === 3;
  const moves = [];

  for (const from of pieces) {
    const destinations = canFly
      ? board.map((piece, index) => piece === null ? index : -1).filter(index => index !== -1)
      : adjacent[from].filter(index => board[index] === null);
    for (const to of destinations) moves.push({ from, to });
  }

  return moves;
}

function getNewMill(player, changedPoint, millsBefore, board = state.board) {
  const previous = new Set(millsBefore.map(line => line.join("-")));
  return getMills(player, board).some(line =>
    line.includes(changedPoint) && !previous.has(line.join("-"))
  );
}

function createBoard() {
  points.forEach(([x, y], index) => {
    const group = dom.createElementNS(SVG_NS, "g");
    group.classList.add("position");
    group.dataset.index = String(index);
    group.setAttribute("transform", `translate(${x} ${y})`);
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    group.setAttribute("aria-label", `Feld ${index + 1}`);

    const hitArea = dom.createElementNS(SVG_NS, "circle");
    hitArea.setAttribute("r", "0.34");
    hitArea.classList.add("hit-area");
    const dot = dom.createElementNS(SVG_NS, "circle");
    dot.setAttribute("r", "0.13");
    dot.classList.add("dot");
    group.append(hitArea, dot);

    group.addEventListener("click", () => handlePosition(index));
    group.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handlePosition(index);
      }
    });
    ui.board.appendChild(group);
  });
}

function setStatus(message) {
  ui.status.textContent = message;
}

function otherPlayer(player) {
  return player === "white" ? "black" : "white";
}

function playerName(player) {
  return player === "white" ? "Weiß" : "Schwarz";
}

function syncModeUi() {
  const localGame = state.mode === "local";
  const onlineGame = state.mode === "online";
  if (onlineGame) {
    const guest = onlineRole === "guest";
    ui.whiteCaption.textContent = guest ? "Dein Gegner" : "Du spielst";
    ui.whiteName.textContent = guest
      ? `Weiß · ${state.onlineNames.white}`
      : `Weiß · ${state.onlineNames.white}`;
    ui.blackCaption.textContent = guest ? "Du spielst" : "Eingeladener Spieler";
    ui.blackName.textContent = guest
      ? `Schwarz · ${state.onlineNames.black}`
      : `Schwarz · ${state.onlineNames.black}`;
    const localPlayer = getLocalOnlinePlayer();
    ui.onlineName.value = state.onlineNames[localPlayer];
  } else {
    ui.whiteCaption.textContent = localGame ? "Spieler 1" : "Du spielst";
    ui.whiteName.textContent = "Weiß";
    ui.blackCaption.textContent = localGame ? "Spieler 2" : "Dein Gegner";
    ui.blackName.textContent = localGame ? "Schwarz" : "Schwarz · KI";
  }
  ui.aiLearning.hidden = localGame || onlineGame;
  ui.onlinePanel.hidden = !onlineGame;
  if (!onlineGame || onlineMatchMode === "lobby") ui.inviteDetails.hidden = true;
  ui.createInvite.hidden = !onlineGame ||
    onlineMatchMode === "lobby" ||
    onlineRole === "guest" ||
    Boolean(onlinePeer);
}

function getLocalOnlinePlayer() {
  return onlineRole === "guest" ? "black" : "white";
}

function setOnlineStatus(message) {
  ui.onlineStatus.textContent = message;
  ui.onlineStatus.classList.toggle(
    "waiting",
    message.includes("wartet") || message.includes("Warte")
  );
}

function clearOnlinePeerOpenTimer() {
  if (onlinePeerOpenTimer !== null) {
    window.clearTimeout(onlinePeerOpenTimer);
    onlinePeerOpenTimer = null;
  }
}

function clearOnlineConnectionTimer() {
  if (onlineConnectionTimer !== null) {
    window.clearTimeout(onlineConnectionTimer);
    onlineConnectionTimer = null;
  }
}

function closeOnlineSession() {
  clearOnlinePeerOpenTimer();
  clearOnlineConnectionTimer();

  const connection = onlineConnection;
  onlineConnection = null;
  if (connection) connection.close();

  const peer = onlinePeer;
  onlinePeer = null;
  if (peer) peer.destroy();
  onlineRole = null;
}

function loadPeerJs() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (peerScriptPromise) return peerScriptPromise;

  peerScriptPromise = new Promise((resolve, reject) => {
    const script = dom.createElement("script");
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error("PeerJS konnte nicht rechtzeitig geladen werden."));
    }, PEER_SCRIPT_TIMEOUT_MS);
    script.src = PEER_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (window.Peer) resolve(window.Peer);
      else reject(new Error("PeerJS wurde geladen, ist aber nicht verfügbar."));
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      reject(new Error("PeerJS konnte nicht geladen werden."));
    };
    dom.head.appendChild(script);
  }).catch(error => {
    peerScriptPromise = null;
    throw error;
  });
  return peerScriptPromise;
}

function loadQrCode() {
  if (window.QRCode) return Promise.resolve(window.QRCode);
  if (qrScriptPromise) return qrScriptPromise;

  qrScriptPromise = new Promise((resolve, reject) => {
    const script = dom.createElement("script");
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error("QR-Code konnte nicht geladen werden."));
    }, PEER_SCRIPT_TIMEOUT_MS);
    script.src = QR_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (window.QRCode) resolve(window.QRCode);
      else reject(new Error("QR-Code-Bibliothek ist nicht verfügbar."));
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      reject(new Error("QR-Code konnte nicht geladen werden."));
    };
    dom.head.appendChild(script);
  }).catch(error => {
    qrScriptPromise = null;
    throw error;
  });
  return qrScriptPromise;
}

function renderInviteQr(url) {
  ui.inviteQr.innerHTML = "";
  loadQrCode().then(QRConstructor => {
    if (ui.inviteLink.value !== url) return;
    new QRConstructor(ui.inviteQr, {
      text: url,
      width: 150,
      height: 150,
      correctLevel: QRConstructor.CorrectLevel.H
    });
  }).catch(error => {
    setOnlineStatus(error.message);
  });
}

function createPeer(role, hostId = null, peerId = null) {
  loadPeerJs().then(PeerConstructor => {
    if (state.mode !== "online" || onlineRole !== role) return;

    const peer = peerId ? new PeerConstructor(peerId) : new PeerConstructor();
    onlinePeer = peer;
    onlinePeerOpenTimer = window.setTimeout(() => {
      if (peer !== onlinePeer || peer.open) return;
      onlinePeer = null;
      onlinePeerOpenTimer = null;
      peer.destroy();
      if (role === "host") ui.createInvite.hidden = false;
      setOnlineStatus(role === "host"
        ? "Der Online-Dienst antwortet nicht. Prüfe die Internetverbindung und versuche es erneut."
        : "Der Online-Dienst antwortet nicht. Öffne den Einladungslink erneut, sobald die Verbindung verfügbar ist.");
    }, PEER_OPEN_TIMEOUT_MS);
    peer.on("open", peerId => {
      if (peer !== onlinePeer) return;
      clearOnlinePeerOpenTimer();
      if (role === "host") {
        const inviteUrl = new URL(window.location.href);
        inviteUrl.searchParams.delete("join");
        inviteUrl.searchParams.set("join", peerId);
        inviteUrl.hash = "";
        if (onlineMatchMode === "lobby") {
          ui.inviteLink.value = "";
          ui.inviteDetails.hidden = true;
          ui.inviteQr.innerHTML = "";
          ui.createInvite.hidden = true;
          setOnlineStatus("Du wartest auf den nächsten Spieler in der Lobby …");
        } else {
          ui.inviteLink.value = inviteUrl.href;
          ui.inviteDetails.hidden = false;
          ui.createInvite.hidden = true;
          setOnlineStatus("Du wartest auf deinen eingeladenen Spieler …");
          renderInviteQr(inviteUrl.href);
        }
      } else {
        const connection = peer.connect(hostId, { reliable: true });
        bindOnlineConnection(connection, "guest");
      }
    });
    peer.on("connection", connection => {
      if (peer !== onlinePeer || role !== "host" || state.mode !== "online") {
        connection.close();
        return;
      }
      if (onlineConnection) {
        connection.close();
        return;
      }
      bindOnlineConnection(connection, "host");
    });
    peer.on("error", error => {
      if (peer !== onlinePeer) return;
      clearOnlinePeerOpenTimer();
      if (role === "host" && onlineMatchMode === "lobby" &&
          (error.type === "unavailable-id" || error.message?.includes("ID"))) {
        peer.destroy();
        onlinePeer = null;
        onlineRole = "guest";
        setOnlineStatus("Lobby gefunden. Du verbindest dich als Spieler …");
        createPeer("guest", LOBBY_PEER_ID);
        syncModeUi();
        return;
      }
      if (role === "host") ui.createInvite.hidden = false;
      setOnlineStatus(`Online-Verbindung fehlgeschlagen: ${error.message}`);
    });
  }).catch(error => {
    if (state.mode !== "online" || onlineRole !== role) return;
    if (role === "host") ui.createInvite.hidden = false;
    setOnlineStatus(`Online-Spiel konnte nicht gestartet werden: ${error.message}`);
  });
}

function startOnlineHost() {
  closeOnlineSession();
  onlineMatchMode = "invite";
  onlineRole = "host";
  ui.createInvite.hidden = true;
  ui.inviteDetails.hidden = true;
  ui.inviteLink.value = "";
  setOnlineStatus("Warte auf einen weiteren Spieler …");
  createPeer("host");
}

function startLobby() {
  closeOnlineSession();
  onlineMatchMode = "lobby";
  state.mode = "online";
  onlineRole = "host";
  ui.inviteDetails.hidden = true;
  ui.inviteQr.innerHTML = "";
  ui.inviteLink.value = "";
  ui.createInvite.hidden = true;
  setOnlineStatus("Suche oder erstelle die öffentliche Lobby …");
  createPeer("host", null, LOBBY_PEER_ID);
  syncModeUi();
}

function startOnlineGuest(hostId) {
  closeOnlineSession();
  onlineRole = "guest";
  ui.createInvite.hidden = true;
  ui.inviteDetails.hidden = true;
  setOnlineStatus("Verbinde mit dem Gastgeber …");
  createPeer("guest", hostId);
}

function bindOnlineConnection(connection, role) {
  if (onlineConnection) {
    connection.close();
    return;
  }
  onlineConnection = connection;
  onlineConnectionTimer = window.setTimeout(() => {
    if (onlineConnection !== connection || connection.open) return;
    onlineConnection = null;
    onlineConnectionTimer = null;
    connection.close();
    setOnlineStatus(role === "host"
      ? "Der Mitspieler konnte nicht rechtzeitig verbunden werden. Teile den Einladungslink erneut."
      : "Verbindung zum Gastgeber fehlgeschlagen. Öffne den Einladungslink erneut.");
    render();
  }, ONLINE_CONNECTION_TIMEOUT_MS);
  connection.on("open", () => {
    if (onlineConnection !== connection) return;
    clearOnlineConnectionTimer();
    if (role === "host") {
      setOnlineStatus("Mitspieler verbunden. Du spielst Weiß.");
      broadcastOnlineState();
    } else {
      setOnlineStatus("Verbunden. Du spielst Schwarz.");
      connection.send({
        type: "player-name",
        name: state.onlineNames.black
      });
      connection.send({ type: "request-state" });
    }
    render();
  });
  connection.on("data", message => handleOnlineMessage(connection, message));
  connection.on("close", () => {
    if (onlineConnection !== connection) return;
    clearOnlineConnectionTimer();
    onlineConnection = null;
    setOnlineStatus(role === "host"
      ? "Mitspieler getrennt. Der Einladungslink kann erneut verwendet werden."
      : "Verbindung getrennt. Öffne den Einladungslink erneut, um wieder beizutreten.");
    render();
  });
  connection.on("error", error => {
    if (onlineConnection === connection) {
      setOnlineStatus(`Verbindungsfehler: ${error.message}`);
    }
  });
}

function isValidOnlineSnapshot(snapshot) {
  const validPlayer = player =>
    player === "white" || player === "black" || player === "draw" || player === null;
  const validLastMove = move => move === null || (
    move && Number.isInteger(move.to) && move.to >= 0 && move.to < points.length &&
    (move.from === null ||
      (Number.isInteger(move.from) && move.from >= 0 && move.from < points.length))
  );
  return snapshot && snapshot.type === "state" &&
    Array.isArray(snapshot.board) && snapshot.board.length === points.length &&
    snapshot.board.every(piece => piece === null || piece === "white" || piece === "black") &&
    (snapshot.currentPlayer === "white" || snapshot.currentPlayer === "black") &&
    (snapshot.phase === "placement" || snapshot.phase === "movement") &&
    ["white", "black"].every(player =>
      Number.isInteger(snapshot.reserves && snapshot.reserves[player]) &&
      snapshot.reserves[player] >= 0 && snapshot.reserves[player] <= 9 &&
      Number.isInteger(snapshot.captured && snapshot.captured[player]) &&
      snapshot.captured[player] >= 0 && snapshot.captured[player] <= 9
    ) &&
    (snapshot.selected === null ||
      (Number.isInteger(snapshot.selected) &&
        snapshot.selected >= 0 && snapshot.selected < points.length)) &&
    typeof snapshot.mustRemove === "boolean" &&
    typeof snapshot.gameOver === "boolean" &&
    validPlayer(snapshot.winner) &&
    (snapshot.gameOverReason === null ||
      snapshot.gameOverReason === "blocked" ||
      snapshot.gameOverReason === "too-few-pieces") &&
    validLastMove(snapshot.lastMove) &&
    typeof snapshot.status === "string" && snapshot.status.length <= 200 &&
    snapshot.onlineNames && ["white", "black"].every(player =>
      typeof snapshot.onlineNames[player] === "string" &&
      snapshot.onlineNames[player].length <= 18
    );
}

function handleOnlineMessage(connection, message) {
  if (connection !== onlineConnection || !message || typeof message !== "object") return;
  if (onlineRole === "host") {
    if (message.type === "request-state") {
      broadcastOnlineState();
    } else if (message.type === "player-name" &&
        typeof message.name === "string") {
      const name = sanitizeOnlineName(message.name);
      if (!name) return;
      state.onlineNames.black = name;
      localStorage.setItem("muhle-online-name-black", name);
      syncModeUi();
      render();
      broadcastOnlineState();
    } else if (message.type === "position" &&
        Number.isInteger(message.index) && message.index >= 0 &&
        message.index < points.length && state.currentPlayer === "black" &&
        !state.gameOver) {
      handlePosition(message.index, true);
    }
    return;
  }

  if (onlineRole !== "guest" || !isValidOnlineSnapshot(message)) return;
  applyOnlineState(message);
}

function broadcastOnlineState() {
  if (state.mode !== "online" || onlineRole !== "host" ||
      !onlineConnection || !onlineConnection.open) return;
  onlineConnection.send({
    type: "state",
    board: [...state.board],
    currentPlayer: state.currentPlayer,
    phase: state.phase,
    reserves: { ...state.reserves },
    captured: { ...state.captured },
    selected: state.selected,
    mustRemove: state.mustRemove,
    gameOver: state.gameOver,
    winner: state.winner,
    gameOverReason: state.gameOverReason,
    lastMove: state.lastMove ? { ...state.lastMove } : null,
    onlineNames: { ...state.onlineNames },
    status: ui.status.textContent
  });
}

function applyOnlineState(snapshot) {
  if (!isValidOnlineSnapshot(snapshot)) return;
  const previousBoard = state.board;
  const movedPiece = snapshot.lastMove && snapshot.lastMove.from !== null
    ? previousBoard[snapshot.lastMove.from]
    : null;
  const shouldAnimate = movedPiece &&
    snapshot.board[snapshot.lastMove.from] === null &&
    snapshot.board[snapshot.lastMove.to] === movedPiece;

  state.board = [...snapshot.board];
  state.currentPlayer = snapshot.currentPlayer;
  state.phase = snapshot.phase;
  state.reserves = { ...snapshot.reserves };
  state.captured = { ...snapshot.captured };
  state.selected = snapshot.selected;
  state.mustRemove = snapshot.mustRemove;
  state.gameOver = snapshot.gameOver;
  state.winner = snapshot.winner;
  state.gameOverReason = snapshot.gameOverReason;
  state.lastMove = snapshot.lastMove ? { ...snapshot.lastMove } : null;
  state.onlineNames = { ...snapshot.onlineNames };
  state.aiThinking = false;
  setStatus(snapshot.status);
  syncModeUi();
  updateGameResult();
  render();
  if (shouldAnimate) animatePieceMove(snapshot.lastMove, movedPiece);
}

function updateGameResult() {
  if (!state.gameOver) {
    ui.result.hidden = true;
    return;
  }

  if (state.winner === "draw") {
    ui.winner.textContent = "Unentschieden";
    ui.resultDetail.textContent = "Ein neues Spiel beginnt gleich.";
  } else {
    const winnerName = playerName(state.winner);
    const loserName = playerName(otherPlayer(state.winner));
    ui.winner.textContent = winnerName;
    if (state.gameOverReason === "blocked") {
      ui.resultDetail.textContent = `hat gewonnen – ${loserName} hatte keinen legalen Zug.`;
    } else if (state.gameOverReason === "too-few-pieces") {
      ui.resultDetail.textContent = `hat gewonnen – ${loserName} hatte weniger als drei Steine.`;
    } else {
      ui.resultDetail.textContent = "hat gewonnen";
    }
  }
  ui.result.hidden = false;
}

function render() {
  ui.humanReserve.textContent = String(state.reserves.white);
  ui.aiReserve.textContent = String(state.reserves.black);
  ui.humanOnBoard.textContent = String(countPieces("white"));
  ui.aiOnBoard.textContent = String(countPieces("black"));
  ui.humanCaptured.textContent = String(state.captured.white);
  ui.aiCaptured.textContent = String(state.captured.black);

  dom.querySelectorAll(".position").forEach(element => {
    const index = Number(element.dataset.index);
    element.classList.remove("selected", "valid", "last-move");
    element.querySelectorAll(".piece").forEach(piece => piece.remove());

    const owner = state.board[index];
    if (owner) {
      const piece = dom.createElementNS(SVG_NS, "circle");
      piece.setAttribute("r", "0.23");
      piece.classList.add("piece", owner);
      element.appendChild(piece);
    }

    if (state.selected === index) element.classList.add("selected");
    if (state.lastMove && (state.lastMove.from === index || state.lastMove.to === index)) {
      element.classList.add("last-move");
    }

    let valid = false;
    const humanTurn = state.mode === "local" ||
      (state.mode === "online"
        ? state.currentPlayer === getLocalOnlinePlayer()
        : state.currentPlayer === "white");
    if (!state.gameOver && humanTurn && !state.aiThinking) {
      if (state.mustRemove) {
        valid = getRemovablePieces(otherPlayer(state.currentPlayer)).includes(index);
      } else if (state.phase === "placement") {
        valid = state.reserves[state.currentPlayer] > 0 && state.board[index] === null;
      } else if (state.selected !== null && state.board[index] === null) {
        valid = getLegalMoves(state.currentPlayer).some(move =>
          move.from === state.selected && move.to === index
        );
      }
    }
    if (valid) element.classList.add("valid");
  });

  renderExperience();
}

function handlePosition(index, fromRemote = false) {
  if (state.gameOver || state.aiThinking) return;
  if (state.mode === "ai" && state.currentPlayer === "black" && !fromRemote) return;
  if (state.mode === "online") {
    if (fromRemote) {
      if (onlineRole !== "host" || state.currentPlayer !== "black" ||
          !onlineConnection || !onlineConnection.open) return;
    } else if (onlineRole === "guest") {
      if (state.currentPlayer === "black" && onlineConnection &&
          onlineConnection.open) {
        onlineConnection.send({ type: "position", index });
      } else if (!onlineConnection || !onlineConnection.open) {
        setStatus("Warte auf die Verbindung zum Gastgeber.");
      }
      return;
    } else if (onlineRole !== "host" || state.currentPlayer !== "white") {
      return;
    }
  } else if (fromRemote) {
    return;
  }
  const player = state.currentPlayer;

  if (state.mustRemove) {
    removePiece(index, player);
    return;
  }

  if (state.phase === "placement") {
    if (state.board[index] === player) {
      setStatus(`${playerName(player)}: Setzphase – erst alle neun Steine setzen, danach ziehen.`);
      return;
    }
    placePiece(index, player);
    return;
  }

  if (state.selected === null) {
    if (state.board[index] === player &&
        getLegalMoves(player).some(move => move.from === index)) {
      state.selected = index;
      setStatus("Wähle ein benachbartes freies Feld");
      render();
      broadcastOnlineState();
    } else if (state.board[index] === player) {
      setStatus("Dieser Stein hat gerade keinen freien Zug");
    }
    return;
  }

  if (state.board[index] === player) {
    if (getLegalMoves(player).some(move => move.from === index)) {
      state.selected = index;
      render();
      broadcastOnlineState();
    } else {
      setStatus("Dieser Stein hat gerade keinen freien Zug");
    }
    return;
  }

  const move = getLegalMoves(player).find(candidate =>
    candidate.from === state.selected && candidate.to === index
  );
  if (move) makeMove(move, player);
}

function placePiece(index, player) {
  if (state.phase !== "placement" || state.reserves[player] < 1 || state.board[index] !== null) return;
  const previousMills = getMills(player);
  state.board[index] = player;
  state.reserves[player]--;
  state.lastMove = { from: null, to: index };

  if (getNewMill(player, index, previousMills)) {
    handleNewMill(player);
    broadcastOnlineState();
    return;
  }

  finishTurn(player);
  broadcastOnlineState();
}

function handleNewMill(player) {
  const victim = otherPlayer(player);
  if (getRemovablePieces(victim).length === 0) {
    state.mustRemove = false;
    finishTurn(player);
    return;
  }

  state.mustRemove = true;
  if (player === "white" || state.mode === "local" || state.mode === "online") {
    setStatus(`${playerName(player)} bildet eine Mühle! Entferne genau einen ${playerName(victim)}-Stein.`);
    render();
  } else {
    setStatus("Schwarz bildet eine Mühle! Die KI überlegt, welchen Stein sie nimmt …");
    render();
    scheduleAiRemoval();
  }
}

function makeMove(move, player) {
  if (state.phase !== "movement" || state.board[move.from] !== player || state.board[move.to] !== null) return;
  const previousMills = getMills(player);
  state.board[move.from] = null;
  state.board[move.to] = player;
  state.selected = null;
  state.lastMove = move;

  if (getNewMill(player, move.to, previousMills)) {
    handleNewMill(player);
    animatePieceMove(move, player);
    broadcastOnlineState();
    return;
  }

  finishTurn(player);
  animatePieceMove(move, player);
  broadcastOnlineState();
}

function clearPieceMoveAnimation() {
  if (state.moveAnimationFrame !== null) {
    window.cancelAnimationFrame(state.moveAnimationFrame);
  }
  if (state.moveAnimation) state.moveAnimation.remove();
  if (state.moveAnimationTarget) state.moveAnimationTarget.removeAttribute("visibility");
  state.moveAnimation = null;
  state.moveAnimationTarget = null;
  state.moveAnimationFrame = null;
}

function getBoardPoint(index) {
  const marker = ui.board.querySelector(
    `.position[data-index="${index}"] .dot`
  );
  const markerMatrix = marker.getScreenCTM();
  const boardMatrix = ui.board.getScreenCTM().inverse();
  return [
    boardMatrix.a * markerMatrix.e + boardMatrix.c * markerMatrix.f + boardMatrix.e,
    boardMatrix.b * markerMatrix.e + boardMatrix.d * markerMatrix.f + boardMatrix.f
  ];
}

function animatePieceMove(move, player) {
  clearPieceMoveAnimation();
  if (window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const [fromX, fromY] = getBoardPoint(move.from);
  const [toX, toY] = getBoardPoint(move.to);
  const movingGroup = dom.createElementNS(SVG_NS, "g");
  movingGroup.classList.add("piece-move-animation");
  movingGroup.setAttribute("aria-hidden", "true");
  movingGroup.setAttribute("transform", `translate(${fromX} ${fromY}) scale(1)`);
  const movingPiece = dom.createElementNS(SVG_NS, "circle");
  movingPiece.setAttribute("cx", "0");
  movingPiece.setAttribute("cy", "0");
  movingPiece.setAttribute("r", "0.23");
  movingPiece.classList.add("piece", player);
  movingGroup.appendChild(movingPiece);

  const targetPiece = ui.board.querySelector(
    `.position[data-index="${move.to}"] .piece`
  );
  if (targetPiece) {
    targetPiece.setAttribute("visibility", "hidden");
    state.moveAnimationTarget = targetPiece;
  }

  ui.board.appendChild(movingGroup);
  state.moveAnimation = movingGroup;
  const startedAt = window.performance.now();
  const duration = 280;
  const animateFrame = now => {
    if (state.moveAnimation !== movingGroup) return;
    const progress = Math.min(1, (now - startedAt) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const lift = Math.sin(progress * Math.PI) * 0.12;
    const x = fromX + (toX - fromX) * eased;
    const y = fromY + (toY - fromY) * eased;
    movingGroup.setAttribute("transform", `translate(${x} ${y}) scale(${1 + lift})`);
    if (progress < 1) {
      state.moveAnimationFrame = window.requestAnimationFrame(animateFrame);
    } else {
      clearPieceMoveAnimation();
    }
  };
  state.moveAnimationFrame = window.requestAnimationFrame(animateFrame);
}

function removePiece(index, player) {
  if (!state.mustRemove || state.gameOver || state.currentPlayer !== player) return;
  const victim = otherPlayer(player);
  if (!getRemovablePieces(victim).includes(index)) return;
  state.board[index] = null;
  state.captured[victim]++;
  state.mustRemove = false;

  if (state.phase === "movement" && countPieces(victim) < 3) {
    endGame(player, "too-few-pieces");
    broadcastOnlineState();
    return;
  }
  finishTurn(player);
  broadcastOnlineState();
}

function finishTurn(player) {
  state.selected = null;
  state.currentPlayer = player === "white" ? "black" : "white";
  if (state.reserves.white === 0 && state.reserves.black === 0) {
    state.phase = "movement";
  }
  if (player === "black" && state.mode === "ai") updateExperience(0.35);
  beginTurn();
}

function beginTurn() {
  if (state.gameOver) return;

  if (checkMovementEnd(state.currentPlayer)) return;

  if (state.currentPlayer === "black" && state.mode === "ai") {
    state.aiThinking = true;
    const hardcore = getAiLevel().level === 6;
    setStatus(hardcore ? "HARDCORE prüft mögliche Antworten …" : "Die KI überlegt …");
    render();
    state.aiTimer = window.setTimeout(makeAiTurn, hardcore ? 2200 : 500);
  } else {
    state.aiThinking = false;
    const name = playerName(state.currentPlayer);
    setStatus(state.phase === "placement"
      ? `${name} am Zug – Setzphase (${state.reserves[state.currentPlayer]} noch ungesetzt)`
      : `${name} am Zug – Bewegungsphase`);
    render();
  }
}

function checkMovementEnd(player) {
  if (state.phase !== "movement") return false;
  if (state.reserves.white === 0 && state.reserves.black === 0 &&
      countPieces("white") === 3 && countPieces("black") === 3) {
    endGame("draw");
    return true;
  }
  if (countPieces(player) < 3) {
    endGame(otherPlayer(player), "too-few-pieces");
    return true;
  }
  if (getLegalMoves(player).length === 0) {
    endGame(otherPlayer(player), "blocked");
    return true;
  }
  return false;
}

function getNearMills(player, board) {
  return mills.filter(line => {
    const own = line.filter(index => board[index] === player).length;
    const empty = line.filter(index => board[index] === null).length;
    return own === 2 && empty === 1;
  }).length;
}

function scoreAiMove(move) {
  const beforeMills = getMills("black");
  const beforeBlackNear = getNearMills("black", state.board);
  const beforeWhiteNear = getNearMills("white", state.board);
  const next = [...state.board];
  if (move.from !== null) next[move.from] = null;
  next[move.to] = "black";

  const created = getMills("black", next).filter(line =>
    !beforeMills.some(previous => previous.join("-") === line.join("-"))
  ).length;
  const blackMobility = getLegalMoves("black", next).length;
  const whiteMobility = getLegalMoves("white", next).length;

  return created * 12
    + (getNearMills("black", next) - beforeBlackNear) * 4
    + (beforeWhiteNear - getNearMills("white", next)) * 5
    + blackMobility * 0.08
    - whiteMobility * 0.08
    + Math.random() * 0.5;
}

function moveCreatesMill(player, move, board = state.board) {
  const millsBefore = getMills(player, board);
  const next = [...board];
  if (move.from !== null) next[move.from] = null;
  next[move.to] = player;
  return getNewMill(player, move.to, millsBefore, next);
}

function evaluatePosition(board, phase = state.phase, reserves = state.reserves) {
  const blackMills = getMills("black", board).length;
  const whiteMills = getMills("white", board).length;
  const blackNearMills = getNearMills("black", board);
  const whiteNearMills = getNearMills("white", board);
  const blackMobility = getLegalMoves("black", board, phase, reserves).length;
  const whiteMobility = getLegalMoves("white", board, phase, reserves).length;
  const blackProtected = new Set(getMills("black", board).flat()).size;
  const whiteProtected = new Set(getMills("white", board).flat()).size;
  const pieceWeight = phase === "movement" ? 9 : 4;
  return (countPieces("black", board) - countPieces("white", board)) * pieceWeight
    + (blackMills - whiteMills) * 16
    + (blackNearMills - whiteNearMills) * 5
    + (blackMobility - whiteMobility) * 0.3
    + (blackProtected - whiteProtected) * 0.4;
}

function getSearchActions(node, moves = getLegalMoves(
  node.currentPlayer, node.board, node.phase, node.reserves
)) {
  const actions = [];
  for (const move of moves) {
    const board = [...node.board];
    const reserves = { ...node.reserves };
    const millsBefore = getMills(node.currentPlayer, board);
    if (move.from !== null) board[move.from] = null;
    board[move.to] = node.currentPlayer;
    if (node.phase === "placement") reserves[node.currentPlayer]--;

    const phase = reserves.white === 0 && reserves.black === 0
      ? "movement"
      : node.phase;
    const nextPlayer = otherPlayer(node.currentPlayer);
    const nextNode = { board, reserves, phase, currentPlayer: nextPlayer };
    const createsMill = getNewMill(node.currentPlayer, move.to, millsBefore, board);
    const removable = createsMill
      ? getRemovablePieces(nextPlayer, board)
      : [];

    if (removable.length === 0) {
      actions.push({ move, captureTarget: null, node: nextNode });
      continue;
    }
    for (const captureTarget of removable) {
      const afterCapture = [...board];
      afterCapture[captureTarget] = null;
      actions.push({
        move,
        captureTarget,
        node: { ...nextNode, board: afterCapture }
      });
    }
  }
  return actions;
}

function getSearchKey(node) {
  return `${node.board.map(piece => piece || ".").join("")}|${node.reserves.white},${node.reserves.black}|${node.phase}|${node.currentPlayer}`;
}

function searchHardcore(node, depth, alpha, beta, context) {
  if (context.nodes >= context.nodeLimit ||
      (context.nodes % 128 === 0 && Date.now() >= context.deadline)) {
    context.aborted = true;
    return evaluatePosition(node.board, node.phase, node.reserves);
  }
  context.nodes++;

  const blackPieces = countPieces("black", node.board);
  const whitePieces = countPieces("white", node.board);
  if (node.phase === "movement") {
    if (blackPieces < 3) return -10000;
    if (whitePieces < 3) return 10000;
    if (blackPieces === 3 && whitePieces === 3) return 0;
  }

  const legalMoves = getLegalMoves(
    node.currentPlayer, node.board, node.phase, node.reserves
  );
  if (legalMoves.length === 0) return node.currentPlayer === "black" ? -10000 : 10000;
  if (depth === 0) return evaluatePosition(node.board, node.phase, node.reserves);

  const key = `${getSearchKey(node)}|${depth}`;
  if (context.table.has(key)) return context.table.get(key);

  const actions = getSearchActions(node, legalMoves);
  const maximizing = node.currentPlayer === "black";
  actions.sort((a, b) => {
    const scoreA = evaluatePosition(a.node.board, a.node.phase, a.node.reserves);
    const scoreB = evaluatePosition(b.node.board, b.node.phase, b.node.reserves);
    return maximizing ? scoreB - scoreA : scoreA - scoreB;
  });

  let bestScore = maximizing ? -Infinity : Infinity;
  let cutoff = false;
  for (const action of actions) {
    const score = searchHardcore(action.node, depth - 1, alpha, beta, context);
    if (context.aborted) return bestScore === -Infinity || bestScore === Infinity
      ? evaluatePosition(node.board, node.phase, node.reserves)
      : bestScore;
    if (maximizing) {
      bestScore = Math.max(bestScore, score);
      alpha = Math.max(alpha, bestScore);
    } else {
      bestScore = Math.min(bestScore, score);
      beta = Math.min(beta, bestScore);
    }
    if (beta <= alpha) {
      cutoff = true;
      break;
    }
  }
  if (!cutoff) context.table.set(key, bestScore);
  return bestScore;
}

function chooseHardcoreMove(moves) {
  const root = {
    board: [...state.board],
    reserves: { ...state.reserves },
    phase: state.phase,
    currentPlayer: "black"
  };
  const rootActions = getSearchActions(root, moves);
  let bestAction = rootActions[0];
  const maxDepth = state.phase === "placement" ? 4 : 6;
  const deadline = Date.now() + 1600;

  for (let depth = 1; depth <= maxDepth; depth++) {
    const context = {
      nodes: 0,
      nodeLimit: 100000,
      deadline,
      table: new Map(),
      aborted: false
    };
    let iterationBest = null;
    let iterationScore = -Infinity;
    let alpha = -Infinity;
    for (const action of rootActions) {
      const score = searchHardcore(action.node, depth - 1, alpha, Infinity, context);
      if (context.aborted) break;
      if (score > iterationScore) {
        iterationScore = score;
        iterationBest = action;
      }
      alpha = Math.max(alpha, iterationScore);
    }
    if (context.aborted || !iterationBest) break;
    bestAction = iterationBest;
  }

  state.aiPlannedRemoval = bestAction.captureTarget;
  return bestAction.move;
}

function chooseAiMove(moves) {
  const ai = getAiLevel();
  if (ai.level === 6) {
    return chooseHardcoreMove(moves);
  }
  state.aiPlannedRemoval = null;
  const millMoves = moves.filter(move => moveCreatesMill("black", move));
  if (millMoves.length > 0) {
    return millMoves.reduce((best, move) =>
      scoreAiMove(move) > scoreAiMove(best) ? move : best
    );
  }
  if (Math.random() > ai.skill) {
    return moves[Math.floor(Math.random() * moves.length)];
  }
  return moves.reduce((best, move) =>
    scoreAiMove(move) > scoreAiMove(best) ? move : best
  );
}

function chooseAiRemoval() {
  const removable = getRemovablePieces("white");
  if (removable.length === 0) return null;
  const ai = getAiLevel();
  const planned = ai.level === 6 ? state.aiPlannedRemoval : null;
  state.aiPlannedRemoval = null;
  if (removable.includes(planned)) return planned;

  const threatsBefore = getNearMills("white", state.board);
  const mobilityBefore = getLegalMoves("white").length;
  if (ai.level === 6) {
    return removable.reduce((best, index) => {
      const next = [...state.board];
      next[index] = null;
      const score = evaluatePosition(next)
        + (threatsBefore - getNearMills("white", next)) * 5
        + (mobilityBefore - getLegalMoves("white", next).length) * 0.3;
      const bestBoard = [...state.board];
      bestBoard[best] = null;
      const bestScore = evaluatePosition(bestBoard)
        + (threatsBefore - getNearMills("white", bestBoard)) * 5
        + (mobilityBefore - getLegalMoves("white", bestBoard).length) * 0.3;
      return score > bestScore ? index : best;
    }, removable[0]);
  }
  return removable.reduce((best, index) => {
    const next = [...state.board];
    next[index] = null;
    const score = (threatsBefore - getNearMills("white", next)) * 5
      + (mobilityBefore - getLegalMoves("white", next).length) * 0.3;
    const bestBoard = [...state.board];
    bestBoard[best] = null;
    const bestScore = (threatsBefore - getNearMills("white", bestBoard)) * 5
      + (mobilityBefore - getLegalMoves("white", bestBoard).length) * 0.3;
    return score > bestScore ? index : best;
  }, removable[0]);
}

function scheduleAiRemoval() {
  const delay = getAiLevel().level === 6 ? 1100 : 700;
  state.aiTimer = window.setTimeout(() => {
    if (state.gameOver || !state.mustRemove) return;
    const target = chooseAiRemoval();
    if (target === null) {
      state.mustRemove = false;
      finishTurn("black");
      return;
    }
    removePiece(target, "black");
  }, delay);
}

function makeAiTurn() {
  state.aiThinking = false;
  if (state.gameOver || state.mode !== "ai" || state.currentPlayer !== "black") return;
  if (checkMovementEnd("black")) return;

  const moves = getLegalMoves("black");
  if (moves.length === 0) {
    endGame("white", "blocked");
    return;
  }

  const move = chooseAiMove(moves);
  if (state.phase === "placement") placePiece(move.to, "black");
  else makeMove(move, "black");
}

function endGame(winner, reason = null) {
  if (state.gameOver) return;
  window.clearTimeout(state.aiTimer);
  window.clearTimeout(state.restartTimer);
  state.gameOver = true;
  state.winner = winner;
  state.gameOverReason = reason;
  state.aiThinking = false;
  state.mustRemove = false;
  state.selected = null;
  if (winner === "draw") {
    ui.winner.textContent = "Unentschieden";
    ui.resultDetail.textContent = "Ein neues Spiel beginnt gleich.";
    setStatus("Unentschieden – neues Spiel startet gleich");
    ui.result.hidden = false;
    render();
    state.restartTimer = window.setTimeout(newGame, 3500);
    return;
  }

  const name = winner === "white" ? "Weiß" : "Schwarz";
  const loser = playerName(otherPlayer(winner));
  ui.winner.textContent = name;
  if (reason === "blocked") {
    ui.resultDetail.textContent = `hat gewonnen – ${loser} hatte keinen legalen Zug.`;
  } else if (reason === "too-few-pieces") {
    ui.resultDetail.textContent = `hat gewonnen – ${loser} hatte weniger als drei Steine.`;
  } else {
    ui.resultDetail.textContent = "hat gewonnen";
  }
  ui.result.hidden = false;
  setStatus(reason === "blocked"
    ? `Gewinner: ${name} – ${loser} konnte keinen Stein mehr ziehen.`
    : `Gewinner: ${name}`);
  if (state.mode === "ai") {
    if (winner === "white") {
      if (getAiLevel().level < 6) updateExperience(-0.5);
    } else {
      updateExperience(4);
    }
  }
  render();
}

function newGame() {
  window.clearTimeout(state.aiTimer);
  window.clearTimeout(state.restartTimer);
  clearPieceMoveAnimation();
  state.board = Array(24).fill(null);
  state.currentPlayer = "white";
  state.phase = "placement";
  state.reserves = { white: 9, black: 9 };
  state.captured = { white: 0, black: 0 };
  state.selected = null;
  state.aiPlannedRemoval = null;
  state.mustRemove = false;
  state.gameOver = false;
  state.winner = null;
  state.gameOverReason = null;
  state.aiThinking = false;
  state.lastMove = null;
  ui.result.hidden = true;
  syncModeUi();
  if (state.mode === "local") {
    setStatus(`Weiß am Zug – Setzphase (${state.reserves.white} noch ungesetzt)`);
  } else if (state.mode === "online") {
    setStatus(onlineRole === "guest"
      ? "Verbinde mit dem Gastgeber …"
      : "Warte auf einen weiteren Spieler …");
  } else {
    setStatus(`Setzphase: Setze einen Stein (${state.reserves.white} noch ungesetzt)`);
  }
  render();
  broadcastOnlineState();
}

function requestNewGame() {
  if (state.mode === "online" && onlineRole === "guest") {
    setStatus("Nur der Gastgeber kann ein neues Spiel starten.");
    return;
  }
  newGame();
}

function clearJoinParameter() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("join")) return;
  url.searchParams.delete("join");
  window.history.replaceState(null, "", url);
}

ui.mode.addEventListener("change", () => {
  closeOnlineSession();
  clearJoinParameter();
  state.mode = ui.mode.value;
  if (state.mode === "lobby") {
    state.mode = "online";
  }
  onlineRole = state.mode === "online" ? "host" : null;
  newGame();
  if (ui.mode.value === "lobby") {
    startLobby();
  } else if (state.mode === "online") {
    onlineMatchMode = "invite";
    syncModeUi();
  }
});
ui.aiLevelSelect.addEventListener("change", () => {
  const experienceByLevel = [0, 12, 30, 55, 85, 115];
  const level = Number(ui.aiLevelSelect.value);
  state.aiExperience = experienceByLevel[level - 1];
  localStorage.setItem("muhle-ai-experience", String(state.aiExperience));
  renderExperience();
});
ui.onlineName.addEventListener("input", () => {
  if (state.mode !== "online") return;
  const localPlayer = getLocalOnlinePlayer();
  const name = sanitizeOnlineName(ui.onlineName.value);
  state.onlineNames[localPlayer] = name || (localPlayer === "white" ? "Gastgeber" : "Mitspieler");
  localStorage.setItem(`muhle-online-name-${localPlayer}`, state.onlineNames[localPlayer]);
  syncModeUi();
  render();
  if (onlineConnection && onlineConnection.open) {
    if (onlineRole === "host") {
      broadcastOnlineState();
    } else {
      onlineConnection.send({
        type: "player-name",
        name: state.onlineNames.black
      });
    }
  }
});
ui.createInvite.addEventListener("click", startOnlineHost);
ui.copyInvite.addEventListener("click", () => {
  if (!ui.inviteLink.value) return;
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(ui.inviteLink.value)
      .then(() => setOnlineStatus("Einladungslink wurde kopiert."))
      .catch(() => {
        ui.inviteLink.select();
        setOnlineStatus("Link ist markiert. Kopiere ihn mit Strg+C.");
      });
  } else {
    ui.inviteLink.select();
    setOnlineStatus("Link ist markiert. Kopiere ihn mit Strg+C.");
  }
});
dom.getElementById("new-game").addEventListener("click", requestNewGame);
dom.getElementById("play-again").addEventListener("click", requestNewGame);

syncModeUi();
createBoard();
const inviteHostId = new URLSearchParams(window.location.search).get("join");
if (inviteHostId) {
  state.mode = "online";
  ui.mode.value = "online";
  onlineMatchMode = "invite";
  onlineRole = "guest";
  newGame();
  if (/^[A-Za-z0-9_-]{1,128}$/.test(inviteHostId)) {
    startOnlineGuest(inviteHostId);
  } else {
    setOnlineStatus("Dieser Einladungslink ist ungültig.");
  }
} else {
  newGame();
}
