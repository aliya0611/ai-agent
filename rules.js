/**
 * Laptop Advisor — Rules & Scoring Engine
 * ---------------------------------------
 * Edit this file to adjust filtering rules, defaults, or priority weights.
 * Every recommendation comes strictly from these rules and laptops.csv.
 */

const RULES = {
  // Maximum weight (kg) when the user carries the laptop daily
  maxDailyCarryWeightKg: 1.6,

  // Every recommended laptop must have an SSD (not HDD-only)
  requireSsd: true,

  // Minimum hardware requirements per main use
  useRequirements: {
    study: {
      minRamGb: 8,
      requireDedicatedGpu: false,
      label: 'Study / Office',
    },
    programming: {
      minRamGb: 16,
      requireDedicatedGpu: false,
      label: 'Programming',
    },
    gaming: {
      minRamGb: 16,
      requireDedicatedGpu: true,
      label: 'Gaming',
    },
    video_editing: {
      minRamGb: 16,
      requireDedicatedGpu: true,
      label: 'Video Editing',
    },
  },

  // Priority weights for the 0–100 Match Score (each row sums to 100)
  priorityWeights: {
    price: { price: 45, battery: 20, performance: 20, weight: 15 },
    battery: { price: 20, battery: 45, performance: 20, weight: 15 },
    performance: { price: 15, battery: 15, performance: 55, weight: 15 },
    weight: { price: 20, battery: 20, performance: 15, weight: 45 },
  },

  // Defaults used when the user taps "Not sure"
  defaults: {
    budget: 50000,
    use: 'study',
    carryDaily: false,
    priority: 'price',
  },
};

const PRIORITY_LABELS = {
  price: 'Lower price / best value',
  battery: 'Long battery life',
  performance: 'Fast performance',
  weight: 'Light weight',
};

function formatInr(amount) {
  return '₹' + Number(amount).toLocaleString('en-IN');
}

function parseRamGb(ramText) {
  const match = String(ramText || '').match(/(\d+)\s*GB/i);
  return match ? Number(match[1]) : 0;
}

function hasSsd(storageText) {
  return /\bssd\b/i.test(String(storageText || ''));
}

function isDedicatedGraphics(graphicsText) {
  const text = String(graphicsText || '').toLowerCase();
  if (!text || text.includes('integrated')) return false;
  return /dedicated|rtx|gtx|radeon rx|arc a\d/i.test(text);
}

/**
 * Estimates a 0..1 performance score from processor, RAM, and graphics.
 */
function estimatePerformanceRaw(laptop) {
  let score = 0;

  // RAM contribution (up to 35 pts)
  if (laptop.ramGb >= 32) score += 35;
  else if (laptop.ramGb >= 16) score += 26;
  else if (laptop.ramGb >= 8) score += 14;
  else score += 5;

  // Graphics contribution (up to 35 pts)
  const gfx = laptop.graphics.toLowerCase();
  if (gfx.includes('4070')) score += 35;
  else if (gfx.includes('4060')) score += 31;
  else if (gfx.includes('4050')) score += 27;
  else if (gfx.includes('3050')) score += 22;
  else if (laptop.hasDedicatedGpu) score += 20;
  else if (gfx.includes('arc') || gfx.includes('780m') || gfx.includes('iris')) score += 10;
  else score += 4;

  // Processor contribution (up to 30 pts)
  const cpu = laptop.processor.toLowerCase();
  if (/i9|ryzen 9|ultra 9/.test(cpu)) score += 30;
  else if (/i7|ryzen 7|ultra 7/.test(cpu)) score += 25;
  else if (/i5|ryzen 5|ultra 5/.test(cpu)) score += 19;
  else if (/i3|ryzen 3/.test(cpu)) score += 12;
  else score += 5;

  return Math.min(100, score);
}

