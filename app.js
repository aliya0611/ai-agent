const QUESTIONS = [
  {
    key: 'budget',
    prompt: 'What is your budget in ₹?',
    options: [
      { label: 'Under ₹35,000', value: 35000 },
      { label: '₹50,000', value: 50000 },
      { label: '₹75,000', value: 75000 },
      { label: '₹1,00,000', value: 100000 },
      { label: '₹1,40,000', value: 140000 },
      { label: 'Enter your own budget', value: 'custom_budget' },
      { label: 'Not sure', value: 'not_sure', unsure: true },
    ],
  },
  {
    key: 'use',
    prompt: 'What will you mainly use this laptop for?',
    options: [
      { label: 'Study / Office', value: 'study' },
      { label: 'Programming', value: 'programming' },
      { label: 'Gaming', value: 'gaming' },
      { label: 'Video editing', value: 'video_editing' },
      { label: 'Not sure', value: 'not_sure', unsure: true },
    ],
  },
  {
    key: 'carryDaily',
    prompt: 'Will you carry it with you every day?',
    options: [
      { label: 'Yes, carry daily', value: true },
      { label: 'No, mostly at a desk', value: false },
      { label: 'Not sure', value: 'not_sure', unsure: true },
    ],
  },
  {
    key: 'priority',
    prompt: 'What matters most to you?',
    options: [
      { label: 'Lower price', value: 'price' },
      { label: 'Long battery', value: 'battery' },
      { label: 'Fast performance', value: 'performance' },
      { label: 'Light weight', value: 'weight' },
      { label: 'Not sure', value: 'not_sure', unsure: true },
    ],
  },
];

const state = {
  answers: {},
  history: [],
  currentQuestionIndex: 0,
  lastResult: null,
  hasSampleData: true,
};

const sampleBanner = document.getElementById('sample-banner');
const chatLog = document.getElementById('chat-log');
const quickReplies = document.getElementById('quick-replies');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const sendBtn = document.getElementById('send-btn');
const startOverBtn = document.getElementById('start-over-btn');
const resultsPanel = document.getElementById('results-panel');
const defaultsBanner = document.getElementById('defaults-banner');
const budgetSlider = document.getElementById('budget-slider');
const budgetSliderValue = document.getElementById('budget-slider-value');
const blockedBox = document.getElementById('blocked-box');
const withinCount = document.getElementById('within-count');
const top3Cards = document.getElementById('top3-cards');
const extraBudgetSection = document.getElementById('extra-budget-section');
const extraCards = document.getElementById('extra-cards');
const whyNotSelect = document.getElementById('why-not-select');
const whyNotOutput = document.getElementById('why-not-output');

function formatInr(amount) {
  return '₹' + Number(amount).toLocaleString('en-IN');
}

function addMessage(text, sender = 'bot') {
  const div = document.createElement('div');
  div.className = `msg msg-${sender}`;
  div.textContent = text;
  chatLog.appendChild(div);
  chatLog.scrollTop = chatLog.scrollHeight;
  state.history.push({ role: sender === 'user' ? 'user' : 'assistant', text });
}

function getNextUnansweredIndex(startFrom = 0) {
  for (let i = startFrom; i < QUESTIONS.length; i++) {
    const q = QUESTIONS[i];
    if (!(q.key in state.answers) && !(q.key === 'budget' && state.answers.budgetUnsure)) {
      return i;
    }
  }
  return -1;
}

function allQuestionsAnswered() {
  return getNextUnansweredIndex(0) === -1;
}

function askQuestion(index) {
  state.currentQuestionIndex = index;
  const q = QUESTIONS[index];
  addMessage(q.prompt, 'bot');
  renderQuickReplies(q);
}

function renderQuickReplies(question) {
  quickReplies.innerHTML = '';
  if (!question) return;
  for (const opt of question.options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = opt.unsure ? 'tap-btn unsure' : 'tap-btn';
    btn.textContent = opt.label;
    btn.addEventListener('click', () => {
      if (opt.value === 'custom_budget') {
        renderCustomBudgetInput();
      } else {
        handleAnswer(question.key, opt);
      }
    });
    quickReplies.appendChild(btn);
  }
}

