/* 281 is the allocation board. The other photographs supply layouts and areas. */
window.HousingStock = (() => {
  const profile = window.HousingProfile || {};
  const photos = [
    [261, '155505', '小区总平面图'],
    [262, '155506', '20# 标准层与车库'],
    [263, '155507', '17# 标准层与车库'],
    [264, '155508', '15# 标准层与车库'],
    [265, '155509', '10# 标准层与车库'],
    [266, '155510', 'B/D 组合楼层图，楼号在画面外'],
    [267, '155511', '13# 标准层与车库'],
    [268, '155512', '14# 标准层与车库'],
    [269, '155513', '9# 标准层与车库'],
    [270, '155514', '6# 标准层与车库'],
    [271, '155516', '5# 标准层与车库'],
    [272, '155519', 'A 户型'],
    [273, '155520', 'B 户型'],
    [274, '155521', 'C1 户型'],
    [275, '155522', 'D 户型'],
    [276, '155523', 'B1 户型'],
    [277, '155524', 'D 户型另一张照片'],
    [278, '155527', 'C2 户型'],
    [279, '155530', 'C 户型'],
    [280, '155534', 'E 户型'],
    [281, '155535', '现场分配表（蓝色对应太平路）'],
    [282, null, '2# 标准层与车库', 'assets/plans/02.jpg'],
    [283, null, '4# 标准层与车库', 'assets/plans/04.jpg'],
    [284, null, '16# 标准层与车库', 'assets/plans/16.jpg'],
    [285, null, '19# 标准层与车库', 'assets/plans/19.jpg'],
  ].filter(([id]) => !profile.excludePhotos?.includes(id))
    .map(([id, time, title, file]) => ({
      id, title, path: profile.photoPaths?.[id] || file || `微信图片_20261214${time}_${id}_123.jpg`,
    }));

  const types = {
    A: ['A', 75.348, 2.672, 272], AH: ['A', 75.568, 2.672, 272],
    E: ['E', 134.138, 6.432, 280], EH: ['E', 134.518, 6.432, 280],
    B: ['B', 84.848, 2.752, 273], BD: ['B', 85.378, 2.752, 273],
    B1: ['B1', 65.564, 2.656, 276],
    D: ['D', 123.508, 6.232, 275], DL: ['D', 124.288, 6.232, 275],
    D1: ['D', 124.244, 6.136, 275],
    C: ['C', 105.808, 2.832, 279], CM: ['C', 105.068, 2.832, 279],
    CS: ['C', 105.678, 2.832, 279], C1: ['C1', 105.678, 2.832, 274],
    C2: ['C2', 83.094, 2.736, 278], C2S: ['C2', 82.984, 2.736, 278],
  };

  const ae = ['A', 'E', 'E', 'A'];
  const bd = ['B', 'D', 'D', 'B'];
  const bdl = ['BD', 'DL', 'DL', 'BD'];
  const b1d = ['B1', 'D1', 'D1', 'B1'];
  const cSix = Array(6).fill('C');
  // Match the numbered allocation table. The layout photos show the mirrored arrangement.
  const cSixFirst = ['C2', 'C', 'C2', 'C', 'C', 'C2'];
  const cFour = Array(4).fill('CS');
  const cFourFirst = ['C1', 'C2S', 'C2S', 'C1'];
  const all = [1, 17];
  // Each blue range is inclusive, indexed by the room suffix printed on photo 281.
  const rows = [
    [1, 17, ae, ae, {}, null],
    [2, 17, ae, ae, {1:all,2:all,3:all,4:all}, 282],
    [3, 17, bdl, b1d, {1:all,2:all,3:all,4:all}, null],
    [4, 17, bd, bd, {1:all,2:all}, 283],
    [5, 17, cSix, cSixFirst, {3:all,4:all,5:all,6:all}, 271],
    [6, 17, bd, bd, {1:all,2:all}, 270],
    [7, 17, cSix, cSixFirst, {}, null],
    [8, 17, bd, bd, {}, null],
    [9, 17, cSix, cSixFirst, {1:all,2:all,3:all,4:all,5:all,6:all}, 269],
    [10, 17, bd, bd, {1:all,2:all,3:all,4:all}, 265],
    [11, 17, ae, ae, {}, null],
    [12, 17, bd, bd, {}, null],
    [13, 17, bdl, b1d, {2:[9,9],3:all,4:all}, 267],
    [14, 15, ['AH','EH','EH','AH'], ['AH','EH','EH','AH'], {1:[1,11],2:[1,11],3:[1,15],4:[1,15]}, 268],
    [15, 17, bdl, b1d, {1:all,2:all,3:all,4:all}, 264],
    [16, 16, ['CM','CM','CM','CM'], ['CM','CM','CM','CM'], {1:[1,13]}, 284],
    [17, 17, cFour, cFourFirst, {3:all,4:all}, 263],
    [18, 0, [], [], {}, null],
    [19, 17, cFour, ['CS','C2S','C2S','CS'], {1:all,2:all,3:all,4:all}, 285],
    [20, 17, ae, ae, {3:all,4:all}, 262],
    [21, 0, [], [], {}, null],
  ];

  const location = {
    2:'小区图面东侧。留意外侧道路和内院的实际距离。',
    3:'总图北排东端。核对各户窗前的景观和楼间距。',
    4:'总图东侧的南排。看低层窗前有无近处配套遮挡。',
    5:'总图北排偏东。核对朝内院一侧及前方楼栋。',
    6:'总图东片南排。同侧上下户可按相同尾号查找，实际门位与朝向以现场为准。',
    9:'总图北排中段。留意前排楼栋对低层视线和日照的影响。',
    10:'总图东片偏西。看前方楼栋及出入口的相对位置。',
    13:'总图东片西北角。分配表 02 尾号只有 902 为蓝，03 和 04 连续为蓝。',
    14:'总图西片东侧，靠中间分隔道路。低层需看道路、配套及遮挡。',
    15:'总图西片北排，靠中间分隔道路。看道路噪声及实际窗向。',
    16:'总图西片东侧。蓝色集中在 01 尾号的 1–13 楼。',
    17:'总图西片北排。查看前楼和实际阳台朝向。',
    19:'总图西片北排。查看前楼和实际阳台朝向。',
    20:'总图西片西南角，靠外缘。04 尾号的 1604、1704 已确认属于本批可选。',
  };
  // Photo 261, with the missing southeast corner completed from the full plan.
  // Normalized building centers and approximate footprint widths. North is up.
  const siteLayout = [
    [21,8,24,8], [19,17,24,8.5], [17,26,24,8.5], [15,35,24,8],
    [13,49,24,8], [9,59.5,24,9], [7,70.5,24,9], [5,81.5,24,9], [3,93,24,8],
    [12,48.5,52,8], [2,94,52,8],
    [18,17,60,8.3], [16,26.5,60,8.3], [8,67.5,62,8], [6,77.5,62,8],
    [10,58,74,8], [4,85.7,73,7.3],
    [20,8,79,8], [14,35,79,8], [11,48.5,80,8], [1,94,80,8],
  ];
  const code = (floor, column) => `${floor}${String(column).padStart(2, '0')}`;
  const buildings = rows.map(([number, floors, regular, first, blue, photo]) => {
    const rooms = [];
    for (let floor = 1; floor <= floors; floor++) {
      for (let column = 1; column <= regular.length; column++) {
        const [type, area, balcony, typePhoto] = types[(floor === 1 ? first : regular)[column - 1]];
        const range = blue[column];
        const source = range && floor >= range[0] && floor <= range[1] ? 'available' : 'excluded';
        const room = code(floor, column);
        rooms.push({ id:`${number}-${room}`, building:number, room, floor, column, type, area, balcony,
          layoutGroup:photo ? Math.ceil(column / 2) : null,
          typePhoto:profile.typePhotoFallbacks?.[typePhoto] || typePhoto, source });
      }
    }
    return { number, floors, columns:regular.length, sourcePhoto:photo, location:location[number], rooms };
  });
  const presets = {
    bestFit: {
      title:'三套 · 同栋优先', relation:'prefer',
      roles:Array.from({ length:3 }, () => ({
        building:'', column:'', minArea:0, maxArea:999, minFloor:4, maxFloor:17,
      })),
    },
    ...profile.presets,
    flexible: {
      title:'三套 · 跨楼栋找', relation:'any',
      roles:[
        { building:'', column:'', minArea:110, maxArea:140, minFloor:4, maxFloor:17 },
        { building:'', column:'', minArea:75, maxArea:130, minFloor:4, maxFloor:17 },
        { building:'', column:'', minArea:70, maxArea:110, minFloor:4, maxFloor:17 },
      ],
    },
  };
  return { buildings, rooms:buildings.flatMap(b=>b.rooms), photos, presets, siteLayout };
})();