function parseCsvLine(line) {
  const cols = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

/**
 * Parses CSV text into normalized laptop objects.
 */
function parseLaptopsCsv(csvText) {
  const lines = String(csvText || '')
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.length < headers.length) continue;

    const record = {};
    headers.forEach((header, idx) => {
      record[header] = cols[idx];
    });

    const ramGb = parseRamGb(record['ram']);
    const ramUpgradable = /^yes$/i.test(record['ram upgradable'] || '');

    rows.push({
      id: i,
      name: record['name'],
      price: Number(record['price']),
      processor: record['processor'] || 'Not specified',
      ram: record['ram'] || 'Not specified',
      ramGb,
      storage: record['storage'] || 'Not specified',
      hasSsd: hasSsd(record['storage']),
      graphics: record['graphics'] || 'Not specified',
      hasDedicatedGpu: isDedicatedGraphics(record['graphics']),
      weightKg: Number(record['weight']),
      batteryHours: Number(record['battery hours']),
      ramUpgradable,
      sourceLink: record['source link'] || '',
      dateChecked: record['date checked'] || '',
      isSampleData: /sample data/i.test(record['name'] || ''),
    });
  }

  return rows;
}

/**
 * Normalizes user preferences and records any defaults applied for "Not sure".
 */
function normalizePreferences(raw = {}) {
  const defaultsUsed = [];

  let budget = Number(raw.budget);
  if (!Number.isFinite(budget) || budget <= 0 || raw.budgetUnsure) {
    budget = RULES.defaults.budget;
    defaultsUsed.push({
      field: 'budget',
      defaultValue: budget,
      label: formatInr(budget),
      message: `Budget was "Not sure", so I used ${formatInr(budget)} as a starting budget.`,
    });
  }

  let use = raw.use;
  if (!use || use === 'not_sure' || !RULES.useRequirements[use]) {
    use = RULES.defaults.use;
    defaultsUsed.push({
      field: 'use',
      defaultValue: use,
      label: RULES.useRequirements[use].label,
      message: `Main use was "Not sure", so I used "${RULES.useRequirements[use].label}".`,
    });
  }

  let carryDaily = raw.carryDaily;
  if (carryDaily === 'not_sure' || typeof carryDaily !== 'boolean') {
    carryDaily = RULES.defaults.carryDaily;
    defaultsUsed.push({
      field: 'carryDaily',
      defaultValue: carryDaily,
      label: carryDaily ? 'Yes (1.6 kg or lighter)' : 'No (mostly at a desk)',
      message: `Daily carrying was "Not sure", so I assumed you mostly use it at a desk (no 1.6 kg weight limit).`,
    });
  }

  let priority = raw.priority;
  if (!priority || priority === 'not_sure' || !RULES.priorityWeights[priority]) {
    priority = RULES.defaults.priority;
    defaultsUsed.push({
      field: 'priority',
      defaultValue: priority,
      label: PRIORITY_LABELS[priority],
      message: `Top priority was "Not sure", so I prioritized "${PRIORITY_LABELS[priority]}".`,
    });
  }

  return {
    preferences: { budget, use, carryDaily, priority },
    defaultsUsed,
  };
}

/**
 * Evaluates a single laptop against all hard rules.
 * Returns { passed, failures: [{ rule, reason }] }.
 */
function evaluateHardRules(laptop, preferences, { ignoreBudget = false } = {}) {
  const failures = [];
  const useReq = RULES.useRequirements[preferences.use];

  if (!ignoreBudget && laptop.price > preferences.budget) {
    failures.push({
      rule: 'budget',
      reason: `Costs ${formatInr(laptop.price)}, which is ${formatInr(laptop.price - preferences.budget)} over your ${formatInr(preferences.budget)} budget.`,
    });
  }

  if (RULES.requireSsd && !laptop.hasSsd) {
    failures.push({
      rule: 'ssd',
      reason: `Uses ${laptop.storage} instead of an SSD, which makes everyday use feel slow.`,
    });
  }

  if (laptop.ramGb < useReq.minRamGb) {
    failures.push({
      rule: 'ram',
      reason: `Has ${laptop.ramGb} GB RAM, but ${useReq.label} needs at least ${useReq.minRamGb} GB.`,
    });
  }

  if (useReq.requireDedicatedGpu && !laptop.hasDedicatedGpu) {
    failures.push({
      rule: 'graphics',
      reason: `Has ${laptop.graphics}, but ${useReq.label} needs a dedicated graphics card.`,
    });
  }

  if (preferences.carryDaily && laptop.weightKg > RULES.maxDailyCarryWeightKg) {
    failures.push({
      rule: 'weight',
      reason: `Weighs ${laptop.weightKg} kg, which is heavier than the ${RULES.maxDailyCarryWeightKg} kg limit for daily carrying.`,
    });
  }

  return {
    passed: failures.length === 0,
    failures,
  };
}