function renderCustomBudgetInput() {
  quickReplies.innerHTML = '';
  const form = document.createElement('form');
  form.className = 'chat-input-bar';
  form.style.borderTop = 'none';
  form.style.paddingTop = '0';
  form.style.width = '100%';

  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1000';
  input.step = '500';
  input.placeholder = 'Enter budget in ₹ (e.g. 45000)';
  input.required = true;

  const okBtn = document.createElement('button');
  okBtn.type = 'submit';
  okBtn.className = 'btn-primary';
  okBtn.textContent = 'OK';

  form.appendChild(input);
  form.appendChild(okBtn);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = Number(input.value);
    if (!Number.isFinite(val) || val <= 0) return;
    handleAnswer('budget', { label: formatInr(val), value: val });
  });

  quickReplies.appendChild(form);
  input.focus();
}

async function handleAnswer(key, option) {
  addMessage(option.label, 'user');

  if (key === 'budget') {
    if (option.value === 'not_sure') {
      state.answers.budgetUnsure = true;
      delete state.answers.budget;
    } else {
      state.answers.budgetUnsure = false;
      state.answers.budget = option.value;
    }
  } else {
    state.answers[key] = option.value;
  }

  const nextIdx = getNextUnansweredIndex(0);
  if (nextIdx !== -1) {
    askQuestion(nextIdx);
  } else {
    quickReplies.innerHTML = '';
    addMessage('Got it! Let me check the laptops against your rules...', 'bot');
    await fetchAndRenderResults();
  }
}

async function fetchAndRenderResults() {
  const res = await fetch('/api/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preferences: state.answers }),
  });
  const data = await res.json();
  state.lastResult = data;

  budgetSlider.value = data.preferences.budget;
  budgetSliderValue.textContent = formatInr(data.preferences.budget);

  resultsPanel.classList.remove('hidden');
  renderDefaultsBanner(data.defaultsUsed);
  renderBlocked(data.blocked);
  renderTop3(data.top3, data.allMatches.length);
  renderExtraBudget(data.extraBudgetLaptops);
  renderWhyNotDropdown(data.others);
}

function renderDefaultsBanner(defaultsUsed) {
  if (!defaultsUsed || defaultsUsed.length === 0) {
    defaultsBanner.classList.add('hidden');
    defaultsBanner.innerHTML = '';
    return;
  }

  defaultsBanner.classList.remove('hidden');
  defaultsBanner.innerHTML = '<strong>Defaults used for "Not sure":</strong>';

  for (const item of defaultsUsed) {
    const row = document.createElement('div');
    row.className = 'default-item';

    const span = document.createElement('span');
    span.textContent = item.message;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'change-link';
    btn.textContent = 'Change';
    btn.addEventListener('click', () => {
      if (item.field === 'budget') {
        delete state.answers.budgetUnsure;
        delete state.answers.budget;
      } else {
        delete state.answers[item.field];
      }
      const qIdx = QUESTIONS.findIndex((q) => q.key === item.field);
      if (qIdx !== -1) askQuestion(qIdx);
    });

    row.appendChild(span);
    row.appendChild(btn);
    defaultsBanner.appendChild(row);
  }
}

function renderBlocked(blocked) {
  if (!blocked) {
    blockedBox.classList.add('hidden');
    blockedBox.innerHTML = '';
    return;
  }

  blockedBox.classList.remove('hidden');
  blockedBox.innerHTML = `
    <h3>No laptops match right now</h3>
    <p>${blocked.summary}</p>
    <p><strong>Which requirement would you like to relax?</strong></p>
  `;

  const btnWrap = document.createElement('div');
  btnWrap.className = 'relax-buttons';

  for (const opt of blocked.relaxOptions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tap-btn';
    btn.textContent = opt.label;
    btn.title = opt.description;
    btn.addEventListener('click', async () => {
      if (opt.action.budget) {
        state.answers.budgetUnsure = false;
        state.answers.budget = opt.action.budget;
      }
      if ('carryDaily' in opt.action) {
        state.answers.carryDaily = opt.action.carryDaily;
      }
      if (opt.action.use) {
        state.answers.use = opt.action.use;
      }
      addMessage(`Relaxed: ${opt.label}`, 'user');
      await fetchAndRenderResults();
    });
    btnWrap.appendChild(btn);
  }

  blockedBox.appendChild(btnWrap);
}

