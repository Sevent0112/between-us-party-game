"use strict";
const crypto = require("node:crypto");
const ODD_PAIRS = [
  { normal: "●", odd: "◉" },
  { normal: "■", odd: "▣" },
  { normal: "▲", odd: "△" },
  { normal: "★", odd: "☆" },
  { normal: "◆", odd: "◇" },
  { normal: "✚", odd: "✛" },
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

function beginOddBoard(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "odd") {
    return;
  }
  room.modeTimer = null;
  if (game.boardIndex >= game.maxBoards) {
    const { a, b } = game.boardWins;
    if (a > b) {
      finishRound(
        room,
        "a",
        `三张图里 ${room.players.a.name} 指认了更多异类（${a} : ${b}）。`,
      );
    } else if (b > a) {
      finishRound(
        room,
        "b",
        `三张图里 ${room.players.b.name} 指认了更多异类（${b} : ${a}）。`,
      );
    } else {
      const winner = randomItem(["a", "b"]);
      finishRound(room, winner, "三张图都没能分出高下，按手气判定。");
    }
    return;
  }
  game.boardIndex += 1;
  const pair = randomItem(ODD_PAIRS);
  const oddIndex = crypto.randomInt(25);
  const cells = Array(25).fill(pair.normal);
  cells[oddIndex] = pair.odd;
  game.normal = pair.normal;
  game.odd = pair.odd;
  game.oddIndex = oddIndex;
  game.cells = cells;
  game.locked = { a: false, b: false };
  game.resolving = false;
  broadcast(room, {
    type: "odd_board",
    boardIndex: game.boardIndex,
    maxBoards: game.maxBoards,
    cells: game.cells,
    boardWins: { ...game.boardWins },
    at: Date.now(),
  });
  clearModeTimer(room);
  room.modeTimer = scheduleRoom(
    room,
    () => resolveOddBoard(room, null),
    9000,
  );
}

function resolveOddBoard(room, winner) {
  const game = room.game;
  if (
    room.phase !== "playing" ||
    game?.type !== "odd" ||
    game.resolving
  ) {
    return;
  }
  clearModeTimer(room);
  game.resolving = true;
  if (winner) {
    game.boardWins[winner] += 1;
  }
  const wins = { ...game.boardWins };
  broadcast(room, {
    type: "odd_result",
    boardIndex: game.boardIndex,
    winner,
    oddIndex: game.oddIndex,
    boardWins: wins,
    at: Date.now(),
  });
  if (winner && wins[winner] >= 2) {
    room.modeTimer = scheduleRoom(
      room,
      () => {
        room.modeTimer = null;
        finishRound(
          room,
          winner,
          `${room.players[winner].name} 三局两胜，抢先指认了 ${wins[winner]} 个异类。`,
        );
      },
      1700,
    );
    return;
  }
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      beginOddBoard(room);
    },
    1900,
  );
}

function create(now) {
  const type = "odd";
return {
      type,
      boardIndex: 0,
      maxBoards: 3,
      cells: Array(25).fill(""),
      normal: "",
      odd: "",
      oddIndex: -1,
      boardWins: { a: 0, b: 0 },
      locked: { a: false, b: false },
      resolving: false,
    };
}

function start(room, now) {
scheduleRoom(room, () => beginOddBoard(room), 750);
}

function serialize(game) {
return {
      type: game.type,
      boardIndex: game.boardIndex,
      maxBoards: game.maxBoards,
      cells: game.cells,
      boardWins: game.boardWins,
      locked: game.locked,
      resolving: game.resolving,
      revealedIndex: game.resolving ? game.oddIndex : null,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
if (game.resolving || !game.cells.length || game.locked[slot]) {
      return;
    }
    const choice = parseChoice(message.choice);
    if (!Number.isInteger(choice) || choice < 0 || choice >= 25) {
      return;
    }
    if (choice === game.oddIndex) {
      resolveOddBoard(room, slot);
      return;
    }
    game.locked[slot] = true;
    broadcast(room, {
      type: "odd_locked",
      player: slot,
      locked: { ...game.locked },
      choice,
    });
    if (game.locked.a && game.locked.b) {
      resolveOddBoard(room, null);
    }
    return;
}

module.exports = {
  mode: {
type: "odd",
    tag: "眼力 · EAGLE EYE",
    title: "眼力大挑战",
    description: "符号阵里藏着一个不一样的家伙，三局两胜抢先指认。点错会暂时失去这一题的作答机会。",
    duration: "三局两胜",
    rules: [
      "每张图是一个 5×5 符号阵，其中有且只有一个符号和其他的不一样",
      "找到它并抢先点击，每张图先点对的人得 1 分；点错会被冻结，不能再点这一张",
      "三局两胜，先拿到 2 分的人赢下本局；双方都点错或 9 秒无人点对时直接换下一张",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
