"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  QUESTIONS,
  SHARP_QUESTIONS,
  SHARP_CHANCE_PERCENT,
  SHARP_COOLDOWN,
  pickQuestion,
} = require("../questions");

test("question bank contains 100 regular and 30 unique sharp questions", () => {
  assert.equal(QUESTIONS.length, 100);
  assert.equal(SHARP_QUESTIONS.length, 30);
  assert.equal(SHARP_CHANCE_PERCENT, 25);
  assert.equal(SHARP_COOLDOWN, 2);

  const regularTexts = QUESTIONS.map((question) => question.text);
  const sharpTexts = SHARP_QUESTIONS.map((question) => question.text);
  const allTexts = [...regularTexts, ...sharpTexts];
  assert.equal(new Set(allTexts).size, allTexts.length);
  assert.ok(allTexts.every((text) => typeof text === "string" && text.length > 8));
  assert.ok(QUESTIONS.every((question) => !question.sharp));
  assert.ok(SHARP_QUESTIONS.every((question) => question.sharp === true));

  const joined = sharpTexts.join("\n");
  assert.match(joined, /认真喜欢的人/);
  assert.match(joined, /上一段感情/);
  assert.match(joined, /最让你头疼/);
  assert.match(joined, /最可能的原因/);
  assert.match(joined, /几段恋爱/);

  const regularJoined = regularTexts.join("\n");
  assert.match(regularJoined, /最吸引你的一个特点/);
  assert.match(regularJoined, /普通周末/);
});

test("questions avoid parents and offline-only scenarios", () => {
  const allTexts = [...QUESTIONS, ...SHARP_QUESTIONS].map((q) => q.text);
  const joined = allTexts.join("\n");
  assert.doesNotMatch(joined, /父母|爸妈|父亲|母亲|家人/);
  assert.doesNotMatch(joined, /拥抱|看着对方|当面|亲手|牵手|接吻/);
});

test("questions never repeat inside one game until the whole bank is exhausted", () => {
  const room = { questionHistory: [], sharpCooldown: 0 };
  const total = QUESTIONS.length + SHARP_QUESTIONS.length;
  const seen = new Set();
  const flags = [];

  for (let index = 0; index < 6000; index += 1) {
    const before = room.questionHistory.length;
    const question = pickQuestion(room);
    if (before === total) {
      assert.equal(seen.size, total, "bank should reset only after all questions are used");
      seen.clear();
    }
    assert.ok(question.text);
    assert.equal(
      seen.has(question.text),
      false,
      `question repeated before bank exhaustion at draw ${index}`,
    );
    seen.add(question.text);
    flags.push(Boolean(question.sharp));
    assert.ok(room.questionHistory.length <= total);
    assert.ok(room.sharpCooldown >= 0 && room.sharpCooldown <= SHARP_COOLDOWN);
  }

  const firstCycle = flags.slice(0, total);
  assert.equal(firstCycle.filter(Boolean).length, SHARP_QUESTIONS.length);
  assert.equal(firstCycle.filter((flag) => !flag).length, QUESTIONS.length);
});

test("sharp questions stay infrequent early and keep a two-question cooldown", () => {
  const room = { questionHistory: [], sharpCooldown: 0 };
  const flags = [];
  for (let index = 0; index < 60; index += 1) {
    flags.push(Boolean(pickQuestion(room).sharp));
  }
  for (let index = 0; index < flags.length; index += 1) {
    if (!flags[index]) {
      continue;
    }
    if (index + 1 < flags.length) {
      assert.equal(flags[index + 1], false, "sharp question repeated too soon");
    }
    if (index + 2 < flags.length) {
      assert.equal(flags[index + 2], false, "sharp question repeated too soon");
    }
  }
  const ratio = flags.filter(Boolean).length / flags.length;
  assert.ok(
    ratio >= 0.03 && ratio <= 0.32,
    `sharp ratio in first 60 draws out of range: ${ratio.toFixed(3)}`,
  );
});

test("a fresh room starts without stale question history or cooldown", () => {
  const room = { questionHistory: [], sharpCooldown: 0 };
  const first = pickQuestion(room);
  assert.ok(first.text);
  assert.equal(room.questionHistory.length, 1);
  assert.equal(room.sharpCooldown, first.sharp ? SHARP_COOLDOWN : 0);
});
