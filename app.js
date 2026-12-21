"use strict";

const setupView = document.querySelector("#setupView");
const gameShell = document.querySelector("#gameShell");
const miniGame = document.querySelector("#miniGame");
const startButton = document.querySelector("#createRoomButton");
const joinButton = document.querySelector("#joinRoomButton");
const quitButton = document.querySelector("#quitButton");
const voiceButton = document.querySelector("#voiceButton");
const soundButton = document.querySelector("#soundButton");
const nicknameInput = document.querySelector("#nicknameInput");
const roomCodeInput = document.querySelector("#roomCodeInput");
const connectionStatus = document.querySelector("#connectionStatus");
const remoteAudio = document.querySelector("#remoteAudio");
const scoreNameA = document.querySelector("#scoreNameA");
const scoreNameB = document.querySelector("#scoreNameB");
const scoreA = document.querySelector("#scoreA");
const scoreB = document.querySelector("#scoreB");
const roundNumber = document.querySelector("#roundNumber");
const toastElement = document.querySelector("#toast");

const DICE_PIPS = {
  1: [5],
  2: [1, 9],
  3: [1, 5, 9],
  4: [1, 3, 7, 9],
  5: [1, 3, 5, 7, 9],
  6: [1, 3, 4, 6, 7, 9],
};

const RPS_META = {
  rock: { label: "石头", symbol: "✊", hint: "1" },
  scissors: { label: "剪刀", symbol: "✌", hint: "2" },
  paper: { label: "布", symbol: "✋", hint: "3" },
};

const COIN_META = {
  heads: { label: "正面", glyph: "正" },
  tails: { label: "反面", glyph: "反" },
};

const MEMORY_LIGHTS = [
  { label: "星", glyph: "★", tone: "amber" },
  { label: "钻", glyph: "◆", tone: "blue" },
  { label: "角", glyph: "▲", tone: "coral" },
  { label: "圆", glyph: "●", tone: "green" },
];

const DEFAULT_ICE_SERVERS = [
  {
    urls: [
      "stun:stun.cloudflare.com:3478",
      "stun:stun.qq.com:3478",
      "stun:stun.chat.bilibili.com:3478",
      "stun:stun.l.google.com:19302",
      "stun:stun1.l.google.com:19302",
    ],
  },
];

function readStoredFlag(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeStoredFlag(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode may block storage; the setting still works for this session.
  }
}

const state = {
  socket: null,
  online: false,
  everConnected: false,
  shouldReconnect: true,
  reconnectTimer: null,
  reconnectAttempts: 0,
  room: null,
  you: null,
  mode: null,
  game: null,
  question: null,
  questionPick: null,
  ready: null,
  readyDemoTimer: null,
  pendingChoice: null,
  quizPicks: { a: null, b: null },
  oddPicks: { a: null, b: null },
  blackjack: null,
  editingName: false,
  clockOffset: 0,
  animationFrame: null,
  diceRoller: null,
  actionHandler: null,
  inputHandler: null,
  lastInputAt: 0,
  toastTimer: null,
  celebrationTimer: null,
  voicePresence: { a: false, b: false },
  voice: {
    localStream: null,
    peer: null,
    pendingCandidates: [],
    connected: false,
    muted: false,
    offering: false,
    iceServers: null,
    retryTimer: null,
    connectTimer: null,
    retryCount: 0,
    everConnected: false,
  },
  sound: {
    enabled: readStoredFlag("between-us-sound", "on") !== "off",
    context: null,
  },
};

function getAudioContext() {
  if (state.sound.context) {
    return state.sound.context;
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    return null;
  }
  try {
    state.sound.context = new AudioContextClass();
  } catch {
    return null;
  }
  return state.sound.context;
}

function unlockAudio() {
  if (!state.sound.enabled) {
    return;
  }
  const context = getAudioContext();
  if (context?.state === "suspended") {
    context.resume().catch(() => {});
  }
}

function tone(
  frequency,
  {
    start = 0,
    duration = 0.12,
    type = "sine",
    gain = 0.055,
    slideTo = null,
  } = {},
) {
  if (!state.sound.enabled) {
    return;
  }
  const context = getAudioContext();
  if (!context || context.state !== "running") {
    return;
  }
  const begin = context.currentTime + start;
  const oscillator = context.createOscillator();
  const amplifier = context.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, begin);
  if (slideTo) {
    oscillator.frequency.exponentialRampToValueAtTime(slideTo, begin + duration);
  }
  amplifier.gain.setValueAtTime(0.0001, begin);
  amplifier.gain.exponentialRampToValueAtTime(gain, begin + 0.012);
  amplifier.gain.exponentialRampToValueAtTime(0.0001, begin + duration);
  oscillator.connect(amplifier);
  amplifier.connect(context.destination);
  oscillator.start(begin);
  oscillator.stop(begin + duration + 0.03);
}

function playChord(frequencies, options = {}) {
  frequencies.forEach((frequency, index) => {
    tone(frequency, { ...options, start: (options.gap || 0.11) * index });
  });
}

const sounds = {
  roundStart() {
    tone(392, { duration: 0.14, gain: 0.05 });
    tone(523.25, { start: 0.13, duration: 0.2, gain: 0.05 });
  },
  countdown() {
    tone(560, { duration: 0.07, type: "triangle", gain: 0.03 });
  },
  go() {
    tone(660, { duration: 0.12, type: "triangle", gain: 0.065 });
    tone(990, { start: 0.1, duration: 0.22, type: "triangle", gain: 0.065 });
  },
  tap(count) {
    tone(400 + (count % 12) * 26, {
      duration: 0.045,
      type: "square",
      gain: 0.016,
    });
  },
  correct() {
    tone(784, { duration: 0.1, gain: 0.055 });
    tone(1046.5, { start: 0.09, duration: 0.18, gain: 0.055 });
  },
  wrong() {
    tone(190, { duration: 0.22, type: "sawtooth", gain: 0.03, slideTo: 110 });
  },
  lock() {
    tone(560, { duration: 0.09, type: "triangle", gain: 0.05 });
  },
  win() {
    playChord([523.25, 659.25, 783.99, 1046.5], {
      duration: 0.24,
      gain: 0.05,
    });
  },
  lose() {
    playChord([440, 392, 329.63], {
      duration: 0.26,
      type: "triangle",
      gain: 0.045,
      gap: 0.14,
    });
  },
  question() {
    tone(587.33, { duration: 0.18, gain: 0.042 });
    tone(880, { start: 0.15, duration: 0.26, gain: 0.042 });
  },
  memoryTone(index) {
    const frequencies = [392, 523.25, 659.25, 783.99];
    tone(frequencies[index] || 523.25, {
      duration: 0.2,
      type: "triangle",
      gain: 0.06,
    });
  },
  moleUp(hole = 4) {
    const base = 330 + (hole % 9) * 18;
    tone(base, {
      duration: 0.085,
      type: "triangle",
      gain: 0.05,
      slideTo: base + 210,
    });
    tone(base + 420, {
      start: 0.04,
      duration: 0.06,
      type: "sine",
      gain: 0.025,
    });
  },
  moleHit() {
    tone(185, {
      duration: 0.11,
      type: "sine",
      gain: 0.11,
      slideTo: 72,
    });
    tone(900, {
      start: 0.02,
      duration: 0.09,
      type: "triangle",
      gain: 0.055,
      slideTo: 1320,
    });
    tone(1500, {
      start: 0.055,
      duration: 0.08,
      type: "sine",
      gain: 0.025,
    });
  },
  moleMiss() {
    tone(150, {
      duration: 0.09,
      type: "sawtooth",
      gain: 0.035,
      slideTo: 80,
    });
  },
  click() {
    tone(620, {
      duration: 0.045,
      type: "triangle",
      gain: 0.045,
      slideTo: 520,
    });
  },
  silentLock() {
    tone(520, { duration: 0.08, type: "triangle", gain: 0.06 });
    tone(780, { start: 0.06, duration: 0.12, gain: 0.04 });
  },
  diceRoll() {
    [260, 320, 290].forEach((frequency, index) => {
      tone(frequency, {
        start: index * 0.07,
        duration: 0.06,
        type: "triangle",
        gain: 0.035,
      });
    });
  },
  toggle() {
    tone(740, { duration: 0.09, gain: 0.04 });
  },
};

function vibrate(pattern) {
  try {
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      return;
    }
    navigator.vibrate?.(pattern);
  } catch {
    // Vibration is a progressive enhancement; unsupported browsers ignore it.
  }
}

function updateSoundUI() {
  if (!soundButton) {
    return;
  }
  soundButton.classList.toggle("is-off", !state.sound.enabled);
  soundButton.setAttribute("aria-pressed", String(state.sound.enabled));
  soundButton.setAttribute(
    "aria-label",
    state.sound.enabled ? "关闭音效" : "开启音效",
  );
  soundButton.title = state.sound.enabled ? "音效开" : "音效关";
}

