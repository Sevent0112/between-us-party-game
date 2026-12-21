"use strict";
const GOMOKU_DIRECTIONS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];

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

function gomokuState(room, extra = {}) {
  const game = room.game;
  return {
    type: "gomoku_state",
    size: game.size,
    board: [...game.board],
    turn: game.turn,
    marks: { ...game.marks },
    firstPlayer: game.firstPlayer,
    moves: game.moves,
    resolving: game.resolving,
    winner: game.winner,
    winningLine: game.winningLine ? [...game.winningLine] : null,
    ...extra,
  };
}

function armGomokuTimeout(room) {
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      const game = room.game;
      if (
        room.phase !== "playing" ||
        game?.type !== "gomoku" ||
        game.resolving
      ) {
        return;
      }
      const empty = [];
      const occupied = [];
      for (let index = 0; index < game.board.length; index += 1) {
        if (game.board[index] === null) {
          empty.push(index);
        } else {
          occupied.push(index);
        }
      }
      if (!empty.length) {
        return;
      }
      let candidates = empty;
      if (occupied.length) {
        const near = new Set();
        for (const cell of occupied) {
          const row = Math.floor(cell / game.size);
          const col = cell % game.size;
          for (let dr = -1; dr <= 1; dr += 1) {
            for (let dc = -1; dc <= 1; dc += 1) {
              const nr = row + dr;
              const nc = col + dc;
              if (nr < 0 || nr >= game.size || nc < 0 || nc >= game.size) {
                continue;
              }
              const neighbor = nr * game.size + nc;
              if (game.board[neighbor] === null) {
                near.add(neighbor);
              }
            }
          }
        }
        if (near.size) {
          candidates = [...near];
        }
      }
      applyGomokuMove(room, game.turn, randomItem(candidates), {
        auto: true,
      });
    },
    15000,
  );
}

function gomokuWinningLine(board, size, index, slot) {
  const row = Math.floor(index / size);
  const col = index % size;
  for (const [dr, dc] of GOMOKU_DIRECTIONS) {
    const cells = [index];
    for (const sign of [-1, 1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (
        r >= 0 &&
        r < size &&
        c >= 0 &&
        c < size &&
        board[r * size + c] === slot
      ) {
        const cell = r * size + c;
        if (sign < 0) {
          cells.unshift(cell);
        } else {
          cells.push(cell);
        }
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (cells.length >= 5) {
      return cells;
    }
  }
  return null;
}

function applyGomokuMove(room, slot, index, options = {}) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "gomoku" ||
    game.resolving ||
    game.turn !== slot ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= game.board.length ||
    game.board[index] !== null
  ) {
    return;
  }
  clearModeTimer(room);
  game.board[index] = slot;
  game.moves += 1;
  const line = gomokuWinningLine(game.board, game.size, index, slot);
  const meta = {
    auto: Boolean(options.auto),
    lastMove: index,
    lastPlayer: slot,
    at: Date.now(),
  };
  if (line) {
    game.resolving = true;
    game.winner = slot;
    game.winningLine = line;
    game.turn = null;
    broadcast(room, gomokuState(room, meta));
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          slot,
          `${room.players[slot].name} 执${game.marks[slot]}连成五子，赢下棋局。`,
        );
      },
      1900,
    );
    return;
  }
  if (game.moves >= game.board.length) {
    game.resolving = true;
    game.turn = null;
    broadcast(room, gomokuState(room, meta));
    const winner = randomItem(["a", "b"]);
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(room, winner, "棋盘下满了仍未分胜负，按手气判定。");
      },
      1900,
    );
    return;
  }
  game.turn = otherSlot(slot);
  broadcast(room, gomokuState(room, meta));
  armGomokuTimeout(room);
}

function create(now) {
  const type = "gomoku";
const firstPlayer = randomItem(["a", "b"]);
    return {
      type: "gomoku",
      size: 11,
      board: Array(121).fill(null),
      turn: firstPlayer,
      firstPlayer,
      marks: { a: "黑", b: "白" },
      moves: 0,
      resolving: false,
      winner: null,
      winningLine: null,
    };
}

function start(room, now) {
armGomokuTimeout(room);
}

function serialize(game) {
return {
      type: game.type,
      size: game.size,
      board: game.board,
      turn: game.turn,
      marks: game.marks,
      firstPlayer: game.firstPlayer,
      moves: game.moves,
      resolving: game.resolving,
      winner: game.winner,
      winningLine: game.winningLine,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
applyGomokuMove(room, slot, parseChoice(message.choice));
    return;
}

module.exports = {
  mode: {
type: "gomoku",
    tag: "棋局 · 五连",
    title: "五子棋",
    description: "黑子先手，轮流在棋盘上落子，先在横、竖或斜线上连成五子的人获胜。",
    duration: "五子连珠",
    rules: [
      "在 11×11 棋盘上轮流落子，随机决定谁执黑先手；轮到你时点击棋盘空位",
      "先在横、竖或斜线任意方向连成连续五子（或更多）的人获胜",
      "落子后不能移动；超过 15 秒未落子，系统会在已有棋子附近自动替你下一手；棋盘下满未分胜负则按手气判定",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
