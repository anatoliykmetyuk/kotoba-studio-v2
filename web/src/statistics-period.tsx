import {useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import {periodBounds, type History, type PeriodSize} from './statistics-data';

function shiftPeriod(start:string, size:PeriodSize, amount:number) {
  const date = new Date(start + 'T00:00:00Z');
  if (size === 'month') date.setUTCMonth(date.getUTCMonth() + amount);
  else date.setUTCFullYear(date.getUTCFullYear() + amount);
  return date.toISOString().slice(0,10);
}

export function useChartPeriod(history:History, size:PeriodSize) {
  const [period,setPeriod] = useState<string>();
  const {first,last,start} = periodBounds(history,size,period);
  const anchor = size === 'all' || start === last ? history.today : start;
  const title = size === 'month'
    ? new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(start+'T00:00:00Z'))
    : start.slice(0,4);
  return {anchor, nav:{
    size, title, canGoBack:start > first, canGoForward:start < last,
    move:(amount:number) => setPeriod(shiftPeriod(start,size,amount)),
  }};
}

export function PeriodNavigation({size,title,canGoBack,canGoForward,move,label}:ReturnType<typeof useChartPeriod>['nav'] & {label:string}) {
  if (size === 'all') return null;
  return <div className="statistics-period" role="group" aria-label={label}>
    <button aria-label={'Previous '+size} disabled={!canGoBack} onClick={()=>move(-1)}><ChevronLeft size={17} aria-hidden="true"/></button>
    <span>{title}</span>
    <button aria-label={'Next '+size} disabled={!canGoForward} onClick={()=>move(1)}><ChevronRight size={17} aria-hidden="true"/></button>
  </div>;
}
