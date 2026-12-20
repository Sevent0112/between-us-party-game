"use strict";

const crypto = require("node:crypto");

const QUESTIONS = [
  { tag: "最近", text: "最近一次，你因为对方而偷偷开心，是什么时候？" },
  { tag: "坦白", text: "有哪一句没说出口的话，你今天想借这个问题讲出来？" },
  { tag: "细节", text: "对方做什么小动作时，会让你觉得“有他在真好”？" },
  { tag: "记忆", text: "想起你们之间最温暖的一件小事，脑海里先出现了什么画面？" },
  { tag: "靠近", text: "如果今晚可以多了解对方一件事，你最想知道什么？" },
  { tag: "在意", text: "你希望对方在情绪低落时，用哪一种方式陪着你？" },
  { tag: "边界", text: "最近有没有一个时刻，你其实想说“不”，却还是答应了？" },
  { tag: "未来", text: "想象一年后的普通周末，你希望你们正在一起做什么？" },
  { tag: "偏爱", text: "哪一件看似普通的小事，会让你明确感觉到自己被偏爱？" },
  { tag: "道歉", text: "你更希望听到一句认真的“对不起”，还是一个立刻改变的行动？" },
  { tag: "猜测", text: "你觉得对方此刻最想被你理解的一点是什么？" },
  { tag: "赞美", text: "对方身上有什么优点，是你觉得很少被别人看见的？" },
  { tag: "陪伴", text: "一个人的时候和两个人的时候，你最近最大的不同是什么？" },
  { tag: "安全感", text: "什么事情发生后，你会更确定这段关系让你安心？" },
  { tag: "小秘密", text: "分享一件对方不知道、但知道了也不会生气的小秘密。" },
  { tag: "脆弱", text: "最近有什么压力，你还没有认真告诉过对方？" },
  { tag: "表达", text: "比起语言、礼物、行动和拥抱，你最习惯用哪种方式说爱？" },
  { tag: "如果", text: "如果今天可以无条件实现对方一个小愿望，你会为对方许什么愿？" },
  { tag: "成长", text: "遇见这段关系以后，你发现自己改变了哪个小地方？" },
  { tag: "此刻", text: "看着对方，用三个词形容你此刻最真实的心情。" },
  { tag: "边界", text: "你希望两个人吵架时，哪条规则无论如何都要遵守？" },
  { tag: "想象", text: "如果今晚就是一部电影的结尾，你希望最后一个镜头是什么？" },
  { tag: "心动", text: "最近哪一刻，你重新觉得对方很有吸引力？" },
  { tag: "愿望", text: "下一次约会，你想和对方去哪里，为什么是那里？" },
  { tag: "初见", text: "还记得第一次见到对方时，你心里冒出的第一个念头是什么？" },
  { tag: "心动", text: "对方最近做过哪件小事，让你突然又心动了一下？" },
  { tag: "吃醋", text: "什么情况下你会偷偷吃醋，却不好意思直接说？" },
  { tag: "和好", text: "吵架之后，对方做什么最能让你快速消气？" },
  { tag: "分歧", text: "你们有分歧时，你更习惯先把道理讲清楚，还是先把情绪接住？" },
  { tag: "沟通", text: "哪一种说话方式最容易让你觉得被对方认真倾听？" },
  { tag: "日常", text: "如果明早醒来多出一个只属于你们的十分钟，你想用来做什么？" },
  { tag: "约会", text: "你心里最理想的一次约会，是热闹好玩，还是安静待在一起？" },
  { tag: "仪式感", text: "哪一个纪念日或小仪式，对你来说比礼物本身更重要？" },
  { tag: "感谢", text: "最近有一件对方可能没放在心上的事，你其实很想说谢谢？" },
  { tag: "温柔", text: "对方什么时候会让你觉得，自己被很温柔地对待了？" },
  { tag: "空间", text: "在亲密关系里，你希望保留多少只属于自己的时间或小天地？" },
  { tag: "承诺", text: "比起“我永远爱你”，你更相信哪一种具体的承诺？" },
  { tag: "未来", text: "想到未来五年，你最希望你们一起完成的一件小事是什么？" },
  { tag: "家庭", text: "对方和你的家人相处时，你最希望看到怎样的画面？" },
  { tag: "安全感", text: "对方做什么或不做什么，会让你觉得这段关系很稳？" },
  { tag: "脆弱", text: "你最近一次觉得撑不住时，最希望对方怎么回应你？" },
  { tag: "小脾气", text: "你觉得自己最需要被包容的小脾气或小习惯是什么？" },
  { tag: "撒娇", text: "在什么时刻，你会特别想对对方撒个娇，或者被对方撒娇？" },
  { tag: "默契", text: "你们之间有什么不用开口就能懂的小暗号或默契？" },
  { tag: "幽默", text: "对方做什么傻傻的小事，会让你忍不住笑出来？" },
  { tag: "兴趣", text: "如果只能带对方入坑一个你的爱好，你会选哪一个？" },
  { tag: "旅行", text: "如果明天就出发来一场短途旅行，你会想和对方去哪里？" },
  { tag: "反差", text: "你觉得对方身上最让你意外的反差是哪一面？" },
  { tag: "成长", text: "这段关系让你慢慢变得更像自己，还是更像另一个人？" },
  { tag: "改变", text: "如果可以为对方改掉一个让你有点难受的小习惯，你会选什么？" },
  { tag: "表达", text: "你最容易被哪一种表达打动：一句认真的话、一个拥抱，还是一个行动？" },
  { tag: "陪伴", text: "你更喜欢一起安安静静做事，还是热热闹闹地聊天？为什么？" },
  { tag: "回忆", text: "翻回你们刚认识的时候，你最想对当时的自己说一句什么？" },
  { tag: "珍惜", text: "有什么东西或时刻，是分开一下之后你才更确定它的珍贵？" },
  { tag: "边界", text: "你希望对方在你忙或情绪不好时，怎样做才算刚好不过界？" },
  { tag: "异地", text: "如果暂时不能见面，哪种方式最能让你觉得对方一直在身边？" },
  { tag: "深夜", text: "夜深了只能给对方发一句话，你会发什么？" },
  { tag: "坦率", text: "你有没有一件一直想让对方知道，却总觉得没找到时机的小事？" },
  { tag: "偏爱", text: "你希望自己在对方心里，和“普通重要的人”有哪一点不一样？" },
  { tag: "一句", text: "用一句话形容你们现在的关系，会是什么？" },
  { tag: "拥抱", text: "如果此刻可以给对方一个拥抱，你想抱多久，或者想说什么？" },
  { tag: "美食", text: "如果亲手给对方做一顿饭，你会想做什么？为什么？" },
  { tag: "礼物", text: "送礼物时，你更看重惊喜、实用，还是独一无二的意义？" },
  { tag: "优点", text: "你最近发现了对方身上的哪一个优点，想当面夸一夸？" },
  { tag: "醋意", text: "你觉得适度吃醋是可爱还是困扰？换成你会怎么表达？" },
  { tag: "习惯", text: "你希望以后两个人慢慢养成什么共同的小习惯？" },
  { tag: "依赖", text: "你会在什么时候放心地依赖对方，而不是什么都自己扛？" },
  { tag: "第一印象", text: "你第一次对对方有好感，是在哪个瞬间？" },
  { tag: "被懂得", text: "哪一刻让你觉得“原来对方真的懂我”？" },
  { tag: "害怕", text: "在感情里，你最害怕的其实是什么？" },
  { tag: "表达爱", text: "你希望对方用怎样的方式表达爱，最容易被你接收到？" },
  { tag: "开心", text: "最近七天里，和对方有关的最开心的一件事是什么？" },
  { tag: "小事", text: "如果对方明天为你做一件不超过一分钟的小事，你希望是什么？" },
  { tag: "时间", text: "如果你们能一起回到过去某一天，你最想回到哪一天？" },
  { tag: "照片", text: "你们之间有没有一张照片或一个画面，让你一直舍不得忘？" },
  { tag: "坦白", text: "有没有一件你一直不好意思承认、但其实很依赖对方的事？" },
  { tag: "倾听", text: "当你想倾诉时，更希望对方先抱抱你、认真听，还是帮你出主意？" },
  { tag: "约定", text: "如果今晚可以约定一件明年也要一起做的事，你会约定什么？" },
  { tag: "做自己", text: "你希望在这段关系里，对方允许你做的最重要的一件“做自己”的事是什么？" },
  { tag: "道谢", text: "最近有没有哪一刻，你其实很感谢对方没有放弃你？" },
];