/**
 * Computes a 0–100 match score with a visible breakdown based on user priority.
 */
function scoreLaptop(laptop, preferences, allLaptops) {
  const weights = RULES.priorityWeights[preferences.priority];

  const maxBattery = Math.max(...allLaptops.map((l) => l.batteryHours), 14);
  const minBattery = Math.min(...allLaptops.map((l) => l.batteryHours), 4);
  const maxWeight = Math.max(...allLaptops.map((l) => l.weightKg), 2.5);
  const minWeight = Math.min(...allLaptops.map((l) => l.weightKg), 1.1);

  // Price score: lower price within budget gets higher score
  const budgetCap = Math.max(preferences.budget, laptop.price);
  const minPrice = Math.min(...allLaptops.map((l) => l.price), 24000);
  const priceNorm =
    budgetCap <= minPrice
      ? 1
      : Math.max(0, Math.min(1, (budgetCap - laptop.price) / (budgetCap - minPrice)));

  const batteryNorm =
    maxBattery === minBattery
      ? 1
      : Math.max(0, Math.min(1, (laptop.batteryHours - minBattery) / (maxBattery - minBattery)));

  const weightNorm =
    maxWeight === minWeight
      ? 1
      : Math.max(0, Math.min(1, (maxWeight - laptop.weightKg) / (maxWeight - minWeight)));

  const performanceNorm = estimatePerformanceRaw(laptop) / 100;

  const breakdown = {
    price: Math.round(priceNorm * weights.price),
    battery: Math.round(batteryNorm * weights.battery),
    performance: Math.round(performanceNorm * weights.performance),
    weight: Math.round(weightNorm * weights.weight),
  };

  const total = breakdown.price + breakdown.battery + breakdown.performance + breakdown.weight;

  return {
    score: Math.min(100, Math.max(0, total)),
    breakdown,
    weights,
  };
}

function buildWhyItSuits(laptop, preferences, scoreInfo) {
  const useLabel = RULES.useRequirements[preferences.use].label.toLowerCase();
  const highlights = [];

  if (preferences.priority === 'battery' || laptop.batteryHours >= 10) {
    highlights.push(`up to ${laptop.batteryHours} hours of battery life`);
  }
  if (preferences.priority === 'weight' || laptop.weightKg <= 1.45) {
    highlights.push(`easy to carry at ${laptop.weightKg} kg`);
  }
  if (preferences.priority === 'performance' || laptop.hasDedicatedGpu || laptop.ramGb >= 16) {
    highlights.push(
      laptop.hasDedicatedGpu
        ? `${laptop.ram} RAM and ${laptop.graphics}`
        : `${laptop.ram} RAM and ${laptop.processor}`
    );
  }
  if (preferences.priority === 'price' && laptop.price <= preferences.budget * 0.85) {
    highlights.push(`saves you ${formatInr(preferences.budget - laptop.price)} under your budget`);
  }

  const topReasons = highlights.slice(0, 2).join(' and ');
  if (topReasons) {
    return `Great fit for ${useLabel} — offers ${topReasons}.`;
  }
  return `Meets all your ${useLabel} needs within your ${formatInr(preferences.budget)} budget (scored ${scoreInfo.score}/100).`;
}

