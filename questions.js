"use strict";

const crypto = require("node:crypto");

// 常规题：轻破冰、日常了解、回忆心动、相处方式、价值观与未来。
const QUESTIONS = [
  { tag: "初见", text: "还记得第一次聊天时，对方哪句话让你印象最深？" },
  { tag: "印象", text: "认识我之前，你想象中的我是什么样子？现在有反差吗？" },
  { tag: "第一印象", text: "第一次觉得“这个人有点意思”，是因为什么？" },
  { tag: "破冰", text: "如果只能用三个词介绍自己，你会选哪三个词？" },
  { tag: "爱好", text: "最近有什么小事让你特别上头，忍不住想分享？" },
  { tag: "口味", text: "你吃东西有什么别人很难理解的小习惯？" },
  { tag: "日常", text: "你理想中的普通周末，从早到晚是什么安排？" },
  { tag: "音乐", text: "如果给我们的关系选一首歌，你会选哪首？为什么？" },
  { tag: "电影", text: "有没有一部电影或剧，让你看完很想找个人聊聊？" },
  { tag: "旅行", text: "如果明天就出发，只有两天时间，你会选海边、山里还是陌生城市？" },
  { tag: "旅行", text: "旅行时你是做攻略型，还是走到哪算哪型？" },
  { tag: "宠物", text: "如果可以一起养一只宠物，你会想养什么？给它起什么名字？" },
  { tag: "脑洞", text: "如果开一家只属于两个人的小店，你会想卖什么？" },
  { tag: "超能力", text: "如果能拥有一种对关系有帮助的超能力，你最想要读心还是瞬间移动？" },
  { tag: "互换", text: "如果互换一天生活，你最想体验对方日常里的哪一部分？" },
  { tag: "童年", text: "小时候的你是安静的孩子，还是爱闹的孩子？举例说说。" },
  { tag: "学生时代", text: "学生时代做过最傻但最好笑的一件事是什么？" },
  { tag: "反差", text: "你觉得自己身上最容易被误解的一点是什么？" },
  { tag: "性格", text: "你觉得自己是慢热的人，还是熟了以后反差很大的人？" },
  { tag: "隐藏技能", text: "你有什么不太被知道的拿手小事？" },
  { tag: "害怕", text: "你平时最怕什么？奇怪的、好笑的都算。" },
  { tag: "怪癖", text: "你有什么无伤大雅的小怪癖？" },
  { tag: "生活", text: "一天里你最喜欢哪个时间段？为什么？" },
  { tag: "独处", text: "你一个人待着的时候，通常会做什么来充电？" },
  { tag: "放松", text: "最近一次真正觉得放松，是在做什么？" },
  { tag: "压力", text: "你最近有什么小烦恼，说出来会轻松一点的那种？" },
  { tag: "开心", text: "最近七天里，最能让你笑出来的一件事是什么？" },
  { tag: "感恩", text: "最近有谁帮了你一个小忙，让你一直记着？" },
  { tag: "记忆", text: "关于我们，你脑海里最先浮现的一个画面是什么？" },
  { tag: "记忆", text: "我们聊天记录里，有没有一句话你反复看过？" },
  { tag: "聊天", text: "你最喜欢我们聊什么话题？日常碎碎念还是认真聊想法？" },
  { tag: "声音", text: "你更喜欢收到文字、语音，还是表情包？为什么？" },
  { tag: "晚安", text: "对你来说，一句什么样的“晚安”最让人觉得安心？" },
  { tag: "昵称", text: "你有没有一个只属于我们之间的称呼或暗号？想不想发明一个？" },
  { tag: "默契", text: "你觉得我们之间最默契的一件小事是什么？" },
  { tag: "笑点", text: "你的笑点低吗？什么样的事情最容易逗笑你？" },
  { tag: "可爱", text: "你觉得对方做什么小动作的时候最可爱？" },
  { tag: "吸引", text: "对方最吸引你的一个特点是什么？" },
  { tag: "欣赏", text: "对方身上有什么优点是别人不太容易发现的？" },
  { tag: "闪光", text: "最近有一刻，你觉得对方在发光，是什么时候？" },
  { tag: "心动", text: "对方最近做的哪件小事，让你突然心动了一下？" },
  { tag: "心动", text: "你最容易因为一个人的什么细节产生好感？" },
  { tag: "声音", text: "对方说话或笑起来的时候，哪个瞬间最好听、最打动你？" },
  { tag: "聊天", text: "对方发来什么消息，会让你嘴角不自觉上扬？" },
  { tag: "等待", text: "收到对方消息时，你会秒回，还是故意等一会儿再回？" },
  { tag: "分享欲", text: "你看到什么好玩的东西，会第一时间想分享给对方？" },
  { tag: "专属", text: "如果给我们之间的关系起一个专属名字，你会叫什么？" },
  { tag: "颜色", text: "如果用一种颜色形容你们现在的状态，会是什么颜色？" },
  { tag: "天气", text: "如果用一种天气形容对方，你会选晴天、微风还是小雨？" },
  { tag: "味道", text: "有没有一种味道、一首歌或一个场景，会让你立刻想起对方？" },
  { tag: "照片", text: "你最喜欢对方发过的哪张照片或哪个画面？为什么？" },
  { tag: "表情", text: "对方最常发的表情或口头禅是什么？你被传染了吗？" },
  { tag: "习惯", text: "你注意到对方有什么自己都没发现的小习惯？" },
  { tag: "改变", text: "认识对方之后，你悄悄改变了哪个小习惯？" },
  { tag: "成长", text: "这段关系让你更了解自己哪一点？" },
  { tag: "安全感", text: "对方做什么事，会让你觉得“有他在/她在真好”？" },
  { tag: "偏爱", text: "你希望自己被偏爱时，对方会怎么表现？" },
  { tag: "陪伴", text: "你情绪不好时，更希望对方陪着你说话，还是安静陪着？" },
  { tag: "安慰", text: "你觉得最有效的一句安慰是什么？" },
  { tag: "倾听", text: "你想倾诉时，最怕对方怎么回应？" },
  { tag: "表达", text: "你更习惯用什么方式表达喜欢：说出来、做点小事，还是默默记住？" },
  { tag: "收到爱", text: "对方做什么会让你明确感觉到被爱？" },
  { tag: "感谢", text: "最近有什么时刻，你其实很想认真谢谢对方？" },
  { tag: "道歉", text: "你觉得一段关系里，怎样的道歉才算真诚？" },
  { tag: "和好", text: "闹别扭之后，你希望对方怎么迈出和好的第一步？" },
  { tag: "争吵", text: "争吵时，你最希望对方记住哪条底线？" },
  { tag: "冷静", text: "情绪上来时，你需要多久冷静？希望对方怎么等？" },
  { tag: "边界", text: "你希望对方在哪些事情上给你留一点自己的空间？" },
  { tag: "信任", text: "什么行为最能让你对一个人产生信任？" },
  { tag: "承诺", text: "比起“永远”，你更在意哪一种具体的承诺？" },
  { tag: "可靠", text: "你觉得“靠谱”具体表现在哪些小事上？" },
  { tag: "时间", text: "忙起来的时候，你希望我们怎么保持联系？" },
  { tag: "见面", text: "分开一段时间后，你最想和对方一起做的第一件事是什么？" },
  { tag: "日常", text: "如果能固定一个属于两个人的小仪式，你会选周几、做什么？" },
  { tag: "惊喜", text: "你更喜欢精心准备的惊喜，还是日常里突然的小心意？" },
  { tag: "礼物", text: "收到什么礼物会让你觉得“对方真的懂我”？" },
  { tag: "仪式感", text: "哪一个普通日子，因为对方变得特别了？" },
  { tag: "约会", text: "你心里最舒服的一次约会是热闹的，还是安静待着的？" },
  { tag: "未来", text: "想到明年，你最希望你们一起完成一件什么事？" },
  { tag: "未来", text: "你理想中的生活状态，是忙碌充实还是慢一点更自在？" },
  { tag: "生活", text: "如果以后一起住，你最在意的是安静、整洁，还是各自的节奏？" },
  { tag: "金钱", text: "在恋爱里，你更看重 AA、互相请客，还是不必算太清？" },
  { tag: "工作", text: "当你工作或学习很累时，最希望对方怎么支持你？" },
  { tag: "梦想", text: "最近有没有一件你想做却一直没开始的小事？" },
  { tag: "支持", text: "如果对方想尝试一件没把握的事，你会怎么支持？" },
  { tag: "成长", text: "你希望三年后的自己，比现在多哪一点勇气？" },
  { tag: "愿望", text: "如果不考虑预算和时间，你最想和对方一起完成什么愿望？" },
  { tag: "约定", text: "如果今晚要约定一件明年一起做的事，你会选什么？" },
  { tag: "如果", text: "如果今晚多出完全属于我们的两小时，你想怎么过？" },
  { tag: "如果", text: "如果明天醒来可以忘掉一个烦恼，你最想忘掉什么？" },
  { tag: "交换", text: "如果能和对方交换一个优点，你最想拥有对方哪一点？" },
  { tag: "角色", text: "如果我们是一部日常剧，你觉得对方是什么担当？" },
  { tag: "游戏", text: "如果把我们第一次认识做成游戏，会是什么类型？" },
  { tag: "电影", text: "如果我们的故事拍成电影，你希望它的基调是甜、搞笑还是治愈？" },
  { tag: "书本", text: "如果对方是一本书，你觉得书名会是什么？" },
  { tag: "秘密", text: "分享一件对方还不知道、但知道了会笑的小秘密。" },
  { tag: "坦白", text: "有没有一句你一直想说、却觉得有点矫情的话？" },
  { tag: "现在", text: "如果此刻只能给对方留一条语音，你最想说什么？" },
  { tag: "此刻", text: "用三个词形容你此刻对这段关系的感受。" },
  { tag: "一句", text: "用一句话形容你们现在的关系，会是什么？" },
];

