import {useEffect, useMemo, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {ChevronDown, Flame, Medal, TrendingUp} from 'lucide-react';
import {api} from './api';
import {QueryError} from './query-error';
import {
  addDays, calendarDays, dayLabel, formatCount, levels, libraryReadingStats, monthLabel, rangeLabel, readingPoints, readingStreaks,
  titleCase, vocabularyPoints, weekday, yearOptions,
  type GraduatedWords, type History, type Interval, type Level, type Point,
} from './statistics-data';
import {PeriodNavigation, useChartPeriod} from './statistics-period';
import {StatisticsTooltip} from './statistics-tooltip';
import './statistics.css';

const wordsRead = (n: number) => formatCount(n) + (n === 1 ? ' word read' : ' words read');
const months = Array.from({length:12}, (_, i) => String(i + 1).padStart(2,'0'));
const fills = ['var(--chart-learning)', 'var(--chart-familiar)', 'var(--chart-known)'];

function ReadingCalendar({history}: {history:History}) {
  const [calendarYear, setCalendarYear] = useState<number>();
  const year = calendarYear ?? Number(history.today.slice(0,4));
  const firstFocus = year === Number(history.today.slice(0,4)) ? history.today : year + '-01-01';
  const [focusDay,setFocusDay] = useState(firstFocus);
  const streak = useMemo(() => readingStreaks(history), [history]);
  const daysLabel = (n:number) => formatCount(n) + (n === 1 ? ' day' : ' days');
  const dates = useMemo(() => calendarDays(year), [year]);
  const reading = useMemo(() => new Map(history.days.map(row => [row.day, row.reading])), [history.days]);
  const years = yearOptions(history);
  const total = dates.reduce((sum, day) => sum + (reading.get(day) ?? 0), 0);
  const offset = weekday(dates[0]);
  const weekOf = (index: number) => Math.floor((offset + index) / 7) + 1;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const cell = box?.querySelector<HTMLElement>('[data-day="' + firstFocus + '"]');
    if (box && cell) box.scrollLeft = cell.offsetLeft - (box.clientWidth - cell.offsetWidth)/2;
  }, [firstFocus]);
  return <section className="statistics-section reading-calendar" aria-label="Reading calendar">
    <div className="statistics-heading">
      <div><h2>Reading calendar</h2>
        <div className="reading-metrics">
          <p><TrendingUp aria-hidden="true"/><span>{wordsRead(total)} in {year}</span></p>
          <p><Flame aria-hidden="true"/><span>Streak: {daysLabel(streak.current)}</span></p>
          <p><Medal aria-hidden="true"/><span>Longest Streak: {daysLabel(streak.longest?.days ?? 0)}
            {streak.longest && ' (' + dayLabel(streak.longest.start) + ' to ' + dayLabel(streak.longest.end) + ')'}</span></p>
        </div>
      </div>
      <select aria-label="Calendar year" value={year} onChange={event => {
        setCalendarYear(Number(event.target.value));
        setFocusDay(event.target.value === history.today.slice(0,4) ? history.today : event.target.value + '-01-01');
      }}>
        {years.map(value => <option key={value}>{value}</option>)}
      </select>
    </div>
    <StatisticsTooltip key={year}><div className="calendar-layout">
      <div className="weekday-labels" aria-hidden="true"><span>Mon</span><span>Wed</span><span>Fri</span></div>
      <div className="calendar-scroll" ref={scroller}>
        <div className="calendar-grid" style={{gridTemplateColumns:'repeat(' + weekOf(dates.length - 1) + ', var(--cell))'}}>
          {months.map(month => {
            const day = year + '-' + month + '-01';
            return <span key={month} className="calendar-month" style={{gridColumn:weekOf(dates.indexOf(day)), gridRow:1}}>{monthLabel(day)}</span>;
          })}
          {dates.map((day,index) => {
            const count = reading.get(day) ?? 0;
            const style = {gridColumn:weekOf(index), gridRow:(offset + index) % 7 + 2};
            if (day > history.today) return <span key={day} className="calendar-future" style={style}/>;
            const intensity = count === 0 ? 0 : count < 50 ? 1 : count < 200 ? 2 : count < 500 ? 3 : 4;
            const label = dayLabel(day) + ', ' + wordsRead(count);
            return <button key={day} data-day={day} data-intensity={intensity} style={style}
              className="calendar-day" aria-label={label} tabIndex={day === (focusDay.startsWith(year + '-') ? focusDay : firstFocus) ? 0 : -1}
              onFocus={() => setFocusDay(day)}
              onKeyDown={event => {
                const step = {ArrowUp:-1, ArrowDown:1, ArrowLeft:-7, ArrowRight:7}[event.key];
                if (step === undefined) return;
                event.preventDefault();
                const next = dates[index + step];
                if (next && next <= history.today) {
                  scroller.current?.querySelector<HTMLButtonElement>('[data-day="' + next + '"]')?.focus();
                }
              }}/>;
          })}
        </div>
      </div>
    </div></StatisticsTooltip>
    <div className="calendar-footer">
      <div className="intensity-legend" aria-label="Words read: zero, 1 to 49, 50 to 199, 200 to 499, 500 or more">
        Less {[0,1,2,3,4].map(level => <i key={level} data-intensity={level}/>)} More
      </div>
    </div>
  </section>;
}

