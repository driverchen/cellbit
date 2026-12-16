(() => {
  'use strict';
  const stock = window.HousingStock;
  const housing = window.Housing;
  const profile = window.HousingProfile || {};
  const track = (action,details) => window.HousingActivity?.track(action,details);
  const trackRoom = (action,room) => track(action,{ building:room.building,room:room.room });
  const byId = new Map(stock.rooms.map(room => [room.id, room]));
  const byBuilding = new Map(stock.buildings.map(building => [building.number, building]));
  const photos = new Map(stock.photos.map(photo => [photo.id, photo]));
  const el = id => document.getElementById(id);
  const cash = new Intl.NumberFormat('zh-CN', { minimumFractionDigits:2, maximumFractionDigits:2 });
  const whole = new Intl.NumberFormat('zh-CN', { maximumFractionDigits:0 });
  const square = value => Number(value.toFixed(3)).toLocaleString('zh-CN', { maximumFractionDigits:3 });
  const number = (value, fallback, min, max) => {
    if (value === '' || value === null || value === undefined) return fallback;
    const amount = Number(value);
    return Number.isFinite(amount) ? Math.max(min, Math.min(max, amount)) : fallback;
  };
  const escape = value => String(value).replace(/[&<>"']/g, character => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[character]);
  const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const copy = value => JSON.parse(JSON.stringify(value));
  const storageKey = 'xindi-house-selection-v1';
  const rates = [1050,1250,1550];
  const rateLabels = {1050:'其他',1250:'朝北',1550:'朝南'};
  const roleNames = ['自住一', '自住二', '第三套'];
  const relations = {
    prefer:'对门或上下楼优先，跨栋兜底', stack:'同栋同尾号，上下相邻',
    sameLevel:'同栋同层，门位另核', same:'限同栋', any:'可跨栋',
  };

  function readState(source) {
    const data = object(source);
    const raw = object(data.settings);
    const settings = {
      budget:number(raw.budget, housing.defaults.budget, 0, 30000000),
      extraBudget:number(raw.extraBudget, housing.defaults.extraBudget, 0, 1000000),
      quota:number(raw.quota, housing.defaults.quota, 0, 1000),
      empty:number(raw.empty, housing.defaults.empty, 0, 1000),
      garageArea:number(raw.garageArea, housing.defaults.garageArea, 0, 500),
      garageRate:rates.includes(Number(raw.garageRate)) ? Number(raw.garageRate) : housing.defaults.garageRate,
      fundIncludesBalcony:raw.fundIncludesBalcony === true,
      includeGarage:raw.includeGarage === true,
      firstFallback:raw.firstFallback !== false,
    };
    settings.empty = Math.min(settings.empty, settings.quota);
    const notes = {};
    for (const [id, value] of Object.entries(object(data.notes))) {
      if (!byId.has(id)) continue;
      const note = object(value);
      notes[id] = {
        garageArea:number(note.garageArea, null, 0, 500),
        garageRate:rates.includes(Number(note.garageRate)) ? Number(note.garageRate) : null,
        sun:['good','fair','poor'].includes(note.sun) ? note.sun : '',
        memo:typeof note.memo === 'string' ? note.memo.slice(0,200) : '',
      };
    }
    const verified = Object.fromEntries(Object.entries(object(data.verified)).filter(([id, value])=>byId.get(id)?.source === 'unknown' && value === true));
    const taken = Object.fromEntries(Object.entries(object(data.taken)).filter(([id, value]) => {
      const room = byId.get(id);
      return value === true && room && housing.isEligible(room, { verified });
    }));
    const configs = {};
    for (const [key, preset] of Object.entries(stock.presets)) {
      const incoming = object(object(data.configs)[key]);
      const roleList = Array.isArray(incoming.roles) ? incoming.roles : [];
      configs[key] = {
        title:preset.title, relation:Object.hasOwn(relations,incoming.relation) ? incoming.relation : preset.relation,
        roles:preset.roles.map((role,index) => {
          const value = object(roleList[index]);
          const codes = (field, max) => typeof value[field] === 'string'
            ? value[field].split(/[,，、\s]+/).filter(code=>/^\d{1,2}$/.test(code) && Number(code) >= 1 && Number(code) <= max).join(',')
            : role[field];
          const minArea = number(value.minArea, role.minArea, 0, 999);
          const minFloor = number(value.minFloor, role.minFloor, 4, 17);
          return {
            building:codes('building',21), column:codes('column',6),
            minArea, maxArea:number(value.maxArea, role.maxArea, minArea, 999),
            minFloor, maxFloor:number(value.maxFloor, role.maxFloor, minFloor, 17),
          };
        }),
      };
    }
    const preset = data.recommendationVersion === 2 && Object.hasOwn(stock.presets,data.preset)
      ? data.preset : (profile.defaultPreset || 'bestFit');
    const building = byBuilding.has(Number(data.building)) ? Number(data.building) : 6;
    const buildingView = data.buildingView === 'list' ? 'list' : 'map';
    return { settings, notes, verified, taken, configs, preset, building, buildingView, recommendationVersion:2 };
  }

  let state;
  let canSave = true;
  try {
    state = readState(JSON.parse(localStorage.getItem(storageKey) || '{}'));
  } catch {
    state = readState({});
  }
  const picked = new Set();
  const pending = new Set();
  const undoStack = [];
  let mode = 'pick';
  let activeTab = 'rec';
  let detailId = null;
  let loadedPlans = [];
  let recommendationTask;
  let toastTask;
  let drag;
  let suppressClick = false;

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      canSave = true;
    } catch {
      canSave = false;
    }
    el('save-status').textContent = canSave ? '本机自动保存' : '本机保存不可用 · 可导出备份';
  }
  function toast(message) {
    const node = el('toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toastTask);
    toastTask = setTimeout(() => { node.hidden = true; }, 3200);
  }
  const available = room => housing.isAvailable(room, state);
  const status = room => available(room) ? '可选' : state.taken[room.id] ? '已选走' : room.source === 'unknown' ? '照片待核' : '本批不可选';
  const differenceLabel = value => value < 0 ? `自补 ${whole.format(-value)} 元` : `余 ${whole.format(value)} 元`;

  function renderOverview() {
    el('available-count').textContent = whole.format(stock.rooms.filter(available).length);
    el('taken-count').textContent = whole.format(Object.keys(state.taken).length);
    el('quota-range').textContent = state.settings.quota ? `${square(state.settings.quota)}–${square(housing.cap(state.settings))}` : '待填写';
    el('budget-value').textContent = state.settings.quota ? cash.format(state.settings.budget) : '待填写';
  }

  function switchBuilding(building, room, keepScroll = false) {
    if (!byBuilding.has(building)) return;
    state.building = building;
    detailId = room || null;
    save();
    renderStock(keepScroll);
    revealMapBuilding();
    track('building_view',{ building });
    if (room) el('matrix').querySelector(`[data-room="${room}"]`)?.scrollIntoView({ block:'nearest', inline:'nearest' });
  }

  function revealMapBuilding() {
    const viewport = el('buildings').querySelector('.site-map-viewport');
    if (!viewport || viewport.scrollWidth <= viewport.clientWidth) return;
    const selected = viewport.querySelector('[aria-pressed=true]');
    if (!selected) return;
    const visible = viewport.getBoundingClientRect();
    const target = selected.getBoundingClientRect();
    if (target.left >= visible.left + 4 && target.right <= visible.right - 4) return;
    viewport.scrollLeft += (target.left + target.right - visible.left - visible.right) / 2;
  }

  function renderBuildingNavigation() {
    const root = el('buildings');
    const isMap = state.buildingView === 'map';
    const changed = root.dataset.view !== state.buildingView;
    el('site-view-map').setAttribute('aria-pressed',isMap);
    el('site-view-list').setAttribute('aria-pressed',!isMap);
    if (changed) {
      root.dataset.view = state.buildingView;
      const button = (building, className, style = '') => `<button type="button" class="${className}" data-building="${building}"${style}><b>${building}#</b><small></small></button>`;
      root.innerHTML = isMap
        ? `<div class="site-map-viewport" aria-label="小区平面图">
            <div class="site-map">
              <span class="site-map-label north">↑ 北</span>
              <span class="site-map-label west">西片</span>
              <span class="site-map-label east">东片</span>
              <div class="site-plot west" aria-hidden="true"></div>
              <div class="site-plot east" aria-hidden="true"></div>
              <div class="site-garden west" aria-hidden="true"></div>
              <div class="site-garden east" aria-hidden="true"></div>
              <div class="site-road mid" aria-hidden="true"></div>
              <div class="site-road south" aria-hidden="true"></div>
              <span class="site-road-label mid">中间道路</span>
              <span class="site-road-label south">新地西路</span>
              ${stock.siteLayout.map(([building,x,y,width]) =>
                button(building,'map-building',` style="--x:${x}%;--y:${y}%;--width:${width}%"`)
              ).join('')}
            </div>
          </div>
          <p class="site-map-caption">楼栋位置示意 · 蓝色有可选房源 · 灰色当前无可选或待核<span class="site-map-swipe"> · 可左右滑动</span></p>`
        : `<div class="building-tabs">${stock.buildings.map(building=>button(building.number,'building-tab')).join('')}</div>`;
    }
    for (const button of root.querySelectorAll('[data-building]')) {
      const building = byBuilding.get(Number(button.dataset.building));
      const count = building.rooms.filter(available).length;
      const listed = building.floors > 0;
      const label = listed ? `${count} 套可选` : '分配表未见';
      button.classList.toggle('empty',!count);
      button.classList.toggle('unlisted',!listed);
      button.setAttribute('aria-pressed',building.number === state.building);
      button.setAttribute('aria-label',`${building.number}号楼，${label}`);
      button.title = `${building.number}# 楼 · ${label}`;
      button.querySelector('small').textContent = listed ? (isMap ? `${count} 套` : count) : (isMap ? '待核' : '—');
    }
    if (changed && isMap) revealMapBuilding();
  }

  function renderStock(keepScroll = true) {
    const current = byBuilding.get(state.building);
    const view = el('matrix');
    const top = keepScroll ? view.scrollTop : null;
    const left = keepScroll ? view.scrollLeft : 0;
    const active = view.contains(document.activeElement) ? document.activeElement.dataset.room : null;
    renderBuildingNavigation();
    el('building-title').textContent = `${current.number}# 楼`;
    el('building-subtitle').textContent = current.floors ? `${current.rooms.filter(available).length} 套可选 · ${current.floors} 层` : '分配表照片未见该楼栋';
    el('floor-photo').disabled = !current.sourcePhoto;
    el('floor-photo').textContent = current.sourcePhoto ? '查看楼层图' : '该栋楼层图待补';
    el('legend').innerHTML = [
      ['blue','本批可选'], ['grey','已选走或本批不可选'],
      [mode === 'update' ? 'pending' : 'picked', mode === 'update' ? '待提交' : '已加入测算'],
      ['unknown','照片待核'],
    ].map(([key,label])=>`<span><i class="key-${key}"></i>${label}</span>`).join('');
    if (!current.rooms.length) {
      view.innerHTML = '<p class="empty-state">分配表照片未见这栋的逐套分配。找到补充销控表后，先以现场工作组公示为准。</p>';
    } else {
      const header = Array.from({length:current.columns},(_,index)=>`<span class="matrix-header">${String(index + 1).padStart(2,'0')} 室</span>`).join('');
      let cells = '';
      for (let floor = current.floors; floor >= 1; floor--) {
        const limited = floor <= 3;
        const rowLabel = floor === 1 ? '一楼兜底' : (limited ? '家里避选' : '');
        cells += `<span class="row-label ${limited ? 'disfavored' : ''}" title="${rowLabel}">${floor}F</span>`;
        const start = (floor - 1) * current.columns;
        for (const room of current.rooms.slice(start,start + current.columns)) {
          const seatClass = pending.has(room.id) && mode === 'update' ? 'pending'
            : picked.has(room.id) ? 'picked'
            : state.taken[room.id] ? 'grey taken'
            : available(room) ? '' : room.source === 'unknown' ? 'grey unknown' : 'grey';
          const label = `${housing.formatId(room)} · ${room.type}户型 · ${room.area}㎡ · ${status(room)}${rowLabel ? ' · '+rowLabel : ''}`;
          cells += `<button class="seat ${seatClass} ${room.id === detailId ? 'active-seat' : ''}" data-room="${room.id}" aria-label="${label}" title="${label}" aria-pressed="${mode === 'update' ? pending.has(room.id) : picked.has(room.id)}"><b>${room.room}</b><small>${room.type} · ${square(room.area)}</small></button>`;
        }
      }
      view.innerHTML = `<div class="matrix-inner" data-cols="${current.columns}" data-edit="${mode === 'update'}" style="--cols:${current.columns}"><span class="matrix-header">层/室</span>${header}${cells}</div>`;
    }
    view.scrollTop = top ?? 0;
    view.scrollLeft = left;
    if (active) view.querySelector(`[data-room="${active}"]`)?.focus({ preventScroll:true });
    renderDetail();
    renderPending();
  }

  function renderDetail() {
    const b = byBuilding.get(state.building);
    const room = byId.get(detailId);
    if (!room) {
      el('room-info').innerHTML = `<h3>看房提示</h3><p class="detail-line">${b.location || '点击房号查看户型、面积、价格与日照备注。'}</p>`;
      return;
    }
    const note = state.notes[room.id];
    const costs = housing.roomCosts(room,state.settings,note);
    const base = 1310 + Math.min(room.floor - 1,11) * 30;
    const adjustment = base + 940;
    el('room-info').innerHTML = `
      <div class="detail-top"><h3>${housing.formatId(room)}　${room.type}户型 · ${status(room)}</h3>
      <div class="button-row"><button class="button text-button" data-photo="${room.typePhoto}">户型图</button>
      ${room.source === 'unknown' && !state.verified[room.id] ? '<button class="button" id="confirm-unknown">现场已核实可选</button>' : ''}
      <button class="button" id="edit-note">日照 / 车库</button></div></div>
      <p class="detail-line">${room.floor} 楼 · 住宅 ${square(room.area)}㎡ · 折算阳台 ${square(room.balcony)}㎡ · ${housing.sunHint(room,note)}</p>
      ${b.sourcePhoto ? '' : '<p class="detail-line">该栋面积按分配表和通用户型表配对，具体户型与门位待楼层图核实。</p>'}
      <p class="detail-line">住宅单价参考：合法面积 ${whole.format(base)} 元/㎡，调剂 ${whole.format(adjustment)} 元/㎡
        · ${state.settings.includeGarage ? `车库估 ${whole.format(costs.garage)} 元` : '车库待配'}</p>
      ${note?.memo ? `<p class="detail-line">${escape(note.memo)}</p>` : ''}`;
    el('edit-note').onclick = () => openNote(room);
    if (el('confirm-unknown')) el('confirm-unknown').onclick = () => openVerify(room);
  }

  function renderPending() {
    el('batch-count').textContent = `待提交 ${pending.size} 套`;
    el('undo').disabled = !undoStack.length;
    el('batch-panel').hidden = mode !== 'update';
    el('mode-pick').setAttribute('aria-pressed',mode === 'pick');
    el('mode-update').setAttribute('aria-pressed',mode === 'update');
  }
  function activateTab(tab) {
    activeTab = tab;
    for (const key of ['rec','cart']) {
      el(`${key}-panel`).hidden = tab !== key;
      el(`tab-${key}`).setAttribute('aria-pressed',tab === key);
    }
  }
  function renderCart() {
    const rooms = [...picked].map(id=>byId.get(id)).filter(available);
    el('cart-count').textContent = rooms.length;
    const view = el('comparison');
    if (!rooms.length) {
      view.innerHTML = '<p class="empty-state compact">点蓝色房源加入测算，或从推荐里整组试算。</p>';
      return;
    }
    if (!state.settings.quota) {
      view.innerHTML = `<p class="empty-state compact">已选 ${rooms.length} 套，住宅合计
        ${square(rooms.reduce((sum,room)=>sum+room.area,0))}㎡。填写安置面积和专项款后试算。</p>
        <div class="button-row"><button class="button primary" data-open-settings>填写结算设置</button>
          <button class="button" id="clear-cart">清空测算</button></div>`;
      el('clear-cart').onclick = () => { picked.clear(); renderCart(); renderStock(); };
      return;
    }
    const calc = housing.estimate(rooms,state.settings,state.notes);
    const excess = calc.excess > .00001;
    const short = calc.area < state.settings.quota - .00001;
    const overLimit = calc.high > housing.priceLimit(state.settings);
    const fees = [['住宅款',calc.residence],['阳台',calc.balcony],['维修资金',calc.fund],['装潢押金',calc.deposit]];
    if (state.settings.includeGarage) fees.push(['车库',calc.garage]);
    view.innerHTML = `
      <ul class="cart-list">${rooms.map(room=>`<li><div><button class="room-chip" data-focus="${room.id}">${housing.formatId(room)}</button>
        <small>${room.type} · ${square(room.area)}㎡</small></div><button class="button text-button" data-remove="${room.id}" aria-label="移除 ${housing.formatId(room)}">移除</button></li>`).join('')}</ul>
      <div class="comparison-total"><span>估算合计 · ${state.settings.includeGarage ? '含车库' : '车库待配'}</span><strong>${cash.format(calc.total)}${calc.high !== calc.total ? `–${cash.format(calc.high)}` : ''} 元</strong>
        <small class="${calc.difference < 0 ? 'negative' : 'positive'}">${differenceLabel(calc.difference)}${calc.high !== calc.total ? '（按低估值）' : ''}</small></div>
      <p class="hint">住宅 <b>${square(calc.area)}㎡</b> · 折算阳台 ${square(calc.balconyArea)}㎡ · 调剂 ${square(calc.adjustment)}㎡</p>
      ${short ? `<p class="pill warning">距安置面积还差 ${square(state.settings.quota - calc.area)}㎡</p>` : ''}
      ${excess ? `<p class="pill warning">超常规上限 ${square(calc.excess)}㎡，现场审批</p>` : ''}
      ${overLimit ? `<p class="pill warning">高于总价上限 ${cash.format(housing.priceLimit(state.settings))} 元</p>` : ''}
      <ul class="breakdown">${fees.map(([label, amount])=>`<li><span>${label}</span><b>${cash.format(amount)} 元</b></li>`).join('')}</ul>
      <div class="cart-tools"><small class="hint">按选定实测数据结算。</small><button class="button text-button" id="clear-cart">清空测算</button></div>`;
    el('clear-cart').onclick = () => { picked.clear(); renderCart(); renderStock(); };
  }

  function updateRecommendations() {
    clearTimeout(recommendationTask);
    loadedPlans = [];
    const config = state.configs[state.preset];
    el('preset').value = state.preset;
    const s = state.settings;
    const budgetText = s.quota ? ` · 总价上限 ${cash.format(housing.priceLimit(s))} 元` : '';
    el('config-summary').textContent = `${relations[config.relation]} · 优先 4 楼及以上${budgetText} · ${s.includeGarage ? '含车库' : '车库待配'}`;
    if (!state.settings.quota) {
      el('recommendations').innerHTML = '<p class="empty-state compact">填写协议安置面积和专项款后，即可推荐三套组合。已有本机备份也可直接导入。</p><div class="button-row"><button class="button primary" data-open-settings>填写结算设置</button></div>';
      return;
    }
    el('recommendations').innerHTML = '<p class="empty-state compact">正在按当前房源计算…</p>';
    recommendationTask = setTimeout(() => {
      const result = housing.recommend(stock.rooms,state,config,5);
      loadedPlans = result.plans;
      if (!result.plans.length) {
        el('recommendations').innerHTML = `<p class="empty-state compact">在 ${square(s.quota)}–${square(housing.cap(s))}㎡ 和总价上限内暂无符合配置的三套组合。三个位置各有 ${result.counts.join(' / ')} 套候选。</p>`;
        return;
      }
      el('recommendations').innerHTML = result.plans.map((plan,index)=>`
        <article class="recommendation">
        <div class="rec-head"><b>${square(plan.area)}㎡</b><span>估算 ${cash.format(plan.total)} 元</span></div>
        <p class="hint">${plan.relation.label}${plan.first ? ' · 1 楼兜底' : ''}</p>
        <div class="rec-rooms">${plan.rooms.map(room=>`<button class="room-chip" data-focus="${room.id}" title="${room.floor}楼 · ${housing.sunHint(room,state.notes[room.id])}">${housing.formatId(room)}</button>`).join('')}</div>
        <div class="rec-foot"><span class="${plan.balance < 0 ? 'negative' : 'positive'}">${differenceLabel(plan.balance)}</span>
        <button class="button ${index === 0 ? 'primary' : ''}" data-plan="${index}">试算这组</button></div></article>`).join('');
    }, 20);
  }

  function dataChanged(message) {
    for (const id of picked) if (!available(byId.get(id))) picked.delete(id);
    save();
    renderOverview();
    renderStock();
    renderCart();
    updateRecommendations();
    if (message) toast(message);
  }

  function applyBatch(action) {
    if (el('room-codes').value.trim()) {
      const parsed = housing.parseBatch(el('room-codes').value,state.building,byId);
      if (parsed.errors.length) {
        batchMessage(`请先核对：${parsed.errors.join('、')}`);
        return;
      }
      for (const id of parsed.ids) pending.add(id);
      el('room-codes').value = '';
    }
    if (!pending.size) {
      batchMessage('请先输入房号，或在房源图上点选。');
      return;
    }
    const before = {};
    let count = 0;
    for (const id of pending) {
      const previous = Boolean(state.taken[id]);
      if (!housing.isEligible(byId.get(id),state) || previous === action) continue;
      before[id] = previous;
      if (action) state.taken[id] = true;
      else delete state.taken[id];
      count++;
    }
    const skipped = pending.size - count;
    pending.clear();
    if (count) {
      undoStack.push(before);
      if (undoStack.length > 20) undoStack.shift();
      track(action ? 'batch_taken' : 'batch_restored',{ quantity:count });
    }
    batchMessage(`${action ? '已标记选走' : '已恢复可选'} ${count} 套${skipped ? `，${skipped} 套原状态未变` : ''}。`);
    dataChanged();
  }
  const batchMessage = message => { el('batch-errors').textContent = message; };

  function openDialog(title, body) {
    el('dialog-title').textContent = title;
    el('dialog-body').innerHTML = body;
    if (!el('dialog').open) el('dialog').showModal();
    else el('dialog').scrollTop = 0;
  }
  const closeDialog = () => el('dialog').close();
  const numericField = (label,name,value,min,max,step='1',required=true) => `<label><span>${label}</span><input name="${name}" type="number" min="${min}" max="${max}" step="${step}" value="${value ?? ''}" ${required ? 'required' : ''}></label>`;
  const textField = (label,name,value,placeholder) => `<label><span>${label}</span><input name="${name}" value="${escape(value)}" placeholder="${placeholder}" pattern="[0-9,，、 ]*" inputmode="text"></label>`;
  const garageSelect = (value, inherit = false) => `<label><span>车库计价</span><select name="garageRate">${inherit ? '<option value="">沿用全局</option>' : ''}${rates.map(rate=>`<option value="${rate}" ${value===rate ? 'selected' : ''}>${rateLabels[rate]} · ${rate} 元/㎡</option>`).join('')}</select></label>`;

  function openSettings() {
    const s = state.settings;
    openDialog('结算设置',`<form id="settings-form"><div class="fields">
      ${numericField('专项款本息（元）','budget',s.quota ? s.budget : '',0,30000000,'.01')}
      ${numericField('最多可补（元）','extraBudget',s.extraBudget,0,1000000,'.01')}
      ${numericField('协议安置面积（㎡）','quota',s.quota || '',1,1000,'.001')}
      ${numericField('其中空方面积（㎡）','empty',s.empty,0,s.quota || 1000,'.001')}
      ${numericField('默认每套车库面积（㎡）','garageArea',s.garageArea,0,500,'.001')}
      ${garageSelect(s.garageRate)}</div>
      <div class="checks"><label><input name="includeGarage" type="checkbox" ${s.includeGarage ? 'checked' : ''}>估算计入车库</label>
        <label><input name="fundIncludesBalcony" type="checkbox" ${s.fundIncludesBalcony ? 'checked' : ''}>维修资金面积含折算阳台</label>
        <label><input name="firstFallback" type="checkbox" ${s.firstFallback ? 'checked' : ''}>允许 1 楼作为推荐兜底</label></div>
      <p class="hint">${escape(profile.settingsHint || '请按本户协议填写安置面积和专项款本息。')}推荐总价上限为专项款加「最多可补」。车库后配时可按实际面积与价格另算。</p>
      <div class="button-row"><button class="button primary" type="submit">保存并重算</button></div></form>`);
    const form = el('settings-form');
    form.elements.quota.oninput = () => { form.elements.empty.max = form.elements.quota.value; };
    form.onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(form);
      state = readState({ ...state, settings:{ ...Object.fromEntries(fields), includeGarage:fields.has('includeGarage'),
        fundIncludesBalcony:fields.has('fundIncludesBalcony'), firstFallback:fields.has('firstFallback') } });
      closeDialog();
      dataChanged('已保存结算设置。');
    };
  }

  function openConfig() {
    const config = state.configs[state.preset];
    openDialog(`编辑 ${config.title}`,`<form id="config-form"><label class="field-label">两套自住的关系</label>
      <select name="relation">${Object.entries(relations).map(([key,label])=>`<option value="${key}" ${config.relation===key?'selected':''}>${label}</option>`).join('')}</select>
      ${config.roles.map((role,index)=>`<fieldset class="role-fields"><legend>${roleNames[index]}</legend><div class="fields">
      ${textField('楼栋，可填多个',`building${index}`,role.building,'例如 6,13')}
      ${textField('室号尾号，可填多个',`column${index}`,role.column,'例如 01,02')}
      ${numericField('最小面积（㎡）',`minArea${index}`,role.minArea,0,999,'.001')}
      ${numericField('最大面积（㎡）',`maxArea${index}`,role.maxArea,0,999,'.001')}
      ${numericField('最低常规楼层',`minFloor${index}`,role.minFloor,4,17)}
      ${numericField('最高楼层',`maxFloor${index}`,role.maxFloor,4,17)}
      </div></fieldset>`).join('')}
      <p class="hint">留空楼栋和尾号可查全部房源。每个优先级内先排面积大的，同面积再按总价从低到高排。2、3 楼避选，符合条件的 4 楼及以上选完后才考虑 1 楼。对门候选需现场核对门位。</p>
      <div class="feedback" id="config-error"></div><div class="button-row"><button class="button primary" type="submit">保存配置</button><button class="button" type="button" id="reset-config">恢复此配置默认值</button></div></form>`);
    el('reset-config').onclick = () => {
      state.configs[state.preset] = copy(stock.presets[state.preset]);
      save(); openConfig(); updateRecommendations();
    };
    el('config-form').onsubmit = event => {
      event.preventDefault();
      const fields = new FormData(event.target);
      const roles = config.roles.map((_,index) => Object.fromEntries(
        ['building','column','minArea','maxArea','minFloor','maxFloor'].map(key=>[key,fields.get(`${key}${index}`)]),
      ));
      const badCodes = roles.some(role => ['building','column'].some(key => {
        const max = key === 'building' ? 21 : 6;
        return role[key].split(/[,，、\s]+/).filter(Boolean).some(code=>Number(code)<1 || Number(code)>max);
      }));
      if (badCodes || roles.some(role=>+role.minArea > +role.maxArea || +role.minFloor > +role.maxFloor)) {
        el('config-error').textContent = '请检查楼栋或尾号范围，并确认上下限顺序。';
        return;
      }
      state = readState({ ...state, configs:{ ...state.configs, [state.preset]:{ ...config, roles, relation:fields.get('relation') } } });
      closeDialog(); save(); updateRecommendations();
    };
  }

  function openNote(room) {
    const note = state.notes[room.id] || {};
    openDialog(`${housing.formatId(room)} · 日照和车库`,`<form id="note-form"><div class="fields">
      <label><span>现场日照</span><select name="sun">${Object.entries({'':'待核实',good:'现场看过，日照好',fair:'现场看过，日照一般',poor:'现场看过，有遮挡'}).map(([key,label])=>
      `<option value="${key}" ${(note.sun||'')===key?'selected':''}>${label}</option>`).join('')}</select></label>
      ${numericField('实际车库面积（㎡），留空沿用默认','garageArea',note.garageArea,0,500,'.001',false)}
      ${garageSelect(note.garageRate,true)}</div>
      <label class="field-label" for="room-memo" style="margin-top:11px">现场备注</label>
      <textarea id="room-memo" name="memo" rows="3" maxlength="200" placeholder="例如：前面是 4#，下午亲测客厅有遮挡">${escape(note.memo || '')}</textarea>
      <p class="hint">图片可用于核对户型和楼栋位置。冬至实际日照须现场或用正式日照图核实。</p>
      <div class="button-row"><button class="button primary" type="submit">保存并重算</button></div></form>`);
    el('note-form').onsubmit = event => {
      event.preventDefault();
      const info = Object.fromEntries(new FormData(event.target));
      state = readState({ ...state, notes:{ ...state.notes, [room.id]:info } });
      closeDialog(); dataChanged('已更新房源备注。');
    };
  }
  function openVerify(room) {
    openDialog('确认现场可选',`<p>照片中 ${housing.formatId(room)} 有遮挡。只有现场销控表已确认这套属于本批可选时，才把它设为蓝色。</p>
      <div class="button-row"><button class="button primary" id="verify-room">设为可选</button><button class="button" data-return="close">取消</button></div>`);
    el('verify-room').onclick = () => { state.verified[room.id] = true; closeDialog(); dataChanged('已记录现场确认。'); };
  }
  function openPhoto(id) {
    const photo = photos.get(id);
    if (!photo) return;
    openDialog(photo.title,`<div class="button-row"><button class="button" data-return="sources">全部照片</button>
      <a class="button" href="${encodeURI(photo.path)}" target="_blank" rel="noopener">新窗口看原图</a></div>
      <img class="photo-view" src="${encodeURI(photo.path)}" alt="${escape(photo.title)}">`);
  }
  function openSources() {
    openDialog('照片与数据口径',`
      <p>以 281 分配表的蓝色为太平路初始房源，用楼栋标准层图和户型图补全住宅与折算阳台面积。下方可查看随网页提供的图纸。</p>
      <ul class="source-list">
        <li>已有楼层和车库图的楼栋为 2#、4#、5#、6#、9#、10#、13#、14#、15#、16#、17#、19#、20#。有蓝格的 3# 楼栋图待补。</li>
        <li>室号表用尾号标列，例如 6#-702 表示 6# 楼 7 楼 02 室。楼层图上的单元编号与室号尾号是两种标法，选房时核对门位和销售房号。</li>
        <li>6# 的 02 室为 D 型 123.508㎡＋阳台 6.232㎡。14# 的 01 室为 A 型 75.568㎡＋阳台 2.672㎡，照片蓝色为 1–11 楼。</li>
        <li>13# 的 02 尾号仅 902 是蓝格。03 与 04 尾号的 2–17 楼分别是 124.288㎡ 和 85.378㎡；首层户型与面积不同。</li>
        <li>5#、9# 的 103 室按分配表的首层室号对应 C2 型 83.094㎡，104 室对应 C 型 105.808㎡。5# 二层起均为 C 型 105.808㎡＋阳台 2.832㎡。</li>
        <li>20# 的 1604、1704 已确认属于本批可选，已计入初始房源。18#、21# 未见完整逐套分配表。</li>
        <li>灰格包括其它批次、照片空白和现场已标记选走房源。</li>
        <li>楼栋位置和提醒来自照片。现场日照记录会影响推荐，楼层只作为查看遮挡的线索。</li>
        <li>价格按太平路选新地佳苑的《选房须知》：合法 1310 元/㎡、空方 1410 元/㎡、调剂 2250 元/㎡、审批超方 8500 元/㎡，再加层次费。阳台用公示折算值。每套车库随房，选房时查对应单元的车库。</li>
      </ul>
      <div class="gallery">${[photos.get(281), ...stock.photos.filter(photo=>photo.id!==281)].map(photo=>`<button class="button" data-photo="${photo.id}">${photo.id} · ${escape(photo.title)}</button>`).join('')}</div>`);
  }

  function openBackup() {
    openDialog('选房记录备份',`<p>这台设备保存已选走房号、结算设置、推荐配置、日照和车库备注。通过备份可在别的设备继续使用。</p>
      <div class="button-row"><button class="button primary" id="export-state">导出记录</button><button class="button" id="choose-import">导入记录</button></div>
      <p class="hint">导入会替换这台设备上的当前记录。选房照片与网页文件请放在原来的相对位置。</p>
      <div id="backup-error" class="feedback" aria-live="polite"></div>`);
    el('choose-import').onclick = () => el('import-file').click();
    el('export-state').onclick = () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify({ app:'新地佳苑选房台', version:1, state },null,2)],{type:'application/json'}));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = '新地佳苑选房记录.json';
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
  }
  el('import-file').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const incoming = JSON.parse(await file.text());
      if (incoming.app !== '新地佳苑选房台' || incoming.version !== 1 || !incoming.state || typeof incoming.state !== 'object') throw new Error('invalid');
      const imported = readState(incoming.state);
      openDialog('确认导入记录',`<p>这份备份有 ${Object.keys(imported.taken).length} 套已标记房源。导入将替换本机当前记录。</p>
        <div class="button-row"><button class="button primary" id="confirm-import">确认替换</button><button class="button" data-return="backup">返回</button></div>`);
      el('confirm-import').onclick = () => {
        state = imported; picked.clear(); pending.clear(); undoStack.length = 0; detailId = null;
        closeDialog(); dataChanged('已导入选房记录。');
      };
    } catch {
      if (el('backup-error')) el('backup-error').textContent = '文件读不出来，请选择本程序导出的选房记录 JSON。';
    } finally {
      event.target.value = '';
    }
  };

  el('close-dialog').onclick = closeDialog;
  el('sources').onclick = openSources;
  el('backup').onclick = openBackup;
  el('settings').onclick = openSettings;
  el('floor-photo').onclick = () => openPhoto(byBuilding.get(state.building).sourcePhoto);
  for (const view of ['map','list']) {
    el(`site-view-${view}`).onclick = () => {
      state.buildingView = view;
      save();
      renderBuildingNavigation();
    };
  }
  el('tab-rec').onclick = () => activateTab('rec');
  el('tab-cart').onclick = () => activateTab('cart');
  el('mode-pick').onclick = () => { mode = 'pick'; renderStock(); };
  el('mode-update').onclick = () => { mode = 'update'; renderStock(); };
  el('preset').innerHTML = Object.entries(stock.presets).map(([id,config])=>`<option value="${id}">${config.title}</option>`).join('');
  el('preset').onchange = event => { state.preset = event.target.value; save(); updateRecommendations(); };
  el('edit-config').onclick = openConfig;
  el('stage-codes').onclick = () => {
    const parsed = housing.parseBatch(el('room-codes').value,state.building,byId);
    let skipped = 0;
    for (const id of parsed.ids) {
      if (housing.isEligible(byId.get(id),state)) pending.add(id);
      else skipped++;
    }
    batchMessage([parsed.errors.length ? `未识别：${parsed.errors.join('、')}` : '',skipped ? `${skipped} 套不在当前可操作范围` : ''].filter(Boolean).join('。'));
    if (!parsed.errors.length) el('room-codes').value = '';
    renderStock();
  };
  el('commit-taken').onclick = () => applyBatch(true);
  el('commit-restore').onclick = () => applyBatch(false);
  el('clear-batch').onclick = () => { pending.clear(); el('room-codes').value=''; batchMessage(''); renderStock(); };
  el('undo').onclick = () => {
    const before = undoStack.pop();
    if (!before) return;
    track('batch_undo',{ quantity:Object.keys(before).length });
    for (const [id,value] of Object.entries(before)) {
      if (value) state.taken[id] = true;
      else delete state.taken[id];
    }
    batchMessage('已撤销上一批。'); dataChanged();
  };
  el('buildings').onclick = event => {
    const button = event.target.closest('[data-building]');
    if (button) switchBuilding(Number(button.dataset.building));
  };
  el('matrix').onclick = event => {
    const tile = event.target.closest('[data-room]');
    if (!tile || suppressClick) return;
    const id = tile.dataset.room;
    const room = byId.get(id);
    detailId = id;
    if (mode === 'update' && housing.isEligible(room,state)) {
      if (pending.has(id)) pending.delete(id); else pending.add(id);
    }
    if (mode === 'pick' && available(room)) {
      if (room.floor === 2 || room.floor === 3) toast('2、3 楼按家庭要求仅查看。');
      else if (picked.has(id)) { picked.delete(id); trackRoom('room_remove',room); }
      else { picked.add(id); trackRoom('room_add',room); activateTab('cart'); }
      renderCart();
    }
    if (mode === 'pick') trackRoom('room_view',room);
    renderStock();
  };
  el('matrix').onkeydown = event => {
    const room = byId.get(event.target.dataset?.room);
    if (!room) return;
    const delta = {ArrowUp:[1,0],ArrowDown:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[event.key];
    if (!delta) return;
    event.preventDefault();
    const target = byBuilding.get(room.building).rooms.find(next=>next.floor===room.floor+delta[0] && next.column===room.column+delta[1]);
    if (target) el('matrix').querySelector(`[data-room="${target.id}"]`)?.focus();
  };
  const matrix = el('matrix');
  function spanRooms(a,b) {
    return byBuilding.get(a.building).rooms.filter(room =>
      room.floor >= Math.min(a.floor,b.floor) && room.floor <= Math.max(a.floor,b.floor)
      && room.column >= Math.min(a.column,b.column) && room.column <= Math.max(a.column,b.column)
      && housing.isEligible(room,state));
  }
  matrix.onpointerdown = event => {
    const room = byId.get(event.target.closest('[data-room]')?.dataset.room);
    if (mode === 'update' && room && event.button === 0) drag = { from:room, to:room, pointer:event.pointerId, moved:false };
  };
  matrix.onpointermove = event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const room = byId.get(document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-room]')?.dataset.room);
    if (!room || room === drag.to || room.building !== drag.from.building) return;
    if (!drag.moved) {
      drag.moved = true;
      matrix.setPointerCapture(event.pointerId);
      matrix.querySelector('.matrix-inner').classList.add('drag-active');
    }
    drag.to = room;
    const highlighted = new Set(spanRooms(drag.from,drag.to).map(item=>item.id));
    for (const tile of matrix.querySelectorAll('[data-room]')) tile.classList.toggle('dragging',highlighted.has(tile.dataset.room));
  };
  window.addEventListener('pointerup',event => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const selection = drag;
    drag = null;
    if (!selection.moved) return;
    suppressClick = true;
    for (const room of spanRooms(selection.from,selection.to)) pending.add(room.id);
    renderStock();
    setTimeout(()=>{suppressClick=false;},0);
  });
  matrix.onpointercancel = () => { drag=null; renderStock(); };
  document.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-open-settings')) openSettings();
    const { photo, focus, remove, plan, return:back } = button.dataset;
    if (photo) openPhoto(Number(photo));
    if (back === 'sources') openSources();
    if (back === 'backup') openBackup();
    if (back === 'close') closeDialog();
    if (focus) {
      const room = byId.get(focus);
      if (room) switchBuilding(room.building,room.id,true);
    }
    if (remove) {
      if (picked.delete(remove)) trackRoom('room_remove',byId.get(remove));
      renderStock();
      renderCart();
    }
    if (plan !== undefined && loadedPlans[Number(plan)]) {
      const rooms = loadedPlans[Number(plan)].rooms;
      if (!rooms.every(available)) { updateRecommendations(); return; }
      picked.clear();
      for (const room of rooms) picked.add(room.id);
      track('plan_estimate',{ quantity:rooms.length });
      switchBuilding(rooms[0].building,rooms[0].id,true);
      renderCart(); activateTab('cart');
    }
  });

  save();
  renderOverview();
  renderStock(false);
  renderCart();
  activateTab(activeTab);
  updateRecommendations();
})();