function toggleSound() {
  state.sound.enabled = !state.sound.enabled;
  writeStoredFlag("between-us-sound", state.sound.enabled ? "on" : "off");
  updateSoundUI();
  if (state.sound.enabled) {
    unlockAudio();
    sounds.toggle();
    showToast("音效已开启");
  } else {
    showToast("音效已关闭");
  }
}

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function cleanName(value) {
  return (
    String(value || "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 8) || "神秘玩家"
  );
}

function showToast(message, duration = 2200) {
  window.clearTimeout(state.toastTimer);
  toastElement.textContent = message;
  toastElement.classList.add("is-visible");
  state.toastTimer = window.setTimeout(() => {
    toastElement.classList.remove("is-visible");
  }, duration);
}

function serverNow() {
  return Date.now() + state.clockOffset;
}

function syncClock(message) {
  if (Number.isFinite(message.serverTime)) {
    state.clockOffset = message.serverTime - Date.now();
  }
}

function websocketUrl() {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}`;
}

function setConnectionStatus(label, mode = "") {
  connectionStatus.textContent = label;
  connectionStatus.dataset.state = mode;
}

function setEntryButtonsEnabled(enabled) {
  startButton.disabled = !enabled;
  joinButton.disabled = !enabled;
}

function loadSession() {
  try {
    return JSON.parse(
      window.sessionStorage.getItem("between-us-room-session") || "null",
    );
  } catch {
    return null;
  }
}

function saveSession() {
  if (!state.room || !state.you) {
    return;
  }
  const token = state.room.sessionToken;
  if (!token) {
    return;
  }
  window.sessionStorage.setItem(
    "between-us-room-session",
    JSON.stringify({ code: state.room.code, token }),
  );
}

function clearSession() {
  window.sessionStorage.removeItem("between-us-room-session");
}

function connect() {
  if (
    state.socket &&
    (state.socket.readyState === WebSocket.OPEN ||
      state.socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  if (!window.location.host) {
    setConnectionStatus("请先启动服务");
    setEntryButtonsEnabled(false);
    return;
  }

  setConnectionStatus("正在连接", "connecting");
  const socket = new WebSocket(websocketUrl());
  state.socket = socket;

  socket.addEventListener("open", () => {
    state.online = true;
    state.reconnectAttempts = 0;
    if (state.everConnected && state.room) {
      showToast("已重新连接，进度已同步");
    }
    state.everConnected = true;
    setConnectionStatus("联机在线", "online");
    setEntryButtonsEnabled(true);

    const session = loadSession();
    const invitedCode = roomCodeInput.value.trim();
    if (
      session?.code &&
      session?.token &&
      (!invitedCode || invitedCode === session.code)
    ) {
      socket.send(
        JSON.stringify({
          type: "reconnect",
          code: session.code,
          token: session.token,
        }),
      );
    }
    if (state.voice.localStream) {
      resetVoicePeer();
      socket.send(JSON.stringify({ type: "voice_ready" }));
    }
  });

  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerMessage(message);
  });

  socket.addEventListener("close", () => {
    if (state.socket !== socket) {
      return;
    }
    state.online = false;
    setConnectionStatus("正在重连", "connecting");
    setEntryButtonsEnabled(false);
    if (!state.shouldReconnect) {
      return;
    }
    if (state.room) {
      showToast("连接中断，正在尝试重连…", 2600);
    }
    window.clearTimeout(state.reconnectTimer);
    const delay = Math.min(1000 + state.reconnectAttempts * 700, 5000);
    state.reconnectAttempts += 1;
    state.reconnectTimer = window.setTimeout(connect, delay);
  });

  socket.addEventListener("error", () => {
    setConnectionStatus("连接失败", "offline");
  });
}

function send(message) {
  if (state.socket?.readyState !== WebSocket.OPEN) {
    showToast("与服务器的连接中断，正在重连");
    connect();
    return false;
  }
  state.socket.send(JSON.stringify(message));
  return true;
}

function handleServerMessage(message) {
  syncClock(message);

  if (message.type === "room_state") {
    state.room = message;
    state.you = message.you;
    setupView.hidden = true;
    gameShell.hidden = false;
    saveSession();
    updateRoomHeader();
    updateVoiceUI();

    if (message.status === "waiting") {
      state.game = null;
      state.question = null;
      state.questionPick = null;
      state.ready = null;
      stopReadyDemo();
      stopAnimation();
      renderLobby();
    } else if (message.status === "ready") {
      state.editingName = false;
    } else if (message.status === "playing") {
      state.editingName = false;
    } else if (message.status === "question" && state.question) {
      updateRoomHeader();
    } else if (
      message.status === "answer_submitted" &&
      state.question?.answer
    ) {
      updateRoomHeader();
    }
    return;
  }

  if (message.type === "ready_state") {
    state.ready = {
      round: message.round,
      ready: {
        a: Boolean(message.ready?.a),
        b: Boolean(message.ready?.b),
      },
      mode: message.mode || null,
    };
    if (message.mode) {
      state.mode = message.mode;
    }
    if (state.room) {
      state.room.round = message.round;
      state.room.status = "ready";
    }
    state.game = null;
    state.question = null;
    state.questionPick = null;
    state.blackjack = null;
    stopAnimation();
    stopDiceRoller();
    updateRoomHeader();
    renderReadyScreen();
    if (state.ready.ready.a && state.ready.ready.b) {
      sounds.go();
      vibrate(20);
    }
    return;
  }

  if (message.type === "round_settling") {
    sounds.countdown();
    showToast("本局结果即将揭晓…", 1400);
    return;
  }

  if (message.type === "round_start" || message.type === "sync_state") {
    beginRound(message);
    return;
  }

  if (message.type === "reaction_signal") {
    if (state.game?.type === "reaction") {
      state.game.live = true;
      sounds.go();
      vibrate(30);
      const field = miniGame.querySelector("#reactionField");
      const core = miniGame.querySelector("#signalCore");
      const status = miniGame.querySelector("#fieldStatus");
      field?.classList.add("is-live");
      if (core) core.textContent = "现在";
      if (status) {
        status.innerHTML =
          "信号亮了<span>按下你的按键，比对方更快</span>";
      }
    }
    return;
  }

  if (message.type === "tap_live") {
    if (state.game?.type === "tap") {
      state.game.live = true;
      sounds.go();
      vibrate(30);
      const countdown = miniGame.querySelector("#tapCountdown");
      const status = miniGame.querySelector("#tapStatus");
      if (countdown) {
        countdown.textContent = "开始";
        countdown.classList.add("is-go");
      }
      if (status) {
        status.innerHTML = "六秒，开始敲击<span>每一拍都由服务器同步计数</span>";
      }
    }
    return;
  }

  if (message.type === "tap_update") {
    if (state.game?.type === "tap") {
      const before = state.game.counts?.[state.you] ?? 0;
      state.game.counts = message.counts;
      const after = state.game.counts?.[state.you] ?? 0;
      if (after > before) {
        sounds.tap(after);
        vibrate(6);
      }
      updateTapCounts();
    }
    return;
  }

  if (message.type === "silent_picked") {
    if (state.game?.type === "silent") {
      state.game.picked = message.picked;
      renderSilent({ mode: state.mode, game: state.game });
      if (message.player !== state.you) sounds.countdown();
    }
    return;
  }

  if (message.type === "silent_result") {
    if (state.game?.type === "silent") {
      state.game.picked = { a: true, b: true };
      state.game.result = message;
      renderSilent({ mode: state.mode, game: state.game });
      const format = (ms) => `${(ms / 1000).toFixed(1).replace(/\.0$/, "")} 秒`;
      showToast(
        `你 ${format(message.picks[state.you])} · 对方 ${format(
          message.picks[opponentOf(state.you)],
        )}`,
        2400,
      );
    }
    return;
  }

  if (message.type === "precision_locked") {
    updatePrecisionLock(message);
    return;
  }

  if (message.type === "dice_rolling") {
    if (state.game?.type === "dice") {
      state.game.rolling = {
        ...(state.game.rolling || { a: false, b: false }),
        [message.player]: true,
      };
      state.game.freshRoll = null;
      if (message.player === state.you || message.auto) {
        sounds.diceRoll();
        vibrate(8);
      }
      renderDice({ mode: state.mode, game: state.game });
    }
    return;
  }

  if (message.type === "dice_rolled") {
    if (state.game?.type === "dice") {
      state.game.rolls = message.rolls;
      state.game.rolling = {
        ...(state.game.rolling || { a: false, b: false }),
        [message.player]: false,
      };
      state.game.freshRoll = message.player;
      state.game.autoRolled = Boolean(message.auto);
      renderDice({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.lock();
        vibrate(14);
      } else {
        sounds.countdown();
      }
    }
    return;
  }

  if (message.type === "dice_tie") {
    if (state.game?.type === "dice") {
      state.game.rolls = message.rolls;
      state.game.resolving = true;
      state.game.tieRounds = message.tieRounds;
      renderDice({ mode: state.mode, game: state.game });
      sounds.wrong();
      vibrate(20);
    }
    return;
  }

  if (message.type === "dice_reset") {
    if (state.game?.type === "dice") {
      state.game.rolls = { a: null, b: null };
      state.game.rolling = { a: false, b: false };
      state.game.resolving = false;
      state.game.tieRounds = message.tieRounds;
      state.game.freshRoll = null;
      state.game.autoRolled = false;
      renderDice({ mode: state.mode, game: state.game });
      sounds.countdown();
      showToast(`平局，重新摇第 ${message.tieRounds} 次`);
    }
    return;
  }

  if (message.type === "rps_locked") {
    if (state.game?.type === "rps") {
      state.game.locked = message.locked;
      renderRps({ mode: state.mode, game: state.game });
    }
    return;
  }

  if (message.type === "rps_result") {
    if (state.game?.type === "rps") {
      state.game.resolving = true;
      state.game.picks = message.choices;
      state.game.locked = { a: true, b: true };
      state.game.winner = message.winner;
      state.game.tie = message.tie;
      state.game.tieRounds = message.tieRounds;
      renderRps({ mode: state.mode, game: state.game });
      if (message.winner === state.you) {
        sounds.correct();
        vibrate(24);
      } else if (message.tie) {
        sounds.countdown();
      } else {
        sounds.wrong();
        vibrate(16);
      }
    }
    return;
  }

  if (message.type === "rps_reset") {
    if (state.game?.type === "rps") {
      state.game.picks = { a: null, b: null };
      state.game.locked = { a: false, b: false };
      state.game.resolving = false;
      state.game.winner = null;
      state.game.tie = false;
      state.game.tieRounds = message.tieRounds;
      state.pendingChoice = null;
      renderRps({ mode: state.mode, game: state.game });
      sounds.countdown();
      showToast("平局，再猜一次");
    }
    return;
  }

  if (message.type === "coin_locked") {
    if (state.game?.type === "coin") {
      state.game.locked = message.locked;
      renderCoin({ mode: state.mode, game: state.game });
    }
    return;
  }

  if (message.type === "coin_result") {
    if (state.game?.type === "coin") {
      state.game.resolving = true;
      state.game.picks = message.picks;
      state.game.locked = { a: true, b: true };
      state.game.face = message.face;
      state.game.winner = message.winner;
      state.game.tie = message.tie;
      state.game.tieRounds = message.tieRounds;
      renderCoin({ mode: state.mode, game: state.game });
      if (message.winner === state.you) {
        sounds.correct();
        vibrate(24);
      } else if (message.tie) {
        sounds.countdown();
      } else {
        sounds.wrong();
        vibrate(16);
      }
    }
    return;
  }

  if (message.type === "coin_reset") {
    if (state.game?.type === "coin") {
      state.game.picks = { a: null, b: null };
      state.game.locked = { a: false, b: false };
      state.game.face = null;
      state.game.resolving = false;
      state.game.winner = null;
      state.game.tie = false;
      state.game.tieRounds = message.tieRounds;
      state.pendingChoice = null;
      renderCoin({ mode: state.mode, game: state.game });
      sounds.countdown();
      showToast("你们想到一块去了，重新抛一次");
    }
    return;
  }

  if (message.type === "quiz_question") {
    if (state.game?.type === "quiz") {
      state.game.index = message.index;
      state.game.maxQuestions = message.maxQuestions;
      state.game.prompt = message.prompt;
      state.game.options = message.options;
      state.game.locked = { a: false, b: false };
      state.game.resolved = false;
      state.game.resolving = false;
      state.game.correctIndex = null;
      state.game.winner = null;
      state.quizPicks = { a: null, b: null };
      state.pendingChoice = null;
      renderQuiz({ mode: state.mode, game: state.game });
      sounds.countdown();
      vibrate(8);
    }
    return;
  }

  if (message.type === "quiz_locked") {
    if (state.game?.type === "quiz") {
      state.game.locked = message.locked;
      if (message.player) {
        state.quizPicks[message.player] = message.choice;
      }
      renderQuiz({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.wrong();
        vibrate(18);
      } else {
        sounds.countdown();
        showToast("对方选错了，这道题交给你");
      }
    }
    return;
  }

  if (message.type === "quiz_result") {
    if (state.game?.type === "quiz") {
      state.game.resolving = true;
      state.game.resolved = Boolean(message.winner);
      state.game.correctIndex = message.correctIndex;
      state.game.winner = message.winner;
      state.game.timeout = Boolean(message.timeout);
      state.game.locked = message.locked || state.game.locked;
      if (message.winner) {
        state.quizPicks[message.winner] = message.correctIndex;
      }
      renderQuiz({ mode: state.mode, game: state.game });
      if (message.winner === state.you) {
        sounds.correct();
        vibrate(24);
      } else if (message.winner) {
        sounds.lose();
      } else {
        sounds.wrong();
      }
    }
    return;
  }

  if (message.type === "memory_flash") {
    if (state.game?.type === "memory") {
      const light = miniGame.querySelector(
        `.memory-light[data-choice="${message.symbol}"]`,
      );
      light?.classList.toggle("is-flashing", Boolean(message.on));
      if (message.on) {
        sounds.memoryTone(message.symbol);
      }
    }
    return;
  }

  if (message.type === "memory_input") {
    if (state.game?.type === "memory") {
      state.game.inputOpen = true;
      state.game.lockUntil = { a: 0, b: 0 };
      renderMemory({ mode: state.mode, game: state.game });
      sounds.go();
      vibrate(30);
    }
    return;
  }

  if (message.type === "memory_progress") {
    if (state.game?.type === "memory") {
      state.game.progress = message.progress;
      if (message.clicks) state.game.clicks = message.clicks;
      renderMemory({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.lock();
        vibrate(8);
      } else {
        sounds.countdown();
      }
    }
    return;
  }

  if (message.type === "memory_wrong") {
    if (state.game?.type === "memory") {
      state.game.progress = message.progress;
      if (message.clicks) state.game.clicks = message.clicks;
      state.game.lockUntil = {
        ...(state.game.lockUntil || { a: 0, b: 0 }),
        [message.player]: message.resumeAt,
      };
      renderMemory({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.wrong();
        vibrate(20);
        showToast("按错了，从头再来");
        window.setTimeout(
          () => {
            if (state.game?.type === "memory" && state.game.inputOpen) {
              renderMemory({ mode: state.mode, game: state.game });
            }
          },
          Math.max(0, message.resumeAt - Date.now()) + 40,
        );
      } else {
        sounds.countdown();
      }
    }
    return;
  }

  if (message.type === "odd_board") {
    if (state.game?.type === "odd") {
      state.game.boardIndex = message.boardIndex;
      state.game.maxBoards = message.maxBoards;
      state.game.cells = message.cells;
      state.game.boardWins = message.boardWins;
      state.game.locked = { a: false, b: false };
      state.game.resolving = false;
      state.game.revealedIndex = null;
      state.game.winner = null;
      state.pendingChoice = null;
      state.oddPicks = { a: null, b: null };
      renderOdd({ mode: state.mode, game: state.game });
      sounds.countdown();
      vibrate(8);
    }
    return;
  }

  if (message.type === "odd_locked") {
    if (state.game?.type === "odd") {
      state.game.locked = message.locked;
      if (message.player) {
        state.oddPicks[message.player] = message.choice;
      }
      renderOdd({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.wrong();
        vibrate(18);
        showToast("点错了，这一题被冻结");
      } else {
        sounds.countdown();
        showToast("对方点错了，机会来到你手里");
      }
    }
    return;
  }

  if (message.type === "odd_result") {
    if (state.game?.type === "odd") {
      state.game.resolving = true;
      state.game.boardWins = message.boardWins;
      state.game.revealedIndex = message.oddIndex;
      state.game.winner = message.winner;
      renderOdd({ mode: state.mode, game: state.game });
      if (message.winner === state.you) {
        sounds.correct();
        vibrate(24);
      } else if (message.winner) {
        sounds.wrong();
        vibrate(16);
      } else {
        sounds.wrong();
      }
    }
    return;
  }

  if (message.type === "blackjack_state") {
    state.blackjack = { ...message };
    if (message.action === "hit" && message.player === state.you) {
      sounds.lock();
      vibrate(message.busted ? 22 : 8);
      if (message.busted) {
        sounds.wrong();
        showToast("爆牌了！");
      }
    } else if (message.action === "hit") {
      sounds.countdown();
    } else if (message.action === "stand" && message.player === state.you) {
      sounds.lock();
      vibrate(8);
    } else if (message.autoStand) {
      showToast("时间到，已自动停牌");
    }
    renderBlackjack();
    return;
  }

  if (message.type === "blackjack_result") {
    if (state.blackjack) {
      const other = state.you === "a" ? "b" : "a";
      state.blackjack.result = message;
      state.blackjack.revealed = true;
      state.blackjack.hand = message.hands[state.you];
      state.blackjack.total = message.totals[state.you];
      state.blackjack.opponentCards = message.hands[other];
      state.blackjack.opponentTotal = message.totals[other];
      state.blackjack.bust = message.bust[state.you];
      state.blackjack.opponentBust = message.bust[other];
      state.blackjack.canAct = false;
      renderBlackjack();
      if (message.draw) {
        sounds.countdown();
        showToast("双方都爆牌，平局，重新发牌", 2200);
      } else if (message.winner === state.you) {
        sounds.correct();
        vibrate(24);
      } else {
        sounds.wrong();
        vibrate(16);
      }
    }
    return;
  }

  if (message.type === "mole_live") {
    if (state.game?.type === "mole") {
      state.game.live = true;
      renderMole({ mode: state.mode, game: state.game });
      sounds.go();
      vibrate(30);
    }
    return;
  }

  if (message.type === "mole_spawn") {
    if (state.game?.type === "mole") {
      state.game.active = {
        id: message.id,
        hole: message.hole,
        until: message.until,
      };
      state.game.miss = null;
      renderMole({ mode: state.mode, game: state.game });
      sounds.moleUp(message.hole);
    }
    return;
  }

  if (message.type === "mole_hide") {
    if (state.game?.type === "mole" && state.game.active?.id === message.id) {
      state.game.active = null;
      renderMole({ mode: state.mode, game: state.game });
    }
    return;
  }

  if (message.type === "mole_hit") {
    if (state.game?.type === "mole") {
      state.game.hits = message.hits;
      state.game.miss = null;
      if (message.player === state.you) {
        state.game.hitMoleId = message.id;
        state.game.miss = null;
      }
      renderMole({ mode: state.mode, game: state.game });
      if (message.player === state.you) {
        sounds.moleHit();
        vibrate([12, 20, 16]);
      }
    }
    return;
  }

  if (message.type === "mole_miss") {
    if (state.game?.type === "mole") {
      state.game.miss = { hole: message.hole, at: Date.now() };
      renderMole({ mode: state.mode, game: state.game });
      sounds.moleMiss();
      vibrate(20);
      window.setTimeout(() => {
        if (state.game?.type === "mole" && state.game.miss?.at === message.at) {
          state.game.miss = null;
          renderMole({ mode: state.mode, game: state.game });
        }
      }, 320);
    }
    return;
  }

  if (message.type === "tic_state") {
    if (state.game?.type === "tictactoe") {
      state.game.board = message.board;
      state.game.turn = message.turn;
      state.game.firstPlayer = message.firstPlayer;
      state.game.resolving = message.resolving;
      state.game.winner = message.winner;
      state.game.winningLine = message.winningLine;
      state.game.lastMove = message.lastMove;
      if (message.order) state.game.order = message.order;
      renderTictactoe({ mode: state.mode, game: state.game });
      if (message.auto && message.lastPlayer) {
        showToast(
          message.lastPlayer === state.you
            ? "你超时了，系统替你落了一子"
            : "对方超时，系统替对方落了一子",
          2400,
        );
      }
      if (message.winner) {
        if (message.winner === state.you) {
          sounds.correct();
          vibrate(24);
        } else {
          sounds.lose();
          vibrate(16);
        }
      }
    }
    return;
  }

  if (message.type === "gomoku_state") {
    if (state.game?.type === "gomoku") {
      state.game.board = message.board;
      state.game.turn = message.turn;
      state.game.firstPlayer = message.firstPlayer;
      state.game.moves = message.moves;
      state.game.resolving = message.resolving;
      state.game.winner = message.winner;
      state.game.winningLine = message.winningLine;
      state.game.lastMove = message.lastMove;
      renderGomoku({ mode: state.mode, game: state.game });
      if (message.auto && message.lastPlayer) {
        showToast(
          message.lastPlayer === state.you
            ? "你超时了，系统替你落了一子"
            : "对方超时，系统替对方落了一子",
          2400,
        );
      }
      if (message.winner) {
        if (message.winner === state.you) {
          sounds.correct();
          vibrate(24);
        } else {
          sounds.lose();
          vibrate(16);
        }
      }
    }
    return;
  }

  if (message.type === "game_end") {
    showGameEnd(message);
    return;
  }

  if (message.type === "question_picking") {
    state.questionPick = {
      round: message.round,
      winner: message.winner,
      loser: message.loser,
      scores: message.scores,
      candidate: null,
      rolls: 0,
    };
    state.question = null;
    state.game = null;
    state.blackjack = null;
    stopReadyDemo();
    stopAnimation();
    stopDiceRoller();
    updateRoomHeader();
    renderQuestionPicker();
    sounds.question();
    return;
  }

  if (message.type === "question_candidate") {
    if (state.questionPick && state.questionPick.round === message.round) {
      state.questionPick.candidate = message.candidate;
      state.questionPick.rolls = message.rolls || state.questionPick.rolls;
      renderQuestionPicker();
      sounds.lock();
      vibrate(6);
    }
    return;
  }

  if (message.type === "question") {
    state.question = message;
    state.questionPick = null;
    state.game = null;
    state.pendingChoice = null;
    stopAnimation();
    updateRoomHeader();
    renderQuestion();
    sounds.question();
    if (message.swapped) {
      showToast("获胜方同意换题，已随机换了一道新题", 2800);
    }
    return;
  }

  if (message.type === "answer_submitted") {
    if (state.question) {
      state.question.answer = message.answer;
      state.question.rejections = message.rejections || 0;
      state.question.canReject = Boolean(message.canReject);
    }
    renderAnswerSubmitted(message);
    return;
  }

  if (message.type === "answer_rejected") {
    if (state.question) {
      state.question.answer = "";
      state.question.rejections = message.rejections || 1;
      state.question.canReject = false;
    }
    updateRoomHeader();
    renderQuestion();
    if (state.you === message.loser) {
      sounds.wrong();
      vibrate(20);
      showToast("对方还不满意，请再认真回答一次", 3000);
    } else {
      sounds.toggle();
      showToast("已退回，等待对方重新作答", 2800);
    }
    return;
  }

  if (message.type === "answer_accepted") {
    sounds.correct();
    showToast("回答通过，进入下一局");
    return;
  }

  if (message.type === "swap_requested") {
    if (!state.question) {
      state.question = {
        round: message.round,
        winner: message.winner,
        loser: message.loser,
        tag: message.tag,
        text: message.text,
        sharp: Boolean(message.sharp),
        answer: "",
        rejections: 0,
        swapUsed: false,
      };
    }
    state.question.swapRequested = true;
    state.question.swapUsed = false;
    if (state.room) {
      state.room.status = "swap_requested";
    }
    updateRoomHeader();
    renderSwapRequest();
    sounds.question();
    vibrate(10);
    return;
  }

  if (message.type === "swap_denied") {
    if (state.question) {
      state.question.swapRequested = false;
      state.question.swapUsed = true;
    }
    if (state.room) {
      state.room.status = "question";
    }
    updateRoomHeader();
    renderQuestion();
    sounds.countdown();
    if (state.you === message.loser) {
      showToast("对方不同意换题，请回答当前问题", 2800);
    } else {
      showToast("已拒绝换题，对方继续回答原题", 2600);
    }
    return;
  }

  if (message.type === "voice_presence") {
    state.voicePresence = message.voice;
    if (state.room) {
      state.room.players.a && (state.room.players.a.voice = message.voice.a);
      state.room.players.b && (state.room.players.b.voice = message.voice.b);
    }
    updateVoiceUI();
    maybeStartVoiceOffer();
    const otherSlot = state.you === "a" ? "b" : "a";
    if (!message.voice[otherSlot]) {
      closePeerConnection(false);
    }
    if (state.room?.status === "waiting" && !state.editingName) {
      renderLobby();
    }
    return;
  }

  if (message.type === "voice_signal") {
    handleVoiceSignal(message.payload);
    return;
  }

  if (message.type === "error") {
    setEntryButtonsEnabled(state.online);
    startButton.querySelector("span").textContent = "创建双人房间";
    joinButton.textContent = "加入";
    if (/房间已经关闭|重新创建/.test(message.message)) {
      clearSession();
      if (state.voice.localStream) {
        stopVoice(false);
      }
    }
    showToast(message.message, 2800);
    if (state.questionPick && !state.question) {
      renderQuestionPicker();
    } else if (state.room?.status === "answer_submitted" && state.question?.answer) {
      renderAnswerSubmitted({
        round: state.question.round,
        answer: state.question.answer,
        rejections: state.question.rejections || 0,
        canReject: state.question.canReject !== false,
      });
    } else if (state.room?.status === "question" && state.question) {
      renderQuestion();
    }
  }
}

function updateRoomHeader() {
  if (!state.room) {
    return;
  }
  const playerA = state.room.players.a;
  const playerB = state.room.players.b;
  scoreNameA.textContent = playerA?.name || "等待加入";
  scoreNameB.textContent = playerB?.name || "等待加入";
  scoreA.textContent = playerA?.score || 0;
  scoreB.textContent = playerB?.score || 0;
  roundNumber.textContent = String(state.room.round || 1).padStart(2, "0");
}

function inviteUrl() {
  return `${window.location.origin}${window.location.pathname}?room=${state.room?.code || ""}`;
}

function isLocalHost() {
  return (
    window.location.protocol === "file:" ||
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
      window.location.hostname,
    )
  );
}

async function copyText(value, message = "已复制") {
  try {
    await navigator.clipboard.writeText(value);
    showToast(message);
  } catch {
    const input = document.createElement("textarea");
    input.value = value;
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const copied = document.execCommand("copy");
    input.remove();
    showToast(copied ? message : "复制失败，请手动选择链接");
  }
}

function playerStatus(player, slot) {
  if (!player) {
    return `
      <div class="lobby-player is-empty">
        <span class="lobby-avatar">?</span>
        <div><strong>等待另一个人</strong><small>把邀请发出去吧</small></div>
        <span class="lobby-state">空位</span>
      </div>
    `;
  }

  const isYou = state.you === slot;
  const badges = [];
  if (isYou) badges.push("你");
  if (state.room.host === slot) badges.push("房主");

  return `
    <div class="lobby-player ${isYou ? "is-you" : ""}">
      <span class="lobby-avatar avatar-${slot}">${escapeHTML(player.name.slice(0, 1))}</span>
      <div>
        <strong>${escapeHTML(player.name)}</strong>
        <small>
          ${player.connected ? "已进入房间" : "暂时离线"}
          ${badges.length ? ` · ${badges.join(" / ")}` : ""}
        </small>
      </div>
      <span class="lobby-state ${player.voice ? "is-voice" : ""}">
        ${player.voice ? "语音中" : player.connected ? "在线" : "离线"}
      </span>
    </div>
  `;
}

function renderLobby() {
  if (!state.room) {
    return;
  }
  const isHost = state.you === state.room.host;
  const playerB = state.room.players.b;
  const bothHere =
    Boolean(state.room.players.a?.connected) && Boolean(playerB?.connected);
  const canStart = isHost && bothHere;
  const waitingText = !playerB
    ? "等对方通过房间号或邀请链接加入"
    : !bothHere
      ? "对方暂时离线，正在等待重新连接"
      : isHost
        ? "两个人都到齐了，可以开始"
        : "已经到齐，等待房主开始第一局";

  miniGame.innerHTML = `
    <div class="lobby-frame">
      <div class="lobby-heading">
        <div>
          <div class="mode-tagline">ONLINE LOBBY · 双人房间</div>
          <h2>${playerB ? "今晚，两个人都到了。" : "房间已经亮起灯。"}</h2>
          <p class="mode-description">${waitingText}</p>
        </div>
        <div class="room-code-badge">
          <span>ROOM CODE</span>
          <strong>${escapeHTML(state.room.code)}</strong>
          <button type="button" data-action="copy-code">复制房间号</button>
        </div>
      </div>

      <div class="lobby-grid">
        <section class="room-players-card">
          <div class="lobby-card-label">
            <span>PLAYERS · 02</span>
            <span>${bothHere ? "两人在线" : "等待集结"}</span>
          </div>
          <div class="lobby-players">
            ${playerStatus(state.room.players.a, "a")}
            <div class="versus-mark">×</div>
            ${playerStatus(state.room.players.b, "b")}
          </div>

          <div class="lobby-name-bar">
            <div>
              <span>YOUR NAME · 我的昵称</span>
              <strong>${escapeHTML(state.room.players[state.you]?.name || "未命名")}</strong>
            </div>
            <button type="button" data-action="edit-name">修改我的昵称</button>
          </div>
          ${
            state.editingName
              ? `
                <div class="rename-editor">
                  <input
                    id="lobbyNameInput"
                    type="text"
                    maxlength="8"
                    value="${escapeHTML(state.room.players[state.you]?.name || "")}"
                    placeholder="给自己起个名字"
                    aria-label="修改我的昵称"
                  />
                  <button type="button" data-action="save-name">保存</button>
                  <button type="button" data-action="cancel-name">取消</button>
                </div>
              `
              : ""
          }

          <div class="voice-lobby-strip">
            <span class="voice-orb ${state.voice.localStream ? "is-live" : ""}">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/>
                <path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8"/>
              </svg>
            </span>
            <div>
              <strong>${voicePromptText()}</strong>
              <small>点右上角麦克风开启；你静音时对方听不到。</small>
            </div>
            <button type="button" class="voice-lobby-button" data-action="toggle-voice">
              ${voiceActionText()}
            </button>
          </div>
        </section>

        <aside class="invite-card">
          <div class="invite-stamp">INVITE</div>
          <h3>${playerB ? "房间已经准备好了" : "把这一晚分享给 TA"}</h3>
          <p>
            ${playerB ? "重新分享链接，也能让朋友回到同一个房间。" : "对方打开链接后会自动填好房间号。"}
          </p>
          <label class="invite-link-field">
            <span>邀请链接</span>
            <input id="inviteLinkInput" type="text" value="${escapeHTML(inviteUrl())}" readonly />
          </label>
          <div class="invite-actions">
            <button type="button" class="copy-invite-button" data-action="copy-invite">
              复制邀请链接
            </button>
            <button type="button" class="share-invite-button" data-action="share-invite" aria-label="分享邀请链接">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                <path d="m8.6 10.7 6.8-4.2M8.6 13.3l6.8 4.2"/>
              </svg>
            </button>
          </div>
          <div class="invite-footnote ${isLocalHost() ? "is-warning" : ""}">
            <i></i>
            <span>
              ${
                isLocalHost()
                  ? "当前是本机地址：同一台电脑可开两个窗口；发给别的设备前，请改用局域网 IP 或公网地址打开。"
                  : "把链接发给对方，打开后会自动填好房间号；双方需访问同一个服务器地址。"
              }
            </span>
          </div>
        </aside>
      </div>

      <div class="lobby-bottom">
        <div class="round-rules">
          <span>每局随机竞赛</span><i></i><span>输家回答真心话</span><i></i><span>继续下一局</span>
        </div>
        <button
          class="primary-button lobby-start-button"
          id="lobbyStartButton"
          type="button"
          data-action="start-round"
          ${canStart ? "" : "disabled"}
        >
          <span>${isHost ? (bothHere ? "开始第一局" : "等待对方加入") : "等待房主开始"}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h13M13 6l6 6-6 6"/>
          </svg>
        </button>
      </div>
    </div>
  `;
  if (state.editingName) {
    window.setTimeout(() => {
      const input = miniGame.querySelector("#lobbyNameInput");
      input?.focus();
      input?.select();
    }, 30);
  }
}

function demoDice(value, variant = "") {
  const pips =
    value && DICE_PIPS[value]
      ? DICE_PIPS[value]
          .map((position) => `<i class="pip-${position}"></i>`)
          .join("")
      : "<b>?</b>";
  return `<span class="demo-die ${variant}">${pips}</span>`;
}

function demoKey(key, pressed = false) {
  return `<span class="demo-key ${pressed ? "is-pressed" : ""}">${key}</span>`;
}

function demoHand(symbol, win = false) {
  return `<span class="demo-hand ${win ? "is-win" : ""}">${symbol}</span>`;
}

function demoMoleGrid(hole = -1, hit = false) {
  return `<div class="demo-moles">${Array.from(
    { length: 9 },
    (_, index) =>
      `<span class="demo-mole ${index === hole ? "has-mole" : ""} ${index === hole && hit ? "is-hit" : ""}">${index === hole ? "🐹" : ""}</span>`,
  ).join("")}</div>`;
}

function demoTicBoard(marks = {}, win = []) {
  return `<div class="demo-tic">${Array.from({ length: 9 }, (_, index) => {
    const mark = marks[index] || "";
    return `<span class="${mark ? `mark-${mark.toLowerCase()}` : ""} ${win.includes(index) ? "is-win" : ""}">${mark}</span>`;
  }).join("")}</div>`;
}

function demoGomokuBoard(black = [], white = [], win = []) {
  return `<div class="demo-gomoku">${Array.from({ length: 49 }, (_, index) => {
    const stone = black.includes(index)
      ? "a"
      : white.includes(index)
        ? "b"
        : "";
    return `<span class="${win.includes(index) ? "is-win" : ""}">${stone ? `<i class="stone-${stone}"></i>` : ""}</span>`;
  }).join("")}</div>`;
}

function demoOddGrid(oddIndex, mode = "") {
  return `<div class="demo-odd">${Array.from(
    { length: 25 },
    (_, index) =>
      `<span class="${index === oddIndex ? `is-odd ${mode}` : ""}">${index === oddIndex ? "◉" : "●"}</span>`,
  ).join("")}</div>`;
}

function demoCards(cards, total, bust = false) {
  return `
    <div class="demo-bj">
      <div class="demo-cards">${cards
        .map(
          ([rank, suit]) =>
            `<span class="playing-card ${suit === "♥" || suit === "♦" ? "is-red" : ""}"><b>${rank}</b><i>${suit}</i></span>`,
        )
        .join("")}</div>
      <div class="demo-total ${bust ? "is-bust" : ""}">${total}</div>
    </div>
  `;
}

function demoMemoryLights(lit = [], pips = 0) {
  return `
    <div class="demo-memory">
      <div class="demo-memory-lights">${MEMORY_LIGHTS.map(
        (light, index) =>
          `<span class="demo-light tone-${light.tone} ${lit.includes(index) ? "is-lit" : ""}">${light.glyph}</span>`,
      ).join("")}</div>
      <div class="demo-memory-pips">${Array.from(
        { length: 4 },
        (_, index) => `<i class="${index < pips ? "is-lit" : ""}"></i>`,
      ).join("")}</div>
    </div>
  `;
}

function readyDemoFrames(type) {
  switch (type) {
    case "reaction":
      return [
        { html: '<div class="demo-signal">等待…</div>', caption: "先盯住中间的信号灯" },
        { html: '<div class="demo-signal is-live">现在！</div>', caption: "信号亮起后立刻按自己的按键" },
        {
          html: `<div class="demo-row">${demoKey("A")}<span class="demo-arrow">⚡</span>${demoKey("L", true)}</div>`,
          caption: "抢跑会直接判负；更快按下的人获胜",
        },
      ];
    case "tap":
      return [
        {
          html: `<div class="demo-row">${demoKey("L", true)}<span class="demo-tap-count">3</span></div>`,
          caption: "倒计时结束后开始计分",
        },
        {
          html: `<div class="demo-row">${demoKey("L")}<span class="demo-tap-count">18</span></div>`,
          caption: "6 秒内连续敲击，两边次数实时同步",
        },
        {
          html: `<div class="demo-row">${demoKey("L", true)}<span class="demo-tap-count">42</span></div>`,
          caption: "次数多的人获胜；同分则先敲第一下的人胜",
        },
      ];
    case "precision":
      return [
        {
          html: '<div class="demo-precision"><div class="demo-track"><span class="demo-track-zone"></span><span class="demo-marker pos-18"></span></div><span class="demo-badge">指针前进中…</span></div>',
          caption: "指针从起点向终点移动，每人只有一次机会",
        },
        {
          html: '<div class="demo-precision"><div class="demo-track"><span class="demo-track-zone"></span><span class="demo-marker pos-50"></span></div><span class="demo-badge is-good">停！正中心</span></div>',
          caption: "觉得最接近金色中心时，按自己的按键或点击操作区",
        },
        {
          html: '<div class="demo-precision"><div class="demo-track"><span class="demo-track-zone"></span><span class="demo-marker pos-72"></span></div><span class="demo-badge">偏了一点</span></div>',
          caption: "离中心更近的人获胜；距离相同则先锁定者胜",
        },
      ];
    case "silent":
      return [
        {
          html: '<div class="demo-signal is-live">开始</div>',
          caption: "「开始」亮起后，十秒计时悄悄开始，画面不会显示倒计时",
        },
        {
          html: `<div class="demo-row">${demoKey("A")}<span class="demo-arrow">⏱</span>${demoKey("L", true)}</div>`,
          caption: "凭感觉在正好过去 10 秒时按下自己的按键",
        },
        {
          html: '<span class="demo-badge is-good">9.4 秒 · 离十秒更近</span>',
          caption: "双方都按下后揭晓用时，离 10 秒更近的人获胜",
        },
      ];
    case "dice":
      return [
        {
          html: `<div class="demo-row">${demoDice(2, "is-a is-tumbling")}</div>`,
          caption: "按自己的按键或点击色子，色子会滚动约 0.8 秒",
        },
        {
          html: `<div class="demo-row">${demoDice(4, "is-a")}</div>`,
          caption: "服务器随机摇出 1–6 点，双方各摇一次",
        },
        {
          html: `<div class="demo-row">${demoDice(5, "is-a is-win")}<span class="demo-vs">VS</span>${demoDice(3, "is-b")}</div>`,
          caption: "5 : 3 · 点数大的一方获胜",
        },
        {
          html: `<div class="demo-row">${demoDice(4, "is-a")}<span class="demo-vs">VS</span>${demoDice(4, "is-b")}</div>`,
          caption: "平局会自动重摇，直到分出大小",
        },
      ];
    case "rps":
      return [
        {
          html: `<div class="demo-row">${demoHand("?")}<span class="demo-vs">VS</span>${demoHand("?")}</div>`,
          caption: "从石头、剪刀、布中选一个，双方锁定后才亮出",
        },
        {
          html: `<div class="demo-row">${demoHand("✊", true)}<span class="demo-vs">VS</span>${demoHand("✌")}</div>`,
          caption: "石头胜剪刀",
        },
        {
          html: `<div class="demo-row">${demoHand("✌", true)}<span class="demo-vs">VS</span>${demoHand("✋")}</div>`,
          caption: "剪刀胜布",
        },
        {
          html: `<div class="demo-row">${demoHand("✋", true)}<span class="demo-vs">VS</span>${demoHand("✊")}</div>`,
          caption: "布胜石头；平局会自动重新出招",
        },
      ];
    case "quiz": {
      const options = [54, 56, 63, 48];
      const frame = (selected, caption) => ({
        html: `<div class="demo-quiz"><div class="demo-question">7 × 8 = ?</div><div class="demo-options">${options
          .map(
            (value, index) =>
              `<span class="demo-option ${index === selected ? (index === 1 ? "is-correct" : "is-wrong") : ""}">${value}</span>`,
          )
          .join("")}</div></div>`,
        caption,
      });
      return [
        frame(-1, "同一道题，从 4 个选项里抢答"),
        frame(1, "先选对的人直接赢下本局"),
        frame(0, "选错会失去这道题的机会，双方都错就换下一题"),
      ];
    }
    case "coin":
      return [
        {
          html: '<div class="demo-coins"><div class="demo-coin is-flipping">?</div><span class="demo-badge">你猜：正面 · 对方猜：反面</span></div>',
          caption: "各自猜正面或反面，双方猜好后由服务器抛出硬币",
        },
        {
          html: '<div class="demo-coins"><div class="demo-coin">正</div><span class="demo-badge is-good">正面！猜中的人获胜</span></div>',
          caption: "硬币落在正面，猜中的人获胜",
        },
        {
          html: '<div class="demo-coins"><div class="demo-coin is-tails">反</div><span class="demo-badge">两人都猜了正面</span></div>',
          caption: "猜成一样的会自动重新抛，直到分出胜负",
        },
      ];
    case "memory":
      return [
        {
          html: demoMemoryLights([1]),
          caption: "四盏灯会按顺序闪烁 4–5 步，注意看和听",
        },
        {
          html: demoMemoryLights([1, 3]),
          caption: "记住整段顺序",
        },
        {
          html: demoMemoryLights([], 2),
          caption: "熄灭后按相同顺序复现，按错从头再来；先完成者胜",
        },
      ];
    case "odd":
      return [
        { html: demoOddGrid(12), caption: "5×5 图案里只有一个符号和其他不一样" },
        { html: demoOddGrid(12), caption: "抢先点击不一样的那个，每张先点对得 1 分" },
        { html: demoOddGrid(8, "is-correct"), caption: "点错会被冻结；三局两胜，先拿 2 分获胜" },
      ];
    case "blackjack":
      return [
        {
          html: demoCards([["A", "♥"], ["K", "♠"]], "21 点 · 刚刚好"),
          caption: "让手牌尽量接近 21 点，超过就爆牌",
        },
        {
          html: demoCards([["10", "♣"], ["8", "♦"], ["5", "♠"]], "23 点 · 爆牌", true),
          caption: "超过 21 点立即爆牌",
        },
        {
          html: demoCards([["10", "♠"], ["9", "♥"]], "19 点 · 赢过 17 点"),
          caption: "要牌或停牌，双方结束后点数大的人获胜",
        },
      ];
    case "mole":
      return [
        { html: demoMoleGrid(1), caption: "开局约 2 秒倒计时，随后 8 秒内随机出洞" },
        { html: demoMoleGrid(5), caption: "地鼠每次停留约 0.95 秒，看准就点自己的洞口" },
        { html: demoMoleGrid(8, true), caption: "同一只地鼠每人都能得 1 分，命中更多者获胜" },
      ];
    case "tictactoe":
      return [
        {
          html: demoTicBoard({ 0: "X", 4: "O", 1: "X" }),
          caption: "轮流落子，随机决定谁先手",
        },
        {
          html: demoTicBoard({ 0: "X", 4: "O", 1: "X", 3: "O", 2: "X" }, [0, 1, 2]),
          caption: "先把自己的三个棋子连成横、竖或斜线的人获胜",
        },
      ];
    case "gomoku":
      return [
        {
          html: demoGomokuBoard([17, 18, 19], [10, 11]),
          caption: "在 11×11 棋盘上轮流落子，黑子先手",
        },
        {
          html: demoGomokuBoard(
            [17, 18, 19, 20, 21],
            [10, 11, 12, 13],
            [17, 18, 19, 20, 21],
          ),
          caption: "先在横、竖或斜线连成五子的人获胜",
        },
      ];
    default:
      return [{ html: '<span class="demo-badge">准备开始</span>', caption: "双方准备后开始本局" }];
  }
}

function stopReadyDemo() {
  if (state.readyDemoTimer) {
    window.clearInterval(state.readyDemoTimer);
    state.readyDemoTimer = null;
  }
}

function startReadyDemo(mode) {
  stopReadyDemo();
  const frames = readyDemoFrames(mode.type);
  const stage = miniGame.querySelector("#readyDemoStage");
  const caption = miniGame.querySelector("#readyDemoCaption");
  if (!stage || !caption || !frames.length) {
    return;
  }
  let index = 0;
  const paint = () => {
    const frame = frames[index % frames.length];
    stage.innerHTML = `<div class="demo-scene">${frame.html}</div>`;
    stage.classList.remove("is-switching");
    void stage.offsetWidth;
    stage.classList.add("is-switching");
    caption.textContent = frame.caption;
    index += 1;
  };
  paint();
  if (frames.length > 1) {
    state.readyDemoTimer = window.setInterval(paint, 1050);
  }
}

function renderReadyScreen() {
  const readyState = state.ready;
  if (!readyState || !state.room) {
    return;
  }
  stopReadyDemo();
  const both = readyState.ready.a && readyState.ready.b;
  const mine = Boolean(readyState.ready[state.you]);
  const other = opponentOf(state.you);
  const mode = readyState.mode;
  const playerCard = (slot) => {
    const isYou = state.you === slot;
    const ok = Boolean(readyState.ready[slot]);
    return `
      <div class="ready-player ready-player-${slot} ${isYou ? "is-you" : ""} ${ok ? "is-ready" : ""}">
        <span class="ready-check" aria-hidden="true">${ok ? "✓" : "…"}</span>
        <div>
          <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
          <strong>${ok ? "已准备" : "等待准备"}</strong>
        </div>
        <em>${ok ? "READY" : "WAITING"}</em>
      </div>
    `;
  };
  const label = mine
    ? both
      ? "双方已就绪，马上开始…"
      : "已准备，等待对方…"
    : "准备";
  const heading = mode
    ? modeHeading(mode)
    : `
      <div class="mode-heading">
        <div class="mode-titleblock">
          <div class="mode-tagline">ROUND ${String(readyState.round).padStart(2, "0")} · READY</div>
          <h2>准备</h2>
          <p class="mode-description">正在读取本局玩法…</p>
        </div>
      </div>
    `;
  const copy = both
    ? "双方都准备好了，马上开始本局"
    : mine
      ? `等待 ${escapeHTML(playerName(other))} 点击准备`
      : "看完玩法演示、读完上方规则后点击准备，双方都准备后立即开始";
  miniGame.innerHTML = `
    <div class="mode-frame ready-frame">
      ${heading}
      <div class="playfield ready-playfield">
        <div class="ready-field">
          <div class="ready-demo">
            <div class="ready-demo-head">
              <span>玩法演示 · DEMO</span>
              <span>循环播放</span>
            </div>
            <div class="ready-demo-stage" id="readyDemoStage"></div>
            <div class="ready-demo-caption" id="readyDemoCaption"></div>
          </div>
          <button
            type="button"
            class="primary-button ready-button ${mine ? "is-waiting" : ""}"
            data-action="player-ready"
            ${mine ? "disabled" : ""}
            aria-pressed="${mine}"
          >
            <span>${label}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
          </button>
          <div class="field-status ready-footnote">
            ${copy}
            <span>${
              mode
                ? `本局玩法：${escapeHTML(mode.title)} · 双方都准备后立即开始`
                : "正在准备本局规则"
            }</span>
          </div>
          <div class="ready-players">
            ${playerCard("a")}
            <div class="ready-versus">VS</div>
            ${playerCard("b")}
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
  if (mode) {
    startReadyDemo(mode);
  }
}

