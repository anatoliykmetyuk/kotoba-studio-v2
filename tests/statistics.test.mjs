import assert from 'node:assert/strict';
import {test} from 'node:test';
import {addDays, calendarDays, readingPoints, vocabularyPoints, weekday, yearOptions} from '../web/src/statistics-data.ts';

const day = (day, reading, upgrades={}) => ({
  day, reading, learning:0, familiar:0, known:0, firstLearning:0, firstFamiliar:0, firstKnown:0, ...upgrades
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
