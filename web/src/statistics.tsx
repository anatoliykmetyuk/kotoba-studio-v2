import {useEffect, useMemo, useRef, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {ChevronDown} from 'lucide-react';
import {api} from './api';
import {QueryError} from './query-error';
import {
  addDays, calendarDays, dayLabel, formatCount, levels, monthLabel, rangeLabel, readingPoints,
  titleCase, vocabularyPoints, weekday, yearOptions,
  type History, type Interval, type Level, type Point,
} from './statistics-data';
import './statistics.css';

const wordsRead = (n: number) => formatCount(n) + (n === 1 ? ' word read' : ' words read');
const months = Array.from({length:12}, (_, i) => String(i + 1).padStart(2,'0'));
const fills = ['var(--chart-learning)', 'var(--chart-familiar)', 'var(--chart-known)'];

function ReadingCalendar({history, selected, select}: {history:History; selected:string; select:(day:string)=>void}) {
  const year = Number(selected.slice(0,4));
  const dates = useMemo(() => calendarDays(year), [year]);
  const reading = useMemo(() => new Map(history.days.map(row => [row.day, row.reading])), [history.days]);
  const years = yearOptions(history);
  const total = dates.reduce((sum, day) => sum + (reading.get(day) ?? 0), 0);
  const offset = weekday(dates[0]);
  const weekOf = (index: number) => Math.floor((offset + index) / 7) + 1;
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const cell = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !cell) return;
    const left = cell.offsetLeft;
    if (left < box.scrollLeft || left + cell.offsetWidth > box.scrollLeft + box.clientWidth)
      box.scrollLeft = left - box.clientWidth / 2;
  }, [selected]);
  function changeYear(next: number) {
    const suffix = selected.slice(4);
    const candidate = next + suffix;
    const valid = suffix === '-02-29' && addDays(next + '-02-28', 1) !== candidate ? next + '-02-28' : candidate;
    select(valid > history.today ? history.today : valid);
  }
  return <section className="statistics-section reading-calendar" aria-label="Reading calendar">
    <div className="statistics-heading">
      <div><h2>Reading calendar</h2><p className="statistics-subtitle">{wordsRead(total)} in {year}</p></div>
      <select aria-label="Calendar year" value={year} onChange={event => changeYear(Number(event.target.value))}>
        {years.map(value => <option key={value}>{value}</option>)}
      </select>
    </div>
    <div className="calendar-layout">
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
              className="calendar-day" aria-label={label} title={label} aria-pressed={day === selected}
              tabIndex={day === selected ? 0 : -1} onClick={() => select(day)}
              onKeyDown={event => {
                const step = {ArrowUp:-1, ArrowDown:1, ArrowLeft:-7, ArrowRight:7}[event.key];
                if (step === undefined) return;
                event.preventDefault();
                const next = dates[index + step];
                if (next && next <= history.today) {
                  select(next);
                  scroller.current?.querySelector<HTMLButtonElement>('[data-day="' + next + '"]')?.focus({preventScroll:true});
                }
              }}/>;
          })}
        </div>
      </div>
    </div>
    <div className="calendar-footer">
      <output className="calendar-selection">{dayLabel(selected)} · {wordsRead(reading.get(selected) ?? 0)}</output>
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