function Switch<T extends string>({options, value, change, label}: {options:readonly T[]; value:T; change:(value:T)=>void; label:string}) {
  return <div className="statistics-switch" role="group" aria-label={label}>
    {options.map(text => <button key={text} onClick={() => change(text)} aria-pressed={value === text}>{text}</button>)}
  </div>;
}

function CountsChart({points, active=-1, pick, name, line=false}: {points:Point[]; active?:number; pick?:(index:number)=>void; name:string; line?:boolean}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width,setWidth] = useState(400);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const observer = new ResizeObserver(entries => setWidth(Math.max(1, Math.round(entries[0].contentRect.width))));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const peak = points.reduce((highest, point) => Math.max(highest, ...point.values), 1);
  const scale = 10 ** Math.floor(Math.log10(peak));
  const top = [1,2,4,6,8,10].find(n => n * scale >= peak)! * scale;
  const compact = new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:1});
  const left = Math.max(27, compact.format(top).length * 7 + 8), right = 10, bottom = 136;
  const step = Math.max(0, width - left - right) / Math.max(1, points.length);
  const center = (index:number) => left + (index + .5) * step;
  const y = (n:number) => bottom - n / top * (bottom - 14);
  const ticks = top < 2 ? [0,top] : [0, top/2, top];
  const tickGap = Math.max(1, Math.ceil(48 / Math.max(step,1)));
  const shared = points[0]?.values.length === 3;
  const colors = shared ? fills : ['var(--green)'];
  const barSpace = Math.min(42,step * .75);
  const barWidth = barSpace / colors.length;
  const [focusIndex,setFocusIndex] = useState(0);
  const targets = <div className="chart-picks" role="group" aria-label={'Inspect ' + name.toLowerCase()} style={{left,right}}>
      {points.map((point,index) => {
        const counts = point.values.map((n,i) => shared ? titleCase(levels[i]) + ' ' + formatCount(n) : wordsRead(n)).join(', ');
        const label = rangeLabel(point.start, point.end) + ', ' + counts;
        // Reading tooltips follow the painted bar. Zero-volume days retain a baseline target.
        const barTarget = pick ? undefined : {position:'absolute' as const, bottom:0, left:center(index)-left-barSpace/2,
          width:barWidth*.9, height:Math.max(1,bottom-y(point.values[0]))};
        return <button key={point.start} className={pick ? undefined : 'reading-bar-target'} style={barTarget}
          title={pick ? label : undefined} aria-label={label} aria-pressed={pick ? index === active : undefined}
          tabIndex={index === (pick ? active : focusIndex) ? 0 : -1} onFocus={() => setFocusIndex(index)} onClick={pick ? () => pick(index) : undefined}
          onKeyDown={event => {
            const next = index + (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0);
            if (index === next) return;
            event.preventDefault();
            if (points[next]) {
              (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus({preventScroll:true});
              pick?.(next);
            }
          }}/>;
      })}
    </div>;
  return <div className="statistics-plot" ref={ref}>
    <svg role="img" aria-label={name} width="100%" height="163">
      <desc>{points.length ? rangeLabel(points[0].start,points[points.length-1].end) : 'No recorded graduations in this period.'}</desc>
      {ticks.map(tick => <g key={tick}>
        <line x1={left} x2={width-right} y1={y(tick)} y2={y(tick)} className="chart-rule"/>
        <text x={left-6} y={y(tick)+4} textAnchor="end">{compact.format(tick)}</text>
      </g>)}
      {points[active] && <rect x={left + active * step} y={5} width={step} height={bottom-5} className="chart-selected-band"/>}
      {points.map((point,index) => <g key={point.start}>
        {!line && point.values.map((value,series) => value > 0 && <rect key={series}
          x={center(index)-barSpace/2 + series*barWidth} y={y(value)}
          width={barWidth*.9} height={bottom - y(value)} rx={Math.min(2,barWidth/4)} fill={colors[series]}/>)}
        {index % tickGap === 0 && <text x={center(index)} y={bottom+18} textAnchor={index === 0 && point.tick.length>3 ? 'start' : 'middle'}>{point.tick}</text>}
      </g>)}
      {line && colors.map((color,series) => <g key={color}>
        <polyline fill="none" stroke={color} strokeWidth={2.5} strokeDasharray={['','6 3','2 3'][series]}
          points={points.map((point,i) => center(i) + ',' + y(point.values[series])).join(' ')}/>
        {points[active] && <circle cx={center(active)} cy={y(points[active].values[series])} r={3.3} fill={color}/>}
      </g>)}
    </svg>
    {pick ? targets : <StatisticsTooltip>{targets}</StatisticsTooltip>}
  </div>;
}

