(() => {
  function seoulDate(value) {
    const time = new Date(value).getTime();
    if (!Number.isFinite(time)) return null;
    return new Date(time + 9 * 3600000).toISOString().slice(0, 10);
  }

  function addDays(date, days) {
    const time = new Date(date + 'T00:00:00Z');
    time.setUTCDate(time.getUTCDate() + days);
    return time.toISOString().slice(0, 10);
  }

  function init() {
    if (document.getElementById('observation-panel')) return;

    const panel = document.createElement('section');
    panel.id = 'observation-panel';
    panel.style.cssText = `
      padding:20px;margin:12px;background:white;
      border:1px solid #cbd5e1;border-radius:10px;
    `;

    panel.innerHTML = `
      <h2>5일 관찰 집계</h2>
      <p>측정 지표: 일일 완료 할 일 수 (개)</p>

      <label>관찰 시작일
        <input id="observation-start" type="date">
      </label>
      <button type="button" id="observation-refresh">집계하기</button>

      <table style="width:100%;text-align:left;margin-top:14px">
        <thead>
          <tr>
            <th>일차</th>
            <th>날짜</th>
            <th>완료 건수</th>
          </tr>
        </thead>
        <tbody id="observation-rows"></tbody>
      </table>

      <p id="observation-total"></p>
      <p id="observation-average"></p>
      <p id="observation-comparison"></p>
      <p id="observation-status" role="status"></p>
    `;

    document.getElementById('pds-account').after(panel);

    const start = document.getElementById('observation-start');
    const status = document.getElementById('observation-status');
    const rows = document.getElementById('observation-rows');
    const totalLabel = document.getElementById('observation-total');
    const averageLabel = document.getElementById('observation-average');
    const comparisonLabel = document.getElementById('observation-comparison');

    let latestData = null;
    let requestVersion = 0;
    let storageKey = null;

    function clearSummary(message) {
      rows.replaceChildren();
      totalLabel.textContent = '';
      averageLabel.textContent = '';
      comparisonLabel.textContent = '';
      status.textContent = message;
    }

    function validDate(value) {
      return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        Number.isFinite(Date.parse(value + 'T00:00:00Z'));
    }

    function render(data) {
      const observed = new Set();
      const completed = new Map();
      const today = seoulDate(Date.now());

      for (const log of data.execution_logs ?? []) {
        if (!log.ended_at) continue;
        const day = seoulDate(log.ended_at);
        if (day && day <= today) observed.add(day);
      }

      for (const event of data.completion_events ?? []) {
        if (!event.completed_at || !event.task_id) continue;
        const day = seoulDate(event.completed_at);
        if (!day || day > today) continue;

        observed.add(day);
        if (!completed.has(day)) completed.set(day, new Set());
        completed.get(day).add(event.task_id);
      }

      if (!validDate(start.value)) {
        clearSummary('관찰 시작일을 선택해 주세요.');
        return;
      }

      const selectedDate = start.value;
      if (storageKey) {
        try {
          localStorage.setItem(storageKey, selectedDate);
        } catch {}
      }

      rows.replaceChildren();
      const values = [];

      const observationDates = [...observed]
      .filter(day => day >= selectedDate)
      .sort()
      .slice(0, 5);

      for (let i = 0; i < 5; i++) {
      const day = observationDates[i] ?? null;
      const value = day === null
        ? null
        : (completed.get(day)?.size ?? 0);
        values.push(value);

        const row = document.createElement('tr');
        for (const text of [
          `${i + 1}일차`,
          day ?? '-',
          value === null ? '미기록' : `${value}개`
        ]) {
          const cell = document.createElement('td');
          cell.textContent = text;
          cell.style.padding = '8px';
          row.appendChild(cell);
        }
        rows.appendChild(row);
      }

      function average(list) {
        const valid = list.filter(v => v !== null);
        return valid.length
          ? (valid.reduce((sum, v) => sum + v, 0) / valid.length).toFixed(2) + '개'
          : '-';
      }

      const total = values.reduce((sum, v) => sum + (v ?? 0), 0);
      totalLabel.textContent = `합계: ${total}개`;
      averageLabel.textContent = `일평균: ${average(values)}`;
      comparisonLabel.textContent = `변경 전 평균: ${average(values.slice(0, 2))} / 변경 후 평균: ${average(values.slice(2))}`;
      const missingRanges = [];
let expected = selectedDate;

for (const day of observationDates) {
  if (expected < day) {
    const lastMissing = addDays(day, -1);
    missingRanges.push(
      expected === lastMissing
        ? expected
        : `${expected} ~ ${lastMissing}`
    );
  }
  expected = addDays(day, 1);
}

const lastDate = observationDates.at(-1) ?? selectedDate;

status.textContent =
  `집계 완료 (${selectedDate} ~ ${lastDate})` +
  ` / 실제 관찰: ${observationDates.length}일` +
  (missingRanges.length
    ? ` / 관찰 누락: ${missingRanges.join(', ')}`
    : '');
    }

    async function refresh() {
      const version = ++requestVersion;
      status.textContent = '집계 중...';

      try {
        const response = await fetch('/api/export', { cache: 'no-store' });
        if (!response.ok) throw new Error('Export failed');
        const data = await response.json();

        if (version !== requestVersion) return;

        if (!latestData) {
          const ownerId = data.plans?.[0]?.owner_id;
          storageKey = ownerId ? 'pds:observation-start:' + ownerId : null;

          if (!validDate(start.value)) {
            let savedDate = null;
            if (storageKey) {
              try {
                savedDate = localStorage.getItem(storageKey);
              } catch {}
            }

            const today = seoulDate(Date.now());
            const recordedDates = [
              ...(data.execution_logs ?? []).map(log => log.ended_at),
              ...(data.completion_events ?? []).map(event => event.completed_at)
            ].filter(Boolean).map(seoulDate)
              .filter(day => day && day <= today).sort();

            start.value = validDate(savedDate ?? '')
              ? savedDate
              : (recordedDates[0] ?? today);
          }
        }

        latestData = data;
        render(data);
      } catch {
        if (version === requestVersion) {
          clearSummary('집계에 실패했습니다. 다시 시도해 주세요.');
        }
      }
    }

    start.addEventListener('input', () => {
      if (latestData) render(latestData);
    });

    start.addEventListener('change', refresh);

    document.getElementById('observation-refresh')
      .addEventListener('click', refresh);

    refresh();
  }

  const observer = new MutationObserver(() => {
    if (document.documentElement.hasAttribute('data-auth-ready')) {
      observer.disconnect();
      init();
    }
  });

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-auth-ready']
  });

  if (document.documentElement.hasAttribute('data-auth-ready')) {
    observer.disconnect();
    init();
  }
})();