function markReadyFromUi() {
  if (
    state.room?.status !== "ready" ||
    !state.ready ||
    state.ready.ready[state.you]
  ) {
    return;
  }
  state.ready.ready[state.you] = true;
  renderReadyScreen();
  sounds.lock();
  vibrate(10);
  send({ type: "player_ready" });
}

function requestSwapFromUi() {
  if (
    state.room?.status !== "question" ||
    !state.question ||
    state.question.loser !== state.you ||
    state.question.swapUsed ||
    state.question.swapRequested
  ) {
    return;
  }
  state.question.swapRequested = true;
  state.room.status = "swap_requested";
  renderSwapRequest();
  sounds.lock();
  vibrate(8);
  send({ type: "request_swap" });
}

function respondSwap(decision) {
  if (
    state.room?.status !== "swap_requested" ||
    !state.question ||
    state.question.winner !== state.you
  ) {
    return;
  }
  miniGame
    .querySelectorAll(".swap-decision button")
    .forEach((button) => {
      button.disabled = true;
    });
  sounds.lock();
  vibrate(8);
  send({ type: "respond_swap", decision });
}

function submitVoiceReview(decision) {
  if (
    state.room?.status !== "question" ||
    !state.question ||
    state.question.winner !== state.you
  ) {
    return;
  }
  miniGame
    .querySelectorAll(".voice-review-actions button")
    .forEach((button) => {
      button.disabled = true;
    });
  const label = miniGame.querySelector(
    decision === "accept"
      ? '[data-action="voice-accept"] span'
      : '[data-action="voice-reject"] span',
  );
  if (label) {
    label.textContent =
      decision === "accept" ? "正在进入下一局…" : "已退回，等待重答…";
  }
  sounds.lock();
  vibrate(8);
  send({ type: "review_answer", decision });
}

