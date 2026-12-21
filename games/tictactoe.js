"use strict";
const TIC_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
const TIC_MAX_STONES = 3;

let broadcast, send, scheduleRoom, clearModeTimer, finishRound, randomItem, parseChoice, otherSlot, serializeGame;
function init(ctx) {
  ({
    broadcast,
    send,
    scheduleRoom,
    clearModeTimer,
    finishRound,
    randomItem,
    parseChoice,
    otherSlot,
    serializeGame,
  } = ctx);
}

function ticState(room, extra = {}) {
  const game = room.game;
  return {
    type: "tic_state",
    board: [...game.board],
    turn: game.turn,
    marks: { ...game.marks },
    firstPlayer: game.firstPlayer,
    resolving: game.resolving,
    winner: game.winner,
    winningLine: game.winningLine ? [...game.winningLine] : null,
    order: { a: [...game.order.a], b: [...game.order.b] },
    ...extra,
  };
}

function armTicTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "tictactoe" ||
        game.resolving
      ) {
        return;
      }
      const empty = game.board
        .map((value, index) => (value === null ? index : -1))
        .filter((index) => index >= 0);
      if (empty.length) {
        applyTicMove(room, game.turn, randomItem(empty), { auto: true });
      }
    },
    10000,
  );
}

function applyTicMove(room, slot, index, options = {}) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "tictactoe" ||
    game.resolving ||
    game.turn !== slot ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= 9 ||
    game.board[index] !== null
  ) {
    return;
  }
  clearModeTimer(room);
  const expired = game.order[slot].length >= TIC_MAX_STONES
    ? game.order[slot].shift()
    : null;
  if (expired !== null) {
    game.board[expired] = null;
  }
  game.board[index] = slot;
  game.order[slot].push(index);

  const line = TIC_LINES.find((cells) =>
    cells.every((cell) => game.board[cell] === slot),
  );
  const meta = {
    auto: Boolean(options.auto),
    lastMove: index,
    lastPlayer: slot,
    expired,
    at: Date.now(),
  };
  if (line) {
    game.resolving = true;
    game.winner = slot;
    game.winningLine = line;
    game.turn = null;
    broadcast(room, ticState(room, meta));
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          slot,
          `${room.players[slot].name} 用 ${game.marks[slot]} 连成一线，拿下井字棋。`,
        );
      },
      1800,
    );
    return;
  }
  game.turn = otherSlot(slot);
  broadcast(room, ticState(room, meta));
  armTicTimeout(room);
}

function create(now) {
  const type = "tictactoe";
const firstPlayer = randomItem(["a", "b"]);
    return {
      type,
      board: Array(9).fill(null),
      turn: firstPlayer,
      firstPlayer,
      marks: { a: "X", b: "O" },
      order: { a: [], b: [] },
      resolving: false,
      winner: null,
      winningLine: null,
    };
}

function start(room, now) {
armTicTimeout(room);
}

function serialize(game) {
return {
      type: game.type,
      size: 3,
      board: game.board,
      turn: game.turn,
      marks: game.marks,
      firstPlayer: game.firstPlayer,
      resolving: game.resolving,
      winner: game.winner,
      winningLine: game.winningLine,
      order: { a: [...game.order.a], b: [...game.order.b] },
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
applyTicMove(room, slot, parseChoice(message.choice));
    return;
}

module.exports = {
  mode: {
type: "tictactoe",
    tag: "棋局 · 三连",
    title: "井字棋 · 三子轮转",
    description: "轮流在九宫格落子，先连成三子者胜。每人最多同时保留三枚棋子，下第四枚时最早的那枚消失，绝不会平局。",
    duration: "三子轮转",
    rules: [
      "双方轮流在 3×3 九宫格落子，随机决定谁先手；轮到你时按 1–9 或点击空格",
      "先把自己的三个棋子连成横、竖或斜线的人立刻获胜",
      "每人棋盘上最多同时保留 3 枚棋子：落下第 4 枚时，自己最早落下的那枚棋子会消失（落子提示会标记），因此棋盘永远不会下满；10 秒未落子系统自动落子",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