// 尖锐题：更直接地聊过去、介意、边界与真实看法，低频出现。
const SHARP_QUESTIONS = [
  {
    tag: "曾经",
    text: "在遇到我之前，你有没有过一个认真喜欢的人？现在想起对方时，心里是什么感觉？",
    sharp: true,
  },
  {
    tag: "上一段",
    text: "你的上一段感情是因为什么结束的？如果重来一次，你会怎么处理当时的问题？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "你觉得对方身上最让你欣赏的一点是什么？最让你头疼的一点又是什么？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "我们相处以来，有没有哪件事让你对我有点失望，却一直没认真说？",
    sharp: true,
  },
  {
    tag: "比较",
    text: "你有没有拿我和以前喜欢过的人比较过？不用说是谁，只说说你比较了什么。",
    sharp: true,
  },
  {
    tag: "感受",
    text: "如果有一天我们分开了，你觉得最可能的原因是什么？",
    sharp: true,
  },
  {
    tag: "类型",
    text: "你觉得我身上哪一点最不像你原本喜欢的类型？",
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
    tag: "放下",
    text: "你心里还有没有真正放不下的人或一段过去？它现在还会影响你吗？",
    sharp: true,
  },
  {
    tag: "前任",
    text: "你和前任现在还有联系吗？如果有，你会怎么处理这种联系？",
    sharp: true,
  },
  {
    tag: "前任",
    text: "如果前任突然联系你，你会第一时间告诉我吗？为什么？",
    sharp: true,
  },
  {
    tag: "认真",
    text: "到目前为止，你认真谈过几段恋爱？如果不想说数字，也可以说说你从中学到了什么。",
    sharp: true,
  },
  {
    tag: "边界",
    text: "有了伴侣之后，还能不能和异性朋友单独约饭或单独出游？你的界线在哪里？",
    sharp: true,
  },
  {
    tag: "隐私",
    text: "你怎么看待伴侣之间查看手机？你自己会有想看的时候吗？",
    sharp: true,
  },
  {
    tag: "吃醋",
    text: "看到我和别人聊得很开心时，你心里真实的第一反应是什么？",
    sharp: true,
  },
  {
    tag: "安全感",
    text: "我做什么会让你吃醋或没有安全感？你希望我怎么处理？",
    sharp: true,
  },
  {
    tag: "底线",
    text: "在感情里，你最不能接受的三件事是什么？",
    sharp: true,
  },
  {
    tag: "情绪",
    text: "我们闹别扭时，你说过或差点说出口最伤人的一句话是什么？当时真正想表达什么？",
    sharp: true,
  },
  {
    tag: "真假",
    text: "你有没有对我撒过谎？如果不想说具体的事，可以说说当时为什么选择隐瞒。",
    sharp: true,
  },
  {
    tag: "隐瞒",
    text: "你有没有隐瞒过一件关于自己的事，是怕我知道后会失望的？",
    sharp: true,
  },
  {
    tag: "看法",
    text: "如果我现在问你“我是不是你的理想型”，你会怎么诚实回答？",
    sharp: true,
  },
  {
    tag: "敏感",
    text: "你觉得我们之间目前最大的问题是什么？",
    sharp: true,
  },
  {
    tag: "敏感",
    text: "你有没有过某个瞬间想过离开这段关系？当时发生了什么？",
    sharp: true,
  },
  {
    tag: "评分",
    text: "如果给我们的关系打分（满分 10 分），你会打几分？扣掉的分数是因为什么？",
    sharp: true,
  },
  {
    tag: "暧昧",
    text: "你觉得和异性朋友保持怎样的距离，才算对伴侣负责？",
    sharp: true,
  },
  {
    tag: "公开",
    text: "你愿意把我们之间的关系公开给身边的朋友吗？为什么？",
    sharp: true,
  },
  {
    tag: "距离",
    text: "如果接下来有很长一段时间见不到面，你最担心什么？需要我怎么做？",
    sharp: true,
  },
  {
    tag: "期待",
    text: "你对我现在最大的期待是什么？有没有哪件事你希望我早点明白？",
    sharp: true,
  },
  {
    tag: "未来",
    text: "你觉得一段感情要走到长期，最重要的是什么？你现在最缺的是哪一块？",
    sharp: true,
  },
];

