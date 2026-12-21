"use strict";
const crypto = require("node:crypto");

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

function shuffled(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = crypto.randomInt(index + 1);
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function createQuizQuestion() {
  const operator = randomItem(["+", "+", "−", "−", "×"]);
  let left;
  let right;
  let result;
  if (operator === "+") {
    left = 12 + crypto.randomInt(78);
    right = 11 + crypto.randomInt(78);
    result = left + right;
  } else if (operator === "−") {
    left = 35 + crypto.randomInt(61);
    right = 11 + crypto.randomInt(left - 20);
    result = left - right;
  } else {
    left = 3 + crypto.randomInt(8);
    right = 3 + crypto.randomInt(8);
    result = left * right;
  }

  const values = new Set([result]);
  while (values.size < 4) {
    const distance = crypto.randomInt(1, 13) * (crypto.randomInt(2) ? 1 : -1);
    const candidate = result + distance;
    if (candidate >= 0) {
      values.add(candidate);
    }
  }
  const options = shuffled([...values]);
  return {
    prompt: `${left} ${operator} ${right}`,
    options,
    answer: options.indexOf(result),
  };
}

function revealQuiz(room, extra) {
  const game = room.game;
  clearModeTimer(room);
  game.resolving = true;
  broadcast(room, {
    type: "quiz_result",
    index: game.index,
    correctIndex: game.answer,
    correctValue: game.options[game.answer],
    locked: { ...game.locked },
    ...extra,
  });
}

function finishQuizExhausted(room) {
  if (room.phase !== "playing" || room.game?.type !== "quiz") {
    return;
  }
  const winner = randomItem(["a", "b"]);
  finishRound(
    room,
    winner,
    `三道题都没人答对，${room.players[winner].name} 被幸运女神选中。`,
    1600,
  );
}

function beginQuizQuestion(room) {
  const game = room.game;
  if (room.phase !== "playing" || game?.type !== "quiz") {
    return;
  }
  room.modeTimer = null;
  if (game.index >= game.maxQuestions) {
    finishQuizExhausted(room);
    return;
  }
  game.index += 1;
  const question = createQuizQuestion();
  game.prompt = question.prompt;
  game.options = question.options;
  game.answer = question.answer;
  game.locked = { a: false, b: false };
  game.resolved = false;
  game.resolving = false;
  broadcast(room, {
    type: "quiz_question",
    index: game.index,
    maxQuestions: game.maxQuestions,
    prompt: game.prompt,
    options: game.options,
    at: Date.now(),
  });
  room.modeTimer = scheduleRoom(
    room,
    () => {
      room.modeTimer = null;
      if (
        room.phase !== "playing" ||
        game.type !== "quiz" ||
        game.resolved ||
        game.resolving
      ) {
        return;
      }
      revealQuiz(room, { winner: null, timeout: true });
      room.modeTimer = scheduleRoom(
        room,
        () => {
          room.modeTimer = null;
          beginQuizQuestion(room);
        },
        1800,
      );
    },
    9000,
  );
}

function create(now) {
  const type = "quiz";
return {
      type,
      index: 0,
      maxQuestions: 3,
      prompt: "",
      options: [],
      answer: -1,
      locked: { a: false, b: false },
      resolved: false,
      resolving: false,
    };
}

function start(room, now) {
scheduleRoom(room, () => beginQuizQuestion(room), 700);
}

function serialize(game) {
return {
      type: game.type,
      index: game.index,
      maxQuestions: game.maxQuestions,
      prompt: game.prompt,
      options: game.options,
      locked: game.locked,
      resolved: game.resolved,
      resolving: game.resolving,
      // Never reveal the correct option while players are still answering.
      correctIndex:
        game.resolved || game.resolving ? game.answer : null,
    };
}

function input(room, slot, message = {}) {
  const now = Date.now();
  const game = room.game;
if (game.resolving || game.resolved || !game.prompt) {
      return;
    }
    const choice = Number(message.choice);
    if (
      !Number.isInteger(choice) ||
      choice < 0 ||
      choice >= game.options.length ||
      game.locked[slot]
    ) {
      return;
    }
    if (choice === game.answer) {
      game.resolved = true;
      revealQuiz(room, { winner: slot, timeout: false });
      room.modeTimer = scheduleRoom(
        room,
        () => {
          room.modeTimer = null;
          finishRound(
            room,
            slot,
            `${room.players[slot].name} 抢先算出 ${game.prompt} = ${game.options[game.answer]}。`,
          );
        },
        1500,
      );
    } else {
      game.locked[slot] = true;
      broadcast(room, {
        type: "quiz_locked",
        player: slot,
        locked: { ...game.locked },
        choice,
      });
      if (game.locked.a && game.locked.b) {
        revealQuiz(room, { winner: null, timeout: false });
        room.modeTimer = scheduleRoom(
          room,
          () => {
            room.modeTimer = null;
            beginQuizQuestion(room);
          },
          2100,
        );
      }
    }
    return;
}

module.exports = {
  mode: {
type: "quiz",
    tag: "脑力 · BRAIN",
    title: "心算抢答",
    description: "同一道算术题，谁先选出正确答案谁赢；选错会暂时失去这一题的作答机会。",
    duration: "4 选 1 抢答",
    rules: [
      "双方同时看到同一道加减乘法题，从 4 个选项里选出正确答案（按 1–4 或点击）",
      "先选对的人立即赢得本局；选错会失去当前这道题的作答机会",
      "每题最多 9 秒，共 3 题；双方都答错或超时会换下一题，3 题都无人答对则按手气判定",
    ],
  },
  init,
  create,
  start,
  serialize,
  input,
};