function ReadingVolume({history}: {history:History}) {
  const [interval,setInterval] = useState<Interval>('Day');
  const {anchor,nav} = useChartPeriod(history, interval === 'Year' ? 'all' : interval === 'Month' ? 'year' : 'month');
  const points = useMemo(() => readingPoints(history,anchor,interval), [history,anchor,interval]);
  const total = points.reduce((sum,point) => sum + point.values[0], 0);
  return <section className="statistics-section" aria-label="Reading volume">
    <div className="statistics-heading"><h2>Reading volume</h2>
      <Switch label="Reading interval" options={['Day','Week','Month','Year'] as const} value={interval} change={setInterval}/>
    </div>
    <PeriodNavigation {...nav} label="Reading volume period"/>
    <CountsChart key={interval + anchor} points={points} name={'Words read by ' + interval.toLowerCase()}/>
    {points.length > 0 && <p className="chart-caption">{rangeLabel(points[0].start,points[points.length-1].end)} · <b>{wordsRead(total)}</b></p>}
  </section>;
}

function GraduationWords({day, state}: {day:string; state:Level}) {
  const query = useQuery({queryKey:['activity','graduations',day,state], queryFn:({signal}) =>
    api<GraduatedWords>('/statistics/graduations?' + new URLSearchParams({day,state}), undefined, undefined, {signal})});
  return <div id="graduation-words" className="graduation-words" aria-live="polite">
    {query.isPending && <p>Loading words…</p>}
    {query.error && <QueryError message="Could not load these words." retry={() => void query.refetch()} retrying={query.isFetching}/>}
    {query.data && (query.data.words.length
      ? <ul aria-label={'Words reaching ' + titleCase(state) + ' on ' + dayLabel(day)}>{query.data.words.map(word => <li key={word.id} lang="ja">{word.surface}</li>)}</ul>
      : <p>No words reached {titleCase(state)} on this day.</p>)}
  </div>;
}