function setMiniGameActions(actionHandler, inputHandler = null) {
  state.actionHandler = actionHandler;
  state.inputHandler = inputHandler;
}

function beginRound(message) {
  state.game = { ...message.game };
  state.mode = message.mode;
  state.question = null;
  state.questionPick = null;
  state.ready = null;
  state.pendingChoice = null;
  state.quizPicks = { a: null, b: null };
  state.oddPicks = { a: null, b: null };
  state.blackjack = null;
  state.room.round = message.round;
  syncClock(message);
  updateRoomHeader();
  stopReadyDemo();
  stopAnimation();
  stopDiceRoller();
  if (message.type === "round_start") {
    sounds.roundStart();
  }

  if (state.game.type === "reaction") {
    renderReaction(message);
  } else if (state.game.type === "tap") {
    renderTap(message);
  } else if (state.game.type === "precision") {
    renderPrecision(message);
  } else if (state.game.type === "silent") {
    renderSilent(message);
  } else if (state.game.type === "dice") {
    renderDice(message);
  } else if (state.game.type === "rps") {
    renderRps(message);
  } else if (state.game.type === "quiz") {
    renderQuiz(message);
  } else if (state.game.type === "coin") {
    renderCoin(message);
  } else if (state.game.type === "memory") {
    renderMemory(message);
  } else if (state.game.type === "odd") {
    renderOdd(message);
  } else if (state.game.type === "blackjack") {
    renderBlackjack();
  } else if (state.game.type === "mole") {
    renderMole(message);
  } else if (state.game.type === "tictactoe") {
    renderTictactoe(message);
  } else if (state.game.type === "gomoku") {
    renderGomoku(message);
  }
}

function modeHeading(mode) {
  return `
    <div class="mode-heading">
      <div class="mode-titleblock">
        <div class="mode-tagline">${escapeHTML(mode.tag)}</div>
        <h2>${escapeHTML(mode.title)}</h2>
        <p class="mode-description">${escapeHTML(mode.description)}</p>
      </div>
      <div class="mode-duration">${escapeHTML(mode.duration)}</div>
    </div>
  `;
}

function laneMarkup(slot, key, extraClass = "") {
  const player = state.room.players[slot];
  const isYou = state.you === slot;
  const name = player?.name || (slot === "a" ? "玩家一" : "玩家二");
  return `
    <div
      class="player-lane ${extraClass} ${isYou ? "is-you" : "is-opponent"}"
      ${isYou ? 'data-action="game-input" role="button" tabindex="0"' : ""}
      aria-label="${escapeHTML(name)}的按键 ${key}"
    >
      <span class="lane-player">${escapeHTML(name)}${isYou ? " · 你" : ""}</span>
      <span class="lane-key">${key}</span>
      <span class="interaction-hint">${isYou ? `按 ${key} 或点这里` : "对方操作区"}</span>
    </div>
  `;
}

function sendGameInput(payload = null) {
  if (payload) {
    send({ type: "game_input", ...payload });
    return;
  }
  const now = performance.now();
  if (now - state.lastInputAt < 22) {
    return;
  }
  state.lastInputAt = now;
  send({ type: "game_input" });
}

function renderReaction(message) {
  const live = Boolean(message.game.live);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="reaction-field ${live ? "is-live" : ""}" id="reactionField">
          ${laneMarkup("a", "A", "player-lane-a")}
          <div class="signal" aria-hidden="true">
            <div class="signal-core" id="signalCore">${live ? "现在" : "等待"}</div>
          </div>
          ${laneMarkup("b", "L", "player-lane-b")}
        </div>
        <div class="field-status" id="fieldStatus">
          ${live ? "信号已经亮了" : "让心跳先安静"}
          <span>${live ? "按下你的按键，比对方更快" : "看见信号再按，抢跑会直接判负"}</span>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, sendGameInput);
}

function renderTap(message) {
  const game = message.game;
  const visibleCounts = game.counts || { a: 0, b: 0 };
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="tap-field">
          <div
            class="player-lane tap-lane tap-lane-a ${state.you === "a" ? "is-you" : "is-opponent"}"
            ${state.you === "a" ? 'data-action="game-input" role="button" tabindex="0"' : ""}
          >
            <span class="tap-pulse"></span>
            <span class="lane-player">${escapeHTML(state.room.players.a?.name || "玩家一")}${state.you === "a" ? " · 你" : ""}</span>
            <strong class="tap-count" data-count="a">${visibleCounts.a}</strong>
            <span class="tap-helper">${state.you === "a" ? "按 A 或连续点击" : "对方操作区"}</span>
          </div>
          <div class="tap-center">
            <div class="countdown" id="tapCountdown">3</div>
          </div>
          <div
            class="player-lane tap-lane tap-lane-b ${state.you === "b" ? "is-you" : "is-opponent"}"
            ${state.you === "b" ? 'data-action="game-input" role="button" tabindex="0"' : ""}
          >
            <span class="tap-pulse"></span>
            <span class="lane-player">${escapeHTML(state.room.players.b?.name || "玩家二")}${state.you === "b" ? " · 你" : ""}</span>
            <strong class="tap-count" data-count="b">${visibleCounts.b}</strong>
            <span class="tap-helper">${state.you === "b" ? "按 L 或连续点击" : "对方操作区"}</span>
          </div>
        </div>
        <div class="field-status" id="tapStatus">
          ${game.live ? "六秒，开始敲击" : "准备好手指"}
          <span>${game.live ? "每一拍都由服务器同步计数" : "倒计时结束后才开始计分"}</span>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, sendGameInput);
  updateTapClock();
}

function updateTapClock() {
  stopAnimation();
  if (state.game?.type !== "tap") {
    return;
  }
  const countdown = miniGame.querySelector("#tapCountdown");
  if (!countdown) {
    return;
  }
  let lastLabel = countdown.textContent;
  function setLabel(label) {
    if (label === lastLabel) {
      return;
    }
    lastLabel = label;
    countdown.textContent = label;
    if (/^\d+$/.test(label)) {
      sounds.countdown();
    }
  }

  function frame() {
    if (state.game?.type !== "tap" || !document.body.contains(countdown)) {
      return;
    }
    const remaining = state.game.startAt - serverNow();
    if (remaining > 0) {
      setLabel(String(Math.max(1, Math.ceil(remaining / 1000))));
    } else if (state.game.live) {
      const left = Math.max(0, state.game.endAt - serverNow());
      setLabel(left > 0 ? `${Math.ceil(left / 1000)}` : "停");
    } else {
      setLabel("3");
    }
    state.animationFrame = requestAnimationFrame(frame);
  }
  state.animationFrame = requestAnimationFrame(frame);
}

function updateTapCounts() {
  if (!state.game?.counts) {
    return;
  }
  for (const slot of ["a", "b"]) {
    const target = miniGame.querySelector(`[data-count="${slot}"]`);
    if (target) {
      target.textContent = state.game.counts[slot];
      const lane = target.closest(".tap-lane");
      lane?.classList.remove("is-tapped");
      void lane?.offsetWidth;
      lane?.classList.add("is-tapped");
    }
  }
}

function renderSilent(message) {
  stopAnimation();
  const game = message.game;
  const started = serverNow() >= game.startAt;
  const picked = Boolean(game.picked?.[state.you]);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="silent-field">
          <div class="silent-center">
            <div class="silent-badge ${started ? "is-live" : ""}" id="silentBadge">
              ${started ? (picked ? "已按下" : "开始") : "准备"}
            </div>
            <small id="silentHint">${started ? "凭感觉，在正好 10 秒时按下按钮" : "「开始」亮起后计时才会悄悄开始"}</small>
          </div>
          <div class="silent-players">
            ${["a", "b"]
              .map((slot) => {
                const isYou = state.you === slot;
                const hasPicked = Boolean(game.picked?.[slot]);
                return `
                  <div
                    class="player-lane silent-player ${isYou ? "is-you" : "is-opponent"} ${hasPicked ? "is-locked" : ""} ${started && !hasPicked && isYou ? "is-actionable" : ""}"
                    ${isYou ? 'data-action="game-input" role="button" tabindex="0"' : ""}
                  >
                    <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
                    <strong class="silent-state" data-silent-state="${slot}">${hasPicked ? "已按下" : "待按"}</strong>
                    <small>${isYou ? "按 A 或 L 键，或点击这里" : "对方操作区"}</small>
                  </div>
                `;
              })
              .join("")}
          </div>
          ${
            game.result
              ? `<div class="silent-result">
                  <span class="${game.result.winner === state.you ? "is-win" : ""}">你：${(game.result.picks[state.you] / 1000).toFixed(1)} 秒</span>
                  <span class="${game.result.winner !== state.you ? "is-win" : ""}">对方：${(game.result.picks[opponentOf(state.you)] / 1000).toFixed(1)} 秒</span>
                </div>`
              : ""
          }
          <div class="field-status" id="silentStatus">
            ${game.result ? "揭晓用时" : started ? "计时已开始，你猜现在过了几秒？" : "等「开始」亮起"}
            <span>${
              game.result
                ? "离 10.0 秒更近的人获胜"
                : started
                  ? "画面不会显示任何倒计时，相信你的感觉"
                  : "开始后凭感觉在正好 10 秒时按下"
            }</span>
          </div>
        </div>
      </div>
    </div>
  `;
  if (started) {
    setMiniGameActions(null, () => pickSilent());
  } else {
    setMiniGameActions(null, null);
    scheduleSilentStart();
  }
}

function scheduleSilentStart() {
  stopAnimation();
  if (state.game?.type !== "silent") return;
  const remaining = state.game.startAt - serverNow();
  if (remaining <= 0) {
    state.game.started = true;
    renderSilent({ mode: state.mode, game: state.game });
    sounds.go();
    vibrate(20);
    return;
  }
  window.setTimeout(() => {
    if (state.game?.type !== "silent" || state.game.started) return;
    state.game.started = true;
    renderSilent({ mode: state.mode, game: state.game });
    sounds.go();
    vibrate(20);
  }, remaining);
}

function pickSilent() {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "silent" ||
    state.game.resolving ||
    state.game.picked?.[state.you]
  ) {
    return;
  }
  if (serverNow() < state.game.startAt) {
    return;
  }
  state.game.picked = { ...(state.game.picked || {}), [state.you]: true };
  renderSilent({ mode: state.mode, game: state.game });
  sounds.silentLock();
  vibrate(18);
  sendGameInput({});
}

function renderPrecision(message) {
  const game = message.game;
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="precision-field">
          <div class="precision-meta">
            <span>起点</span><span>越靠近金色中心越准确</span><span>终点</span>
          </div>
          <div class="precision-track" id="precisionTrack">
            <div class="precision-target"></div>
            <div class="precision-marker" id="precisionMarker"></div>
          </div>
          <div class="precision-players">
            <div
              class="player-lane precision-player ${state.you === "a" ? "is-you" : "is-opponent"}"
              ${state.you === "a" ? 'data-action="game-input" role="button" tabindex="0"' : ""}
            >
              <span class="lane-player">${escapeHTML(state.room.players.a?.name || "玩家一")}${state.you === "a" ? " · 你" : ""}</span>
              <strong class="precision-readout" data-readout="a">${game.locks?.a ?? "等待"}</strong>
              <small>${state.you === "a" ? "按 A 或点击锁定位置" : "对方操作区"}</small>
            </div>
            <div
              class="player-lane precision-player ${state.you === "b" ? "is-you" : "is-opponent"}"
              ${state.you === "b" ? 'data-action="game-input" role="button" tabindex="0"' : ""}
            >
              <span class="lane-player">${escapeHTML(state.room.players.b?.name || "玩家二")}${state.you === "b" ? " · 你" : ""}</span>
              <strong class="precision-readout" data-readout="b">${game.locks?.b ?? "等待"}</strong>
              <small>${state.you === "b" ? "按 L 或点击锁定位置" : "对方操作区"}</small>
            </div>
          </div>
          <div class="field-status" id="precisionStatus">
            指针马上开始移动
            <span>每人只有一次锁定机会</span>
          </div>
        </div>
      </div>
    </div>
  `;
  const track = miniGame.querySelector("#precisionTrack");
  track?.style.setProperty("--target", String(game.target));
  track?.style.setProperty("--position", "0");
  setMiniGameActions(null, sendGameInput);
  animatePrecision();
}

function animatePrecision() {
  stopAnimation();
  if (state.game?.type !== "precision") {
    return;
  }
  const track = miniGame.querySelector("#precisionTrack");
  if (!track) return;

  function frame() {
    if (state.game?.type !== "precision" || !document.body.contains(track)) {
      return;
    }
    const progress = Math.max(
      0,
      Math.min(1, (serverNow() - state.game.startAt) / 6100),
    );
    track.style.setProperty("--position", (progress * 100).toFixed(2));
    if (progress < 1) {
      state.animationFrame = requestAnimationFrame(frame);
    }
  }
  state.animationFrame = requestAnimationFrame(frame);
}

function updatePrecisionLock(message) {
  if (state.game?.type !== "precision") {
    return;
  }
  state.game.locks = message.locks;
  if (message.player === state.you) {
    sounds.lock();
    vibrate(12);
  }
  const lane = miniGame.querySelector(
    `.precision-player[data-action="game-input"]`,
  );
  if (message.player === state.you) {
    lane?.classList.add("is-locked");
  }
  const readout = miniGame.querySelector(
    `[data-readout="${message.player}"]`,
  );
  if (readout) readout.textContent = message.position;
  const status = miniGame.querySelector("#precisionStatus");
  const name = state.room.players[message.player]?.name || "玩家";
  if (status) status.textContent = `${name} 已经锁定 ${message.position}`;
}

function playerName(slot) {
  return (
    state.room?.players?.[slot]?.name ||
    (slot === "a" ? "玩家一" : "玩家二")
  );
}

function playerKey(slot) {
  return slot === "a" ? "A" : "L";
}

function stopDiceRoller() {
  if (state.diceRoller !== null && state.diceRoller !== undefined) {
    window.clearInterval(state.diceRoller);
    state.diceRoller = null;
  }
}

function animateRollingDice() {
  stopDiceRoller();
  if (state.game?.type !== "dice") {
    return;
  }
  if (!miniGame.querySelector('[data-die-rolling="true"]')) {
    return;
  }
  state.diceRoller = window.setInterval(() => {
    if (state.game?.type !== "dice") {
      stopDiceRoller();
      return;
    }
    const rollingDice = miniGame.querySelectorAll(
      '[data-die-rolling="true"]',
    );
    if (!rollingDice.length) {
      stopDiceRoller();
      return;
    }
    for (const die of rollingDice) {
      const face = 1 + Math.floor(Math.random() * 6);
      die.innerHTML = DICE_PIPS[face]
        .map((position) => `<i class="pip-${position}"></i>`)
        .join("");
    }
  }, 85);
}

function dieMarkup(slot, game) {
  const isYou = state.you === slot;
  const rolling = Boolean(game.rolling?.[slot]);
  const value = game.rolls?.[slot] ?? null;
  const fresh = !rolling && game.freshRoll === slot;
  const shownValue = rolling ? 1 + Math.floor(Math.random() * 6) : value;
  const pips = shownValue
    ? DICE_PIPS[shownValue]
        .map((position) => `<i class="pip-${position}"></i>`)
        .join("")
    : "<b>?</b>";
  const interactive =
    isYou && value === null && !rolling && !game.resolving;
  const stateClass = rolling ? "is-rolling" : value ? "is-rolled" : "";
  return `
    <div
      class="die-card ${isYou ? "is-you" : "is-opponent"} ${stateClass} ${fresh ? "is-fresh" : ""}"
      ${interactive ? 'data-action="game-input" role="button" tabindex="0"' : ""}
      aria-label="${escapeHTML(playerName(slot))}的色子${rolling ? "，正在滚动" : value ? ` ${value} 点` : "，尚未摇出"}"
    >
      <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
      <div class="die ${rolling ? "is-rolling" : value ? "is-face" : "is-empty"}" ${rolling ? 'data-die-rolling="true"' : ""}>${pips}</div>
      <span class="die-caption">${
        rolling
          ? isYou
            ? "你的色子正在滚动…"
            : "对方正在摇色子…"
          : value
            ? `${value} 点${fresh ? " · 刚刚摇出" : ""}${fresh && game.autoRolled ? " · 超时自动摇出" : ""}`
            : isYou
              ? `按 ${playerKey(slot)} 或点这里摇色子`
              : game.resolving
                ? "等待重新开摇"
                : "等待对方摇色子"
      }</span>
    </div>
  `;
}

function diceStatusText(game) {
  const otherSlot = state.you === "a" ? "b" : "a";
  const mine = game.rolls?.[state.you];
  const other = game.rolls?.[otherSlot];
  const mineRolled = mine !== null && mine !== undefined;
  const otherRolled = other !== null && other !== undefined;
  const myRolling = Boolean(game.rolling?.[state.you]);
  const otherRolling = Boolean(game.rolling?.[otherSlot]);
  if (game.resolving) {
    return {
      title: `平局！两边都是 ${mine} 点`,
      sub: "别急，色子会自动重摇一轮",
    };
  }
  if (myRolling && otherRolling) {
    return {
      title: "两颗色子都在滚动…",
      sub: "落定之前谁也不能再摇",
    };
  }
  if (myRolling) {
    return {
      title: "你的色子正在滚动…",
      sub: otherRolled
        ? `对方已经摇出 ${other} 点，看看你的手气`
        : "马上落定，看看会摇出几点",
    };
  }
  if (otherRolling) {
    return {
      title: "对方正在摇色子…",
      sub: mineRolled
        ? `你已经摇出 ${mine} 点，等对方的色子落定`
        : "等对方的色子落定",
    };
  }
  if (mineRolled && !otherRolled) {
    return {
      title: `你摇出了 ${mine} 点`,
      sub: "等对方落定，点数大的获胜",
    };
  }
  if (!mineRolled && otherRolled) {
    return {
      title: `对方摇出了 ${other} 点`,
      sub: `轮到你摇色子，按 ${playerKey(state.you)} 或点自己的色子`,
    };
  }
  return {
    title: "摇出你的点数，大的获胜",
    sub: game.tieRounds
      ? `已经重摇 ${game.tieRounds} 次，这次会分出胜负吗`
      : "平局会自动重摇，直到分出大小",
  };
}

function renderDice(message) {
  stopDiceRoller();
  const game = message.game;
  const status = diceStatusText(game);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="dice-field">
          <div class="dice-arena">
            ${dieMarkup("a", game)}
            <div class="dice-versus">
              <span>VS</span>
              <small>点数大者胜</small>
            </div>
            ${dieMarkup("b", game)}
          </div>
          <div class="field-status" id="diceStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, sendGameInput);
  animateRollingDice();
}

