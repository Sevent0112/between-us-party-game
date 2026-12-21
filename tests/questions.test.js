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
  assert.match(regularJoined, /哪个五官最好看/);
});

test("questions avoid parents and offline-only scenarios", () => {
  const allTexts = [...QUESTIONS, ...SHARP_QUESTIONS].map((q) => q.text);
  const joined = allTexts.join("\n");
  assert.doesNotMatch(joined, /父母|爸妈|父亲|母亲|家人/);
  assert.doesNotMatch(joined, /拥抱|看着对方|当面|亲手|牵手|接吻/);
});

test("sharp questions stay rare and always keep a two-question cooldown", () => {
  const room = { questionHistory: [], sharpCooldown: 0 };
  const flags = [];
  const recent = [];
  const rounds = 6000;

  for (let index = 0; index < rounds; index += 1) {
    const question = pickQuestion(room);
    assert.ok(question.text);
    assert.equal(
      !recent.slice(-6).includes(question.text),
      true,
      `question repeated inside recent window at draw ${index}`,
    );
    recent.push(question.text);
    flags.push(Boolean(question.sharp));
    assert.ok(room.questionHistory.length <= 12);
    assert.ok(room.sharpCooldown >= 0 && room.sharpCooldown <= SHARP_COOLDOWN);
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

  const sharpCount = flags.filter(Boolean).length;
  const ratio = sharpCount / rounds;
  assert.ok(
    ratio > 0.12 && ratio < 0.22,
    `sharp question ratio out of range: ${ratio.toFixed(3)}`,
  );
});

test("a fresh room starts without stale question history or cooldown", () => {
  const room = { questionHistory: [], sharpCooldown: 0 };
  const first = pickQuestion(room);
  assert.ok(first.text);
  assert.equal(room.questionHistory.length, 1);
  assert.equal(room.sharpCooldown, first.sharp ? SHARP_COOLDOWN : 0);
});