function CountsChart({points, active, pick, name, line=false}: {points:Point[]; active:number; pick:(index:number)=>void; name:string; line?:boolean}) {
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
    <div className="chart-picks" role="group" aria-label={'Inspect ' + name.toLowerCase()} style={{left,right}}>
      {points.map((point,index) => {
        const counts = point.values.map((n,i) => shared ? titleCase(levels[i]) + ' ' + formatCount(n) : wordsRead(n)).join(', ');
        const label = rangeLabel(point.start, point.end) + ', ' + counts;
        return <button key={point.start} title={label} aria-label={label} aria-pressed={index === active}
          tabIndex={index === active ? 0 : -1} onClick={() => pick(index)}
          onKeyDown={event => {
            const next = index + (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0);
            if (index === next) return;
            event.preventDefault();
            if (points[next]) {
              (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus({preventScroll:true});
              pick(next);
            }
          }}/>;
      })}
    </div>
  </div>;
}

function ReadingVolume({history, selected}: {history:History; selected:string}) {
  const [interval,setInterval] = useState<Interval>('Day');
  const points = useMemo(() => readingPoints(history,selected,interval), [history,selected,interval]);
  const [inspect,setInspect] = useState<{anchor:string; interval:Interval; index:number}>();
  const active = inspect?.anchor === selected && inspect.interval === interval && points[inspect.index]
    ? inspect.index : points.findIndex(point => selected >= point.start && selected <= point.end);
  const point = points[active];
  return <section className="statistics-section" aria-label="Reading volume">
    <div className="statistics-heading"><h2>Reading volume</h2>
      <Switch label="Reading interval" options={['Day','Week','Month','Year'] as const} value={interval} change={setInterval}/>
    </div>
    <CountsChart points={points} active={active} name={'Words read by ' + interval.toLowerCase()}
      pick={index => setInspect({anchor:selected, interval, index})}/>
    {point && <output className="chart-caption">{rangeLabel(point.start,point.end)} · <b>{wordsRead(point.values[0])}</b></output>}
  </section>;
}

function GraduationWords({day, state}: {day:string; state:Level}) {
  const query = useQuery({queryKey:['activity','graduations',day,state], queryFn:({signal}) =>
    api<{words:{id:string;surface:string}[]}>('/statistics/graduations?' + new URLSearchParams({day,state}), undefined, undefined, {signal})});
  return <div id="graduation-words" className="graduation-words" aria-live="polite">
    {query.isPending && <p>Loading words…</p>}
    {query.error && <QueryError message="Could not load these words." retry={() => void query.refetch()} retrying={query.isFetching}/>}
    {query.data && (query.data.words.length
      ? <ul aria-label={'Words reaching ' + titleCase(state) + ' on ' + dayLabel(day)}>{query.data.words.map(word => <li key={word.id} lang="ja">{word.surface}</li>)}</ul>
      : <p>No words reached {titleCase(state)} on this day.</p>)}
  </div>;
}

function Vocabulary({history, selected, select}: {history:History; selected:string; select:(day:string)=>void}) {
  const [view,setView] = useState<'Per day'|'Cumulative'>('Per day');
  const cumulative = view === 'Cumulative';
  const points = useMemo(() => vocabularyPoints(history,selected,cumulative), [history,selected,cumulative]);
  const [inspect,setInspect] = useState<{anchor:string; index:number}>();
  const [drill,setDrill] = useState<{day:string; state:Level}>();
  const active = cumulative
    ? inspect?.anchor === selected && points[inspect.index] ? inspect.index : points.length-1
    : points.findIndex(point => point.start === selected);
  const point = points[active];
  const firstDay = history.days.find(row => levels.some(level => row[level] > 0))?.day;
  const drillState = !cumulative && drill?.day === selected ? drill.state : null;
  return <section className="statistics-section" aria-label="Vocabulary progress">
    <div className="statistics-heading"><h2>Vocabulary progress</h2>
      <Switch label="Vocabulary view" options={['Per day','Cumulative'] as const} value={view} change={setView}/>
    </div>
    <p className="statistics-subtitle">{cumulative ? 'Distinct words that have reached each level since tracking began.' : 'Words that moved up to each level, counted once per word and level each day.'}</p>
    {!cumulative && <p className="statistics-subtitle">{firstDay ? 'First recorded graduation: ' + dayLabel(firstDay) + '.' : 'No word graduations have been recorded yet.'}</p>}
    {point ? <>
      <CountsChart points={points} active={active} line={cumulative}
        name={cumulative ? 'Cumulative vocabulary graduations' : 'Daily vocabulary graduations'}
        pick={i => cumulative ? setInspect({anchor:selected,index:i}) : select(points[i].start)}/>
      <p className="chart-caption">{cumulative ? 'Through ' : ''}{dayLabel(point.end)}</p>
      <div className="graduation-counts">
        {levels.map((level,i) => {
          const detail = <><i className={'series-key series-' + level}/>{titleCase(level)} <b>{formatCount(point.values[i])}</b></>;
          return cumulative ? <span key={level}>{detail}</span> : <button key={level} aria-label={'Words reaching ' + titleCase(level)}
            aria-expanded={drillState === level} onClick={() => setDrill(drillState === level ? undefined : {day:selected,state:level})}>
            {detail}<ChevronDown size={14}/></button>;
        })}
      </div>
      {drillState && <GraduationWords day={selected} state={drillState}/>}
    </> : <p className="statistics-empty">No graduations recorded through {dayLabel(selected)}.</p>}
  </section>;
}

function HistoryView({history}: {history:History}) {
  const [picked,setPicked] = useState<string>();
  const selected = picked ?? history.today;
  const min = yearOptions(history).at(-1) + '-01-01';
  return <>
    <div className="statistics-date"><label>Selected day<input type="date" value={selected} min={min} max={history.today}
      onChange={event => {if (event.target.validity.valid && event.target.value) setPicked(event.target.value)}}/></label>
      <span>Tokyo time</span></div>
    <ReadingCalendar history={history} selected={selected} select={setPicked}/>
    <ReadingVolume history={history} selected={selected}/>
    <Vocabulary history={history} selected={selected} select={setPicked}/>
  </>;
}

export function Statistics() {
  const history = useQuery({queryKey:['activity','history'], queryFn:({signal}) => api<History>('/statistics/history', undefined, undefined, {signal})});
  return <section className="page statistics-page">
    <header className="page-heading"><h1>Statistics</h1></header>
    {history.isPending && <p role="status">{history.isPaused ? 'Waiting for a connection…' : 'Loading statistics…'}</p>}
    {history.error && <QueryError message="Could not load statistics." retry={() => void history.refetch()} retrying={history.isFetching}/>}
    {history.data && <HistoryView history={history.data}/>}
  </section>;
}