const SHARP_QUESTIONS = [
  {
    tag: "曾经",
    text: "在遇到我之前，你有没有过一个认真喜欢的人？现在想起对方时，心里是什么感觉？",
    sharp: true,
  },
  {
    tag: "上一段",
    text: "你的上一段感情是因为什么结束的？你觉得现在的自己会怎么处理当时的问题？",
    sharp: true,
  },
  {
    tag: "边界",
    text: "如果前任突然联系你，你会第一时间告诉对方吗？为什么？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "你觉得对方身上最让你欣赏的一点和最让你头疼的一点分别是什么？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "我们相处的这段时间里，有没有哪件事让你对我有点失望，却还没认真说过？",
    sharp: true,
  },
  {
    tag: "比较",
    text: "你有没有拿我和以前喜欢过的人做过比较？不用说是谁，只说说你比较了什么。",
    sharp: true,
  },
  {
    tag: "看法",
    text: "你理想的另一半有哪些条件是现在的我没有满足的？",
    sharp: true,
  },
  {
    tag: "敏感",
    text: "如果有一天我们分开了，你觉得最可能的原因是什么？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "在我们确定关系之前，你对我是什么印象？和现在有什么不一样？",
    sharp: true,
  },
  {
    tag: "曾经",
    text: "你有没有过喜欢别人却不敢承认的时候？当时为什么不敢？",
    sharp: true,
  },
  {
    tag: "介意",
    text: "在你心里，我做过哪件事让你最难释怀，或者至今还有点介意？",
    sharp: true,
  },
  {
    tag: "坦白",
    text: "如果必须坦白一件关于过去感情的事，你会选哪一件告诉我？",
    sharp: true,
  },
  {
    tag: "底线",
    text: "你觉得有了伴侣之后，还能不能和异性朋友单独约饭或单独出游？为什么？",
    sharp: true,
  },
  {
    tag: "情绪",
    text: "我们吵架时，你说过或差点说出口最伤人的一句话是什么？当时真正想表达什么？",
    sharp: true,
  },
  {
    tag: "隐私",
    text: "你怎么看待伴侣之间查看手机？你自己会有想看的时候吗？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "如果我现在问你「我是不是你的理想型」，你会怎么诚实回答？",
    sharp: true,
  },
  {
    tag: "敏感",
    text: "你觉得我们之间目前最大的问题是什么？",
    sharp: true,
  },
  {
    tag: "敏感",
    text: "你有没有某个瞬间想过离开这段关系？当时发生了什么？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "如果给我们的关系打分（满分 10 分），你会打几分？扣掉的分数是因为什么？",
    sharp: true,
  },
  {
    tag: "吃醋",
    text: "看到我和别人聊得很开心时，你心里真实的第一反应是什么？",
    sharp: true,
  },
];

