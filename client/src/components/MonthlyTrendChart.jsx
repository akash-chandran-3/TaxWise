// Stacked bar chart: one bar per month, split by category.
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { formatINR } from '../format.js';
import { CATEGORY_COLORS } from '../categoryColors.js';

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend);

// '2026-10' -> 'Oct 26'
function shortMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
}

export default function MonthlyTrendChart({ months, selectedMonth }) {
  // Only categories that appear somewhere in the range get a legend entry.
  const used = Object.keys(CATEGORY_COLORS).filter((c) => months.some((m) => m.byCategory[c]));

  const data = {
    labels: months.map((m) => shortMonth(m.month)),
    datasets: used.map((category) => ({
      label: category,
      data: months.map((m) => m.byCategory[category] || 0),
      backgroundColor: CATEGORY_COLORS[category],
      borderRadius: 2,
    })),
  };

  const options = {
    maintainAspectRatio: false,
    scales: {
      x: {
        stacked: true,
        grid: { display: false },
        // Bold the month the report is about.
        ticks: { font: (ctx) => ({ weight: months[ctx.index]?.month === selectedMonth ? 'bold' : 'normal' }) },
      },
      y: { stacked: true, ticks: { callback: (value) => formatINR(value) } },
    },
    plugins: {
      legend: { position: 'bottom', labels: { boxWidth: 12, color: '#1f2933' } },
      tooltip: {
        callbacks: {
          label: (ctx) => ` ${ctx.dataset.label}: ${formatINR(ctx.parsed.y)}`,
          footer: (items) => `Total: ${formatINR(months[items[0].dataIndex].total)}`,
        },
      },
    },
  };

  const total = months.reduce((sum, m) => sum + m.total, 0);
  if (total === 0) return <p className="muted empty">No expenses in this period yet.</p>;

  return (
    <div className="trend-box">
      <Bar data={data} options={options} role="img" aria-label="Spending per month, split by category" />
    </div>
  );
}