function rpsHandView(slot, game) {
  if (game.resolving && game.picks?.[slot]) {
    return { ...RPS_META[game.picks[slot]] };
  }
  const locked = Boolean(game.locked?.[slot] || game.picks?.[slot]);
  if (!locked) {
    return null;
  }
  if (slot === state.you && state.pendingChoice) {
    return { ...RPS_META[state.pendingChoice] };
  }
  return { symbol: "？", label: "已锁定" };
}

function rpsStatusText(game) {
  const otherSlot = state.you === "a" ? "b" : "a";
  const mineLocked = Boolean(game.locked?.[state.you] || game.picks?.[state.you]);
  const otherLocked = Boolean(game.locked?.[otherSlot] || game.picks?.[otherSlot]);
  if (game.resolving) {
    const matchup = `${RPS_META[game.picks.a].label} 对 ${RPS_META[game.picks.b].label}`;
    if (game.tie) {
      return {
        title: "平局！你们出了同样的手势",
        sub: "稍等片刻，马上重新出招",
      };
    }
    if (game.winner === state.you) {
      return { title: "这一手你赢了！", sub: `${matchup}，漂亮` };
    }
    return { title: "这一手被对方拿下", sub: `${matchup}，下一手赢回来` };
  }
  if (mineLocked && !otherLocked) {
    return { title: "你已经出招", sub: "手势已隐藏，等对方也亮出来" };
  }
  if (!mineLocked && otherLocked) {
    return { title: "对方已经出招", sub: "轮到你选一个手势，两人同时揭晓" };
  }
  return {
    title: "选一个手势，同时亮出来",
    sub: "石头胜剪刀 · 剪刀胜布 · 布胜石头",
  };
}

function renderRps(message) {
  const game = message.game;
  const mineLocked = Boolean(
    game.locked?.[state.you] ||
      game.picks?.[state.you] ||
      state.pendingChoice,
  );
  const revealed = Boolean(game.resolving);
  const buttons = Object.entries(RPS_META)
    .map(([value, meta]) => {
      const selected =
        !revealed &&
        (state.pendingChoice === value ||
          game.picks?.[state.you] === value);
      const winning =
        revealed &&
        game.winner === state.you &&
        game.picks?.[state.you] === value;
      const losing =
        revealed &&
        game.winner &&
        game.winner !== state.you &&
        game.picks?.[state.you] === value;
      return `
        <button
          type="button"
          class="rps-choice ${selected ? "is-selected" : ""} ${winning ? "is-winning" : ""} ${losing ? "is-losing" : ""}"
          data-action="rps-pick"
          data-choice="${value}"
          ${mineLocked || revealed ? "disabled" : ""}
        >
          <span class="rps-symbol" aria-hidden="true">${meta.symbol}</span>
          <strong>${meta.label}</strong>
          <small>按键 ${meta.hint}</small>
        </button>
      `;
    })
    .join("");
  const hand = (slot) => {
    const isYou = state.you === slot;
    const view = rpsHandView(slot, game);
    const shown = Boolean(game.resolving && game.picks?.[slot]);
    const winner = shown && game.winner === slot;
    const tie = shown && game.tie;
    return `
      <div class="rps-hand rps-hand-${slot} ${isYou ? "is-you" : "is-opponent"} ${winner ? "is-winner" : ""} ${tie ? "is-tie" : ""}">
        <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
        <strong class="rps-hand-symbol ${shown ? "is-revealed" : ""}">${view ? view.symbol : "…"}</strong>
        <small>${view ? escapeHTML(view.label) : "等待选择"}</small>
      </div>
    `;
  };
  const status = rpsStatusText(game);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="rps-field">
          <div class="rps-arena">
            ${hand("a")}
            <div class="rps-versus">VS</div>
            ${hand("b")}
          </div>
          <div class="rps-choices" role="group" aria-label="选择你的手势">
            ${buttons}
          </div>
          <div class="field-status" id="rpsStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function coinPickText(slot, game) {
  if (game.resolving && game.picks?.[slot]) {
    return COIN_META[game.picks[slot]].label;
  }
  if (slot === state.you && state.pendingChoice) {
    return COIN_META[state.pendingChoice].label;
  }
  const locked = Boolean(game.locked?.[slot] || game.picks?.[slot]);
  return locked ? "已猜好" : "等待选择";
}

function coinStatusText(game) {
  const otherSlot = state.you === "a" ? "b" : "a";
  const mineLocked = Boolean(game.locked?.[state.you] || game.picks?.[state.you]);
  const otherLocked = Boolean(game.locked?.[otherSlot] || game.picks?.[otherSlot]);
  if (game.resolving) {
    const faceLabel = COIN_META[game.face]?.label || "未知";
    if (game.tie) {
      return {
        title: `硬币落在「${faceLabel}」`,
        sub: "你们想到一块去了，稍等片刻重新抛一次",
      };
    }
    if (game.winner === state.you) {
      return {
        title: `猜中了！硬币落在「${faceLabel}」`,
        sub: "今晚的手气站在你这边",
      };
    }
    return {
      title: `差一点，硬币落在「${faceLabel}」`,
      sub: "这一枚归对方，下一局再赢回来",
    };
  }
  if (mineLocked && !otherLocked) {
    return { title: "你已经猜好了", sub: "选择已锁定，等对方也猜一面" };
  }
  if (!mineLocked && otherLocked) {
    return {
      title: "对方已经猜好了",
      sub: "轮到你猜正反，两个人的选择会同时揭晓",
    };
  }
  return {
    title: "猜一猜，硬币会落在哪一面？",
    sub: "两人猜得不一样时，猜中的一方获胜；猜成一样就重抛",
  };
}

function renderCoin(message) {
  const game = message.game;
  const mineLocked = Boolean(
    game.locked?.[state.you] ||
      game.picks?.[state.you] ||
      state.pendingChoice,
  );
  const revealed = Boolean(game.resolving && game.face);
  const face = revealed ? COIN_META[game.face] : null;
  const buttons = Object.entries(COIN_META)
    .map(([value, meta]) => {
      const selected =
        !revealed &&
        (state.pendingChoice === value ||
          game.picks?.[state.you] === value);
      const matched =
        revealed &&
        game.winner === state.you &&
        game.picks?.[state.you] === value;
      const lost =
        revealed &&
        game.winner &&
        game.winner !== state.you &&
        game.picks?.[state.you] === value;
      return `
        <button
          type="button"
          class="coin-choice ${selected ? "is-selected" : ""} ${matched ? "is-winning" : ""} ${lost ? "is-losing" : ""}"
          data-action="coin-pick"
          data-choice="${value}"
          ${mineLocked || revealed ? "disabled" : ""}
        >
          <span class="coin-choice-glyph" aria-hidden="true">${meta.glyph}</span>
          <strong>${meta.label}</strong>
          <small>按键 ${value === "heads" ? "1" : "2"}</small>
        </button>
      `;
    })
    .join("");
  const status = coinStatusText(game);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="coin-field">
          <div class="coin-battle">
            <div class="coin-player coin-player-a ${revealed && game.winner === "a" ? "is-winner" : ""}">
              <span class="lane-player">${escapeHTML(playerName("a"))}${state.you === "a" ? " · 你" : ""}</span>
              <b>${coinPickText("a", game)}</b>
            </div>
            <div class="coin-stage">
              <div class="coin ${revealed ? "is-revealed" : ""} ${game.face || ""}">${face ? face.glyph : "?"}</div>
              <span class="coin-caption">${revealed ? `硬币落在 ${face.label}` : "两人猜完后抛出"}</span>
            </div>
            <div class="coin-player coin-player-b ${revealed && game.winner === "b" ? "is-winner" : ""}">
              <span class="lane-player">${escapeHTML(playerName("b"))}${state.you === "b" ? " · 你" : ""}</span>
              <b>${coinPickText("b", game)}</b>
            </div>
          </div>
          <div class="coin-choices" role="group" aria-label="猜硬币正反面">
            ${buttons}
          </div>
          <div class="field-status" id="coinStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function quizPlayerState(slot, game) {
  const revealed = Boolean(game.resolving);
  const isYou = state.you === slot;
  const locked = Boolean(
    game.locked?.[slot] || (isYou && state.pendingChoice !== null),
  );
  if (revealed && game.winner === slot) {
    return { text: "答对了", tone: "is-correct" };
  }
  if (!revealed) {
    return locked
      ? { text: "已作答", tone: "is-locked" }
      : { text: "思考中", tone: "" };
  }
  if (locked) {
    return { text: "答错了", tone: "is-wrong" };
  }
  return { text: game.timeout ? "没来得及" : "没作答", tone: "is-wrong" };
}

function quizStatusText(game) {
  if (!game.prompt) {
    return { title: "正在出题…", sub: "第一道题马上出现" };
  }
  const answerText = game.options?.[game.correctIndex];
  if (game.resolving) {
    const answerLine =
      answerText !== undefined ? `正确答案是 ${answerText}` : "答案已经揭晓";
    if (game.winner === state.you) {
      return { title: "答对了！", sub: `${answerLine}，这一局归你` };
    }
    if (game.winner) {
      return { title: "对方抢先答对了", sub: answerLine };
    }
    if (game.timeout) {
      return { title: "时间到，没人答对", sub: `${answerLine}，马上换下一题` };
    }
    return { title: "两个人都选错了", sub: `${answerLine}，下一题再抢` };
  }
  const otherSlot = state.you === "a" ? "b" : "a";
  if (game.locked?.[state.you] || state.pendingChoice !== null) {
    return {
      title: "这道题你已经作答",
      sub: "答错的话这道题就不能再按了，等结果揭晓",
    };
  }
  if (game.locked?.[otherSlot]) {
    return {
      title: "对方选错了，这道题交给你",
      sub: "慢慢算，答对就能直接赢下这一局",
    };
  }
  return {
    title: `第 ${game.index} / ${game.maxQuestions} 题`,
    sub: "按 1–4 或点击选项抢答，选错会失去这道题的作答机会",
  };
}

function renderQuiz(message) {
  const game = message.game;
  const revealed = Boolean(
    game.resolving &&
      game.correctIndex !== null &&
      game.correctIndex !== undefined,
  );
  const mineLocked = Boolean(
    game.locked?.[state.you] || state.pendingChoice !== null,
  );
  const chosen =
    state.quizPicks?.[state.you] ??
    state.pendingChoice ??
    null;
  const options = (game.options || [])
    .map((value, index) => {
      const correct = revealed && index === game.correctIndex;
      const wrong =
        !correct &&
        ((game.locked?.[state.you] && state.quizPicks?.[state.you] === index) ||
          (revealed && chosen === index));
      const selected = !correct && !wrong && chosen === index;
      return `
        <button
          type="button"
          class="quiz-option ${correct ? "is-correct" : ""} ${wrong ? "is-wrong" : ""} ${selected ? "is-selected" : ""}"
          data-action="quiz-pick"
          data-choice="${index}"
          ${!game.prompt || mineLocked || revealed ? "disabled" : ""}
        >
          <kbd>${index + 1}</kbd>
          <strong>${escapeHTML(String(value))}</strong>
        </button>
      `;
    })
    .join("");
  const placeholderOptions = [0, 1, 2, 3]
    .map(
      (index) =>
        `<div class="quiz-option is-placeholder"><kbd>${index + 1}</kbd><strong>·</strong></div>`,
    )
    .join("");
  const playerChip = (slot) => {
    const isYou = state.you === slot;
    const view = quizPlayerState(slot, game);
    return `
      <div class="quiz-player ${isYou ? "is-you" : ""} ${view.tone}">
        <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
        <b>${view.text}</b>
      </div>
    `;
  };
  const status = quizStatusText(game);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="quiz-field">
          <div class="quiz-card">
            <div class="quiz-meta">
              <span>第 ${Math.max(1, game.index || 1)} / ${game.maxQuestions || 3} 题</span>
              <span>QUICK MATH · 4 选 1</span>
            </div>
            <div class="quiz-prompt">${game.prompt ? `${escapeHTML(game.prompt)} <em>= ?</em>` : "准备出题…"}</div>
            <div class="quiz-options" role="group" aria-label="答案选项">
              ${options || placeholderOptions}
            </div>
          </div>
          <div class="quiz-players">
            ${playerChip("a")}
            ${playerChip("b")}
          </div>
          <div class="field-status" id="quizStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function opponentOf(slot) {
  return slot === "a" ? "b" : "a";
}

function memoryStatusText(game) {
  if (!game.inputOpen) {
    return {
      title: game.length ? "盯紧灯光，记住顺序" : "灯光马上开始",
      sub: game.length
        ? `一共 ${game.length} 束光，熄灭后轮到你复现`
        : "准备好你的眼睛",
    };
  }
  const frozenFor = (game.lockUntil?.[state.you] || 0) - Date.now();
  if (frozenFor > 0) {
    return {
      title: "按错了，从头再来",
      sub: `别着急，约 ${Math.max(1, Math.ceil(frozenFor / 1000))} 秒后自动解冻`,
    };
  }
  const other = opponentOf(state.you);
  const theirs = game.progress?.[other] || 0;
  return {
    title: `轮到你了，按顺序点亮 ${game.length} 盏灯`,
    sub: `按 1–4 或点击灯阵，按错会从头再来 · 对手进度 ${theirs}/${game.length}`,
  };
}

function renderMemory(message) {
  stopAnimation();
  const game = message.game;
  const inputOpen = Boolean(game.inputOpen);
  const lights = MEMORY_LIGHTS.map(
    (light, index) => `
      <button
        type="button"
        class="memory-light tone-${light.tone} ${inputOpen ? "is-open" : ""}"
        data-action="memory-pick"
        data-choice="${index}"
        ${inputOpen ? "" : "disabled"}
        aria-label="${light.label}灯，按键 ${index + 1}"
      >
        <span class="memory-glyph" aria-hidden="true">${light.glyph}</span>
        <strong>${light.label}</strong>
        <small>按键 ${index + 1}</small>
      </button>
    `,
  ).join("");
  const playerChip = (slot) => {
    const isYou = state.you === slot;
    const progress = game.progress?.[slot] || 0;
    const total = game.length || 4;
    const frozen =
      inputOpen &&
      isYou &&
      Date.now() < (game.lockUntil?.[slot] || 0);
    const pips = Array.from(
      { length: total },
      (_, index) => `<i class="${index < progress ? "is-lit" : ""}"></i>`,
    ).join("");
    return `
      <div class="memory-player ${isYou ? "is-you" : ""} ${frozen ? "is-frozen" : ""}">
        <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
        <div class="memory-pips" aria-label="已记住 ${progress} / ${total} 步">${pips}</div>
        <b>${progress} / ${total}</b>
      </div>
    `;
  };
  const status = memoryStatusText(game);
  const clicks = game.clicks?.[state.you] || [];
  const sequenceChips = Array.from(
    { length: game.length || 0 },
    (_, index) => {
      const light = MEMORY_LIGHTS[clicks[index]];
      return light
        ? `<span class="memory-click is-filled tone-${light.tone}">${light.glyph}</span>`
        : `<span class="memory-click ${index === clicks.length && inputOpen ? "is-next" : ""}">·</span>`;
    },
  ).join("");
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="memory-field">
          <div class="memory-lights">${lights}</div>
          <div class="memory-clicks" id="memoryClicks" aria-label="你的点击顺序">
            <span class="memory-clicks-label">你的点击顺序</span>
            <div class="memory-click-row">${sequenceChips}</div>
          </div>
          <div class="memory-players">
            ${playerChip("a")}
            ${playerChip("b")}
          </div>
          <div class="field-status" id="memoryStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function oddStatusText(game) {
  const other = opponentOf(state.you);
  const mine = Boolean(game.locked?.[state.you]);
  const otherLocked = Boolean(game.locked?.[other]);
  if (game.resolving) {
    if (game.winner === state.you) {
      return {
        title: "眼力不错，就是它！",
        sub: `第 ${game.boardIndex} 张图归你`,
      };
    }
    if (game.winner) {
      return {
        title: "对方先找到了异类",
        sub: `第 ${game.boardIndex} 张图归对方`,
      };
    }
    return {
      title: "这一张没人指认成功",
      sub: "正确答案已经标出，下一张图马上来",
    };
  }
  if (!game.cells?.length) {
    return { title: "正在铺开图案…", sub: "准备好你的眼睛" };
  }
  if (mine) {
    return {
      title: "点错了，这一题被冻结",
      sub: "等对方作答；如果对方也点错，就会直接换下一张",
    };
  }
  if (otherLocked) {
    return {
      title: "对方点错了，机会来到你手里",
      sub: "找到唯一不一样的那一个，点它！",
    };
  }
  return {
    title: `第 ${game.boardIndex} / ${game.maxBoards} 张 · 找出异类`,
    sub: "三局两胜，先指认成功的人拿下这一张；点错会被冻结",
  };
}

function renderOdd(message) {
  const game = message.game;
  const cells = game.cells?.length ? game.cells : Array(25).fill("");
  const chosen = state.pendingChoice;
  const pickedWrong = state.oddPicks?.[state.you];
  const grid = cells
    .map((symbol, index) => {
      const revealed = Boolean(
        game.resolving && game.revealedIndex === index,
      );
      const wrong =
        !revealed &&
        (pickedWrong === index ||
          (game.resolving &&
            chosen === index &&
            index !== game.revealedIndex));
      const selected =
        !game.resolving && chosen === index && pickedWrong !== index;
      const locked =
        !game.cells?.length ||
        game.resolving ||
        game.locked?.[state.you] ||
        chosen !== null;
      return `
        <button
          type="button"
          class="odd-cell ${revealed ? "is-correct" : ""} ${wrong ? "is-wrong" : ""} ${selected ? "is-selected" : ""}"
          data-action="odd-pick"
          data-choice="${index}"
          ${locked ? "disabled" : ""}
          aria-label="第 ${Math.floor(index / 5) + 1} 行第 ${(index % 5) + 1} 列"
        >
          <span aria-hidden="true">${escapeHTML(symbol)}</span>
        </button>
      `;
    })
    .join("");
  const chip = (slot) => {
    const isYou = state.you === slot;
    const wins = game.boardWins?.[slot] || 0;
    const locked = Boolean(
      game.locked?.[slot] || (isYou && chosen !== null),
    );
    const wrongPick = state.oddPicks?.[slot];
    const stateText = game.resolving
      ? game.winner === slot
        ? "拿下这张"
        : "等待下一张"
      : locked
        ? wrongPick !== null && wrongPick !== undefined
          ? "点错了"
          : "已作答"
        : "寻找中";
    const pips = Array.from(
      { length: 2 },
      (_, index) => `<i class="${index < wins ? "is-won" : ""}"></i>`,
    ).join("");
    return `
      <div class="odd-player ${isYou ? "is-you" : ""}">
        <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
        <div class="odd-pips">${pips}</div>
        <b>${stateText}</b>
      </div>
    `;
  };
  const status = oddStatusText(game);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="odd-field">
          <div class="odd-players">
            ${chip("a")}
            ${chip("b")}
          </div>
          <div class="odd-grid ${game.resolving ? "is-revealed" : ""}">
            ${grid}
          </div>
          <div class="field-status" id="oddStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function cardMarkup(card, hidden = false) {
  if (hidden) {
    return '<span class="playing-card is-back" aria-hidden="true"><i>?</i></span>';
  }
  const red = card.suit === "♥" || card.suit === "♦";
  return `
    <span class="playing-card ${red ? "is-red" : ""}" aria-label="${card.rank}${card.suit}">
      <b>${card.rank}</b>
      <i>${card.suit}</i>
    </span>
  `;
}

