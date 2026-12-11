(() => {
  const STORAGE_KEY = 'fabsafe_state_v1';
  const DATA = window.FABSAFE_DATA;

  const DEFAULT_STATE = {
    theme: 'light',
    streak: { count: 0, lastDate: '' },
    answered: {}, // { qId: { correct: bool, attempts: num, lastAt: num } }
    mistakes: [], // [qId]
    bookmarks: [], // [qId]
    scenarios: {}, // { scId: { bestScore: num, total: num, passed: bool } }
    flashcards: {}, // { fcId: 'known' | 'fuzzy' | 'unknown' }
    customQuestions: []
  };

  let state = loadState();
  let currentView = 'dashboard';

  // Quiz session state
  let quizFilterCat = 'all';
  let quizMode = 'order';
  let quizQueue = [];
  let quizIndex = 0;
  let selectedOptions = [];
  let quizSubmitted = false;

  // Scenario session state
  let activeScenario = null;
  let scenarioStepIdx = 0;
  let scenarioStepTried = false;
  let scenarioFirstTryCorrect = 0;
  let scenarioChoiceFeedback = null;

  // Flashcard session state
  let fcFilter = 'all';
  let fcQueue = [];
  let fcIndex = 0;
  let fcFlipped = false;

  // PWA install prompt
  let deferredInstallPrompt = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredCloneSafe(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredCloneSafe(DEFAULT_STATE),
        ...parsed,
        streak: { ...DEFAULT_STATE.streak, ...(parsed.streak || {}) }
      };
    } catch {
      return structuredCloneSafe(DEFAULT_STATE);
    }
  }

  function structuredCloneSafe(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function getTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function touchStreak() {
    const today = getTodayStr();
    if (state.streak.lastDate === today) return;
    if (state.streak.lastDate) {
      const prev = new Date(state.streak.lastDate + 'T00:00:00');
      const curr = new Date(today + 'T00:00:00');
      const diffDays = Math.round((curr - prev) / 86400000);
      state.streak.count = diffDays === 1 ? state.streak.count + 1 : 1;
    } else {
      state.streak.count = 1;
    }
    state.streak.lastDate = today;
    saveState();
  }

  function getAllQuestions() {
    return [...DATA.questions, ...(state.customQuestions || [])];
  }

  function getCategoryName(catId) {
    const found = DATA.categories.find((c) => c.id === catId);
    return found ? found.name : '自定义题库';
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2200);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===== Theme =====
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const isDark = theme === 'dark';
    const dBtn = document.getElementById('themeToggleBtn');
    const mBtn = document.getElementById('mobileThemeBtn');
    if (dBtn) dBtn.textContent = isDark ? '☀️ 切换白班浅色模式' : '🌙 切换夜班深色模式';
    if (mBtn) mBtn.textContent = isDark ? '☀️' : '🌙';
    saveState();
  }

  // ===== Navigation =====
  function switchView(viewName) {
    currentView = viewName;
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('#desktopNav .nav-item, #mobileNav .bottom-nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    if (viewName === 'dashboard') renderDashboard();
    if (viewName === 'quiz') {
      renderQuizCategoryChips();
      if (!quizQueue.length) buildQuizQueue();
      renderQuizCard();
    }
    if (viewName === 'scenarios') {
      if (!activeScenario) renderScenarioList();
    }
    if (viewName === 'flashcards') {
      if (!fcQueue.length) buildFlashcardQueue();
      renderFlashcard();
    }
    if (viewName === 'mistakes') renderBankViews();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateGlobalBadges() {
    const mCount = state.mistakes.length;
    const badge = document.getElementById('sidebarMistakeCount');
    if (badge) {
      badge.textContent = mCount;
      badge.hidden = mCount === 0;
    }
  }

  // ===== Dashboard =====
  function renderDashboard() {
    const allQ = getAllQuestions();
    const masteredQ = allQ.filter((q) => state.answered[q.id]?.correct).length;
    const rate = allQ.length ? Math.round((masteredQ / allQ.length) * 100) : 0;

    const passedScenarios = DATA.scenarios.filter((s) => state.scenarios[s.id]?.passed).length;
    const knownFc = DATA.flashcards.filter((f) => state.flashcards[f.id] === 'known').length;

    document.getElementById('statStreak').textContent = state.streak.count;
    document.getElementById('statQuizRate').textContent = `${rate}%`;
    document.getElementById('statQuizSub').textContent = `已掌握 ${masteredQ} / ${allQ.length} 题`;
    document.getElementById('statScenarioRate').textContent = `${passedScenarios} / ${DATA.scenarios.length}`;
    document.getElementById('statFlashcardRate').textContent = `${knownFc} / ${DATA.flashcards.length}`;
    document.getElementById('statMistakeNum').textContent = state.mistakes.length;

    const modWrap = document.getElementById('dashboardModules');
    const cats = [...DATA.categories];
    if (state.customQuestions.length > 0) {
      cats.push({
        id: 'custom',
        name: '自定义导入题库',
        priority: 'P2',
        desc: '你手动导入的扩展题库或岗位脱敏笔记'
      });
    }

    modWrap.innerHTML = cats
      .map((cat) => {
        const list = allQ.filter((q) => q.category === cat.id);
        const done = list.filter((q) => state.answered[q.id]?.correct).length;
        const pct = list.length ? Math.round((done / list.length) * 100) : 0;
        const pClass = cat.priority === 'P0' ? 'pill-p0' : cat.priority === 'P1' ? 'pill-p1' : 'pill-p2';
        return `
          <div class="module-card" data-jump-cat="${escapeHtml(cat.id)}">
            <div class="module-top">
              <span class="module-name">${escapeHtml(cat.name)}</span>
              <span class="pill ${pClass}">${escapeHtml(cat.priority)}</span>
            </div>
            <div class="module-desc">${escapeHtml(cat.desc)}</div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%"></div>
            </div>
            <div class="module-meta">
              <span>已掌握 ${done} / ${list.length} 题</span>
              <strong>${pct}%</strong>
            </div>
          </div>
        `;
      })
      .join('');

    modWrap.querySelectorAll('.module-card').forEach((card) => {
      card.addEventListener('click', () => {
        quizFilterCat = card.dataset.jumpCat;
        quizMode = 'order';
        document.getElementById('quizModeSelect').value = 'order';
        buildQuizQueue();
        switchView('quiz');
      });
    });

    updateGlobalBadges();
  }

  // ===== Quiz Engine =====
  function renderQuizCategoryChips() {
    const wrap = document.getElementById('quizCategoryChips');
    const cats = [{ id: 'all', name: '全部模块' }, ...DATA.categories];
    if (state.customQuestions.length > 0) {
      cats.push({ id: 'custom', name: '自定义题库' });
    }
    wrap.innerHTML = cats
      .map(
        (c) => `
      <button class="chip ${quizFilterCat === c.id ? 'active' : ''}" data-cat="${escapeHtml(c.id)}">
        ${escapeHtml(c.name)}
      </button>`
      )
      .join('');

    wrap.querySelectorAll('.chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        quizFilterCat = btn.dataset.cat;
        buildQuizQueue();
        renderQuizCategoryChips();
        renderQuizCard();
      });
    });
  }

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildQuizQueue(limit = 0) {
    let pool = getAllQuestions();
    if (quizFilterCat !== 'all') {
      pool = pool.filter((q) => q.category === quizFilterCat);
    }
    if (quizMode === 'unmastered') {
      pool = pool.filter((q) => !state.answered[q.id]?.correct);
    } else if (quizMode === 'mistakes') {
      pool = pool.filter((q) => state.mistakes.includes(q.id));
    } else if (quizMode === 'bookmarks') {
      pool = pool.filter((q) => state.bookmarks.includes(q.id));
    }

    if (quizMode === 'random' || limit > 0) {
      pool = shuffle(pool);
    }
    if (limit > 0) {
      pool = pool.slice(0, limit);
    }

    quizQueue = pool;
    quizIndex = 0;
    selectedOptions = [];
    quizSubmitted = false;
  }

  function renderQuizCard() {
    const container = document.getElementById('quizContainer');
    if (!quizQueue.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">🎉</div>
          <h3>当前筛选条件下没有题目</h3>
          <p class="muted-text">你可以切换其他分类/模式，或回到全部模块继续刷题。</p>
          <div style="margin-top:14px;">
            <button class="btn btn-primary" id="resetFilterBtn">查看全部题目</button>
          </div>
        </div>
      `;
      document.getElementById('resetFilterBtn')?.addEventListener('click', () => {
        quizFilterCat = 'all';
        quizMode = 'order';
        document.getElementById('quizModeSelect').value = 'order';
        buildQuizQueue();
        renderQuizCategoryChips();
        renderQuizCard();
      });
      return;
    }

    const q = quizQueue[quizIndex];
    const typeLabel = q.type === 'multi' ? '多选题' : q.type === 'judge' ? '判断题' : '单选题';
    const pClass = q.priority === 'P0' ? 'pill-p0' : q.priority === 'P1' ? 'pill-p1' : 'pill-p2';
    const isBookmarked = state.bookmarks.includes(q.id);
    const pct = Math.round(((quizIndex + 1) / quizQueue.length) * 100);
    const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

    const optionsHtml = q.options
      .map((opt, idx) => {
        let cls = 'option-btn';
        if (quizSubmitted) {
          const isAns = q.answer.includes(idx);
          const isPicked = selectedOptions.includes(idx);
          if (isAns) cls += ' correct';
          else if (isPicked && !isAns) cls += ' wrong';
        } else if (selectedOptions.includes(idx)) {
          cls += ' selected';
        }
        return `
          <button class="${cls}" data-opt="${idx}" ${quizSubmitted ? 'disabled' : ''}>
            <span class="option-key">${letters[idx] || idx + 1}</span>
            <span>${escapeHtml(opt)}</span>
          </button>
        `;
      })
      .join('');

    let answerHtml = '';
    if (quizSubmitted) {
      const isCorrect =
        selectedOptions.length === q.answer.length &&
        selectedOptions.every((v) => q.answer.includes(v));
      const ansLetters = q.answer.map((i) => letters[i]).join('、');
      answerHtml = `
        <div class="answer-panel">
          <div class="answer-status ${isCorrect ? 'is-ok' : 'is-err'}">
            ${isCorrect ? '✅ 回答正确！' : `❌ 回答有误 · 正确答案：${ansLetters}`}
          </div>
          <div><strong>考点解析：</strong>${escapeHtml(q.explanation)}</div>
          ${
            q.fieldTip
              ? `<div class="field-tip"><strong>🏭 Fab 现场防坑提示：</strong>${escapeHtml(q.fieldTip)}</div>`
              : ''
          }
        </div>
      `;
    }

    container.innerHTML = `
      <div class="card">
        <div class="quiz-header-bar">
          <div class="quiz-badges">
            <span class="pill ${pClass}">${escapeHtml(q.priority || 'P1')}</span>
            <span class="pill pill-accent">${typeLabel}</span>
            <span class="pill pill-muted">${escapeHtml(getCategoryName(q.category))}</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="muted-text"><strong>${quizIndex + 1}</strong> / ${quizQueue.length}</span>
            <button class="btn btn-outline btn-sm" id="bookmarkBtn">
              ${isBookmarked ? '★ 已收藏' : '☆ 收藏'}
            </button>
          </div>
        </div>

        <div class="progress-track" style="margin-bottom:14px;">
          <div class="progress-fill" style="width:${pct}%"></div>
        </div>

        <div class="quiz-stem">${escapeHtml(q.stem)}</div>
        <div class="options-list">${optionsHtml}</div>

        ${
          !quizSubmitted && q.type === 'multi'
            ? `<div style="margin-top:14px;">
                <button class="btn btn-primary" id="submitMultiBtn" ${selectedOptions.length === 0 ? 'disabled' : ''}>
                  确认提交多选答案
                </button>
              </div>`
            : ''
        }

        ${answerHtml}

        <div class="quiz-footer">
          <button class="btn btn-outline" id="prevQBtn" ${quizIndex === 0 ? 'disabled' : ''}>← 上一题</button>
          <span class="muted-text" style="font-size:12px;">快捷键：数字选选项 · Enter 下一题</span>
          <button class="btn btn-primary" id="nextQBtn">
            ${quizIndex < quizQueue.length - 1 ? '下一题 →' : '完成本轮 🏁'}
          </button>
        </div>
      </div>
    `;

    container.querySelectorAll('.option-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.opt);
        if (q.type === 'multi') {
          if (selectedOptions.includes(idx)) {
            selectedOptions = selectedOptions.filter((v) => v !== idx);
          } else {
            selectedOptions.push(idx);
          }
          renderQuizCard();
        } else {
          selectedOptions = [idx];
          submitCurrentQuestion();
        }
      });
    });

    document.getElementById('submitMultiBtn')?.addEventListener('click', submitCurrentQuestion);

    document.getElementById('bookmarkBtn')?.addEventListener('click', () => {
      if (state.bookmarks.includes(q.id)) {
        state.bookmarks = state.bookmarks.filter((id) => id !== q.id);
        showToast('已取消收藏');
      } else {
        state.bookmarks.push(q.id);
        showToast('已加入收藏夹');
      }
      saveState();
      renderQuizCard();
    });

    document.getElementById('prevQBtn')?.addEventListener('click', () => {
      if (quizIndex > 0) {
        quizIndex--;
        selectedOptions = [];
        quizSubmitted = false;
        renderQuizCard();
      }
    });

    document.getElementById('nextQBtn')?.addEventListener('click', () => {
      if (quizIndex < quizQueue.length - 1) {
        quizIndex++;
        selectedOptions = [];
        quizSubmitted = false;
        renderQuizCard();
      } else {
        showToast('🎉 本轮刷题完成！可回到看板查看掌握率');
        switchView('dashboard');
      }
    });
  }

  function submitCurrentQuestion() {
    const q = quizQueue[quizIndex];
    if (!q || quizSubmitted || !selectedOptions.length) return;
    quizSubmitted = true;

    const isCorrect =
      selectedOptions.length === q.answer.length &&
      selectedOptions.every((v) => q.answer.includes(v));

    const prev = state.answered[q.id] || { attempts: 0 };
    state.answered[q.id] = {
      correct: isCorrect,
      attempts: prev.attempts + 1,
      lastAt: Date.now()
    };

    if (!isCorrect) {
      if (!state.mistakes.includes(q.id)) state.mistakes.push(q.id);
    } else {
      state.mistakes = state.mistakes.filter((id) => id !== q.id);
    }

    touchStreak();
    saveState();
    updateGlobalBadges();
    renderQuizCard();
  }

  // ===== Scenario Simulator =====
  function renderScenarioList() {
    activeScenario = null;
    document.getElementById('scenarioListView').hidden = false;
    document.getElementById('scenarioPlayView').hidden = true;

    const grid = document.getElementById('scenarioGrid');
    grid.innerHTML = DATA.scenarios
      .map((sc) => {
        const rec = state.scenarios[sc.id];
        const statusHtml = rec?.passed
          ? `<span class="pill pill-p2">✅ 零失误通关</span>`
          : rec
          ? `<span class="pill pill-p1">最高 ${rec.bestScore}/${rec.total} 步</span>`
          : `<span class="pill pill-muted">未演练</span>`;

        const levelName =
          sc.level === 'CRITICAL' ? '二级高危报警' : sc.level === 'WARNING' ? '早期预警升级' : '隔离动用红线';

        return `
          <div class="scenario-card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <span class="alarm-badge alarm-${sc.level}">
                <span class="pulse-dot"></span>${levelName}
              </span>
              ${statusHtml}
            </div>
            <h3 style="font-size:16px;line-height:1.4;">${escapeHtml(sc.title)}</h3>
            <div class="muted-text" style="font-size:12.5px;">📍 ${escapeHtml(sc.location)}</div>
            <p class="muted-text" style="flex:1;">${escapeHtml(sc.summary)}</p>
            <button class="btn btn-primary full-width" data-start-sc="${escapeHtml(sc.id)}">
              进入中控处置 (${sc.steps.length} 个关键决策)
            </button>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-start-sc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = DATA.scenarios.find((s) => s.id === btn.dataset.startSc);
        if (sc) startScenario(sc);
      });
    });
  }

  function startScenario(sc) {
    activeScenario = sc;
    scenarioStepIdx = 0;
    scenarioStepTried = false;
    scenarioFirstTryCorrect = 0;
    scenarioChoiceFeedback = null;
    document.getElementById('scenarioListView').hidden = true;
    document.getElementById('scenarioPlayView').hidden = false;
    renderScenarioStep();
  }

  function renderScenarioStep() {
    const wrap = document.getElementById('scenarioPlayView');
    const sc = activeScenario;

    // Finished state
    if (scenarioStepIdx >= sc.steps.length) {
      const total = sc.steps.length;
      const passed = scenarioFirstTryCorrect === total;
      const prev = state.scenarios[sc.id];
      state.scenarios[sc.id] = {
        bestScore: Math.max(prev?.bestScore || 0, scenarioFirstTryCorrect),
        total,
        passed: Boolean(prev?.passed || passed)
      };
      touchStreak();
      saveState();

      wrap.innerHTML = `
        <div class="card" style="text-align:center;padding:34px 22px;">
          <div style="font-size:44px;">${passed ? '🏆' : '📋'}</div>
          <h2 style="margin:10px 0 6px;">${passed ? '演练零失误通关！' : '演练完成 · 建议复盘薄弱环节'}</h2>
          <p class="muted-text" style="margin-bottom:18px;">
            场景：${escapeHtml(sc.title)}<br/>
            一次决策正确：<strong>${scenarioFirstTryCorrect} / ${total}</strong> 步
          </p>
          <div class="row-actions" style="justify-content:center;">
            <button class="btn btn-outline" id="retryScBtn">重新演练一遍</button>
            <button class="btn btn-primary" id="backScListBtn">返回情景列表</button>
          </div>
        </div>
      `;
      document.getElementById('retryScBtn').addEventListener('click', () => startScenario(sc));
      document.getElementById('backScListBtn').addEventListener('click', renderScenarioList);
      return;
    }

    const step = sc.steps[scenarioStepIdx];
    const choicesHtml = step.choices
      .map(
        (ch, idx) => `
      <button class="option-btn" data-sc-choice="${idx}" ${scenarioChoiceFeedback?.isCorrect ? 'disabled' : ''}>
        <span class="option-key">${idx + 1}</span>
        <span>${escapeHtml(ch.text)}</span>
      </button>`
      )
      .join('');

    const fbHtml = scenarioChoiceFeedback
      ? `
      <div class="scenario-feedback ${scenarioChoiceFeedback.isCorrect ? 'ok' : 'bad'}">
        <strong>${scenarioChoiceFeedback.isCorrect ? '✅' : '⚠️'} [${escapeHtml(scenarioChoiceFeedback.riskTag)}]</strong>
        <div style="margin-top:4px;">${escapeHtml(scenarioChoiceFeedback.feedback)}</div>
        ${
          scenarioChoiceFeedback.isCorrect
            ? `<div style="margin-top:12px;">
                <button class="btn btn-primary btn-sm" id="nextScStepBtn">
                  ${scenarioStepIdx < sc.steps.length - 1 ? '进入下一步处置 →' : '查看演练复盘报告'}
                </button>
              </div>`
            : `<div class="muted-text" style="margin-top:6px;font-size:12.5px;">请重新选择正确的处置动作以继续推进。</div>`
        }
      </div>`
      : '';

    wrap.innerHTML = `
      <div style="margin-bottom:12px;">
        <button class="btn btn-outline btn-sm" id="exitScBtn">← 退出当前演练</button>
      </div>
      <div class="console-banner level-${sc.level}">
        <div class="console-meta">
          <span>ALARM: ${escapeHtml(sc.alarmCode)}</span>
          <span>LOC: ${escapeHtml(sc.location)}</span>
          <span>STEP ${scenarioStepIdx + 1} / ${sc.steps.length}</span>
        </div>
        <div class="console-title">${escapeHtml(sc.title)}</div>
        <div class="console-summary">${escapeHtml(sc.summary)}</div>
      </div>

      <div class="card">
        <div class="quiz-stem" style="margin-top:0;">${escapeHtml(step.prompt)}</div>
        <div class="options-list">${choicesHtml}</div>
        ${fbHtml}
      </div>
    `;

    document.getElementById('exitScBtn').addEventListener('click', renderScenarioList);

    wrap.querySelectorAll('[data-sc-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = step.choices[Number(btn.dataset.scChoice)];
        if (!scenarioStepTried) {
          scenarioStepTried = true;
          if (ch.isCorrect) scenarioFirstTryCorrect++;
        }
        scenarioChoiceFeedback = ch;
        renderScenarioStep();
      });
    });

    document.getElementById('nextScStepBtn')?.addEventListener('click', () => {
      scenarioStepIdx++;
      scenarioStepTried = false;
      scenarioChoiceFeedback = null;
      renderScenarioStep();
    });
  }

  // ===== Flashcards =====
  function buildFlashcardQueue(shouldShuffle = false) {
    let list = [...DATA.flashcards];
    if (fcFilter === 'unlearned') {
      list = list.filter((f) => state.flashcards[f.id] !== 'known');
    } else if (fcFilter === 'known') {
      list = list.filter((f) => state.flashcards[f.id] === 'known');
    }
    if (shouldShuffle) list = shuffle(list);
    fcQueue = list;
    fcIndex = 0;
    fcFlipped = false;
  }

  function renderFlashcard() {
    const stage = document.getElementById('fcStage');
    if (!fcQueue.length) {
      stage.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">✨</div>
          <h3>当前筛选下没有词卡</h3>
          <p class="muted-text">你可以切回“全部词卡”继续复习。</p>
        </div>
      `;
      return;
    }

    if (fcIndex >= fcQueue.length) fcIndex = 0;
    const fc = fcQueue[fcIndex];
    const status = state.flashcards[fc.id] || 'new';
    const statusMap = {
      known: '<span class="pill pill-p2">已掌握</span>',
      fuzzy: '<span class="pill pill-p1">模糊待巩固</span>',
      unknown: '<span class="pill pill-p0">未记住</span>',
      new: '<span class="pill pill-muted">未学习</span>'
    };

    stage.innerHTML = `
      <div class="fc-counter">
        <span>词卡 <strong>${fcIndex + 1}</strong> / ${fcQueue.length}</span>
        <span>${statusMap[status]}</span>
      </div>

      <div class="fc-scene">
        <div class="fc-card ${fcFlipped ? 'flipped' : ''}" id="fcCardEl">
          <div class="fc-face fc-front">
            <div style="display:flex;justify-content:space-between;">
              <span class="pill pill-accent">${escapeHtml(fc.category)}</span>
              <span class="muted-text">正面</span>
            </div>
            <div class="fc-term">${escapeHtml(fc.term)}</div>
            <div class="fc-hint">👆 点击卡片翻转查看中文释义与 Fab 厂应用场景</div>
          </div>

          <div class="fc-face fc-back">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="pill pill-accent">${escapeHtml(fc.term)}</span>
                <span class="muted-text">背面解析</span>
              </div>
              <div class="fc-back-title">${escapeHtml(fc.cn)}</div>
              <div class="fc-full">${escapeHtml(fc.full)}</div>
              <div class="fc-context">${escapeHtml(fc.context)}</div>
            </div>
            <div class="fc-hint">👆 点击可翻回正面</div>
          </div>
        </div>
      </div>

      <div class="fc-rate-row">
        <button class="btn btn-danger" data-rate="unknown">😵 不认识（稍后重现）</button>
        <button class="btn btn-amber" data-rate="fuzzy">🤔 模糊（标记复习）</button>
        <button class="btn btn-emerald" data-rate="known">✅ 已掌握</button>
      </div>

      <div class="fc-nav-row">
        <button class="btn btn-outline" id="fcPrevBtn" ${fcIndex === 0 ? 'disabled' : ''}>← 上一张</button>
        <button class="btn btn-outline" id="fcNextBtn">下一张 →</button>
      </div>
    `;

    document.getElementById('fcCardEl').addEventListener('click', () => {
      fcFlipped = !fcFlipped;
      document.getElementById('fcCardEl').classList.toggle('flipped', fcFlipped);
    });

    stage.querySelectorAll('[data-rate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rating = btn.dataset.rate;
        state.flashcards[fc.id] = rating;
        touchStreak();
        saveState();

        if (rating === 'unknown') {
          const insertAt = Math.min(fcIndex + 3, fcQueue.length);
          fcQueue.splice(insertAt, 0, fc);
          showToast('已标记未记住，几张后将再次出现');
        } else if (rating === 'known') {
          showToast('已标记掌握 👍');
        }

        fcIndex = (fcIndex + 1) % fcQueue.length;
        fcFlipped = false;
        renderFlashcard();
      });
    });

    document.getElementById('fcPrevBtn')?.addEventListener('click', () => {
      if (fcIndex > 0) {
        fcIndex--;
        fcFlipped = false;
        renderFlashcard();
      }
    });

    document.getElementById('fcNextBtn')?.addEventListener('click', () => {
      fcIndex = (fcIndex + 1) % fcQueue.length;
      fcFlipped = false;
      renderFlashcard();
    });
  }

  // ===== Mistakes / Bookmarks / Custom Bank =====
  function renderBankViews() {
    const allQ = getAllQuestions();
    const mistakeQs = allQ.filter((q) => state.mistakes.includes(q.id));
    const bookmarkQs = allQ.filter((q) => state.bookmarks.includes(q.id));

    document.getElementById('tabMistakeCount').textContent = mistakeQs.length;
    document.getElementById('tabBookmarkCount').textContent = bookmarkQs.length;
    document.getElementById('customQCount').textContent = state.customQuestions.length;

    const mWrap = document.getElementById('subtab-mistakes-list');
    if (!mistakeQs.length) {
      mWrap.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">👏</div>
          <h3>错题本目前是空的</h3>
          <p class="muted-text">刷题过程中答错的题目会自动收录在这里，答对后自动移出。</p>
        </div>`;
    } else {
      const letters = ['A', 'B', 'C', 'D', 'E'];
      mWrap.innerHTML = `
        <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;">
          <span class="muted-text">共 ${mistakeQs.length} 道错题，建议趁热打铁集中攻克</span>
          <button class="btn btn-primary btn-sm" id="drillAllMistakesBtn">🎯 一键重刷全部错题</button>
        </div>
        ${mistakeQs
          .map(
            (q) => `
          <div class="list-item-card">
            <div class="list-item-top">
              <div class="quiz-badges">
                <span class="pill ${q.priority === 'P0' ? 'pill-p0' : 'pill-p1'}">${escapeHtml(q.priority)}</span>
                <span class="pill pill-muted">${escapeHtml(getCategoryName(q.category))}</span>
              </div>
              <button class="btn btn-outline btn-sm" data-remove-mistake="${escapeHtml(q.id)}">移出错题本</button>
            </div>
            <div style="font-weight:600;margin-bottom:6px;">${escapeHtml(q.stem)}</div>
            <div class="muted-text" style="font-size:13px;">
              <strong>正确答案：</strong>${q.answer.map((i) => `${letters[i]}. ${escapeHtml(q.options[i])}`).join('； ')}
            </div>
            <div class="muted-text" style="font-size:13px;margin-top:4px;">${escapeHtml(q.explanation)}</div>
          </div>`
          )
          .join('')}
      `;

      document.getElementById('drillAllMistakesBtn')?.addEventListener('click', () => {
        quizFilterCat = 'all';
        quizMode = 'mistakes';
        document.getElementById('quizModeSelect').value = 'mistakes';
        buildQuizQueue();
        switchView('quiz');
      });

      mWrap.querySelectorAll('[data-remove-mistake]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.mistakes = state.mistakes.filter((id) => id !== btn.dataset.removeMistake);
          saveState();
          updateGlobalBadges();
          renderBankViews();
          showToast('已移出错题本');
        });
      });
    }

    const bWrap = document.getElementById('subtab-bookmarks-list');
    if (!bookmarkQs.length) {
      bWrap.innerHTML = `
        <div class="empty-state">
          <div style="font-size:36px;">⭐</div>
          <h3>还没有收藏题目</h3>
          <p class="muted-text">刷题时点击右上角“收藏”，把容易忘的规范和高频考点存起来。</p>
        </div>`;
    } else {
      bWrap.innerHTML = `
        <div style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;">
          <span class="muted-text">共收藏 ${bookmarkQs.length} 道重点题</span>
          <button class="btn btn-primary btn-sm" id="drillBookmarksBtn">刷收藏夹题目</button>
        </div>
        ${bookmarkQs
          .map(
            (q) => `
          <div class="list-item-card">
            <div class="list-item-top">
              <span class="pill pill-muted">${escapeHtml(getCategoryName(q.category))}</span>
              <button class="btn btn-outline btn-sm" data-remove-bm="${escapeHtml(q.id)}">取消收藏</button>
            </div>
            <div style="font-weight:600;margin-bottom:4px;">${escapeHtml(q.stem)}</div>
            <div class="muted-text" style="font-size:13px;">${escapeHtml(q.explanation)}</div>
          </div>`
          )
          .join('')}
      `;
      document.getElementById('drillBookmarksBtn')?.addEventListener('click', () => {
        quizFilterCat = 'all';
        quizMode = 'bookmarks';
        document.getElementById('quizModeSelect').value = 'bookmarks';
        buildQuizQueue();
        switchView('quiz');
      });
      bWrap.querySelectorAll('[data-remove-bm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.bookmarks = state.bookmarks.filter((id) => id !== btn.dataset.removeBm);
          saveState();
          renderBankViews();
          showToast('已取消收藏');
        });
      });
    }
  }

  // ===== Event Bindings =====
  function initEvents() {
    document.querySelectorAll('#desktopNav .nav-item, #mobileNav .bottom-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.view === 'scenarios') activeScenario = null;
        switchView(btn.dataset.view);
      });
    });

    const toggleTheme = () => applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    document.getElementById('themeToggleBtn').addEventListener('click', toggleTheme);
    document.getElementById('mobileThemeBtn').addEventListener('click', toggleTheme);

    document.getElementById('quickRandom10').addEventListener('click', () => {
      quizFilterCat = 'all';
      quizMode = 'random';
      document.getElementById('quizModeSelect').value = 'random';
      buildQuizQueue(10);
      switchView('quiz');
      showToast('已为你抽取 10 道随机考题！');
    });

    document.getElementById('quickScenario').addEventListener('click', () => {
      activeScenario = null;
      switchView('scenarios');
    });

    document.getElementById('quickMistakes').addEventListener('click', () => {
      if (!state.mistakes.length) {
        showToast('目前没有错题，先去刷一轮新题吧！');
        switchView('quiz');
        return;
      }
      quizFilterCat = 'all';
      quizMode = 'mistakes';
      document.getElementById('quizModeSelect').value = 'mistakes';
      buildQuizQueue();
      switchView('quiz');
    });

    document.getElementById('quickFlashcards').addEventListener('click', () => {
      buildFlashcardQueue();
      switchView('flashcards');
    });

    document.getElementById('quizModeSelect').addEventListener('change', (e) => {
      quizMode = e.target.value;
      buildQuizQueue();
      renderQuizCard();
    });

    document.getElementById('restartQuizBtn').addEventListener('click', () => {
      buildQuizQueue();
      renderQuizCard();
      showToast('已重新开始当前题组');
    });

    document.querySelectorAll('#fcFilterChips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#fcFilterChips .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        fcFilter = chip.dataset.fcFilter;
        buildFlashcardQueue();
        renderFlashcard();
      });
    });

    document.getElementById('fcShuffleBtn').addEventListener('click', () => {
      buildFlashcardQueue(true);
      renderFlashcard();
      showToast('词卡已重新洗牌 🔀');
    });

    document.querySelectorAll('#bankSubTabs .sub-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('#bankSubTabs .sub-tab').forEach((t) => t.classList.remove('active'));
        document.querySelectorAll('.subtab-panel').forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`subtab-${tab.dataset.subtab}`).classList.add('active');
      });
    });

    document.getElementById('fillSampleJsonBtn').addEventListener('click', () => {
      const sample = [
        {
          id: 'custom-01',
          category: 'custom',
          priority: 'P1',
          type: 'single',
          stem: '（示例）消防水泵控制柜在平时正常运行状态下应处于什么控制档位？',
          options: ['手动位', '自动位', '停止位', '断电状态'],
          answer: [1],
          explanation: '正常运行时消防水泵控制柜必须处于自动状态，确保火警联动可靠启泵。',
          fieldTip: '值班巡检水泵房必查项，严禁长期置手动位。'
        }
      ];
      document.getElementById('customJsonInput').value = JSON.stringify(sample, null, 2);
    });

    document.getElementById('importCustomJsonBtn').addEventListener('click', () => {
      const raw = document.getElementById('customJsonInput').value.trim();
      const fb = document.getElementById('importFeedback');
      fb.hidden = false;
      try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr) || !arr.length) throw new Error('请输入非空的 JSON 题目数组');
        const valid = arr.map((item, idx) => {
          if (!item.stem || !Array.isArray(item.options) || !Array.isArray(item.answer)) {
            throw new Error(`第 ${idx + 1} 题缺少必填字段 (stem / options / answer)`);
          }
          return {
            id: item.id || `custom-${Date.now()}-${idx}`,
            category: item.category || 'custom',
            priority: item.priority || 'P1',
            type: item.type || (item.answer.length > 1 ? 'multi' : 'single'),
            stem: String(item.stem),
            options: item.options.map(String),
            answer: item.answer.map(Number),
            explanation: item.explanation || '暂无解析',
            fieldTip: item.fieldTip || ''
          };
        });
        const existingIds = new Set(state.customQuestions.map((q) => q.id));
        const merged = [...state.customQuestions];
        valid.forEach((q) => {
          if (existingIds.has(q.id)) {
            const i = merged.findIndex((x) => x.id === q.id);
            merged[i] = q;
          } else {
            merged.push(q);
          }
        });
        state.customQuestions = merged;
        saveState();
        fb.className = 'feedback-inline';
        fb.textContent = `✅ 成功导入 ${valid.length} 道题目！已合并至“自定义题库”。`;
        renderBankViews();
      } catch (err) {
        fb.className = 'feedback-inline err';
        fb.textContent = `❌ 导入失败：${err.message}`;
      }
    });

    document.getElementById('clearCustomQBtn').addEventListener('click', () => {
      if (!state.customQuestions.length) return;
      if (confirm('确定清空所有手动导入的自定义题目吗？')) {
        state.customQuestions = [];
        saveState();
        renderBankViews();
        showToast('已清空自定义题目');
      }
    });

    document.getElementById('exportBackupBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fabsafe-backup-${getTodayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已导出备份文件');
    });

    document.getElementById('importBackupInput').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || typeof parsed !== 'object') throw new Error('格式无效');
          state = { ...structuredCloneSafe(DEFAULT_STATE), ...parsed };
          saveState();
          applyTheme(state.theme);
          renderDashboard();
          renderBankViews();
          showToast('✅ 备份恢复成功！');
        } catch {
          showToast('❌ 备份文件格式无效');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('resetProgressBtn').addEventListener('click', () => {
      if (confirm('确定要清空所有刷题记录、错题本、演练记录和词卡进度吗？（自定义题库也会清空）')) {
        state = structuredCloneSafe(DEFAULT_STATE);
        saveState();
        applyTheme('light');
        quizQueue = [];
        fcQueue = [];
        renderDashboard();
        renderBankViews();
        showToast('已重置全部学习数据');
      }
    });

    document.addEventListener('keydown', (e) => {
      if (currentView !== 'quiz' || !quizQueue.length) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

      const q = quizQueue[quizIndex];
      const num = Number(e.key);
      if (num >= 1 && num <= q.options.length && !quizSubmitted) {
        const idx = num - 1;
        if (q.type === 'multi') {
          selectedOptions = selectedOptions.includes(idx)
            ? selectedOptions.filter((v) => v !== idx)
            : [...selectedOptions, idx];
          renderQuizCard();
        } else {
          selectedOptions = [idx];
          submitCurrentQuestion();
        }
      } else if (e.key === 'Enter') {
        if (!quizSubmitted && q.type === 'multi' && selectedOptions.length) {
          submitCurrentQuestion();
        } else if (quizSubmitted) {
          document.getElementById('nextQBtn')?.click();
        }
      } else if (e.key === 'ArrowRight' && quizSubmitted) {
        document.getElementById('nextQBtn')?.click();
      } else if (e.key === 'ArrowLeft') {
        document.getElementById('prevQBtn')?.click();
      }
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      document.getElementById('installPwaBtn').hidden = false;
      document.getElementById('mobileInstallBtn').hidden = false;
    });

    const triggerInstall = async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      document.getElementById('installPwaBtn').hidden = true;
      document.getElementById('mobileInstallBtn').hidden = true;
    };
    document.getElementById('installPwaBtn').addEventListener('click', triggerInstall);
    document.getElementById('mobileInstallBtn').addEventListener('click', triggerInstall);
  }

  if ('serviceWorker' in navigator && (location.protocol === 'http:' || location.protocol === 'https:')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  applyTheme(state.theme);
  initEvents();
  renderDashboard();
})();
