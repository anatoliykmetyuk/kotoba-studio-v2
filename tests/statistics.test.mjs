import assert from 'node:assert/strict';
import {test} from 'node:test';
import {addDays, calendarDays, libraryReadingStats, periodBounds, readingPoints, readingStreaks, vocabularyPoints, weekday, yearOptions} from '../web/src/statistics-data.ts';

const day = (day, reading, upgrades={}) => ({
  day, reading, newToLearning:0, learning:0, familiar:0, known:0, firstLearning:0, firstFamiliar:0, firstKnown:0, ...upgrades
});
const history = {today:'2024-03-04', days:[
  day('2023-12-31',17,{known:2,firstKnown:2}),
  day('2024-02-29',11,{learning:1,firstLearning:1}),
  day('2024-03-01',3,{known:1}), day('2024-03-04',7,{familiar:1,firstFamiliar:1}),
]};
test('calendar includes leap days and places Sunday in the first row, including 54-column years', () => {
  assert.equal(calendarDays(2024).length,366);
  assert.equal(addDays('2024-02-28',1),'2024-02-29');
  assert.equal(weekday('2024-03-03'),0);
  assert.equal(Math.ceil((weekday('2000-01-01') + calendarDays(2000).length)/7),54);
  assert.deepEqual(yearOptions(history),[2024,2023]);
});
test('daily and full Monday weeks count Tokyo date keys up to today across month boundaries', () => {
  assert.deepEqual(readingPoints(history,history.today,'Day').map(p => p.values[0]),[3,0,0,7]);
  const weeks = readingPoints(history,history.today,'Week');
  assert.deepEqual(weeks.map(p => [p.start,p.end,p.values[0]]),[
    ['2024-02-26','2024-03-03',14],['2024-03-04','2024-03-04',7],
  ]);
  assert.deepEqual(readingPoints(history,history.today,'Month').map(p => p.values[0]),[0,11,10]);
  assert.deepEqual(readingPoints(history,history.today,'Year').map(p => p.values[0]),[17,21]);
});

test('reading streaks cross the year boundary and stay active until the next unread day ends', () => {
  const days = [day('2023-12-31',4), day('2024-01-01',2), day('2024-01-02',0,{known:1})];
  const longest = {days:2,start:'2023-12-31',end:'2024-01-01'};
  assert.deepEqual(readingStreaks({days,today:'2024-01-01'}),{current:2,longest});
  assert.deepEqual(readingStreaks({days,today:'2024-01-02'}),{current:2,longest});
  assert.deepEqual(readingStreaks({days,today:'2024-01-03'}),{current:0,longest});
});

test('longest streak uses the earliest tied range and includes leap day', () => {
  const days = [day('2024-02-28',5),day('2024-02-29',9),day('2024-03-01',2),
    day('2024-03-02',0,{familiar:1}),day('2024-03-03',12),day('2024-03-04',1),day('2024-03-05',5)];
  assert.deepEqual(readingStreaks({days,today:'2024-03-05'}),{
    current:3,longest:{days:3,start:'2024-02-28',end:'2024-03-01'}
  });
  assert.deepEqual(readingStreaks({days:[...days,day('2024-03-06',1)],today:'2024-03-06'}),{
    current:4,longest:{days:4,start:'2024-03-03',end:'2024-03-06'}
  });
});

test('streaks start at zero for empty, future, or vocabulary-only history', () => {
  const today = '2024-01-01';
  for (const days of [[],[day(today,0,{learning:2}),day('2024-01-02',100)]]) {
    assert.deepEqual(readingStreaks({days,today}),{current:0,longest:null});
  }
});
test('daily includes repeated upward entries across days, cumulative uses only first recorded entries', () => {
  const daily = vocabularyPoints(history,history.today,false);
  assert.deepEqual(daily[0].values,[0,0,1]);
  const cumulative = vocabularyPoints(history,history.today,true);
  assert.deepEqual(cumulative.at(-1).values,[1,1,2]);
  assert.deepEqual(vocabularyPoints(history,'2023-12-30',true),[]);
  const longer = vocabularyPoints({...history,today:'2024-06-25'},'2024-06-25',true);
  assert.deepEqual(longer[0],{start:'2023-12-31',end:'2023-12-31',tick:'Dec ’23',values:[0,0,2]});
  assert.deepEqual(longer.at(-1).values,[1,1,2]);
  assert.equal(longer.at(-1).end,'2024-06-25');
});

test('changing a chart from years to months stays inside its available history', () => {
  const history = {today:'2026-11-30',days:[day('2025-10-12',10)]};
  assert.equal(periodBounds(history,'year','2025-10-01').start,'2025-01-01');
  assert.deepEqual(periodBounds(history,'month','2025-01-01'),{
    first:'2025-10-01',last:'2026-11-01',start:'2025-10-01'
  });
});

test('Library counts actual New to Learning entries and reading from Monday through today', () => {
  const days = [
    day('2024-12-29',9,{newToLearning:8}),
    day('2024-12-30',4,{learning:1,newToLearning:2}),
    day('2024-12-31',6,{familiar:2,known:1}),
    day('2025-01-01',0,{learning:1,newToLearning:1}),
    day('2025-01-02',12,{newToLearning:2}),
  ];
  assert.deepEqual(libraryReadingStats({days,today:'2025-01-01'}),{streak:3,wordsRead:10,newWords:3});
  assert.deepEqual(libraryReadingStats({days,today:'2025-01-06'}),{streak:0,wordsRead:0,newWords:0});
});