const SHARP_CHANCE_PERCENT = 25;
const SHARP_COOLDOWN = 2;
const RECENT_EXCLUSION = 6;
const HISTORY_LIMIT = 12;

function randomItem(items) {
  return items[crypto.randomInt(items.length)];
}

function pickQuestion(room) {
  if (!Array.isArray(room.questionHistory)) {
    room.questionHistory = [];
  }
  if (!Number.isInteger(room.sharpCooldown) || room.sharpCooldown < 0) {
    room.sharpCooldown = 0;
  }
  const history = room.questionHistory;
  const excluded = new Set(
    history.slice(-Math.min(history.length, RECENT_EXCLUSION)),
  );
  const canUseSharp =
    room.sharpCooldown <= 0 && SHARP_QUESTIONS.length > 0;
  const wantsSharp =
    canUseSharp && crypto.randomInt(100) < SHARP_CHANCE_PERCENT;
  const pool = wantsSharp ? SHARP_QUESTIONS : QUESTIONS;
  let choices = pool.filter((question) => !excluded.has(question.text));
  if (!choices.length) {
    choices = pool;
  }
  const question = randomItem(choices);
  history.push(question.text);
  if (history.length > HISTORY_LIMIT) {
    history.shift();
  }
  if (question.sharp) {
    room.sharpCooldown = SHARP_COOLDOWN;
  } else {
    room.sharpCooldown = Math.max(0, room.sharpCooldown - 1);
  }
  return question;
}

module.exports = {
  QUESTIONS,
  SHARP_QUESTIONS,
  SHARP_CHANCE_PERCENT,
  SHARP_COOLDOWN,
  pickQuestion,
};