function buildOneDrawback(laptop, preferences) {
  if (laptop.ramGb === 8 && !laptop.ramUpgradable) {
    return 'Its 8 GB RAM cannot be upgraded later if your needs grow.';
  }
  if (laptop.batteryHours <= 5.5) {
    return `Battery lasts around ${laptop.batteryHours} hours, so keep the charger nearby.`;
  }
  if (laptop.weightKg >= 2.0) {
    return `Heavier at ${laptop.weightKg} kg, so it is best kept mostly on a desk.`;
  }
  if (!laptop.hasDedicatedGpu && (preferences.use === 'study' || preferences.use === 'programming')) {
    return 'Uses integrated graphics, so it is not meant for heavy 3D gaming.';
  }
  if (laptop.price >= preferences.budget * 0.92) {
    return `Priced at ${formatInr(laptop.price)}, near the top of your budget.`;
  }
  return `Battery is ${laptop.batteryHours} hours — good for a typical day, though not all-day.`;
}

function buildRamWarning(laptop) {
  if (laptop.ramGb === 8 && !laptop.ramUpgradable) {
    return 'Warning: 8 GB RAM cannot be upgraded later.';
  }
  return null;
}

/**
 * Diagnoses why 0 laptops matched and returns explicit relaxation options.
 * Never relaxes any rule silently.
 */
function diagnoseBlocked(laptops, preferences) {
  const useReq = RULES.useRequirements[preferences.use];

  // Check what passes if we ignore budget alone
  const matchesIgnoringBudget = laptops.filter(
    (l) => evaluateHardRules(l, preferences, { ignoreBudget: true }).passed
  );

  // Check what passes if we ignore daily carry weight alone
  const matchesIgnoringWeight = preferences.carryDaily
    ? laptops.filter((l) => evaluateHardRules(l, { ...preferences, carryDaily: false }).passed)
    : [];

  // Check what passes if we ignore both budget and weight
  const matchesIgnoringBudgetAndWeight = laptops.filter(
    (l) =>
      evaluateHardRules(l, { ...preferences, carryDaily: false }, { ignoreBudget: true }).passed
  );

  const blockingRules = [];
  const relaxOptions = [];

  if (matchesIgnoringBudget.length > 0) {
    const minNeededBudget = Math.min(...matchesIgnoringBudget.map((l) => l.price));
    blockingRules.push('budget');
    relaxOptions.push({
      id: 'increase_budget',
      label: `Increase budget to ${formatInr(minNeededBudget)}`,
      action: { budget: minNeededBudget },
      description: `The most affordable laptop for ${useReq.label}${preferences.carryDaily ? ' under 1.6 kg' : ''} starts at ${formatInr(minNeededBudget)}.`,
    });
  }

  if (preferences.carryDaily && matchesIgnoringWeight.length > 0) {
    blockingRules.push('weight');
    const lightestMatch = [...matchesIgnoringWeight].sort((a, b) => a.weightKg - b.weightKg)[0];
    relaxOptions.push({
      id: 'relax_weight',
      label: `Allow heavier laptops (up to ${lightestMatch.weightKg} kg)`,
      action: { carryDaily: false },
      description: `No laptop within ${formatInr(preferences.budget)} for ${useReq.label} is 1.6 kg or lighter.`,
    });
  }

  if (matchesIgnoringBudget.length === 0 && matchesIgnoringWeight.length === 0) {
    if (preferences.carryDaily && matchesIgnoringBudgetAndWeight.length > 0) {
      const minNeeded = Math.min(...matchesIgnoringBudgetAndWeight.map((l) => l.price));
      blockingRules.push('budget', 'weight');
      relaxOptions.push({
        id: 'relax_weight',
        label: 'Allow heavier laptops (over 1.6 kg)',
        action: { carryDaily: false },
        description: `Lightweight ${useReq.label} laptops are rare and start much higher.`,
      });
      relaxOptions.push({
        id: 'increase_budget',
        label: `Raise budget to ${formatInr(minNeeded)}`,
        action: { budget: minNeeded },
        description: `Raises your budget so more options qualify.`,
      });
    }
  }

  if (preferences.use !== 'study') {
    relaxOptions.push({
      id: 'switch_to_study',
      label: 'Switch main use to Study / Office',
      action: { use: 'study' },
      description: 'Study / Office needs 8 GB RAM and no dedicated graphics card.',
    });
  }

  let summary = `No laptops in our list match all your requirements at ${formatInr(preferences.budget)}.`;
  if (preferences.carryDaily && useReq.requireDedicatedGpu) {
    summary = `No laptops under ${formatInr(preferences.budget)} have a dedicated graphics card for ${useReq.label} AND weigh ${RULES.maxDailyCarryWeightKg} kg or less.`;
  } else if (matchesIgnoringBudget.length > 0) {
    const minNeeded = Math.min(...matchesIgnoringBudget.map((l) => l.price));
    summary = `Your ${formatInr(preferences.budget)} budget is blocking this — matching ${useReq.label} laptops start at ${formatInr(minNeeded)}.`;
  }

  return {
    summary,
    blockingRules: [...new Set(blockingRules)],
    relaxOptions,
  };
}