function createLaptopCard(laptop, isExtra = false) {
  const card = document.createElement('article');
  card.className = isExtra ? 'laptop-card extra-card' : 'laptop-card';

  const cleanName = laptop.name.replace(/\s*\(sample data\)/i, '');
  const extraTag = isExtra
    ? `<span class="extra-cost-tag">+${formatInr(laptop.extraCost)} extra</span>`
    : '';

  const sampleBadge = laptop.isSampleData
    ? `<span class="sample-tag">sample data</span>`
    : '';

  const warningHtml = laptop.ramWarning
    ? `<div class="ram-warning">${laptop.ramWarning}</div>`
    : '';

  const checkedHtml = laptop.dateChecked
    ? `<div class="checked-date">
         <span>Price checked on ${laptop.dateChecked}</span>
         ${laptop.sourceLink ? `<a href="${laptop.sourceLink}" target="_blank" rel="noopener noreferrer">Source</a>` : ''}
       </div>`
    : '';

  const breakdownHtml = `
    <div class="breakdown">
      <div class="breakdown-row"><span>Price fit</span><strong>${laptop.breakdown.price}/${laptop.weights ? laptop.weights.price : ''}</strong></div>
      <div class="breakdown-row"><span>Battery</span><strong>${laptop.breakdown.battery}/${laptop.weights ? laptop.weights.battery : ''}</strong></div>
      <div class="breakdown-row"><span>Performance</span><strong>${laptop.breakdown.performance}/${laptop.weights ? laptop.weights.performance : ''}</strong></div>
      <div class="breakdown-row"><span>Weight</span><strong>${laptop.breakdown.weight}/${laptop.weights ? laptop.weights.weight : ''}</strong></div>
    </div>
  `;

  card.innerHTML = `
    <div class="card-top">
      <div>
        <h3 class="card-title">${cleanName}</h3>
        ${sampleBadge}
      </div>
      <span class="score-badge">${laptop.score}/100</span>
    </div>
    <div class="price-row">${formatInr(laptop.price)}${extraTag}</div>
    <ul class="specs-list">
      <li>${laptop.processor}</li>
      <li>${laptop.ram} RAM (${laptop.ramUpgradable ? 'upgradable' : 'not upgradable'})</li>
      <li>${laptop.storage} • ${laptop.graphics}</li>
      <li>${laptop.weightKg} kg • ${laptop.batteryHours} hrs (maker's claim)</li>
    </ul>
    ${isExtra ? '' : breakdownHtml}
    <p class="why-suits"><strong>Why it suits you:</strong> ${isExtra ? laptop.upgradeHighlight : laptop.whyItSuits}</p>
    ${isExtra ? '' : `<p class="drawback"><strong>One drawback:</strong> ${laptop.drawback}</p>`}
    ${warningHtml}
    ${checkedHtml}
  `;

  return card;
}

function renderTop3(top3, totalCount) {
  top3Cards.innerHTML = '';
  withinCount.textContent = `${totalCount} ${totalCount === 1 ? 'match' : 'matches'}`;

  if (top3.length === 0) {
    top3Cards.innerHTML = '<p class="section-note">No laptops within your current rules.</p>';
    return;
  }

  for (const laptop of top3) {
    top3Cards.appendChild(createLaptopCard(laptop, false));
  }
}

function renderExtraBudget(extraList) {
  extraCards.innerHTML = '';
  if (!extraList || extraList.length === 0) {
    extraBudgetSection.classList.add('hidden');
    return;
  }

  extraBudgetSection.classList.remove('hidden');
  for (const laptop of extraList) {
    extraCards.appendChild(createLaptopCard(laptop, true));
  }
}