function Vocabulary({history}: {history:History}) {
  const [view,setView] = useState<'Per day'|'Cumulative'>('Per day');
  const cumulative = view === 'Cumulative';
  const {anchor,nav} = useChartPeriod(history, cumulative ? 'all' : 'month');
  const points = useMemo(() => vocabularyPoints(history,anchor,cumulative), [history,anchor,cumulative]);
  const [inspected,setInspected] = useState<{start:string; cumulative:boolean}>();
  const [drill,setDrill] = useState<{day:string; state:Level}>();
  const index = inspected?.cumulative === cumulative ? points.findIndex(point => point.start === inspected.start) : -1;
  const active = index >= 0 ? index : points.length - 1;
  const point = points[active];
  const firstDay = history.days.find(row => levels.some(level => row[level] > 0))?.day;
  const drillState = !cumulative && drill && drill.day === point?.start ? drill.state : null;
  return <section className="statistics-section" aria-label="Vocabulary progress">
    <div className="statistics-heading"><h2>Vocabulary progress</h2>
      <Switch label="Vocabulary view" options={['Per day','Cumulative'] as const} value={view} change={setView}/>
    </div>
    <PeriodNavigation {...nav} label="Vocabulary period"/>
    <p className="statistics-subtitle">{cumulative ? 'Distinct words that have reached each level since tracking began.' : 'Words that moved up to each level, counted once per word and level each day.'}</p>
    {!cumulative && <p className="statistics-subtitle">{firstDay ? 'First recorded graduation: ' + dayLabel(firstDay) + '.' : 'No word graduations have been recorded yet.'}</p>}
    {point ? <>
      <CountsChart points={points} active={active} line={cumulative}
        name={cumulative ? 'Cumulative vocabulary graduations' : 'Daily vocabulary graduations'}
        pick={i => setInspected({start:points[i].start,cumulative})}/>
      <p className="chart-caption">{cumulative ? 'Through ' : ''}{dayLabel(point.end)}</p>
      <div className="graduation-counts">
        {levels.map((level,i) => {
          const detail = <><i className={'series-key series-' + level}/>{titleCase(level)} <b>{formatCount(point.values[i])}</b></>;
          return cumulative ? <span key={level}>{detail}</span> : <button key={level} aria-label={'Words reaching ' + titleCase(level)}
            aria-expanded={drillState === level} onClick={() => setDrill(drillState === level ? undefined : {day:point.start,state:level})}>
            {detail}<ChevronDown size={14}/></button>;
        })}
      </div>
      {drillState && <GraduationWords day={point.start} state={drillState}/>}
    </> : <p className="statistics-empty">No graduations recorded through {dayLabel(anchor)}.</p>}
  </section>;
}

function useStatisticsHistory() {
  return useQuery({
    queryKey:['activity','history'],
    queryFn:({signal}) => api<History>('/statistics/history', undefined, undefined, {signal}),
    refetchInterval:query => {
      if (!query.state.data) return false;
      const tomorrow = addDays(query.state.data.today,1);
      return Math.max(60_000,Date.parse(tomorrow+'T00:00:00+09:00')-Date.now()+1_000);
    },
  });
}

export function LibraryStatistics() {
  const query = useStatisticsHistory();
  const summary = useMemo(() => query.data && libraryReadingStats(query.data), [query.data]);
  const metrics = [
    ['Streak', summary && formatCount(summary.streak) + (summary.streak === 1 ? ' day' : ' days')],
    ['Words read this week', summary && formatCount(summary.wordsRead)],
    ['New words this week', summary && formatCount(summary.newWords)],
  ] as const;
  if (!summary && query.error) {
    return <QueryError message="Could not load reading statistics." retry={() => void query.refetch()} retrying={query.isFetching}/>;
  }
  return <section className="stats-row" aria-label="Reading statistics" aria-busy={query.isPending}>
    {metrics.map(([label,value]) => <div key={label}><span className="stat-number">{value ?? '…'}</span><span>{label}</span></div>)}
  </section>;
}

export function Statistics() {
  const history = useStatisticsHistory();
  return <section className="page statistics-page">
    <header className="page-heading"><h1>Statistics</h1></header>
    {history.isPending && <p role="status">{history.isPaused ? 'Waiting for a connection…' : 'Loading statistics…'}</p>}
    {history.error && <QueryError message="Could not load statistics." retry={() => void history.refetch()} retrying={history.isFetching}/>}
    {history.data && <>
      <ReadingCalendar history={history.data}/>
      <ReadingVolume history={history.data}/>
      <Vocabulary history={history.data}/>
    </>}
  </section>;
}