function blackjackStatusText(view) {
  if (view.pendingAction) {
    return view.pendingAction === "hit"
      ? { title: "正在发牌…", sub: "这张牌马上揭晓" }
      : { title: "你选择了停牌", sub: "等对方完成手牌后一起摊牌" };
  }
  if (view.result) {
    if (view.result.draw) {
      return { title: "双方都爆牌了", sub: view.result.detail };
    }
    if (view.result.winner === state.you) {
      return { title: "这一局你赢了！", sub: view.result.detail };
    }
    return { title: "这一局对方赢了", sub: view.result.detail };
  }
  if (view.revealed) {
    return {
      title: "摊牌！",
      sub: `你 ${view.total} 点 · 对方 ${view.opponentTotal} 点`,
    };
  }
  if (!view.hand?.length) {
    return {
      title: "正在发牌…",
      sub: "每人两张牌，尽量接近 21 点，超过就爆牌",
    };
  }
  if (!view.canAct) {
    if (view.bust) {
      return {
        title: `爆牌了（${view.total} 点）`,
        sub: "等对方完成手牌后一起摊牌",
      };
    }
    if (view.stand) {
      return {
        title: `你已停牌，${view.total} 点`,
        sub:
          view.opponentStand || view.opponentBust
            ? "马上摊牌…"
            : "等对方决定要牌还是停牌",
      };
    }
  }
  const hint =
    view.total >= 17
      ? "点数不低，可以考虑停牌"
      : view.total <= 11
        ? "很安全，可以放心要牌"
        : "再要一张有爆牌风险，自己拿主意";
  return {
    title: `你的手牌是 ${view.total} 点`,
    sub: `按 H 要牌 · 空格停牌 · ${hint}`,
  };
}

function renderBlackjack() {
  const view = state.blackjack || {
    you: state.you,
    hand: [],
    total: 0,
    opponentCount: 0,
    opponentCards: null,
    opponentTotal: null,
    stand: false,
    opponentStand: false,
    bust: false,
    opponentBust: false,
    revealed: false,
    canAct: false,
    result: null,
  };
  const seat = (slot) => {
    const isYou = state.you === slot;
    const cards = isYou
      ? view.hand || []
      : view.revealed && view.opponentCards
        ? view.opponentCards
        : [];
    const hiddenCount = isYou
      ? 0
      : view.revealed
        ? 0
        : view.opponentCount || 0;
    const total = isYou
      ? view.total ?? 0
      : view.revealed
        ? view.opponentTotal ?? 0
        : null;
    const bust = isYou ? view.bust : view.opponentBust;
    const stand = isYou ? view.stand : view.opponentStand;
    const badge = bust
      ? "爆牌"
      : stand
        ? "已停牌"
        : isYou && view.canAct
          ? "行动中"
          : !isYou && hiddenCount
            ? "思考中"
            : "";
    const cardHtml =
      cards.map((card) => cardMarkup(card)).join("") +
      Array.from({ length: hiddenCount }, () => cardMarkup(null, true)).join("");
    const cardsOrPlaceholder =
      cardHtml || '<span class="bj-empty">等待发牌…</span>';
    return `
      <div class="bj-seat bj-seat-${slot} ${isYou ? "is-you" : ""} ${bust ? "is-bust" : ""} ${view.result?.winner === slot ? "is-winner" : ""}">
        <div class="bj-seat-head">
          <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
          <em class="bj-badge">${badge}</em>
        </div>
        <div class="bj-cards">${cardsOrPlaceholder}</div>
        <div class="bj-total">
          <span>点数</span>
          <b>${total === null ? "?" : total}</b>
        </div>
      </div>
    `;
  };
  const canAct = Boolean(view.canAct && !view.pendingAction);
  const status = blackjackStatusText(view);
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(state.mode)}
      <div class="playfield">
        <div class="bj-field">
          <div class="bj-table">
            ${seat("a")}
            ${seat("b")}
          </div>
          <div class="bj-actions">
            <button class="bj-hit-button" type="button" data-action="bj-hit" ${canAct ? "" : "disabled"}>
              <span>要牌</span>
              <small>H</small>
            </button>
            <button class="bj-stand-button" type="button" data-action="bj-stand" ${canAct ? "" : "disabled"}>
              <span>停牌</span>
              <small>空格</small>
            </button>
          </div>
          <div class="field-status" id="bjStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function moleStatusText(game) {
  if (!game.live) {
    const left = Math.max(1, Math.ceil((game.startAt - serverNow()) / 1000));
    return {
      title: "准备挥锤，地鼠马上出洞",
      sub: `还有 ${left} 秒开始，九个洞口随机冒头`,
    };
  }
  return {
    title: "快敲！谁点中的地鼠更多",
    sub: "地鼠只停留一小会儿，看准再点自己的洞口；同一只地鼠两人都能各得 1 分",
  };
}

function renderMole(message) {
  stopAnimation();
  const game = message.game;
  const active = game.active;
  const hit = Boolean(active && game.hitMoleId === active.id);
  const miss = game.miss && game.live ? game.miss : null;
  const holes = Array.from({ length: 9 }, (_, index) => {
    const hasMole = Boolean(game.live && active && active.hole === index);
    const isMiss = Boolean(miss && miss.hole === index);
    const isHit = hasMole && hit;
    return `
      <button
        type="button"
        class="mole-hole ${hasMole ? "has-mole" : ""} ${isHit ? "is-hit" : ""} ${isMiss ? "is-miss" : ""}"
        data-action="mole-pick"
        data-choice="${index}"
        ${game.live ? "" : "disabled"}
        aria-label="第 ${Math.floor(index / 3) + 1} 行第 ${(index % 3) + 1} 个洞口${hasMole ? "，有地鼠" : ""}"
      >
        <span class="mole-rim" aria-hidden="true"></span>
        ${hasMole ? '<span class="mole-face" aria-hidden="true">🐹</span>' : ""}
        ${isHit ? '<span class="mole-pop" aria-hidden="true">+1</span>' : ""}
        ${isMiss ? '<span class="mole-pop is-miss" aria-hidden="true">MISS</span>' : ""}
      </button>
    `;
  }).join("");
  const chip = (slot) => {
    const isYou = state.you === slot;
    return `
      <div class="mole-player ${isYou ? "is-you" : ""}">
        <span class="lane-player">${escapeHTML(playerName(slot))}${isYou ? " · 你" : ""}</span>
        <b data-mole-count="${slot}">${game.hits?.[slot] || 0}</b>
        <small>只</small>
      </div>
    `;
  };
  const status = moleStatusText(game);
  const center = game.live
    ? '<div class="mole-go-badge">敲！</div>'
    : `<div class="countdown mole-countdown" id="moleCountdown">${Math.max(1, Math.ceil((game.startAt - serverNow()) / 1000))}</div>`;
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="mole-field">
          <div class="mole-score-row">
            ${chip("a")}
            ${center}
            ${chip("b")}
          </div>
          <div class="mole-board ${game.live ? "is-live" : ""}">
            ${holes}
          </div>
          <div class="field-status" id="moleStatus">
            ${escapeHTML(status.title)}
            <span>${escapeHTML(status.sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
  if (!game.live) {
    animateMoleCountdown();
  }
}

function animateMoleCountdown() {
  stopAnimation();
  if (state.game?.type !== "mole" || state.game.live) {
    return;
  }
  const countdown = miniGame.querySelector("#moleCountdown");
  if (!countdown) {
    return;
  }
  let lastLabel = countdown.textContent;
  function frame() {
    if (
      state.game?.type !== "mole" ||
      state.game.live ||
      !document.body.contains(countdown)
    ) {
      return;
    }
    const label = String(
      Math.max(1, Math.ceil((state.game.startAt - serverNow()) / 1000)),
    );
    if (label !== lastLabel) {
      lastLabel = label;
      countdown.textContent = label;
      sounds.countdown();
    }
    state.animationFrame = requestAnimationFrame(frame);
  }
  state.animationFrame = requestAnimationFrame(frame);
}

function renderTictactoe(message) {
  const game = message.game;
  const myMark = game.marks?.[state.you] || "X";
  const myTurn = game.turn === state.you && !game.resolving;
  const order = game.order || { a: [], b: [] };
  const nextExpire =
    game.turn && (order[game.turn]?.length || 0) >= 3
      ? order[game.turn][0]
      : null;
  const cells = (game.board || Array(9).fill(null))
    .map((value, index) => {
      const isWin = Boolean(game.winningLine?.includes(index));
      const isExpiring = index === nextExpire && value !== null;
      const mark = value ? game.marks[value] : "";
      const playable = myTurn && value === null && !game.winner;
      return `
        <button
          type="button"
          class="tic-cell ${value ? `is-${value}` : ""} ${isWin ? "is-win" : ""} ${isExpiring ? "is-expiring" : ""} ${playable ? "is-playable" : ""}"
          data-action="tic-pick"
          data-choice="${index}"
          ${playable ? "" : "disabled"}
          aria-label="第 ${Math.floor(index / 3) + 1} 行第 ${(index % 3) + 1} 列${value ? `，已落 ${mark}` : "，空位"}${isExpiring ? "，下一手会消失" : ""}"
        >
          ${value ? `<span class="tic-mark">${escapeHTML(mark)}</span>` : `<span class="tic-hint">${index + 1}</span>`}
        </button>
      `;
    })
    .join("");
  let title;
  let sub;
  if (game.winner) {
    title =
      game.winner === state.you ? "三子连线，你赢了！" : "对方先连成了三子";
    sub = `${playerName(game.winner)} 用 ${game.marks?.[game.winner] || ""} 连成一线`;
  } else if (game.resolving) {
    title = "最后一步已经落定…";
    sub = "胜负马上揭晓";
  } else if (myTurn) {
    title = `轮到你了，你执 ${myMark}`;
    sub =
      nextExpire !== null
        ? "按 1–9 或点击空格落子 · 虚线框里的旧棋子落下时会消失"
        : "按 1–9 或点击空格落子，先连成三子者胜";
  } else {
    title = `等 ${playerName(game.turn)} 落子`;
    sub = `你执 ${myMark}，对方超时会由系统自动落子`;
  }
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="tic-field">
          <div class="board-meta">
            <span>${playerName(game.firstPlayer)} 先手 · 轮转制</span>
            <span>每人最多同时保留 3 枚棋子</span>
          </div>
          <div class="tic-board ${game.resolving ? "is-finished" : ""}">
            ${cells}
          </div>
          <div class="field-status" id="ticStatus">
            ${escapeHTML(title)}
            <span>${escapeHTML(sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function renderGomoku(message) {
  const game = message.game;
  const size = game.size || 11;
  const myMark = game.marks?.[state.you] || "黑";
  const myTurn = game.turn === state.you && !game.resolving;
  const cells = (game.board || Array(size * size).fill(null))
    .map((value, index) => {
      const isWin = Boolean(game.winningLine?.includes(index));
      const isLast = game.lastMove === index;
      const playable = myTurn && value === null && !game.winner;
      const mark = value ? game.marks[value] : "";
      return `
        <button
          type="button"
          class="gomoku-cell ${value ? `has-${value}` : ""} ${isWin ? "is-win" : ""} ${isLast ? "is-last" : ""} ${playable ? "is-playable" : ""}"
          data-action="gomoku-pick"
          data-choice="${index}"
          ${playable ? "" : "disabled"}
          aria-label="第 ${Math.floor(index / size) + 1} 行第 ${(index % size) + 1} 列${value ? `，${mark}子` : "，空位"}"
        >
          ${value ? `<span class="stone stone-${value}" aria-hidden="true"></span>` : ""}
        </button>
      `;
    })
    .join("");
  let title;
  let sub;
  if (game.winner) {
    title = game.winner === state.you ? "五子连珠，你赢了！" : "对方先连成了五子";
    sub = `${playerName(game.winner)} 执${game.marks[game.winner]}获胜 · 共落子 ${game.moves} 手`;
  } else if (game.resolving) {
    title = "胜负已分…";
    sub = "马上进入结算";
  } else if (myTurn) {
    title = `轮到你了，你执${myMark}子`;
    sub = "点击棋盘空位落子，先在横、竖或斜线上连成五子者胜";
  } else {
    title = `等 ${playerName(game.turn)} 落子`;
    sub = `你执${myMark}子，对方超过 15 秒未落子会由系统代下一手`;
  }
  miniGame.innerHTML = `
    <div class="mode-frame gomoku-mode">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="gomoku-field">
          <div class="board-meta">
            <span>${size} × ${size} 棋盘 · 五子连珠</span>
            <span>你执${myMark === "黑" ? "黑子" : "白子"} · 第 ${game.moves || 0} 手</span>
          </div>
          <div class="gomoku-board ${game.resolving ? "is-finished" : ""}">
            ${cells}
          </div>
          <div class="field-status" id="gomokuStatus">
            ${escapeHTML(title)}
            <span>${escapeHTML(sub)}</span>
          </div>
        </div>
      </div>
    </div>
  `;
  setMiniGameActions(null, null);
}

function showGameEnd(message) {
  if (!state.room) return;
  stopAnimation();
  stopDiceRoller();
  if (message.winner === state.you) {
    sounds.win();
    vibrate([30, 40, 60]);
  } else {
    sounds.lose();
    vibrate(40);
  }
  const winnerName =
    message.winner === "tie"
      ? "势均力敌"
      : `${state.room.players[message.winner]?.name || "玩家"} 赢下本局`;
  const overlay = document.createElement("div");
  overlay.className = "result-flash";
  overlay.innerHTML = `
    <div class="result-flash-inner">
      <span>ROUND ${String(message.round).padStart(2, "0")} · FINISHED</span>
      <strong>${escapeHTML(winnerName)}</strong>
      <p>${escapeHTML(message.detail)}</p>
    </div>
  `;
  miniGame.querySelector(".result-flash")?.remove();
  miniGame.appendChild(overlay);
  state.room.players.a.score = message.scores.a;
  state.room.players.b.score = message.scores.b;
  updateRoomHeader();
}

function questionVerdictText() {
  const question = state.question;
  const winner = question.winner;
  const loser = question.loser;
  const rejected = (question.rejections || 0) >= 1;
  const loserName = state.room.players[loser]?.name || "对方";
  return {
    winnerText: `${state.room.players[winner]?.name || "赢家"} 赢下这一局。`,
    loserText:
      state.you === loser
        ? rejected
          ? "对方还不满意，请再用语音或文字认真回答一次。这是最后一次机会，之后对方只能接受。"
          : "这张真心话交给你。可以直接用语音回答，也可以写下来；对方最多可能会退回一次。"
        : rejected
          ? `你已经把 ${loserName} 的回答退回了一次，现在等对方重新作答，这次需要接受。`
          : `这张真心话交给 ${loserName}。对方可以直接用语音回答；你满意就点「满意 · 进入下一局」。`,
  };
}

function renderQuestionPicker() {
  const pick = state.questionPick;
  if (!pick) {
    return;
  }
  const isWinner = state.you === pick.winner;
  if (!isWinner) {
    miniGame.innerHTML = `
      <div class="question-layout picker-wait-layout">
        <aside class="verdict-panel">
          <span class="verdict-kicker">ROUND ${String(pick.round).padStart(2, "0")} · PICKING A QUESTION</span>
          <div class="verdict-heart" aria-hidden="true">
            <svg viewBox="0 0 64 58">
              <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
            </svg>
          </div>
          <div>
            <h2>${escapeHTML(playerName(pick.winner))} 正在挑选问题</h2>
            <p>这一题由本局获胜方来出。对方可以一直随机抽题，直到抽到想问的问题，也可以自己写一个问题。</p>
          </div>
          <div class="verdict-bottom"><i></i><span>题目确认后才会显示在这里，先休息一下</span></div>
        </aside>
        <section class="question-card picker-wait-card">
          <div class="question-top">
            <span class="question-label">QUESTION INCOMING · 等待出题</span>
            <span class="question-tag">准备中</span>
          </div>
          <div class="remote-answer-wait picker-wait">
            <span class="waiting-pulse"></span>
            <p>等待 ${escapeHTML(playerName(pick.winner))} 选定问题…</p>
            <small>对方可以反复随机抽题或自己输入，选定后会立刻展示给你；准备好后用语音回答就好。</small>
          </div>
        </section>
      </div>
    `;
    setMiniGameActions(null, null);
    return;
  }
  const candidate = pick.candidate;
  const sharp = Boolean(candidate?.sharp);
  miniGame.innerHTML = `
    <div class="question-layout picker-layout ${sharp ? "is-sharp" : ""}">
      <aside class="verdict-panel">
        <span class="verdict-kicker">ROUND ${String(pick.round).padStart(2, "0")} · YOUR QUESTION</span>
        <div class="verdict-heart" aria-hidden="true">
          <svg viewBox="0 0 64 58">
            <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
          </svg>
        </div>
        <div>
          <h2>这一局，你来出题。</h2>
          <p>可以一直随机抽题，直到抽到想问的问题；也可以自己写一个问题。只有你能看到候选题，确认后才会展示给对方。</p>
        </div>
        <div class="verdict-bottom"><i></i><span>对方正在等你出题 · 题目确认后就可以用语音回答</span></div>
      </aside>
      <section class="question-card picker-card">
        <div class="question-top">
          <span class="question-label">PICK A QUESTION · 挑选题目</span>
          <span class="question-tag">${candidate ? escapeHTML(candidate.tag) : "抽题中"}</span>
        </div>
        ${
          sharp
            ? '<div class="sharp-note"><b>SHARP</b> 这是一道比较尖锐的题，确定要问对方吗？</div>'
            : ""
        }
        <div class="picker-question" id="pickerQuestion">${
          candidate ? escapeHTML(candidate.text) : "正在随机抽题…"
        }</div>
        ${
          candidate
            ? `
              <div class="picker-meta">已随机抽 ${pick.rolls || 1} 题 · 可以继续 roll 到满意为止</div>
              <div class="picker-actions">
                <button class="punish-button picker-confirm" type="button" data-action="confirm-question">
                  <span>就这道题，问 TA</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                </button>
                <button class="review-reject-button picker-roll" type="button" data-action="roll-question">
                  <span>再随机抽一题</span>
                  <small>可以一直 roll 到满意</small>
                </button>
              </div>
            `
            : ""
        }
        <div class="picker-custom">
          <label for="customQuestionInput">或者，自己写一个想问的问题</label>
          <div class="picker-custom-row">
            <input
              id="customQuestionInput"
              type="text"
              maxlength="80"
              placeholder="写下你想问 TA 的问题…"
              autocomplete="off"
            />
            <button class="swap-button picker-custom-submit" type="button" data-action="submit-custom-question">
              <span>用这个问题</span>
              <small>直接展示给对方回答</small>
            </button>
          </div>
        </div>
      </section>
    </div>
  `;
  setMiniGameActions(null, null);
  const input = miniGame.querySelector("#customQuestionInput");
  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitCustomQuestionFromUi();
    }
  });
}

function confirmQuestionFromUi() {
  if (
    !state.questionPick ||
    state.questionPick.winner !== state.you ||
    !state.questionPick.candidate
  ) {
    return;
  }
  const button = miniGame.querySelector(".picker-confirm");
  if (!button || button.disabled) {
    return;
  }
  button.disabled = true;
  button.querySelector("span").textContent = "正在发送题目…";
  sounds.lock();
  vibrate(8);
  send({ type: "confirm_question" });
}

function rollQuestionFromUi() {
  if (!state.questionPick || state.questionPick.winner !== state.you) {
    return;
  }
  const button = miniGame.querySelector(".picker-roll");
  if (!button || button.disabled) {
    return;
  }
  button.disabled = true;
  const confirm = miniGame.querySelector(".picker-confirm");
  if (confirm) {
    confirm.disabled = true;
  }
  button.querySelector("span").textContent = "正在抽题…";
  sounds.lock();
  send({ type: "roll_question" });
}

function submitCustomQuestionFromUi() {
  if (!state.questionPick || state.questionPick.winner !== state.you) {
    return;
  }
  const input = miniGame.querySelector("#customQuestionInput");
  const text = String(input?.value || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < 2) {
    showToast("问题至少写两个字哦");
    input?.focus();
    return;
  }
  const button = miniGame.querySelector(".picker-custom-submit");
  if (button?.disabled) {
    return;
  }
  if (button) {
    button.disabled = true;
    button.querySelector("span").textContent = "正在发送…";
  }
  sounds.lock();
  vibrate(8);
  send({ type: "custom_question", text });
}

function renderQuestion() {
  const question = state.question;
  if (!question) return;
  const isLoser = state.you === question.loser;
  const rejected = (question.rejections || 0) >= 1;
  const sharp = Boolean(question.sharp);
  const verdict = questionVerdictText();

  miniGame.innerHTML = `
    <div class="question-layout ${sharp ? "is-sharp" : ""}">
      <aside class="verdict-panel">
        <span class="verdict-kicker">ROUND ${String(question.round).padStart(2, "0")} · ONLINE TRUTH</span>
        <div class="verdict-heart" aria-hidden="true">
          <svg viewBox="0 0 64 58">
            <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
          </svg>
        </div>
        <div>
          <h2>${escapeHTML(verdict.winnerText)}</h2>
          <p>${escapeHTML(verdict.loserText)}</p>
        </div>
        <div class="verdict-bottom"><i></i><span>回答先交给获胜方评价 · 每题最多退回一次</span></div>
      </aside>

      <section class="question-card" aria-labelledby="truthQuestion">
        <div class="question-top">
          <span class="question-label">${
            sharp
              ? rejected
                ? "SHARP TRUTH · 重新回答"
                : "SHARP TRUTH · 尖锐真心话"
              : rejected
                ? "RANDOM TRUTH · 重新回答"
                : "RANDOM TRUTH · 真心话"
          }</span>
          <span class="question-tag">${escapeHTML(question.tag)}</span>
        </div>
        ${
          sharp
            ? '<div class="sharp-note"><b>SHARP</b> 这道题比较直接，请认真回答，也听听对方真实的想法。</div>'
            : ""
        }
        <h3 id="truthQuestion">${escapeHTML(question.text)}</h3>
        ${
          isLoser
            ? `
              ${
                rejected
                  ? `
                    <div class="reanswer-banner" role="status">
                      <strong>对方还不满意</strong>
                      <span>请再用语音或文字认真回答一次吧。这是最后一次机会，之后对方只能接受。</span>
                    </div>
                  `
                  : ""
              }
              <div class="answer-wrap" id="answerWrap">
                <label for="truthAnswer">${rejected ? "重新写下你的回答" : "写下你的回答"}</label>
                <textarea id="truthAnswer" maxlength="180" placeholder="${rejected ? "换一个更走心的回答，这一次会直接进入对方评价……" : "写下回答，或对着语音把答案说出来……"}"></textarea>
                <span class="char-count" id="charCount">0 / 180</span>
              </div>
              <div class="question-actions">
                <div class="answer-buttons">
                  <button class="punish-button" id="submitAnswerButton" type="button">
                    <span>${rejected ? "重新提交回答" : "提交回答"}</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                  </button>
                  <button
                    class="swap-button"
                    type="button"
                    data-action="request-swap"
                    ${question.swapUsed ? "disabled" : ""}
                  >
                    <span>${question.swapUsed ? "本局已申请过换题" : "换一个问题"}</span>
                    <small>${question.swapUsed ? "需要继续回答当前问题" : "需获胜方同意 · 每局 1 次"}</small>
                  </button>
                </div>
                <p class="privacy-note">${rejected ? "这是第二次作答，对方只能选择满意；也可以直接用语音回答。" : "可以直接用语音回答；写文字时按 Ctrl / ⌘ + Enter 提交，对方最多退回一次。"}</p>
              </div>
            `
            : `
              <div class="remote-answer-wait voice-wait">
                <span class="waiting-pulse"></span>
                <p>${
                  rejected
                    ? "你选择了不满意，正在等对方重新回答"
                    : `正在听 ${escapeHTML(state.room.players[question.loser]?.name || "对方")} 回答`
                }</p>
                <small>${
                  rejected
                    ? "这是第二次回答，这次需要接受，不能再退回；对方也可以用文字补充。"
                    : "对方可以直接用语音回答；你满意就点进入下一局，不满意可以退回一次让对方重新回答。"
                }</small>
              </div>
              <div class="voice-review-actions ${rejected ? "single" : ""}">
                <button class="punish-button review-accept-button" type="button" data-action="voice-accept">
                  <span>满意 · 进入下一局</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                </button>
                ${
                  rejected
                    ? ""
                    : `
                      <button class="review-reject-button" type="button" data-action="voice-reject">
                        <span>不满意 · 请对方重新回答</span>
                        <small>每题只能用一次</small>
                      </button>
                    `
                }
              </div>
              <p class="review-hint voice-review-hint">${
                rejected
                  ? "已经退回过一次，这次需要接受对方的口头或文字回答。"
                  : "不需要等文字提交：对方用语音回答，你满意就可以直接进入下一局。"
              }</p>
            `
        }
      </section>
    </div>
  `;
  setMiniGameActions(null, null);

  if (isLoser) {
    const answer = miniGame.querySelector("#truthAnswer");
    const charCount = miniGame.querySelector("#charCount");
    const answerWrap = miniGame.querySelector("#answerWrap");
    const submit = miniGame.querySelector("#submitAnswerButton");
    answer.addEventListener("input", () => {
      charCount.textContent = `${answer.value.length} / 180`;
      answerWrap.classList.remove("is-empty-submit");
    });
    submit.addEventListener("click", () => {
      const value = answer.value.trim();
      if (!value) {
        answerWrap.classList.remove("is-empty-submit");
        void answerWrap.offsetWidth;
        answerWrap.classList.add("is-empty-submit");
        answer.focus();
        showToast("先留下一句真心话");
        return;
      }
      submit.disabled = true;
      submit.querySelector("span").textContent = "正在同步";
      send({ type: "submit_answer", answer: value });
    });
    answer.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit.click();
      }
    });
    window.setTimeout(() => answer.focus({ preventScroll: true }), 350);
  }
}