const SHARP_CHANCE_PERCENT = 25;
const SHARP_COOLDOWN = 2;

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
  const totalQuestions = QUESTIONS.length + SHARP_QUESTIONS.length;

  // 新的一整局（题库全部用完后）才允许重新从头上抽取。
  if (history.length >= totalQuestions) {
    history.length = 0;
    room.sharpCooldown = 0;
  }

  const used = new Set(history);
  const regularPool = QUESTIONS.filter(
    (question) => !used.has(question.text),
  );
  const sharpPool = SHARP_QUESTIONS.filter(
    (question) => !used.has(question.text),
  );
  const canUseSharp = room.sharpCooldown <= 0 && sharpPool.length > 0;
  let pool;
  if (canUseSharp && crypto.randomInt(100) < SHARP_CHANCE_PERCENT) {
    pool = sharpPool;
  } else if (regularPool.length > 0) {
    pool = regularPool;
  } else if (sharpPool.length > 0) {
    // 常规题已经出完，优先用剩余的尖锐题，仍然避免重复。
    pool = sharpPool;
  } else {
    // 理论上不会到这里，保底避免返回空值。
    history.length = 0;
    room.sharpCooldown = 0;
    pool = [...QUESTIONS, ...SHARP_QUESTIONS];
  }

  const question = randomItem(pool);
  history.push(question.text);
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
