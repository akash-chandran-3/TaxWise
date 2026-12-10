// Pure functions that turn per-month, per-category totals into the dashboard
// series and the monthly report. No database and no HTTP, so they're easy to test.

const round2 = (n) => Math.round(n * 100) / 100;

// '2026-03', -2 -> '2026-01'. Counting in months avoids Date and time-zone surprises.
function addMonths(month, delta) {
  const [year, mon] = month.split('-').map(Number);
  const index = year * 12 + (mon - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}

// The `count` months ending with `endMonth`, oldest first.
// ('2026-03', 3) -> ['2026-01', '2026-02', '2026-03']
function monthsEndingAt(endMonth, count) {
  return Array.from({ length: count }, (_, i) => addMonths(endMonth, i - count + 1));
}

// rows come from SQL as { month, category, total, count }. Months with no
// spending have no rows, so every month starts at zero and rows are added in.
function buildMonths(rows, months) {
  const byMonth = new Map(months.map((month) => [month, { month, total: 0, count: 0, byCategory: {} }]));
  for (const row of rows) {
    const entry = byMonth.get(row.month);
    if (!entry) continue; // outside the requested range
    entry.byCategory[row.category] = round2(row.total);
    entry.total = round2(entry.total + row.total);
    entry.count += row.count;
  }
  return [...byMonth.values()];
}

// Percentage change from `from` to `to`, one decimal place. null when `from`
// is 0, because "up from nothing" has no meaningful percentage.
function percentChange(from, to) {
  return from === 0 ? null : Math.round(((to - from) / from) * 1000) / 10;
}

// Report for the LAST month in `months` (at least 2 months), compared with the
// month before it and with the average of all the earlier months.
function buildReport(months) {
  const current = months[months.length - 1];
  const previous = months[months.length - 2];
  const earlier = months.slice(0, -1);
  const averageTotal = round2(earlier.reduce((sum, m) => sum + m.total, 0) / earlier.length);

  // Every category spent on in either month, biggest this month first.
  const names = new Set([...Object.keys(current.byCategory), ...Object.keys(previous.byCategory)]);
  const categories = [...names]
    .map((category) => {
      const total = current.byCategory[category] || 0;
      const previousTotal = previous.byCategory[category] || 0;
      return { category, total, previousTotal, change: round2(total - previousTotal) };
    })
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));

  const top = categories.length > 0 && categories[0].total > 0 ? categories[0] : null;
  const increase = categories
    .filter((c) => c.change > 0)
    .reduce((best, c) => (best === null || c.change > best.change ? c : best), null);

  return {
    month: current.month,
    total: current.total,
    count: current.count,
    previousMonth: previous.month,
    previousTotal: previous.total,
    changeAmount: round2(current.total - previous.total),
    changePct: percentChange(previous.total, current.total),
    averageTotal,
    vsAveragePct: percentChange(averageTotal, current.total),
    topCategory: top && {
      category: top.category,
      total: top.total,
      sharePct: Math.round((top.total / current.total) * 1000) / 10,
    },
    biggestIncrease: increase && { category: increase.category, change: increase.change },
    categories,
  };
}

module.exports = { addMonths, monthsEndingAt, buildMonths, percentChange, buildReport };
