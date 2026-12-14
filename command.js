import { escapeHtml, getShortName, getShortPrice, highlightKeywordHtml } from './utils.js';

export function createCommandPalette({
  getCurrentCity,
  getAllCities,
  getAllSpots,
  getCityNameById,
  openModal,
  closeModal,
  onSelectSpot,
  onSelectCity,
  onRunAction,
}) {
  let activeIndex = 0;
  let currentItems = [];

  const QUICK_ACTIONS = [
    { id: 'auto-plan', icon: '✨', title: '一键智能排本周末行程', sub: '自动精选周六+周日 4 处同城高分遛娃地' },
    { id: 'weekend-picker', icon: '🎲', title: '周末去哪玩？帮我随机抽盲盒', sub: '按宝宝年龄与预算随机抽取灵感方案' },
    { id: 'toggle-map', icon: '🗺️', title: '切换交互式城市地图视图', sub: '查看全部地点分布与周末路线连线' },
    { id: 'achievements', icon: '🏆', title: '打开亲子遛娃足迹与成就看板', sub: '查看打卡统计、8 枚徽章并生成战报海报' },
    { id: 'upload-photo', icon: '📷', title: '晒周末实景照 / 发布避雷评价', sub: '上传现场图并打 1-5 星帮助同城家长' },
    { id: 'export-ics', icon: '📅', title: '导出周末行程到手机日历 (.ics)', sub: '同步周六/周日时段与行前装备清单' },
    { id: 'kid-profile', icon: '👶', title: '设置宝宝专属档案', sub: '一键匹配适龄筛选与出行建议' },
  ];

  function buildResults(rawQuery) {
    const kw = String(rawQuery || '').trim().toLowerCase();
    const curCity = getCurrentCity();
    const cities = getAllCities();
    const spots = getAllSpots();
    const items = [];

    if (!kw) {
      QUICK_ACTIONS.forEach((a) => {
        items.push({ type: 'action', ...a });
      });
      const curCityTopSpots = spots
        .filter((s) => s.cityId === curCity.id)
        .sort((a, b) => (b.rating || 4.5) - (a.rating || 4.5))
        .slice(0, 6);
      curCityTopSpots.forEach((s) => {
        items.push({
          type: 'spot',
          id: s.id,
          cityId: s.cityId,
          icon: '📍',
          title: getShortName(s.name),
          sub: `${curCity.name}·${s.district} · ${s.ageLabel} · ${getShortPrice(s)}`,
          badge: `★ ${(s.rating || 4.8).toFixed(1)}`,
        });
      });
      return items;
    }

    // 1. 匹配快捷命令
    QUICK_ACTIONS.forEach((a) => {
      if (`${a.title} ${a.sub}`.toLowerCase().includes(kw)) {
        items.push({ type: 'action', ...a });
      }
    });

    // 2. 匹配城市
    cities.forEach((c) => {
      if (`${c.name} ${c.subtitle || ''} ${c.id}`.toLowerCase().includes(kw)) {
        items.push({
          type: 'city',
          id: c.id,
          icon: '🏙️',
          title: `切换至「${c.name}」`,
          sub: c.subtitle || '查看该城市全部亲子遛娃攻略',
          badge: c.id === curCity.id ? '当前城市' : '切换城市',
        });
      }
    });

    // 3. 跨城全量匹配地点（当前城市优先）
    const matchedSpots = spots
      .filter((s) => {
        const cityName = getCityNameById(s.cityId);
        const hay = `${s.name} ${s.district || ''} ${cityName} ${s.summary || ''} ${(s.tags || []).join(' ')} ${s.ageLabel || ''}`.toLowerCase();
        return hay.includes(kw);
      })
      .sort((a, b) => {
        const aCur = a.cityId === curCity.id ? 1 : 0;
        const bCur = b.cityId === curCity.id ? 1 : 0;
        if (aCur !== bCur) return bCur - aCur;
        return (b.rating || 4.5) - (a.rating || 4.5);
      })
      .slice(0, 14);

    matchedSpots.forEach((s) => {
      const cityName = getCityNameById(s.cityId);
      items.push({
        type: 'spot',
        id: s.id,
        cityId: s.cityId,
        icon: s.cityId === curCity.id ? '📍' : '🚄',
        title: getShortName(s.name),
        sub: `${cityName}·${s.district} · ${s.ageLabel} · ${getShortPrice(s)}`,
        badge: s.cityId === curCity.id ? `★ ${(s.rating || 4.8).toFixed(1)}` : `${cityName}`,
      });
    });

    return items;
  }

  function renderList(rawQuery = '') {
    const listEl = document.getElementById('quickJumpList');
    if (!listEl) return;
    currentItems = buildResults(rawQuery);
    activeIndex = 0;

    if (currentItems.length === 0) {
      listEl.innerHTML = `
        <div class="cmd-empty">
          未找到与「${escapeHtml(rawQuery)}」匹配的地点、城市或指令，试试搜片区名（如南山、海淀、滨海）或“免费”“室内”。
        </div>
      `;
      return;
    }

    const kw = String(rawQuery || '').trim();
    listEl.innerHTML = currentItems
      .map(
        (item, idx) => `
        <button
          class="cmd-item ${idx === activeIndex ? 'is-active' : ''}"
          data-cmd-idx="${idx}"
          type="button"
        >
          <span class="cmd-item-icon">${item.icon}</span>
          <span class="cmd-item-body">
            <span class="cmd-item-title">${highlightKeywordHtml(item.title, kw)}</span>
            <span class="cmd-item-sub">${highlightKeywordHtml(item.sub, kw)}</span>
          </span>
          ${item.badge ? `<span class="cmd-item-badge">${escapeHtml(item.badge)}</span>` : ''}
        </button>
      `
      )
      .join('');
  }

  function executeItem(item) {
    if (!item) return;
    close();
    if (item.type === 'spot') {
      onSelectSpot(item.cityId, item.id);
    } else if (item.type === 'city') {
      onSelectCity(item.id);
    } else if (item.type === 'action') {
      onRunAction(item.id);
    }
  }

  function syncActiveClass() {
    const listEl = document.getElementById('quickJumpList');
    if (!listEl) return;
    listEl.querySelectorAll('.cmd-item').forEach((el, idx) => {
      const isAct = idx === activeIndex;
      el.classList.toggle('is-active', isAct);
      if (isAct) el.scrollIntoView({ block: 'nearest' });
    });
  }

  function isOpen() {
    return document.getElementById('quickJumpModal')?.classList.contains('is-open') || false;
  }

  function open() {
    const input = document.getElementById('quickJumpInput');
    if (input) input.value = '';
    renderList('');
    openModal('quickJumpModal');
    requestAnimationFrame(() => input?.focus());
  }

  function close() {
    closeModal('quickJumpModal');
  }

  // Bind internal modal listeners once
  const inputEl = document.getElementById('quickJumpInput');
  const listEl = document.getElementById('quickJumpList');
  inputEl?.addEventListener('input', (e) => {
    renderList(e.target.value);
  });
  inputEl?.addEventListener('keydown', (e) => {
    if (!currentItems.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % currentItems.length;
      syncActiveClass();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
      syncActiveClass();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(currentItems[activeIndex]);
    }
  });
  listEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd-idx]');
    if (!btn) return;
    executeItem(currentItems[Number(btn.dataset.cmdIdx)]);
  });

  return { open, close, isOpen };
}
