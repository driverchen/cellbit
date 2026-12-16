(function (root) {
  'use strict';

  const defaults = Object.freeze({
    budget:0, quota:0, empty:0, garageArea:15, garageRate:1250,
    extraBudget:50000, includeGarage:false,
    fundIncludesBalcony:false, firstFallback:true, ...root.HousingProfile?.settings,
  });
  const cleanMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;
  const cap = settings => Math.round(settings.quota * 1200) / 1000;
  const priceLimit = settings => cleanMoney(settings.budget + (settings.extraBudget ?? defaults.extraBudget));
  const floorStep = floor => Math.min(floor - 1, 11);
  const isEligible = (room, state) => room.source === 'available'
    || (room.source === 'unknown' && state.verified[room.id]);
  const isAvailable = (room, state) => isEligible(room, state) && !state.taken[room.id];
  const formatId = room => `${room.building}#-${room.room}`;
  const sunHint = (room, note) => {
    if (note?.sun) return { good:'现场记录：日照好', fair:'现场记录：日照一般', poor:'现场记录：有遮挡' }[note.sun];
    if (room.floor <= 3) return '日照待核 · 低层先查前楼遮挡';
    if (room.floor <= 6) return '日照待核 · 建议看冬季前楼遮挡';
    return '日照待核 · 可对照窗向与前楼位置';
  };

  function baseCharge(area, settings) {
    const legal = Math.max(0, settings.quota - settings.empty);
    const legalArea = Math.min(area, legal);
    const emptyArea = Math.min(Math.max(0, area - legal), settings.empty);
    const adjustment = Math.min(Math.max(0, area - settings.quota), cap(settings) - settings.quota);
    const excess = Math.max(0, area - cap(settings));
    return { legalArea, emptyArea, adjustment, excess, total:legalArea * 1310 + emptyArea * 1410 + adjustment * 2250 + excess * 8500 };
  }

  function roomCosts(room, settings, note) {
    const n = floorStep(room.floor);
    return {
      floor:room.area * n * 30,
      balcony:room.balcony * (1310 + n * 30),
      garage:(note?.garageArea ?? settings.garageArea) * (note?.garageRate ?? settings.garageRate),
      fund:(room.area + (settings.fundIncludesBalcony ? room.balcony : 0)) * 63,
      deposit:2500,
    };
  }
  const garageCharge = (costs, settings) => settings.includeGarage ? costs.garage : 0;

  function estimate(rooms, settings, notes) {
    const area = rooms.reduce((sum, room) => sum + room.area, 0);
    const balconyArea = rooms.reduce((sum, room) => sum + room.balcony, 0);
    const parts = baseCharge(area, settings);
    const fees = { balcony:0, garage:0, fund:0, deposit:0, floor:0 };
    for (const room of rooms) {
      const costs = roomCosts(room, settings, notes[room.id]);
      for (const key of Object.keys(fees)) fees[key] += costs[key];
    }
    // Excess-area floors are allocated during settlement. Bound their extra layer charge.
    function excessLayer(descending) {
      let left = parts.excess;
      let surcharge = 0;
      const sorted = [...rooms].sort((a,b) => descending ? b.floor - a.floor : a.floor - b.floor);
      for (const room of sorted) {
        const amount = Math.min(left, room.area);
        surcharge += amount * floorStep(room.floor) * 20;
        left -= amount;
      }
      return surcharge;
    }
    const residence = parts.total + fees.floor + excessLayer(false);
    const total = cleanMoney(residence + fees.balcony + garageCharge(fees, settings) + fees.fund + fees.deposit);
    return {
      area, balconyArea, ...parts, ...fees, residence:cleanMoney(residence),
      total, high:cleanMoney(total + excessLayer(true) - excessLayer(false)),
      difference:cleanMoney(settings.budget - total),
    };
  }

  function parseBatch(text, currentBuilding, known) {
    const ids = new Set();
    const errors = [];
    for (const rawLine of text.split(/[\n；;]+/)) {
      let line = rawLine.trim();
      if (!line) continue;
      let building = currentBuilding;
      const heading = line.match(/^(\d{1,2})\s*(?:号楼|栋|[＃#])\s*[：:]?\s*(?=\d)/);
      if (heading) {
        building = Number(heading[1]);
        line = line.slice(heading[0].length);
      }
      for (const token of line.split(/[\s,，、]+/).filter(Boolean)) {
        const parsed = token.match(/^(?:(\d{1,2})(?:号楼|栋|[＃#])?[-—:]|(?:([0-9]{1,2})(?:号楼|栋|[＃#])))?(\d{3,4})(?:[~～至](\d{3,4}))?$/);
        if (!parsed) {
          errors.push(token);
          continue;
        }
        const b = Number(parsed[1] || parsed[2] || building);
        const start = Number(parsed[3]);
        const end = Number(parsed[4] || start);
        if (!b || start % 100 !== end % 100 || end < start || end - start > 2000) {
          errors.push(token);
          continue;
        }
        for (let room = start; room <= end; room += 100) {
          const id = `${b}-${room}`;
          if (known.has(id)) ids.add(id);
          else errors.push(id);
        }
      }
    }
    return { ids:[...ids], errors };
  }

  const allowed = (room, role, rescue) => {
    const buildings = role.building.split(/[,，、\s]+/).filter(Boolean).map(Number);
    const columns = role.column.split(/[,，、\s]+/).filter(Boolean).map(Number);
    return (room.floor >= 4 || (room.floor === 1 && rescue))
      && (room.floor === 1 || room.floor >= role.minFloor)
      && room.floor <= role.maxFloor && room.area >= role.minArea && room.area <= role.maxArea
      && (!buildings.length || buildings.includes(room.building))
      && (!columns.length || columns.includes(room.column));
  };

  function compatible(a, b, relation) {
    if (a.id === b.id) return false;
    if (relation === 'stack') return a.building === b.building && a.column === b.column && Math.abs(a.floor - b.floor) === 1;
    if (relation === 'sameLevel') return a.building === b.building && a.floor === b.floor;
    if (relation === 'same') return a.building === b.building;
    return true;
  }

  function pairRelation(a, b) {
    if (a.building !== b.building) return { tier:2, label:'跨栋备选' };
    if (a.column === b.column && Math.abs(a.floor-b.floor) === 1) {
      return { tier:0, label:'同侧上下相邻' };
    }
    if (a.floor === b.floor && a.layoutGroup && a.layoutGroup === b.layoutGroup) {
      return { tier:0, label:'同层对门候选 · 门位待核' };
    }
    return { tier:1, label:a.floor === b.floor ? '同栋同层 · 单元与门位待核' : '同栋备选' };
  }

  function livability(room, note, target) {
    const sun = { good:12, fair:3, poor:-16 }[note?.sun] || 0;
    return sun - Math.abs(room.floor - target) - (room.floor === 1 ? 18 : 0);
  }

  function recommend(rooms, state, configuration, limit = 5) {
    const { settings, notes } = state;
    const choices = rooms.filter(room => isAvailable(room, state));
    const maximum = priceLimit(settings);
    const usePriority = configuration.relation === 'prefer';
    const symmetric = JSON.stringify(configuration.roles[0]) === JSON.stringify(configuration.roles[1]);
    const fallbackOptions = settings.firstFallback ? [false, true] : [false];
    for (const rescue of fallbackOptions) {
      const pools = configuration.roles.map((role, index) => choices.filter(room => allowed(room, role, rescue)).map(room => {
        const costs = roomCosts(room, settings, notes[room.id]);
        const cost = costs.floor + costs.balcony + costs.fund + costs.deposit + garageCharge(costs, settings);
        return { room, cost, first:Number(room.floor === 1), score:livability(room, notes[room.id], index === 2 ? 6 : 8) };
      }));
      const groups = new Map();
      for (const candidate of pools[2]) {
        const key = `${candidate.room.area}:${candidate.room.floor === 1}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(candidate);
      }
      const found = [];
      const pairOptions = new Map();
      let bestTier = Infinity;
      const compare = (a,b) => a.first - b.first || b.area - a.area
        || a.total - b.total || b.score - a.score || a.key.localeCompare(b.key);
      for (const group of groups.values()) {
        group.sort((a,b) => a.cost - b.cost || b.score - a.score || a.room.id.localeCompare(b.room.id));
      }
      for (const a of pools[0]) {
        for (const b of pools[1]) {
          if (symmetric && a.room.id >= b.room.id) continue;
          if (!compatible(a.room, b.room, configuration.relation)) continue;
          const relation = pairRelation(a.room,b.room);
          const tier = usePriority ? relation.tier : 0;
          if (tier > bestTier) continue;
          const pairArea = Math.round((a.room.area + b.room.area) * 1000);
          if (!pairOptions.has(pairArea)) {
            const options = [];
            for (const group of groups.values()) {
              const thirdArea = group[0].room.area;
              const area = (pairArea + Math.round(thirdArea * 1000)) / 1000;
              if (area < settings.quota || area > cap(settings)) continue;
              options.push({ area, group, base:baseCharge(area, settings).total });
            }
            pairOptions.set(pairArea,options.sort((left,right)=>right.area-left.area));
          }
          const pairCost = a.cost + b.cost;
          const pairScore = a.score * 2 + b.score * 2;
          for (const { area, group, base:areaCost } of pairOptions.get(pairArea)) {
            const first = a.first + b.first + group[0].first;
            const bottom = tier === bestTier && found.length === limit ? found.at(-1) : null;
            if (!rescue && bottom && area < bottom.area) break;
            if (bottom && (first > bottom.first || (first === bottom.first && area < bottom.area))) continue;
            const base = areaCost + pairCost;
            for (const c of group) {
              const total = cleanMoney(base + c.cost);
              if (total > maximum) break;
              const worst = tier === bestTier && found.length === limit ? found.at(-1) : null;
              if (worst && first === worst.first && area === worst.area && total > worst.total) break;
              if (a.room.id === c.room.id || b.room.id === c.room.id) continue;
              const balance = cleanMoney(settings.budget - total);
              const score = pairScore + c.score;
              if (tier < bestTier) {
                bestTier = tier;
                found.length = 0;
              }
              const key = [a.room.id,b.room.id,c.room.id].sort().join('|');
              const plan = { area, total, balance, first, score, key, relation,
                rooms:symmetric && a.room.floor > b.room.floor ? [b.room,a.room,c.room] : [a.room,b.room,c.room] };
              if (found.length >= limit && compare(plan, found.at(-1)) >= 0) continue;
              const duplicate = found.findIndex(item=>item.key === key);
              if (duplicate >= 0) {
                if (compare(plan,found[duplicate]) >= 0) continue;
                found.splice(duplicate,1);
              }
              found.push(plan);
              found.sort(compare);
              if (found.length > limit) found.pop();
            }
          }
        }
      }
      if (found.length || rescue) return { plans:found, counts:pools.map(pool=>pool.length), rescue };
    }
    return { plans:[], counts:configuration.roles.map(role=>choices.filter(room=>allowed(room,role,false)).length), rescue:false };
  }

  root.Housing = { defaults, cap, priceLimit, cleanMoney, isEligible, isAvailable, formatId, sunHint, baseCharge, roomCosts, estimate, parseBatch, recommend };
})(typeof window === 'undefined' ? globalThis : window);
