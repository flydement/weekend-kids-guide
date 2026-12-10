/**
 * 周末遛娃行程日历（.ics）生成与导出模块（v5.0）
 * - 单点自动按全天松弛时段，多点自动拆分为上午/下午独立日程
 * - 自动写入地点、备注、避坑贴士、里程估算与行前必带装备清单
 */
import { getShortName, getShortPrice, calcDayRouteKm } from './utils.js';

export function escapeIcsText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

const SLOT_TIME_RANGES = {
  morning: ['093000', '123000', '上午'],
  afternoon: ['140000', '173000', '下午'],
  fullday: ['093000', '163000', '全天'],
};

export function buildWeekendPlanIcs({
  satSpots = [],
  sunSpots = [],
  packingItems = [],
  planNotes = {},
  planSlots = {},
  getCityNameById = () => '本城',
  now = new Date(),
}) {
  const dayOfWeek = now.getDay(); // 0=Sun, 6=Sat
  const daysUntilSat = dayOfWeek === 6 ? 0 : (6 - dayOfWeek + 7) % 7;
  const satDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysUntilSat);
  const sunDate = new Date(satDate.getFullYear(), satDate.getMonth(), satDate.getDate() + 1);

  const fmtDate = (d) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  const buildDayEvents = (dateObj, dayTitle, spots, uidPrefix) => {
    if (!spots.length) return [];
    const dateStr = fmtDate(dateObj);
    const routeKm = calcDayRouteKm(spots);
    const fallbackSlots =
      spots.length === 1
        ? [['093000', '163000', '']]
        : spots.length === 2
        ? [
            ['093000', '123000', '上午'],
            ['140000', '173000', '下午'],
          ]
        : spots.map((_, i) => {
            const startH = Math.min(18, 9 + i * 3);
            const endH = Math.min(20, startH + 2);
            return [
              `${String(startH).padStart(2, '0')}3000`,
              `${String(endH).padStart(2, '0')}3000`,
              '',
            ];
          });

    return spots.map((s, idx) => {
      const customSlot = SLOT_TIME_RANGES[planSlots?.[s.id]];
      const [startT, endT, slotLabel] = customSlot || fallbackSlots[idx] || ['140000', '173000', ''];
      const spotCity = getCityNameById(s.cityId);
      const location = `${spotCity} ${s.district} ${s.name}`;
      const note = planNotes?.[s.id] ? `📝 出发备注：${planNotes[s.id]}` : '';
      const prefix = slotLabel ? `${slotLabel}·` : spots.length > 1 ? `第${idx + 1}站·` : '';
      const summary = `🪁 ${dayTitle}${prefix}${getShortName(s.name)}`;
      const lines = [
        `${s.name}（${spotCity} · ${s.district} · ${getShortPrice(s)}）`,
        `👶 适合年龄：${s.ageLabel}`,
        `🚇 交通停车：${s.transport || '导航直达'}`,
        idx === 0 && routeKm != null ? `🚗 当日跨点里程估算：约 ${routeKm.toFixed(1)} km` : '',
        note,
        `💡 避坑贴士：${s.tips || '备齐水杯与换洗衣物'}`,
        idx === 0 && packingItems.length
          ? `\n🎒 行前必带装备：${packingItems.slice(0, 10).join('、')}`
          : '',
      ].filter(Boolean);
      return [
        'BEGIN:VEVENT',
        `UID:weekend-kids-${dateStr}-${uidPrefix}-${idx + 1}@weekend-kids-guide`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART:${dateStr}T${startT}`,
        `DTEND:${dateStr}T${endT}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `LOCATION:${escapeIcsText(location)}`,
        `DESCRIPTION:${escapeIcsText(lines.join('\n'))}`,
        'END:VEVENT',
      ].join('\r\n');
    });
  };

  const events = [
    ...buildDayEvents(satDate, '周六', satSpots, 'sat'),
    ...buildDayEvents(sunDate, '周日', sunSpots, 'sun'),
  ];

  const icsContent = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Weekend Kids Guide//v6.0//ZH',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:周末遛娃行程单',
    ...events,
    'END:VCALENDAR',
  ].join('\r\n');

  return {
    icsContent,
    eventCount: events.length,
    filename: `周末遛娃行程-${fmtDate(satDate)}.ics`,
  };
}

export function downloadIcsFile(icsContent, filename) {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