/**
 * Main entry point: filters, scores, ranks, and explains all laptops.
 */
function recommendLaptops(laptops, rawPreferences = {}) {
  const { preferences, defaultsUsed } = normalizePreferences(rawPreferences);

  const scoredMatches = [];
  const rejected = [];

  for (const laptop of laptops) {
    const evalResult = evaluateHardRules(laptop, preferences);
    if (evalResult.passed) {
      const scoreInfo = scoreLaptop(laptop, preferences, laptops);
      scoredMatches.push({
        ...laptop,
        score: scoreInfo.score,
        breakdown: scoreInfo.breakdown,
        weights: scoreInfo.weights,
        whyItSuits: buildWhyItSuits(laptop, preferences, scoreInfo),
        drawback: buildOneDrawback(laptop, preferences),
        ramWarning: buildRamWarning(laptop),
      });
    } else {
      rejected.push({
        laptop,
        status: 'rejected',
        failedRules: evalResult.failures.map((f) => f.reason),
        reason: evalResult.failures.map((f) => f.reason).join(' '),
      });
    }
  }

  // Sort highest match score first, then lower price as tie-breaker
  scoredMatches.sort((a, b) => b.score - a.score || a.price - b.price);

  const top3 = scoredMatches.slice(0, 3);
  const rankedLower = scoredMatches.slice(3).map((item, idx) => {
    const rank = idx + 4;
    const topScore = top3[0].score;
    const priorityName = PRIORITY_LABELS[preferences.priority].toLowerCase();
    return {
      laptop: item,
      status: 'ranked_lower',
      score: item.score,
      breakdown: item.breakdown,
      rank,
      failedRules: [],
      reason: `Passed all your rules (${item.score}/100), but ranked #${rank} behind the top 3 (${topScore}/100) based on your priority: ${priorityName}.`,
    };
  });

  // Laptops that pass all non-budget rules and cost MORE than the current budget
  const extraBudgetLaptops = laptops
    .filter((l) => l.price > preferences.budget)
    .filter((l) => evaluateHardRules(l, preferences, { ignoreBudget: true }).passed)
    .sort((a, b) => a.price - b.price)
    .slice(0, 3)
    .map((l) => {
      const scoreInfo = scoreLaptop(l, { ...preferences, budget: l.price }, laptops);
      return {
        ...l,
        extraCost: l.price - preferences.budget,
        score: scoreInfo.score,
        breakdown: scoreInfo.breakdown,
        ramWarning: buildRamWarning(l),
        upgradeHighlight: buildWhyItSuits(l, preferences, scoreInfo),
      };
    });

  const blocked =
    scoredMatches.length === 0 ? diagnoseBlocked(laptops, preferences) : null;

  return {
    preferences,
    defaultsUsed,
    top3,
    allMatches: scoredMatches,
    blocked,
    others: [...rankedLower, ...rejected],
    extraBudgetLaptops,
  };
}

module.exports = {
  RULES,
  PRIORITY_LABELS,
  formatInr,
  parseLaptopsCsv,
  normalizePreferences,
  evaluateHardRules,
  scoreLaptop,
  recommendLaptops,
};