function renderSwapRequest() {
  const question = state.question;
  if (!question) {
    return;
  }
  const isWinner = state.you === question.winner;
  const isLoser = state.you === question.loser;
  const sharp = Boolean(question.sharp);
  miniGame.innerHTML = `
    <div class="question-layout swap-layout ${sharp ? "is-sharp" : ""}">
      <aside class="verdict-panel">
        <span class="verdict-kicker">ROUND ${String(question.round).padStart(2, "0")} · SWAP REQUEST</span>
        <div class="verdict-heart" aria-hidden="true">
          <svg viewBox="0 0 64 58">
            <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
          </svg>
        </div>
        <div>
          <h2>${isWinner ? "对方想换一个问题" : "换题申请已发送"}</h2>
          <p>${
            isWinner
              ? "同意后会随机换一道新问题，当前题目作废；不同意则继续回答当前问题。"
              : "等待对方回应：同意会随机换一道新问题，不同意则继续回答当前问题。"
          }</p>
        </div>
        <div class="verdict-bottom"><i></i><span>每局只能申请换题一次，需要获胜方同意</span></div>
      </aside>

      <section class="question-card swap-card">
        <div class="question-top">
          <span class="question-label">CURRENT QUESTION · 当前题目</span>
          <span class="question-tag">${escapeHTML(question.tag)}</span>
        </div>
        ${
          sharp
            ? '<div class="sharp-note"><b>SHARP</b> 这道题比较直接，请认真回答，也听听对方真实的想法。</div>'
            : ""
        }
        <h3>${escapeHTML(question.text)}</h3>
        ${
          isWinner
            ? `
              <div class="swap-decision">
                <p>${escapeHTML(playerName(question.loser))} 觉得这道题不太想回答，想换一道。你同意吗？</p>
                <div class="review-actions">
                  <button class="punish-button review-accept-button" type="button" data-action="accept-swap">
                    <span>同意换题</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                  </button>
                  <button class="review-reject-button" type="button" data-action="deny-swap">
                    <span>不同意，回答原题</span>
                    <small>拒绝后对方继续回答当前问题</small>
                  </button>
                </div>
                <p class="review-hint">同意：随机换一道新问题 · 不同意：保留当前问题</p>
              </div>
            `
            : `
              <div class="remote-answer-wait swap-wait">
                <span class="waiting-pulse"></span>
                <p>换题申请已发送，等待对方回应…</p>
                <small>${
                  isLoser
                    ? "对方同意后会随机换一道新问题；不同意则继续回答当前问题。"
                    : "等待处理中…"
                }</small>
              </div>
            `
        }
      </section>
    </div>
  `;
  setMiniGameActions(null, null);
}

function renderAnswerSubmitted(message) {
  if (!state.question) {
    return;
  }
  const question = state.question;
  const rejections = message.rejections ?? question.rejections ?? 0;
  const canReject =
    message.canReject ?? (rejections < 1 && question.canReject !== false);
  const isLoser = state.you === state.question.loser;
  const isWinner = state.you === state.question.winner;
  const sharp = Boolean(state.question.sharp);
  const verdict = questionVerdictText();
  miniGame.innerHTML = `
    <div class="question-layout answer-shared-layout ${sharp ? "is-sharp" : ""}">
      <aside class="verdict-panel">
        <span class="verdict-kicker">ROUND ${String(message.round || question.round).padStart(2, "0")} · TRUTH SHARED</span>
        <div class="verdict-heart" aria-hidden="true">
          <svg viewBox="0 0 64 58">
            <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
          </svg>
        </div>
        <div>
          <h2>${escapeHTML(verdict.winnerText)}</h2>
          <p>${
            isWinner
              ? "看过对方的回答，再决定满不满意：满意就进入下一局，不满意可以退回一次。"
              : "回答不是交卷，是让对方多认识你一点。接下来交给对方评价。"
          }</p>
        </div>
        <div class="verdict-bottom"><i></i><span>每一题的真心话最多只会被退回一次</span></div>
      </aside>

      <section class="question-card shared-answer-card">
        <div class="question-top">
          <span class="question-label">${sharp ? "SHARP TRUTH" : "TRUTH"} · ${isWinner ? "等待你的评价" : "等待对方评价"}</span>
          <span class="question-tag">${escapeHTML(state.question.tag)}</span>
        </div>
        <h3>${escapeHTML(state.question.text)}</h3>
        ${
          rejections >= 1
            ? `<div class="reanswer-banner is-compact" role="status">
                <strong>这是对方的第二次回答</strong>
                <span>之前已经退回一次，这次需要接受，不能再退回。</span>
              </div>`
            : ""
        }
        <blockquote>
          <span>“</span>
          ${escapeHTML(message.answer)}
        </blockquote>
        <div class="shared-actions">
          ${
            isWinner
              ? `
                <div class="review-actions">
                  <button class="punish-button review-accept-button" id="acceptAnswerButton" type="button">
                    <span>满意 · 进入下一局</span>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                  </button>
                  ${
                    canReject
                      ? `
                        <button class="review-reject-button" id="rejectAnswerButton" type="button">
                          <span>不满意 · 重新回答</span>
                          <small>每题只能用一次</small>
                        </button>
                      `
                      : ""
                  }
                </div>
                <p class="review-hint">
                  ${
                    canReject
                      ? "满意就进入下一局；不满意可以退回一次，让对方重新作答。"
                      : "你已经用过一次“不满意”，这一次需要接受对方的回答。"
                  }
                </p>
              `
              : isLoser
                ? `
                  <div class="wait-next">
                    <span class="waiting-pulse"></span>
                    等待对方评价：满意就进入下一局${
                      canReject
                        ? "，也可能会请你重新回答一次"
                        : "；已经退回过一次，这次一定能进入下一局"
                    }
                  </div>
                `
                : ""
          }
          <p class="privacy-note">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>
            下一局会继续累计当前比分
          </p>
        </div>
      </section>
    </div>
  `;
  setMiniGameActions(null, null);
  const acceptButton = miniGame.querySelector("#acceptAnswerButton");
  const rejectButton = miniGame.querySelector("#rejectAnswerButton");
  const lockReviewButtons = () => {
    if (acceptButton) acceptButton.disabled = true;
    if (rejectButton) rejectButton.disabled = true;
  };
  acceptButton?.addEventListener("click", () => {
    lockReviewButtons();
    acceptButton.querySelector("span").textContent = "正在进入下一局";
    send({ type: "review_answer", decision: "accept" });
  });
  rejectButton?.addEventListener("click", () => {
    lockReviewButtons();
    rejectButton.querySelector("span").textContent = "已退回，等待重答";
    send({ type: "review_answer", decision: "reject" });
  });
}

function stopAnimation() {
  if (state.animationFrame !== null) {
    cancelAnimationFrame(state.animationFrame);
    state.animationFrame = null;
  }
}

function startVoiceFromUi() {
  if (!state.room) {
    showToast("先进入房间，再开启语音");
    return;
  }
  if (state.voice.localStream) {
    const tracks = state.voice.localStream.getAudioTracks();
    state.voice.muted = !state.voice.muted;
    tracks.forEach((track) => {
      track.enabled = !state.voice.muted;
    });
    updateVoiceUI();
    showToast(state.voice.muted ? "麦克风已静音" : "麦克风已恢复");
    return;
  }
  enableVoice();
}

async function enableVoice() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showToast("当前浏览器不支持语音通话");
    return;
  }
  if (
    !window.isSecureContext &&
    !["localhost", "127.0.0.1"].includes(window.location.hostname)
  ) {
    showToast("语音需要 HTTPS 或 localhost，请用安全地址打开", 3500);
    return;
  }

  voiceButton.disabled = true;
  voiceButton.querySelector("span").textContent = "请求权限";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
    state.voice.localStream = stream;
    state.voice.muted = false;
    state.voice.everConnected = false;
    await loadIceServers();
    ensurePeerConnection();
    send({ type: "voice_ready" });
    showToast("语音已开启，正在等对方");
  } catch (error) {
    showToast(
      error?.name === "NotAllowedError"
        ? "麦克风权限被拒绝，可在浏览器设置中重新允许"
        : "无法打开麦克风，请检查设备",
      3200,
    );
  } finally {
    voiceButton.disabled = !state.room;
    updateVoiceUI();
    if (state.room?.status === "waiting") {
      renderLobby();
    }
  }
}

async function loadIceServers() {
  if (Array.isArray(state.voice.iceServers) && state.voice.iceServers.length) {
    return state.voice.iceServers;
  }
  try {
    const response = await fetch("./ice-config", { cache: "no-store" });
    if (response.ok) {
      const data = await response.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length) {
        state.voice.iceServers = data.iceServers;
        return data.iceServers;
      }
    }
  } catch {
    // Fall back to built-in STUN servers when the config endpoint is unavailable.
  }
  state.voice.iceServers = DEFAULT_ICE_SERVERS;
  return DEFAULT_ICE_SERVERS;
}

function clearVoiceTimers() {
  if (state.voice.retryTimer) {
    window.clearTimeout(state.voice.retryTimer);
    state.voice.retryTimer = null;
  }
  if (state.voice.connectTimer) {
    window.clearTimeout(state.voice.connectTimer);
    state.voice.connectTimer = null;
  }
}

function resetVoicePeer() {
  clearVoiceTimers();
  const peer = state.voice.peer;
  state.voice.peer = null;
  if (peer) {
    try {
      peer.close();
    } catch {
      // Ignore a peer that is already closed.
    }
  }
  state.voice.pendingCandidates = [];
  state.voice.connected = false;
  state.voice.offering = false;
  remoteAudio.srcObject = null;
}

function scheduleVoiceRetry() {
  if (
    !state.voice.localStream ||
    !state.voicePresence.a ||
    !state.voicePresence.b ||
    state.voice.connected ||
    state.voice.retryTimer
  ) {
    return;
  }
  const delay = Math.min(1400 + state.voice.retryCount * 700, 4500);
  state.voice.retryCount += 1;
  updateVoiceUI();
  state.voice.retryTimer = window.setTimeout(() => {
    state.voice.retryTimer = null;
    if (
      !state.voice.localStream ||
      !state.voicePresence.a ||
      !state.voicePresence.b ||
      state.voice.connected
    ) {
      return;
    }
    if (state.you === "a") {
      maybeStartVoiceOffer(true);
    } else {
      resetVoicePeer();
      send({ type: "voice_leave" });
      send({ type: "voice_ready" });
    }
  }, delay);
}

function handleVoiceConnected() {
  clearVoiceTimers();
  state.voice.retryCount = 0;
  const wasConnected = state.voice.connected;
  state.voice.connected = true;
  updateVoiceUI();
  if (!state.voice.everConnected) {
    state.voice.everConnected = true;
    showToast("语音已连接");
  } else if (!wasConnected) {
    showToast("语音已重新连接");
  }
  if (state.room?.status === "waiting") {
    renderLobby();
  }
}

function ensurePeerConnection() {
  if (state.voice.peer) {
    return state.voice.peer;
  }
  const iceServers =
    Array.isArray(state.voice.iceServers) && state.voice.iceServers.length
      ? state.voice.iceServers
      : DEFAULT_ICE_SERVERS;
  const peer = new RTCPeerConnection({ iceServers, iceCandidatePoolSize: 4 });
  state.voice.peer = peer;
  state.voice.pendingCandidates = [];

  const localStream = state.voice.localStream;
  localStream?.getTracks().forEach((track) => peer.addTrack(track, localStream));

  peer.addEventListener("icecandidate", (event) => {
    if (state.voice.peer !== peer) {
      return;
    }
    if (event.candidate) {
      send({
        type: "voice_signal",
        payload: { kind: "candidate", candidate: event.candidate.toJSON() },
      });
    }
  });

  peer.addEventListener("track", (event) => {
    if (state.voice.peer !== peer) {
      return;
    }
    const [stream] = event.streams;
    if (!stream) {
      return;
    }
    remoteAudio.srcObject = stream;
    remoteAudio.play().catch(() => {
      showToast("语音已连接，若没有声音请点一下页面");
    });
    handleVoiceConnected();
  });

  peer.addEventListener("connectionstatechange", () => {
    if (state.voice.peer !== peer) {
      return;
    }
    const connected =
      peer.connectionState === "connected" ||
      peer.iceConnectionState === "connected";
    if (connected) {
      handleVoiceConnected();
      return;
    }
    const problem =
      ["failed", "disconnected", "closed"].includes(peer.connectionState) ||
      ["failed", "disconnected"].includes(peer.iceConnectionState);
    if (problem) {
      if (state.voice.connected) {
        state.voice.connected = false;
        updateVoiceUI();
        if (state.room?.status === "waiting") {
          renderLobby();
        }
      }
      scheduleVoiceRetry();
    }
  });
  return peer;
}