function renderWhyNotDropdown(others) {
  whyNotSelect.innerHTML = '<option value="">Choose a laptop...</option>';
  whyNotOutput.classList.add('hidden');
  whyNotOutput.innerHTML = '';

  for (const entry of others) {
    const opt = document.createElement('option');
    opt.value = String(entry.laptop.id);
    const statusLabel = entry.status === 'rejected' ? 'Rejected' : `Ranked #${entry.rank}`;
    opt.textContent = `${entry.laptop.name} (${formatInr(entry.laptop.price)}) — ${statusLabel}`;
    whyNotSelect.appendChild(opt);
  }
}

whyNotSelect.addEventListener('change', () => {
  const id = Number(whyNotSelect.value);
  if (!id || !state.lastResult) {
    whyNotOutput.classList.add('hidden');
    return;
  }

  const entry = state.lastResult.others.find((o) => o.laptop.id === id);
  if (!entry) return;

  whyNotOutput.classList.remove('hidden');
  if (entry.status === 'rejected') {
    const listItems = entry.failedRules.map((r) => `<li>${r}</li>`).join('');
    whyNotOutput.innerHTML = `
      <strong>Rejected by rules:</strong>
      <ul>${listItems}</ul>
    `;
  } else {
    whyNotOutput.innerHTML = `
      <strong>Ranked #${entry.rank} (${entry.score}/100):</strong>
      <p>${entry.reason}</p>
    `;
  }
});

let sliderTimer = null;
budgetSlider.addEventListener('input', () => {
  const val = Number(budgetSlider.value);
  budgetSliderValue.textContent = formatInr(val);
  state.answers.budgetUnsure = false;
  state.answers.budget = val;

  clearTimeout(sliderTimer);
  sliderTimer = setTimeout(fetchAndRenderResults, 80);
});

chatForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;

  addMessage(text, 'user');
  chatInput.value = '';
  sendBtn.disabled = true;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        currentAnswers: state.answers,
        history: state.history,
      }),
    });
    const data = await res.json();

    if (data.reply) {
      addMessage(data.reply, 'bot');
    }

    if (!data.fallback && data.updates) {
      let changed = false;
      if (typeof data.updates.budget === 'number' && data.updates.budget > 0) {
        state.answers.budget = data.updates.budget;
        state.answers.budgetUnsure = false;
        changed = true;
      }
      if (data.updates.use) {
        state.answers.use = data.updates.use;
        changed = true;
      }
      if (typeof data.updates.carryDaily === 'boolean') {
        state.answers.carryDaily = data.updates.carryDaily;
        changed = true;
      }
      if (data.updates.priority) {
        state.answers.priority = data.updates.priority;
        changed = true;
      }

      if (allQuestionsAnswered()) {
        quickReplies.innerHTML = '';
        if (changed || data.intent === 'preference_update') {
          await fetchAndRenderResults();
        }
      } else if (changed || data.intent === 'preference_update') {
        const nextIdx = getNextUnansweredIndex(0);
        if (nextIdx !== -1) {
          askQuestion(nextIdx);
        }
      }
    }
  } catch (err) {
    addMessage(
      'I could not reach the server right now, but the tap buttons above still work!',
      'bot'
    );
  } finally {
    sendBtn.disabled = false;
    chatInput.focus();
  }
});

function startOver() {
  state.answers = {};
  state.history = [];
  state.currentQuestionIndex = 0;
  state.lastResult = null;
  chatLog.innerHTML = '';
  resultsPanel.classList.add('hidden');
  addMessage("Hi! I'll help you pick a laptop in 4 quick questions.", 'bot');
  askQuestion(0);
}

startOverBtn.addEventListener('click', startOver);

async function init() {
  try {
    const res = await fetch('/api/meta');
    const meta = await res.json();
    budgetSlider.min = meta.minBudget;
    budgetSlider.max = meta.maxBudget;
    state.hasSampleData = Boolean(meta.hasSampleData);
    if (!state.hasSampleData) {
      sampleBanner.classList.add('hidden');
    }
  } catch (_) {
    // Fallback defaults already set in HTML
  }
  startOver();
}

init();
