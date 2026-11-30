import type {components} from './generated-api';

export const levels = ['learning', 'familiar', 'known'] as const;
export type Level = typeof levels[number];
export type Interval = 'Day' | 'Week' | 'Month' | 'Year';
export type PeriodSize = 'month' | 'year' | 'all';
export type History = components['schemas']['StatisticsHistory'];
export type GraduatedWords = components['schemas']['GraduatedWords'];
export type Point = {start: string; end: string; tick: string; values: number[]};

const dayMs = 86_400_000;
const fullDate = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
const shortDate = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', timeZone:'UTC'});
const monthName = new Intl.DateTimeFormat('en-US', {month:'short', timeZone:'UTC'});
const timestamp = (day: string) => Date.parse(day + 'T00:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day: string, offset: number) => iso(timestamp(day) + dayMs * offset);
export const weekday = (day: string) => new Date(timestamp(day)).getUTCDay();
export const dayLabel = (day: string) => fullDate.format(timestamp(day));
export const monthLabel = (day: string) => monthName.format(timestamp(day));
export const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1);
export const formatCount = (value: number) => value.toLocaleString('en-US');
export function rangeLabel(start: string, end: string) {
  if (start === end) return dayLabel(end);
  return (start.slice(0,4) === end.slice(0,4) ? shortDate.format(timestamp(start)) : dayLabel(start)) + ' – ' + dayLabel(end);
}
function nextMonth(day: string) {
  return iso(Date.UTC(Number(day.slice(0,4)), Number(day.slice(5,7)), 1));
}
export function calendarDays(year: number) {
  const days: string[] = [];
  for (let day = year + '-01-01'; day <= year + '-12-31'; day = addDays(day, 1)) days.push(day);
  return days;
}
export function yearOptions(history: History) {
  const current = Number(history.today.slice(0,4));
  const first = Number((history.days[0]?.day ?? history.today).slice(0,4));
  return Array.from({length:current - first + 1}, (_, i) => current - i);
}

type ReadingRun = {days:number; start:string; end:string};

export function readingStreaks({days, today}: History) {
  let run: ReadingRun | null = null;
  let longest: ReadingRun | null = null;
  for (const row of days) {
    if (row.day > today) break;
    if (row.reading <= 0) continue;
    if (run && row.day === addDays(run.end, 1)) {
      run = {start:run.start, end:row.day, days:run.days + 1};
    } else {
      run = {start:row.day, end:row.day, days:1};
    }
    if (!longest || run.days > longest.days) longest = run;
  }
  const current = run && run.end >= addDays(today, -1) ? run.days : 0;
  return {current, longest};
}

export function periodBounds(history:History, size:PeriodSize, period = history.today) {
  const startOf = (day:string) => size === 'month' ? day.slice(0,7) + '-01' : day.slice(0,4) + '-01-01';
  const first = startOf(history.days[0]?.day ?? history.today);
  const last = startOf(history.today);
  const requested = startOf(period);
  const start = requested < first ? first : requested > last ? last : requested;
  return {first,last,start};
}

const startOfWeek = (day:string) => addDays(day, -((weekday(day) + 6) % 7));

export function libraryReadingStats(history:History) {
  const monday = startOfWeek(history.today);
  let wordsRead = 0;
  let newWords = 0;
  for (const row of history.days) {
    if (row.day < monday || row.day > history.today) continue;
    wordsRead += row.reading;
    newWords += row.newToLearning;
  }
  return {streak:readingStreaks(history).current, wordsRead, newWords};
}

export function readingPoints(history: History, selected: string, interval: Interval): Point[] {
  const month = selected.slice(0,7) + '-01';
  let start = month;
  let end = addDays(nextMonth(month), -1);
  if (interval === 'Week') {
    // Monday-start weeks are whole reporting periods, including across month boundaries.
    start = startOfWeek(start);
    end = addDays(end, (7 - weekday(end)) % 7);
  } else if (interval === 'Month' || interval === 'Year') {
    start = (interval === 'Year' ? (history.days[0]?.day ?? history.today) : selected).slice(0,4) + '-01-01';
    end = (interval === 'Year' ? history.today : selected).slice(0,4) + '-12-31';
  }
  if (end > history.today) end = history.today;
  const points: Point[] = [];
  let row = 0;
  while (row < history.days.length && history.days[row].day < start) row++;
  while (start <= end) {
    let next: string, tick: string;
    switch (interval) {
      case 'Day': next = addDays(start, 1); tick = String(Number(start.slice(8))); break;
      case 'Week': next = addDays(start, 7); tick = shortDate.format(timestamp(start)); break;
      case 'Month': next = nextMonth(start); tick = monthLabel(start); break;
      case 'Year': next = (Number(start.slice(0,4)) + 1) + '-01-01'; tick = start.slice(0,4); break;
    }
    let words = 0;
    while (row < history.days.length && history.days[row].day < next && history.days[row].day <= end) {
      words += history.days[row++].reading;
    }
    points.push({start, end:next > end ? end : addDays(next, -1), tick, values:[words]});
    start = next;
  }
  return points;
}

export function vocabularyPoints(history: History, selected: string, cumulative: boolean): Point[] {
  const rows = new Map(history.days.map(row => [row.day, row]));
  if (!cumulative) {
    const first = selected.slice(0,7) + '-01';
    const next = nextMonth(first);
    const points: Point[] = [];
    for (let day = first; day < next && day <= history.today; day = addDays(day,1)) {
      points.push({start:day, end:day, tick:String(Number(day.slice(8))), values:levels.map(level => rows.get(day)?.[level] ?? 0)});
    }
    return points;
  }
  // Use daily observations for recent histories and month-end observations for longer ones.
  const first = history.days.find(row => levels.some(level => row[level] > 0))?.day;
  if (!first || first > selected) return [];
  const monthly = timestamp(selected) - timestamp(first) > 90 * dayMs;
  const totals = [0, 0, 0];
  const points: Point[] = [];
  let rowIndex = history.days.findIndex(row => row.day === first);
  for (let start = first; start <= selected;) {
    const next = monthly ? nextMonth(start) : addDays(start, 1);
    const end = next > selected ? selected : addDays(next, -1);
    while (rowIndex < history.days.length && history.days[rowIndex].day <= end) {
      const row = history.days[rowIndex++];
      totals[0] += row.firstLearning;
      totals[1] += row.firstFamiliar;
      totals[2] += row.firstKnown;
    }
    const tick = monthly ? monthLabel(start) + ' ’' + start.slice(2,4) : shortDate.format(timestamp(start));
    points.push({start, end, tick, values:[...totals]});
    start = next;
  }
  return points;
}