async function maybeStartVoiceOffer(forceRestart = false) {
  if (state.you !== "a" || !state.voice.localStream) {
    return;
  }
  if (!state.voicePresence.a || !state.voicePresence.b) {
    return;
  }
  if (forceRestart) {
    resetVoicePeer();
  }
  const peer = ensurePeerConnection();
  if (
    state.voice.offering ||
    peer.signalingState !== "stable" ||
    peer.remoteDescription
  ) {
    return;
  }
  state.voice.offering = true;
  try {
    const offer = await peer.createOffer();
    if (state.voice.peer !== peer) {
      return;
    }
    await peer.setLocalDescription(offer);
    if (state.voice.peer !== peer) {
      return;
    }
    send({
      type: "voice_signal",
      payload: {
        kind: "offer",
        description: peer.localDescription,
        restart: Boolean(forceRestart),
      },
    });
    window.clearTimeout(state.voice.connectTimer);
    state.voice.connectTimer = window.setTimeout(() => {
      state.voice.connectTimer = null;
      if (
        state.voice.peer === peer &&
        !state.voice.connected &&
        state.voicePresence.a &&
        state.voicePresence.b
      ) {
        scheduleVoiceRetry();
      }
    }, 6000);
  } catch {
    if (state.voice.peer === peer) {
      scheduleVoiceRetry();
    }
  } finally {
    state.voice.offering = false;
  }
}

async function handleVoiceSignal(payload) {
  if (!payload || !state.voice.localStream) {
    return;
  }
  try {
    if (payload.kind === "offer") {
      if (payload.restart) {
        resetVoicePeer();
      }
      const peer = ensurePeerConnection();
      await peer.setRemoteDescription(payload.description);
      await flushVoiceCandidates();
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      send({
        type: "voice_signal",
        payload: {
          kind: "answer",
          description: peer.localDescription,
          restart: Boolean(payload.restart),
        },
      });
    } else if (payload.kind === "answer") {
      const peer = ensurePeerConnection();
      if (state.voice.peer !== peer || peer.signalingState !== "have-local-offer") {
        return;
      }
      await peer.setRemoteDescription(payload.description);
      await flushVoiceCandidates();
    } else if (payload.kind === "candidate") {
      const peer = ensurePeerConnection();
      try {
        if (peer.remoteDescription) {
          await peer.addIceCandidate(payload.candidate);
        } else {
          state.voice.pendingCandidates.push(payload.candidate);
        }
      } catch {
        // A single stale ICE candidate should not tear down a call.
      }
    }
  } catch {
    scheduleVoiceRetry();
  }
}

async function flushVoiceCandidates() {
  const peer = state.voice.peer;
  if (!peer?.remoteDescription) return;
  const candidates = state.voice.pendingCandidates.splice(0);
  for (const candidate of candidates) {
    try {
      await peer.addIceCandidate(candidate);
    } catch {
      // A single stale ICE candidate should not tear down an active call.
    }
  }
}

function closePeerConnection(sendLeave = false) {
  if (sendLeave) {
    send({ type: "voice_leave" });
  }
  clearVoiceTimers();
  const peer = state.voice.peer;
  state.voice.peer = null;
  if (peer) {
    try {
      peer.close();
    } catch {
      // Ignore a peer that is already closed.
    }
  }
  state.voice.pendingCandidates = [];
  state.voice.connected = false;
  state.voice.offering = false;
  state.voice.retryCount = 0;
  remoteAudio.srcObject = null;
  updateVoiceUI();
}

function stopVoice(sendLeave = true) {
  closePeerConnection(sendLeave);
  state.voice.localStream?.getTracks().forEach((track) => track.stop());
  state.voice.localStream = null;
  state.voice.muted = false;
  state.voice.retryCount = 0;
  state.voice.everConnected = false;
  updateVoiceUI();
}

function voiceActionText() {
  if (!state.voice.localStream) return "开启语音";
  if (state.voice.muted) return "取消静音";
  return "静音";
}

function voicePromptText() {
  const other = state.you === "a" ? "b" : "a";
  const otherReady = Boolean(state.voicePresence[other]);
  if (!state.voice.localStream) {
    return otherReady ? "对方已开启语音，点击麦克风加入" : "边玩边聊，不用切出去";
  }
  if (state.voice.muted) return "你已静音";
  if (state.voice.connected) return "双人语音已连接";
  if (!otherReady) return "等对方也开启语音";
  return state.voice.retryCount > 1
    ? "网络较复杂，正在重试连接语音…"
    : "正在建立语音连接…";
}

function updateVoiceUI() {
  if (!voiceButton) return;
  voiceButton.disabled = !state.room;
  voiceButton.classList.toggle(
    "is-on",
    Boolean(state.voice.localStream && !state.voice.muted),
  );
  voiceButton.classList.toggle("is-muted", Boolean(state.voice.muted));
  voiceButton.querySelector("span").textContent = state.voice.localStream
    ? state.voice.muted
      ? "已静音"
      : state.voice.connected
        ? "语音中"
        : "连接中"
    : "开语音";
  voiceButton.setAttribute(
    "aria-label",
    state.voice.localStream
      ? state.voice.muted
        ? "取消麦克风静音"
        : state.voice.connected
          ? "麦克风静音"
          : "语音连接中"
      : "开启房间语音",
  );
}

async function shareInvite() {
  const url = inviteUrl();
  if (navigator.share) {
    try {
      await navigator.share({
        title: "Between Us",
        text: "来和我玩一局，房间已经开好了。",
        url,
      });
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  copyText(url, "邀请链接已复制");
}

function createRoom() {
  if (!state.online) {
    showToast("正在连接服务器，请稍等");
    return;
  }
  const name = readNickname();
  if (!name) return;
  window.localStorage.setItem("between-us-nickname", name);
  startButton.disabled = true;
  startButton.querySelector("span").textContent = "正在开房间";
  send({ type: "create_room", name });
}

function joinRoom() {
  const code = roomCodeInput.value.replace(/\D/g, "");
  if (code.length !== 6) {
    showToast("请输入 6 位房间号");
    roomCodeInput.focus();
    return;
  }
  if (!state.online) {
    showToast("正在连接服务器，请稍等");
    return;
  }
  const name = readNickname();
  if (!name) return;
  window.localStorage.setItem("between-us-nickname", name);
  joinButton.disabled = true;
  joinButton.textContent = "加入中";
  send({ type: "join_room", name, code });
}

function readNickname() {
  const raw = nicknameInput.value.trim();
  if (!raw) {
    showToast("先给自己起一个名字");
    nicknameInput.focus();
    return null;
  }
  return cleanName(raw);
}

function pickRps(choice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "rps" ||
    !Object.hasOwn(RPS_META, choice) ||
    state.game.resolving ||
    state.game.locked?.[state.you] ||
    state.pendingChoice
  ) {
    return;
  }
  state.pendingChoice = choice;
  state.game.locked = { ...(state.game.locked || {}), [state.you]: true };
  renderRps({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function pickCoin(choice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "coin" ||
    !Object.hasOwn(COIN_META, choice) ||
    state.game.resolving ||
    state.game.locked?.[state.you] ||
    state.pendingChoice
  ) {
    return;
  }
  state.pendingChoice = choice;
  state.game.locked = { ...(state.game.locked || {}), [state.you]: true };
  renderCoin({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function pickQuiz(rawChoice) {
  if (state.room?.status !== "playing" || state.game?.type !== "quiz") {
    return;
  }
  const choice = Number(rawChoice);
  if (
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= (state.game.options?.length || 0) ||
    !state.game.prompt ||
    state.game.resolving ||
    state.game.resolved ||
    state.game.locked?.[state.you] ||
    state.pendingChoice !== null
  ) {
    return;
  }
  state.pendingChoice = choice;
  state.game.locked = { ...(state.game.locked || {}), [state.you]: true };
  renderQuiz({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function pickMemory(rawChoice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "memory" ||
    !state.game.inputOpen
  ) {
    return;
  }
  const choice = Number(rawChoice);
  if (
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= MEMORY_LIGHTS.length ||
    Date.now() < (state.game.lockUntil?.[state.you] || 0)
  ) {
    return;
  }
  sendGameInput({ choice });
}

function pickOdd(rawChoice) {
  if (state.room?.status !== "playing" || state.game?.type !== "odd") {
    return;
  }
  const choice = Number(rawChoice);
  if (
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= 25 ||
    !state.game.cells?.length ||
    state.game.resolving ||
    state.game.locked?.[state.you] ||
    state.pendingChoice !== null
  ) {
    return;
  }
  state.pendingChoice = choice;
  state.game.locked = { ...(state.game.locked || {}), [state.you]: true };
  renderOdd({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function blackjackAction(action) {
  if (state.room?.status !== "playing" || state.game?.type !== "blackjack") {
    return;
  }
  const view = state.blackjack;
  if (!view?.canAct || view.pendingAction) {
    return;
  }
  view.pendingAction = action;
  renderBlackjack();
  sounds.lock();
  vibrate(8);
  sendGameInput({ action });
}

function pickMole(rawChoice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "mole" ||
    !state.game.live
  ) {
    return;
  }
  const choice = Number(rawChoice);
  if (!Number.isInteger(choice) || choice < 0 || choice >= 9) {
    return;
  }
  sendGameInput({ choice });
}

function pickTic(rawChoice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "tictactoe" ||
    state.game.resolving ||
    state.game.winner ||
    state.game.turn !== state.you
  ) {
    return;
  }
  const choice = Number(rawChoice);
  if (
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= 9 ||
    state.game.board?.[choice] !== null
  ) {
    return;
  }
  const order = state.game.order || { a: [], b: [] };
  state.game.order = order;
  order[state.you] = order[state.you] || [];
  if (order[state.you].length >= 3) {
    state.game.board[order[state.you].shift()] = null;
  }
  order[state.you].push(choice);
  state.game.board[choice] = state.you;
  state.game.turn = opponentOf(state.you);
  state.game.lastMove = choice;
  renderTictactoe({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function pickGomoku(rawChoice) {
  if (
    state.room?.status !== "playing" ||
    state.game?.type !== "gomoku" ||
    state.game.resolving ||
    state.game.winner ||
    state.game.turn !== state.you
  ) {
    return;
  }
  const choice = Number(rawChoice);
  if (
    !Number.isInteger(choice) ||
    choice < 0 ||
    choice >= (state.game.board?.length || 0) ||
    state.game.board?.[choice] !== null
  ) {
    return;
  }
  state.game.board[choice] = state.you;
  state.game.turn = opponentOf(state.you);
  state.game.moves = (state.game.moves || 0) + 1;
  state.game.lastMove = choice;
  renderGomoku({ mode: state.mode, game: state.game });
  sounds.lock();
  vibrate(8);
  sendGameInput({ choice });
}

function handleAction(action, dataset = {}) {
  if (action === "game-input") {
    if (state.room?.status === "playing" && state.inputHandler) {
      state.inputHandler();
    }
    return;
  }
  if (action === "copy-code") {
    copyText(state.room.code, "房间号已复制");
  } else if (action === "copy-invite") {
    copyText(inviteUrl(), "邀请链接已复制");
  } else if (action === "share-invite") {
    shareInvite();
  } else if (action === "toggle-voice") {
    startVoiceFromUi();
  } else if (action === "start-round") {
    send({ type: "start_round" });
  } else if (action === "player-ready") {
    markReadyFromUi();
  } else if (action === "request-swap") {
    requestSwapFromUi();
  } else if (action === "accept-swap") {
    respondSwap("accept");
  } else if (action === "deny-swap") {
    respondSwap("deny");
  } else if (action === "voice-accept") {
    submitVoiceReview("accept");
  } else if (action === "voice-reject") {
    submitVoiceReview("reject");
  } else if (action === "confirm-question") {
    confirmQuestionFromUi();
  } else if (action === "roll-question") {
    rollQuestionFromUi();
  } else if (action === "submit-custom-question") {
    submitCustomQuestionFromUi();
  } else if (action === "edit-name") {
    state.editingName = true;
    renderLobby();
  } else if (action === "cancel-name") {
    state.editingName = false;
    renderLobby();
  } else if (action === "save-name") {
    const input = miniGame.querySelector("#lobbyNameInput");
    const name = input?.value.trim();
    if (!name) {
      showToast("昵称不能为空");
      input?.focus();
      return;
    }
    state.editingName = false;
    send({ type: "set_name", name });
  } else if (action === "rps-pick") {
    pickRps(dataset.choice);
  } else if (action === "coin-pick") {
    pickCoin(dataset.choice);
  } else if (action === "quiz-pick") {
    pickQuiz(dataset.choice);
  } else if (action === "memory-pick") {
    pickMemory(dataset.choice);
  } else if (action === "odd-pick") {
    pickOdd(dataset.choice);
  } else if (action === "bj-hit") {
    blackjackAction("hit");
  } else if (action === "bj-stand") {
    blackjackAction("stand");
  } else if (action === "mole-pick") {
    pickMole(dataset.choice);
  } else if (action === "tic-pick") {
    pickTic(dataset.choice);
  } else if (action === "gomoku-pick") {
    pickGomoku(dataset.choice);
  } else if (state.actionHandler) {
    state.actionHandler(action);
  }
}

miniGame.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target || target.disabled) return;
  if (state.room?.status === "playing") {
    sounds.click();
  }
  handleAction(target.dataset.action, target.dataset);
});

miniGame.addEventListener("pointerdown", (event) => {
  const target = event.target.closest('[data-action="game-input"]');
  if (!target || target.disabled || state.room?.status !== "playing") return;
  event.preventDefault();
  if (state.game?.type === "silent") {
    pickSilent();
    return;
  }
  sendGameInput();
});

miniGame.addEventListener("keydown", (event) => {
  if (state.editingName && event.key === "Escape") {
    event.preventDefault();
    state.editingName = false;
    renderLobby();
    return;
  }
  if (
    state.editingName &&
    event.key === "Enter" &&
    event.target?.id === "lobbyNameInput"
  ) {
    event.preventDefault();
    handleAction("save-name");
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target.closest("[data-action]");
  if (!target) return;
  event.preventDefault();
  if (state.room?.status === "playing") {
    sounds.click();
  }
  handleAction(target.dataset.action, target.dataset);
});

document.addEventListener("keydown", (event) => {
  if (event.repeat || state.room?.status !== "playing") return;
  if (
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement
  ) {
    return;
  }
  if (state.game?.type === "rps") {
    const rpsKey = { 1: "rock", 2: "scissors", 3: "paper" }[event.key];
    if (rpsKey) {
      event.preventDefault();
      pickRps(rpsKey);
    }
    return;
  }
  if (state.game?.type === "coin") {
    const coinKey = { 1: "heads", 2: "tails" }[event.key];
    if (coinKey) {
      event.preventDefault();
      pickCoin(coinKey);
    }
    return;
  }
  if (state.game?.type === "quiz") {
    if (["1", "2", "3", "4"].includes(event.key)) {
      event.preventDefault();
      pickQuiz(Number(event.key) - 1);
    }
    return;
  }
  if (state.game?.type === "memory") {
    if (["1", "2", "3", "4"].includes(event.key)) {
      event.preventDefault();
      pickMemory(Number(event.key) - 1);
    }
    return;
  }
  if (state.game?.type === "blackjack") {
    const key = event.key.toLowerCase();
    if (key === "h") {
      event.preventDefault();
      blackjackAction("hit");
    } else if (key === " " || key === "s") {
      event.preventDefault();
      blackjackAction("stand");
    }
    return;
  }
  if (state.game?.type === "tictactoe") {
    if (["1", "2", "3", "4", "5", "6", "7", "8", "9"].includes(event.key)) {
      event.preventDefault();
      pickTic(Number(event.key) - 1);
    }
    return;
  }
  if (
    state.game?.type === "odd" ||
    state.game?.type === "mole" ||
    state.game?.type === "gomoku"
  ) {
    return;
  }
  if (state.game?.type === "silent") {
    const expectedSilentKey = state.you === "a" ? "a" : "l";
    if (event.key.toLowerCase() === expectedSilentKey) {
      event.preventDefault();
      pickSilent();
    }
    return;
  }
  const expectedKey = state.you === "a" ? "a" : "l";
  if (event.key.toLowerCase() !== expectedKey) {
    return;
  }
  event.preventDefault();
  sendGameInput();
});

startButton.addEventListener("click", createRoom);
joinButton.addEventListener("click", joinRoom);
nicknameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") createRoom();
});
roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value.replace(/\D/g, "").slice(0, 6);
});
roomCodeInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinRoom();
});
voiceButton.addEventListener("click", startVoiceFromUi);
soundButton?.addEventListener("click", toggleSound);

document.addEventListener("pointerdown", unlockAudio, {
  capture: true,
  passive: true,
});
document.addEventListener("keydown", unlockAudio, { capture: true });

document.addEventListener("visibilitychange", () => {
  if (
    !document.hidden &&
    state.shouldReconnect &&
    (!state.socket || state.socket.readyState > WebSocket.OPEN)
  ) {
    window.clearTimeout(state.reconnectTimer);
    connect();
  }
});

quitButton.addEventListener("click", () => {
  if (!window.confirm("要离开当前房间吗？双方比分和本局进度会结束。")) {
    return;
  }
  send({ type: "leave_room" });
  stopVoice(false);
  clearSession();
  state.room = null;
  state.you = null;
  state.game = null;
  state.question = null;
  state.questionPick = null;
  state.ready = null;
  state.pendingChoice = null;
  state.quizPicks = { a: null, b: null };
  state.oddPicks = { a: null, b: null };
  state.blackjack = null;
  state.voicePresence = { a: false, b: false };
  state.editingName = false;
  stopReadyDemo();
  stopAnimation();
  stopDiceRoller();
  miniGame.innerHTML = "";
  gameShell.hidden = true;
  setupView.hidden = false;
  startButton.disabled = !state.online;
  joinButton.disabled = !state.online;
  startButton.querySelector("span").textContent = "创建双人房间";
  joinButton.textContent = "加入";
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url);
});

window.addEventListener("beforeunload", () => {
  state.shouldReconnect = false;
  clearVoiceTimers();
  if (state.room) {
    try {
      state.socket?.send(JSON.stringify({ type: "voice_leave" }));
    } catch {
      // Best-effort cleanup while the page is closing.
    }
  }
  state.voice.localStream?.getTracks().forEach((track) => track.stop());
  state.voice.peer?.close();
  try {
    state.sound.context?.close();
  } catch {
    // Closing the audio context is best-effort during page unload.
  }
});

const params = new URLSearchParams(window.location.search);
const invitedRoom = (params.get("room") || "").replace(/\D/g, "").slice(0, 6);
const savedNickname = window.localStorage.getItem("between-us-nickname");
if (savedNickname) {
  nicknameInput.value = savedNickname;
}
if (invitedRoom) {
  roomCodeInput.value = invitedRoom;
  window.setTimeout(() => nicknameInput.select(), 300);
} else {
  roomCodeInput.value = "";
}

updateVoiceUI();
updateSoundUI();
loadIceServers();
connect();
