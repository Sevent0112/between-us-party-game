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

const COLORS = {
  a: { name: "朱砂", value: "#ef6446", key: "A" },
  b: { name: "潮蓝", value: "#2e6576", key: "L" },
};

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
  editingName: false,
  clockOffset: 0,
  animationFrame: null,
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
  toggle() {
    tone(740, { duration: 0.09, gain: 0.04 });
  },
};

function vibrate(pattern) {
  try {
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
      stopAnimation();
      renderLobby();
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

  if (message.type === "color_round") {
    updateColorRound(message);
    return;
  }

  if (message.type === "color_locked") {
    const lane = miniGame.querySelector(
      `.color-lane-${message.player}`,
    );
    lane?.classList.add("is-wrong");
    if (message.player === state.you) {
      sounds.wrong();
      vibrate(18);
    }
    const status = miniGame.querySelector("#colorStatus");
    const name = state.room?.players?.[message.player]?.name || "玩家";
    if (status) status.textContent = `${name} 看错了颜色，这张暂时不能按`;
    return;
  }

  if (message.type === "color_resolved") {
    updateColorResolved(message);
    return;
  }

  if (message.type === "precision_locked") {
    updatePrecisionLock(message);
    return;
  }

  if (message.type === "game_end") {
    showGameEnd(message);
    return;
  }

  if (message.type === "question") {
    state.question = message;
    state.game = null;
    stopAnimation();
    updateRoomHeader();
    renderQuestion();
    sounds.question();
    return;
  }

  if (message.type === "answer_submitted") {
    if (state.question) {
      state.question.answer = message.answer;
    }
    renderAnswerSubmitted(message);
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
    }
    showToast(message.message, 2800);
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

function setMiniGameActions(actionHandler, inputHandler = null) {
  state.actionHandler = actionHandler;
  state.inputHandler = inputHandler;
}

function beginRound(message) {
  state.game = { ...message.game };
  state.mode = message.mode;
  state.question = null;
  state.room.round = message.round;
  syncClock(message);
  updateRoomHeader();
  stopAnimation();
  if (message.type === "round_start") {
    sounds.roundStart();
  }

  if (state.game.type === "reaction") {
    renderReaction(message);
  } else if (state.game.type === "tap") {
    renderTap(message);
  } else if (state.game.type === "color") {
    renderColor(message);
  } else {
    renderPrecision(message);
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

function sendGameInput() {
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

function renderColor(message) {
  const game = message.game;
  miniGame.innerHTML = `
    <div class="mode-frame">
      ${modeHeading(message.mode)}
      <div class="playfield">
        <div class="color-field">
          ${laneMarkup("a", "A", "color-lane color-lane-a")}
          <div class="color-card">
            <span class="color-number" id="colorNumber">CARD ${String(game.index || 0).padStart(2, "0")} / 08</span>
            <div class="color-swatch" id="colorSwatch"></div>
            <p class="color-name" id="colorName">${game.target ? COLORS[game.target].name : "正在洗牌"}</p>
            <p class="color-action" id="colorAction">${game.target ? `请按 ${COLORS[game.target].key}` : "下一张色卡即将出现"}</p>
            <div class="mini-score" id="colorProgress"></div>
          </div>
          ${laneMarkup("b", "L", "color-lane color-lane-b")}
        </div>
        <div class="color-status" id="colorStatus">${game.target ? "谁先按对，这张色卡就归谁" : "第一张色卡即将出现"}</div>
      </div>
    </div>
  `;
  setMiniGameActions(null, sendGameInput);
  paintColorState();
}

function paintColorState() {
  if (state.game?.type !== "color") {
    return;
  }
  const swatch = miniGame.querySelector("#colorSwatch");
  const name = miniGame.querySelector("#colorName");
  const action = miniGame.querySelector("#colorAction");
  const progress = miniGame.querySelector("#colorProgress");
  const number = miniGame.querySelector("#colorNumber");
  if (!swatch) return;

  if (state.game.target) {
    swatch.style.setProperty("--color-surface", COLORS[state.game.target].value);
    name.textContent = COLORS[state.game.target].name;
    action.textContent = `请按 ${COLORS[state.game.target].key}`;
  }
  number.textContent = `CARD ${String(state.game.index || 0).padStart(2, "0")} / 08`;
  if (progress) {
    progress.innerHTML = Array.from({ length: 8 }, (_, index) => {
      let className = "";
      if ((state.game.sprintWins.a || 0) > index) {
        className = "is-won-a";
      } else if ((state.game.sprintWins.b || 0) > index) {
        className = "is-won-b";
      }
      return `<i class="${className}"></i>`;
    }).join("");
  }
  for (const slot of ["a", "b"]) {
    miniGame
      .querySelector(`.color-lane-${slot}`)
      ?.classList.toggle("is-wrong", Boolean(state.game.locked?.[slot]));
  }
}

function updateColorRound(message) {
  if (state.game?.type !== "color") {
    return;
  }
  state.game.index = message.index;
  state.game.target = message.target;
  state.game.sprintWins = message.sprintWins;
  state.game.locked = { a: false, b: false };
  state.game.resolved = false;
  const swatch = miniGame.querySelector("#colorSwatch");
  swatch?.classList.add("is-changing");
  miniGame
    .querySelectorAll(".color-lane")
    .forEach((lane) => lane.classList.remove("is-wrong", "is-correct"));
  window.setTimeout(() => {
    swatch?.classList.remove("is-changing");
    paintColorState();
  }, 160);
  const status = miniGame.querySelector("#colorStatus");
  if (status) status.textContent = "谁先按对，这张色卡就归谁";
}

function updateColorResolved(message) {
  if (state.game?.type !== "color") {
    return;
  }
  state.game.sprintWins = message.sprintWins;
  state.game.resolved = true;
  if (message.winner === state.you) {
    sounds.correct();
    vibrate(24);
  } else if (!message.winner) {
    sounds.wrong();
  }
  if (message.winner) {
    const lane = miniGame.querySelector(`.color-lane-${message.winner}`);
    lane?.classList.add("is-correct");
    const status = miniGame.querySelector("#colorStatus");
    if (status) {
      status.textContent = `${state.room.players[message.winner]?.name || "玩家"} 拿下第 ${message.index} 张`;
    }
  }
  paintColorState();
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

function showGameEnd(message) {
  if (!state.room) return;
  stopAnimation();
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
  const winner = state.question.winner;
  const loser = state.question.loser;
  return {
    winnerText: `${state.room.players[winner]?.name || "赢家"} 赢下这一局。`,
    loserText:
      state.you === loser
        ? "这张真心话交给你。回答后点击“已惩罚”，再继续下一局。"
        : `这张真心话交给 ${state.room.players[loser]?.name || "对方"}。你可以等待并追问。`,
  };
}

function renderQuestion() {
  const question = state.question;
  if (!question) return;
  const isLoser = state.you === question.loser;
  const verdict = questionVerdictText();

  miniGame.innerHTML = `
    <div class="question-layout">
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
        <div class="verdict-bottom"><i></i><span>语音还开着，答案也可以直接说出来</span></div>
      </aside>

      <section class="question-card" aria-labelledby="truthQuestion">
        <div class="question-top">
          <span class="question-label">RANDOM TRUTH · 真心话</span>
          <span class="question-tag">${escapeHTML(question.tag)}</span>
        </div>
        <h3 id="truthQuestion">${escapeHTML(question.text)}</h3>
        ${
          isLoser
            ? `
              <div class="answer-wrap" id="answerWrap">
                <label for="truthAnswer">写下你的回答</label>
                <textarea id="truthAnswer" maxlength="180" placeholder="写下回答，或对着语音把答案说出来……"></textarea>
                <span class="char-count" id="charCount">0 / 180</span>
              </div>
              <div class="question-actions">
                <button class="punish-button" id="submitAnswerButton" type="button">
                  <span>提交回答</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                </button>
                <p class="privacy-note">回答会同步展示给对方；Ctrl / ⌘ + Enter 可快速提交。</p>
              </div>
            `
            : `
              <div class="remote-answer-wait">
                <span class="waiting-pulse"></span>
                <p>正在等 ${escapeHTML(state.room.players[question.loser]?.name || "对方")} 回答</p>
                <small>语音里可以追问一次，但别抢答。</small>
              </div>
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

function renderAnswerSubmitted(message) {
  if (!state.question) {
    return;
  }
  const isLoser = state.you === state.question.loser;
  const isWinner = state.you === state.question.winner;
  const verdict = questionVerdictText();
  miniGame.innerHTML = `
    <div class="question-layout answer-shared-layout">
      <aside class="verdict-panel">
        <span class="verdict-kicker">ROUND ${String(message.round).padStart(2, "0")} · TRUTH SHARED</span>
        <div class="verdict-heart" aria-hidden="true">
          <svg viewBox="0 0 64 58">
            <path d="M32 53C24.2 45.9 8 33.8 8 19.5 8 10.8 14.2 5 22.1 5c4.2 0 8 2.1 9.9 5.6C33.9 7.1 37.7 5 41.9 5 49.8 5 56 10.8 56 19.5 56 33.8 39.8 45.9 32 53Z"/>
          </svg>
        </div>
        <div>
          <h2>${escapeHTML(verdict.winnerText)}</h2>
          <p>回答不是交卷，是让对方多认识你一点。</p>
        </div>
        <div class="verdict-bottom"><i></i><span>这一局的真心话已经同步给两个人</span></div>
      </aside>

      <section class="question-card shared-answer-card">
        <div class="question-top">
          <span class="question-label">TRUTH · 已回答</span>
          <span class="question-tag">${escapeHTML(state.question.tag)}</span>
        </div>
        <h3>${escapeHTML(state.question.text)}</h3>
        <blockquote>
          <span>“</span>
          ${escapeHTML(message.answer)}
        </blockquote>
        <div class="shared-actions">
          ${
            isLoser
              ? `
                <button class="punish-button" id="nextRoundButton" type="button">
                  <span>已惩罚 · 下一局</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
                </button>
              `
              : isWinner
                ? `<div class="wait-next"><span class="waiting-pulse"></span>等待对方点击“已惩罚”</div>`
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
  const nextButton = miniGame.querySelector("#nextRoundButton");
  nextButton?.addEventListener("click", () => {
    nextButton.disabled = true;
    nextButton.querySelector("span").textContent = "正在抽取下一局";
    send({ type: "next_round" });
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

function ensurePeerConnection() {
  if (state.voice.peer) {
    return state.voice.peer;
  }
  const peer = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
  state.voice.peer = peer;
  state.voice.pendingCandidates = [];

  const localStream = state.voice.localStream;
  localStream?.getTracks().forEach((track) => peer.addTrack(track, localStream));

  peer.addEventListener("icecandidate", (event) => {
    if (event.candidate) {
      send({
        type: "voice_signal",
        payload: { kind: "candidate", candidate: event.candidate.toJSON() },
      });
    }
  });

  peer.addEventListener("track", (event) => {
    const [stream] = event.streams;
    remoteAudio.srcObject = stream;
    remoteAudio.play().catch(() => {
      showToast("语音已连接，若没有声音请点一下页面");
    });
    state.voice.connected = true;
    updateVoiceUI();
  });

  peer.addEventListener("connectionstatechange", () => {
    state.voice.connected =
      peer.connectionState === "connected" ||
      peer.iceConnectionState === "connected";
    if (["failed", "disconnected", "closed"].includes(peer.connectionState)) {
      state.voice.connected = false;
    }
    updateVoiceUI();
  });
  return peer;
}

async function maybeStartVoiceOffer() {
  if (state.you !== "a" || !state.voice.localStream) {
    return;
  }
  if (!state.voicePresence.a || !state.voicePresence.b) {
    return;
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
    await peer.setLocalDescription(offer);
    send({
      type: "voice_signal",
      payload: { kind: "offer", description: peer.localDescription },
    });
  } catch {
    showToast("语音连接建立失败，请重新开启语音");
  } finally {
    state.voice.offering = false;
  }
}

async function handleVoiceSignal(payload) {
  if (!payload || !state.voice.localStream) {
    return;
  }
  const peer = ensurePeerConnection();

  try {
    if (payload.kind === "offer") {
      await peer.setRemoteDescription(payload.description);
      await flushVoiceCandidates();
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      send({
        type: "voice_signal",
        payload: { kind: "answer", description: peer.localDescription },
      });
    } else if (payload.kind === "answer") {
      await peer.setRemoteDescription(payload.description);
      await flushVoiceCandidates();
    } else if (payload.kind === "candidate") {
      if (peer.remoteDescription) {
        await peer.addIceCandidate(payload.candidate);
      } else {
        state.voice.pendingCandidates.push(payload.candidate);
      }
    }
  } catch {
    showToast("语音信令异常，请重新开启语音");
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
  state.voice.peer?.close();
  state.voice.peer = null;
  state.voice.pendingCandidates = [];
  state.voice.connected = false;
  remoteAudio.srcObject = null;
  updateVoiceUI();
}

function stopVoice(sendLeave = true) {
  closePeerConnection(sendLeave);
  state.voice.localStream?.getTracks().forEach((track) => track.stop());
  state.voice.localStream = null;
  state.voice.muted = false;
  updateVoiceUI();
}

function voiceActionText() {
  if (!state.voice.localStream) return "开启语音";
  if (state.voice.muted) return "取消静音";
  return "静音";
}

function voicePromptText() {
  if (!state.voice.localStream) return "边玩边聊，不用切出去";
  if (state.voice.muted) return "你已静音";
  if (state.voice.connected) return "双人语音已连接";
  const other = state.you === "a" ? "b" : "a";
  return state.voicePresence[other] ? "正在建立语音连接" : "等对方也开启语音";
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
        : "语音等待"
    : "开语音";
  voiceButton.setAttribute(
    "aria-label",
    state.voice.localStream
      ? state.voice.muted
        ? "取消麦克风静音"
        : "麦克风静音"
      : "开启房间语音",
  );
}

async function shareInvite() {
  const url = inviteUrl();
  if (navigator.share) {
    try {
      await navigator.share({
        title: "两颗心之间 · 双人小游戏",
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

function handleAction(action) {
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
  } else if (state.actionHandler) {
    state.actionHandler(action);
  }
}

miniGame.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target || target.disabled) return;
  handleAction(target.dataset.action);
});

miniGame.addEventListener("pointerdown", (event) => {
  const target = event.target.closest('[data-action="game-input"]');
  if (!target || target.disabled || state.room?.status !== "playing") return;
  event.preventDefault();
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
  handleAction(target.dataset.action);
});

document.addEventListener("keydown", (event) => {
  if (event.repeat || state.room?.status !== "playing") return;
  if (
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement
  ) {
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
  state.voicePresence = { a: false, b: false };
  state.editingName = false;
  stopAnimation();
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
  document.querySelector("#setupTitle").textContent = "朋友喊你来一局";
  document.querySelector(".room-entry-card .card-lead").textContent =
    `房间 ${invitedRoom} 正在等你。取好昵称后直接加入。`;
  window.setTimeout(() => nicknameInput.select(), 300);
} else {
  roomCodeInput.value = "";
}

updateVoiceUI();
updateSoundUI();
connect();
