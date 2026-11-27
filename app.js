(function () {
  "use strict";

  const words = (typeof window !== "undefined" && window.WORDS)
    ? window.WORDS
    : (typeof WORDS !== "undefined" ? WORDS : []);

  const STORAGE_KEY = "ai_vocab_state_v1";
  const INTERVALS = [10, 1440, 2880, 5760, 10080, 21600, 43200];
  const LEVEL_NAMES = ["未学习", "10 分钟", "1 天", "2 天", "4 天", "7 天", "15 天", "30 天"];

  const $ = function (id) { return document.getElementById(id); };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { records: {}, days: [] };
      const data = JSON.parse(raw);
      return {
        records: data.records && typeof data.records === "object" ? data.records : {},
        days: Array.isArray(data.days) ? data.days : []
      };
    } catch (e) {
      return { records: {}, days: [] };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      toast("浏览器存储不可用，本次记录可能无法保存");
    }
  }

  let state = loadState();

  const ui = {
    view: "study",
    deck: "new",
    tag: "",
    level: "",
    studyIds: [],
    studyIndex: 0,
    quizMode: "choice",
    quiz: null,
    selectedOption: null,
    toastTimer: null
  };

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function toast(msg) {
    const old = document.querySelector(".toast");
    if (old) old.remove();
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    document.body.appendChild(el);
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(function () { el.remove(); }, 2300);
  }

  function dateStr(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function markDay() {
    const today = dateStr(new Date());
    if (state.days.indexOf(today) === -1) state.days.push(today);
  }

  function streakDays() {
    if (!state.days.length) return 0;
    const set = new Set(state.days);
    const d = new Date();
    if (!set.has(dateStr(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (set.has(dateStr(d))) {
      n++;
      d.setDate(d.getDate() - 1);
    }
    return n;
  }

  function getRecord(id) {
    const r = state.records[id];
    return {
      level: r && typeof r.level === "number" ? r.level : -1,
      dueAt: r && typeof r.dueAt === "number" ? r.dueAt : 0,
      lastReview: r && typeof r.lastReview === "number" ? r.lastReview : 0,
      reviewCount: r && typeof r.reviewCount === "number" ? r.reviewCount : 0,
      correctCount: r && typeof r.correctCount === "number" ? r.correctCount : 0,
      wrongCount: r && typeof r.wrongCount === "number" ? r.wrongCount : 0,
      starred: r ? !!r.starred : false
    };
  }

  function isDue(rec) {
    return rec.level >= 0 && rec.dueAt <= Date.now();
  }

  function applyReview(id, correct) {
    const rec = getRecord(id);
    const now = Date.now();
    if (correct) {
      rec.level = rec.level < 0 ? 0 : Math.min(rec.level + 1, INTERVALS.length - 1);
      rec.correctCount++;
    } else {
      rec.level = 0;
      rec.wrongCount++;
      rec.starred = true;
    }
    rec.lastReview = now;
    rec.dueAt = now + INTERVALS[rec.level] * 60000;
    rec.reviewCount++;
    state.records[id] = rec;
    markDay();
    saveState();
    return rec;
  }

  function shuffled(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function findWord(id) {
    for (let i = 0; i < words.length; i++) {
      if (words[i].id === id) return words[i];
    }
    return null;
  }

  function getDeckIds() {
    return words.filter(function (w) {
      const rec = getRecord(w.id);
      if (ui.tag && w.tags.indexOf(ui.tag) === -1) return false;
      if (ui.level && w.level !== ui.level) return false;
      if (ui.deck === "new") return rec.level < 0;
      if (ui.deck === "due") return isDue(rec);
      if (ui.deck === "star") return rec.starred;
      return true;
    }).map(function (w) { return w.id; });
  }

  function sensesOf(w) {
    if (Array.isArray(w.senses) && w.senses.length) return w.senses;
    const parts = String(w.pos || "").split("/").map(function (s) { return s.trim(); }).filter(Boolean);
    if (parts.length <= 1) return [{ pos: parts[0] || "", meaning: w.meaning }];
    const meanings = String(w.meaning || "").split(/[；;]/).map(function (s) { return s.trim(); }).filter(Boolean);
    return parts.map(function (p, i) { return { pos: p, meaning: meanings[i] || w.meaning }; });
  }

  function renderCard() {
    const card = $("flashcard");
    card.classList.remove("flipped");
    const id = ui.studyIds[ui.studyIndex];

    if (id === undefined) {
      $("frontWord").textContent = "暂无单词";
      $("frontPhonetic").textContent = "试试切换卡片组或筛选条件";
      $("frontLevel").textContent = "—";
      $("frontPos").textContent = "";
      $("backWord").textContent = "—";
      $("backPos").textContent = "";
      $("backMeaning").innerHTML = "";
      $("backExample").textContent = "";
      $("backExampleZh").textContent = "";
      $("backMnemonic").textContent = "";
      $("studyCounter").textContent = "0 张卡片";
      $("btnAgain").disabled = true;
      $("btnFlip").disabled = true;
      $("btnKnown").disabled = true;
      $("btnSpeak").disabled = true;
      return;
    }

    const w = findWord(id);
    const rec = getRecord(id);
    $("frontWord").textContent = w.word;
    $("frontPhonetic").textContent = w.phonetic;
    $("frontLevel").textContent = rec.level < 0 ? "未学习" : "下次 " + LEVEL_NAMES[rec.level + 1];
    const senses = sensesOf(w);
    const posList = senses.map(function (s) { return s.pos; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(" / ");
    $("frontPos").textContent = w.level + (posList ? " · " + posList : "");
    $("backWord").textContent = w.word;
    $("backPos").textContent = posList;
    $("backMeaning").innerHTML = senses.map(function (s) {
      return '<div class="sense"><span class="sense-pos">' + esc(s.pos) + "</span><span>" + esc(s.meaning) + "</span></div>";
    }).join("");
    $("backExample").textContent = w.example;
    $("backExampleZh").textContent = w.exampleZh;
    $("backMnemonic").textContent = w.mnemonic;
    $("mnemonicType").textContent = w.mnemonicType;
    $("studyCounter").textContent = (ui.studyIndex + 1) + " / " + ui.studyIds.length;
    $("btnAgain").disabled = false;
    $("btnFlip").disabled = false;
    $("btnKnown").disabled = false;
    $("btnSpeak").disabled = false;
  }

  function renderStudy() {
    ui.studyIds = getDeckIds();
    if (ui.studyIndex >= ui.studyIds.length) ui.studyIndex = 0;
    renderCard();

    const tips = {
      new: "先快速过一遍生词，点击「我认识了」进入 10 分钟后的第一次复习。",
      due: "这些单词到了复习时间。回想不出来就点「再看一次」，它会回到 10 分钟后。",
      star: "这里是需要重点关注的单词。掌握后可以取消收藏。",
      all: "全部 " + words.length + " 个词都在这里，可以自由翻阅和朗读。"
    };
    $("studyTip").textContent = tips[ui.deck] || "";
    const learned = words.filter(function (w) { return getRecord(w.id).level >= 0; }).length;
    $("studyMini").textContent = "已学习 " + learned + " / " + words.length + " 词";
  }

  function flipCard() {
    if ($("btnFlip").disabled) return;
    $("flashcard").classList.toggle("flipped");
  }

  function studyAction(correct) {
    const currentId = ui.studyIds[ui.studyIndex];
    if (currentId === undefined) return;
    const rec = applyReview(currentId, correct);
    const remains = getDeckIds().indexOf(currentId) !== -1;
    if (remains) ui.studyIndex++;
    if (correct) {
      toast("已记录 · 下次复习：" + LEVEL_NAMES[rec.level + 1] + "后");
    } else {
      toast("已加入生词本 · 10 分钟后重新复习");
    }
    renderAll();
  }

  function buildQuiz(mode, count) {
    const learned = words.filter(function (w) { return getRecord(w.id).level >= 0; });
    const pool = learned.length >= count ? learned : words;
    const picked = shuffled(pool).slice(0, count);

    return picked.map(function (w, i) {
      const qmode = mode === "mixed" ? (i % 2 === 0 ? "choice" : "spell") : mode;
      const shortMeaning = w.meaning.split(/[；;]/)[0];
      if (qmode === "choice") {
        const set = new Set([shortMeaning]);
        const others = shuffled(words.filter(function (x) { return x.id !== w.id; }));
        for (let k = 0; k < others.length && set.size < 4; k++) {
          set.add(others[k].meaning.split(/[；;]/)[0]);
        }
        return {
          wordId: w.id,
          type: "choice",
          answer: shortMeaning,
          options: shuffled(Array.from(set))
        };
      }
      return {
        wordId: w.id,
        type: "spell",
        answer: w.word.toLowerCase(),
        hint: w.word.charAt(0) + "_".repeat(w.word.length - 1)
      };
    });
  }

  function startQuiz() {
    let count = parseInt($("quizCount").value, 10);
    if (!count || count < 1) count = 10;
    count = Math.min(count, words.length);
    const modeNames = { choice: "选择题", spell: "拼写题", mixed: "混合模式" };
    ui.quiz = {
      questions: buildQuiz(ui.quizMode, count),
      index: 0,
      answers: [],
      submitted: false
    };
    ui.selectedOption = null;
    $("quizStat").textContent = count + " 题 · " + modeNames[ui.quizMode];
    $("quizResult").classList.add("hidden");
    $("quizArea").classList.remove("hidden");
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const q = ui.quiz.questions[ui.quiz.index];
    const w = findWord(q.wordId);
    $("quizProgress").textContent = "第 " + (ui.quiz.index + 1) + " / " + ui.quiz.questions.length + " 题 · " + (q.type === "choice" ? "选择题" : "拼写题");

    if (q.type === "choice") {
      $("quizQuestion").innerHTML = esc(w.word) + "<small>" + esc(w.phonetic) + " · 选出正确的中文释义</small>";
      $("quizOptions").innerHTML = q.options.map(function (o, i) {
        return '<button class="option-btn" type="button" data-value="' + esc(o) + '">' + String.fromCharCode(65 + i) + ". " + esc(o) + "</button>";
      }).join("");
    } else {
      $("quizQuestion").innerHTML = esc(w.meaning) + "<small>根据中文释义写出英文单词 · 首字母提示：" + esc(q.hint) + "</small>";
      $("quizOptions").innerHTML = '<input class="spell-input" id="spellInput" type="text" autocomplete="off" placeholder="输入英文单词" />';
    }

    ui.selectedOption = null;
    $("quizFeedback").className = "quiz-feedback hidden";
    $("quizFeedback").innerHTML = "";
    $("btnSubmitAnswer").classList.remove("hidden");
    $("btnSubmitAnswer").disabled = false;
    $("btnNextQuestion").classList.add("hidden");
  }

  function submitAnswer() {
    if (!ui.quiz || ui.quiz.submitted) return;
    const q = ui.quiz.questions[ui.quiz.index];
    const w = findWord(q.wordId);
    let userAnswer = "";
    if (q.type === "choice") {
      userAnswer = ui.selectedOption || "";
    } else {
      const input = $("spellInput");
      userAnswer = input ? input.value.trim().toLowerCase() : "";
    }
    if (!userAnswer) {
      toast("请先作答");
      return;
    }

    const correct = userAnswer === q.answer;
    const rec = applyReview(q.wordId, correct);
    ui.quiz.answers.push({ wordId: q.wordId, correct: correct, userAnswer: userAnswer });
    ui.quiz.submitted = true;

    if (q.type === "choice") {
      document.querySelectorAll(".option-btn").forEach(function (btn) {
        if (btn.dataset.value === q.answer) btn.classList.add("correct");
        else if (btn.dataset.value === userAnswer) btn.classList.add("wrong");
        btn.disabled = true;
      });
    } else {
      const input = $("spellInput");
      if (input) input.disabled = true;
    }

    const fb = $("quizFeedback");
    fb.className = "quiz-feedback " + (correct ? "ok" : "no");
    fb.innerHTML = "<strong>" + (correct ? "回答正确" : "回答错误") + "</strong> · 正确答案：" + esc(w.word) + " — " + esc(w.meaning) +
      "<p>下次复习：" + LEVEL_NAMES[rec.level + 1] + "后 · " + esc(w.mnemonic) + "</p>";

    $("btnSubmitAnswer").classList.add("hidden");
    $("btnNextQuestion").classList.remove("hidden");
    renderReview();
    renderProgress();
    renderLibrary();
    renderStudy();
  }

  function nextQuestion() {
    ui.quiz.index++;
    if (ui.quiz.index >= ui.quiz.questions.length) {
      showResult();
    } else {
      ui.quiz.submitted = false;
      renderQuizQuestion();
    }
  }

  function showResult() {
    const answers = ui.quiz.answers;
    const total = answers.length;
    const right = answers.filter(function (a) { return a.correct; }).length;
    const acc = total ? Math.round(right / total * 100) : 0;
    const wrongs = answers.filter(function (a) { return !a.correct; });

    $("quizArea").classList.add("hidden");
    $("quizResult").classList.remove("hidden");
    let html = "<h3>测验完成</h3>" +
      '<div class="result-score">' + right + " / " + total + " · 正确率 " + acc + "%</div>" +
      '<p class="muted">答错的单词已加入生词本，所有作答都已按遗忘曲线安排下次复习。</p>';

    if (wrongs.length) {
      html += '<div class="result-list"><strong>错题回顾</strong>' + wrongs.map(function (a) {
        const w = findWord(a.wordId);
        return "<div>" + esc(w.word) + " — " + esc(w.meaning) + "</div>";
      }).join("") + "</div>";
    } else {
      html += '<p class="muted">全部答对，很棒！</p>';
    }
    html += '<div class="quiz-actions">' +
      '<button class="btn btn-primary" id="btnQuizAgain" type="button">再测一次</button>' +
      '<button class="btn btn-secondary" id="btnQuizToStudy" type="button">去复习错题</button>' +
      "</div>";
    $("quizResult").innerHTML = html;
    $("btnQuizAgain").addEventListener("click", startQuiz);
    $("btnQuizToStudy").addEventListener("click", function () {
      setDeck("star");
      switchView("study");
    });
  }

  function renderReview() {
    const due = words.filter(function (w) { return isDue(getRecord(w.id)); });
    $("reviewStat").textContent = due.length + " 个待复习";
    if (!due.length) {
      $("dueList").innerHTML = '<div class="empty">今天没有到期的单词。去「学习卡片」背几个新词吧。</div>';
      return;
    }
    $("dueList").innerHTML = due.map(function (w) {
      const rec = getRecord(w.id);
      return '<div class="word-row">' +
        '<div class="word-row-main"><strong>' + esc(w.word) + "</strong><span>" + esc(w.phonetic) + "</span><p>" + esc(w.meaning) + "</p></div>" +
        '<div class="row-actions"><span class="badge badge-soft">已学 ' + (rec.reviewCount) + " 次</span>" +
        '<button class="btn btn-sm btn-secondary" type="button" data-act="go" data-id="' + w.id + '">去学习</button>' +
        '<button class="btn btn-sm btn-primary" type="button" data-act="ok" data-id="' + w.id + '">记住了</button></div></div>';
    }).join("");
  }

  function renderProgress() {
    let learned = 0, due = 0, starred = 0, totalReviews = 0, correct = 0;
    const counts = new Array(8).fill(0);
    words.forEach(function (w) {
      const rec = getRecord(w.id);
      if (rec.level >= 0) learned++;
      if (isDue(rec)) due++;
      if (rec.starred) starred++;
      totalReviews += rec.reviewCount;
      correct += rec.correctCount;
      counts[rec.level < 0 ? 0 : rec.level + 1]++;
    });
    const acc = totalReviews ? Math.round(correct / totalReviews * 100) : 0;
    const cards = [
      { label: "词库总量", value: words.length, foot: "高考 / 四级 / 六级" },
      { label: "已学习", value: learned, foot: "还有 " + (words.length - learned) + " 个未学" },
      { label: "今日待复习", value: due, foot: "到期单词" },
      { label: "生词本", value: starred, foot: "答错自动加入" },
      { label: "累计作答", value: totalReviews, foot: "次复习记录" },
      { label: "正确率", value: acc + "%", foot: "答对 / 总作答" }
    ];
    $("statCards").innerHTML = cards.map(function (c) {
      return '<div class="stat-card"><div class="label">' + c.label + '</div><div class="value">' + c.value + '</div><div class="foot">' + c.foot + "</div></div>";
    }).join("") + '<div class="stat-card"><div class="label">连续学习</div><div class="value">' + streakDays() + '</div><div class="foot">天</div></div>';

    $("levelBars").innerHTML = LEVEL_NAMES.map(function (name, i) {
      const pct = words.length ? Math.round(counts[i] / words.length * 100) : 0;
      return '<div class="level-bar"><span class="name">' + name + '</span><span class="track"><span class="fill" style="width:' + pct + '%"></span></span><span class="num">' + counts[i] + "</span></div>";
    }).join("");

    let advice;
    if (learned === 0) advice = "还没有开始学习。建议先从「未学习」卡片组过 10 个新词，再用测验检验效果。";
    else if (due > 10) advice = "待复习单词较多，建议先清理「今日复习」列表，再学习新词，避免堆积。";
    else if (acc > 0 && acc < 60) advice = "正确率偏低，说明复习间隔可能偏长。可以多用「拼写题」加强回忆强度，并把错题放进生词本反复看。";
    else if (learned >= words.length) advice = "词库已全部学过。接下来保持每日复习，把间隔逐步拉长到 15 天、30 天，形成长期记忆。";
    else advice = "学习节奏不错。保持每天先看「今日复习」，再背 5 到 10 个新词，正确率会稳步提升。";
    $("advice").textContent = advice;
  }

  function renderLibrary() {
    const q = ($("searchInput").value || "").trim().toLowerCase();
    const tag = $("libraryTag").value;
    const level = $("libraryLevel") ? $("libraryLevel").value : "";
    const list = words.filter(function (w) {
      if (tag && w.tags.indexOf(tag) === -1) return false;
      if (level && w.level !== level) return false;
      if (!q) return true;
      const hay = (w.word + " " + w.meaning + " " + w.example + " " + w.exampleZh + " " + w.mnemonic + " " + w.level).toLowerCase();
      return hay.indexOf(q) !== -1;
    });
    $("libraryCount").textContent = list.length + " / " + words.length + " 个单词";
    if (!list.length) {
      $("libraryList").innerHTML = '<div class="empty">没有匹配的单词</div>';
      return;
    }
    $("libraryList").innerHTML = list.map(function (w) {
      const rec = getRecord(w.id);
      const status = rec.level < 0 ? "未学习" : (rec.level >= 5 ? "已掌握" : "学习中");
      return '<div class="library-item" data-id="' + w.id + '">' +
        '<div class="top"><div><strong>' + esc(w.word) + '</strong><span class="phonetic-small">' + esc(w.phonetic) + "</span></div>" +
        '<button class="star-btn ' + (rec.starred ? "on" : "") + '" type="button" data-star="' + w.id + '" title="收藏 / 取消收藏">' + (rec.starred ? "★" : "☆") + "</button></div>" +
        "<p>" + esc(w.meaning) + "</p>" +
        '<div class="tags"><span class="level-tag level-' + esc(w.level) + '">' + esc(w.level) + '</span><span>' + status + "</span>" + w.tags.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("") + "</div></div>";
    }).join("");
  }

  function renderAll() {
    renderStudy();
    renderReview();
    renderProgress();
    renderLibrary();
  }

  function setDeck(deck) {
    ui.deck = deck;
    ui.studyIndex = 0;
    document.querySelectorAll("#deckFilter button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.deck === deck);
    });
    renderStudy();
  }

  function switchView(view) {
    ui.view = view;
    document.querySelectorAll(".tab").forEach(function (b) {
      b.classList.toggle("active", b.dataset.view === view);
    });
    document.querySelectorAll(".view").forEach(function (s) {
      s.classList.toggle("active", s.id === "view-" + view);
    });
    if (view === "study") renderStudy();
    if (view === "review") renderReview();
    if (view === "progress") renderProgress();
    if (view === "library") renderLibrary();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function speak(word) {
    if (!("speechSynthesis" in window)) {
      toast("当前浏览器不支持语音朗读");
      return;
    }
    const u = new SpeechSynthesisUtterance(word);
    u.lang = "en-US";
    u.rate = 0.9;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  function fillTags() {
    const tags = Array.from(new Set(words.reduce(function (acc, w) { return acc.concat(w.tags); }, []))).sort();
    ["tagFilter", "libraryTag"].forEach(function (id) {
      const sel = $(id);
      tags.forEach(function (t) {
        const o = document.createElement("option");
        o.value = t;
        o.textContent = t;
        sel.appendChild(o);
      });
    });
  }

  function bindEvents() {
    document.querySelectorAll(".tab").forEach(function (b) {
      b.addEventListener("click", function () { switchView(b.dataset.view); });
    });

    document.querySelectorAll("#deckFilter button").forEach(function (b) {
      b.addEventListener("click", function () {
        ui.tag = $("tagFilter").value;
        setDeck(b.dataset.deck);
      });
    });
    document.querySelectorAll("#quizMode button").forEach(function (b) {
      b.addEventListener("click", function () {
        ui.quizMode = b.dataset.mode;
        document.querySelectorAll("#quizMode button").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
    });

    $("tagFilter").addEventListener("change", function () {
      ui.tag = this.value;
      renderStudy();
    });
    if ($("levelFilter")) $("levelFilter").addEventListener("change", function () {
      ui.level = this.value;
      renderStudy();
    });
    $("libraryTag").addEventListener("change", renderLibrary);
    if ($("libraryLevel")) $("libraryLevel").addEventListener("change", renderLibrary);
    $("searchInput").addEventListener("input", renderLibrary);

    $("flashcard").addEventListener("click", function (e) {
      if (e.target.closest("#btnSpeak")) return;
      flipCard();
    });
    $("btnSpeak").addEventListener("click", function (e) {
      e.stopPropagation();
      const id = ui.studyIds[ui.studyIndex];
      if (id !== undefined) speak(findWord(id).word);
    });
    $("btnFlip").addEventListener("click", flipCard);
    $("btnAgain").addEventListener("click", function () { studyAction(false); });
    $("btnKnown").addEventListener("click", function () { studyAction(true); });

    $("btnStartQuiz").addEventListener("click", startQuiz);
    $("quizOptions").addEventListener("click", function (e) {
      const btn = e.target.closest(".option-btn");
      if (!btn || ui.quiz.submitted) return;
      document.querySelectorAll(".option-btn").forEach(function (b) { b.classList.remove("selected"); });
      btn.classList.add("selected");
      ui.selectedOption = btn.dataset.value;
    });
    $("btnSubmitAnswer").addEventListener("click", submitAnswer);
    $("btnNextQuestion").addEventListener("click", nextQuestion);

    $("btnRefreshReview").addEventListener("click", function () {
      renderReview();
      renderProgress();
      toast("复习列表已刷新");
    });
    $("dueList").addEventListener("click", function (e) {
      const btn = e.target.closest("button[data-act]");
      if (!btn) return;
      const id = Number(btn.dataset.id);
      if (btn.dataset.act === "ok") {
        const rec = applyReview(id, true);
        toast("已记录 · 下次复习：" + LEVEL_NAMES[rec.level + 1] + "后");
        renderAll();
      } else {
        setDeck("due");
        ui.studyIndex = Math.max(0, ui.studyIds.indexOf(id));
        renderStudy();
        switchView("study");
      }
    });

    $("libraryList").addEventListener("click", function (e) {
      const star = e.target.closest("[data-star]");
      if (star) {
        e.stopPropagation();
        const id = Number(star.dataset.star);
        const rec = getRecord(id);
        rec.starred = !rec.starred;
        state.records[id] = rec;
        saveState();
        renderAll();
        toast(rec.starred ? "已加入生词本" : "已取消收藏");
        return;
      }
      const item = e.target.closest(".library-item");
      if (item) {
        const id = Number(item.dataset.id);
        setDeck("all");
        ui.studyIndex = Math.max(0, ui.studyIds.indexOf(id));
        renderStudy();
        switchView("study");
      }
    });

    document.addEventListener("keydown", function (e) {
      if (ui.view !== "study") return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.code === "Space") {
        e.preventDefault();
        flipCard();
      } else if (e.key === "ArrowLeft") {
        studyAction(false);
      } else if (e.key === "ArrowRight") {
        studyAction(true);
      }
    });
  }

  function init() {
    $("libraryIntro").textContent = "共 " + words.length + " 个词（高考 / 四级 / 六级），支持等级、主题与关键词筛选，点击单词可直接进入学习卡片。";
    fillTags();
    const labels = LEVEL_NAMES.slice(1);
    $("intervalList").innerHTML = labels.map(function (l) { return "<span>" + l + "</span>"; }).join("");
    $("reviewIntervals").innerHTML = labels.map(function (l, i) { return "<span>" + (i + 1) + ". " + l + "</span>"; }).join("");
    bindEvents();
    renderAll();
  }

  init();
})();
