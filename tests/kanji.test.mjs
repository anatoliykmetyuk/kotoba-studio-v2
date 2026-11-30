import assert from 'node:assert/strict';
import {test} from 'node:test';
import {wordKanji} from '../web/src/kanji.ts';

test('takes distinct kanji in occurrence order, skipping kana and repetition marks',()=>{
 assert.deepEqual([...wordKanji('時々、時を取り戻した')], [['時','時'],['取','取'],['戻','戻']]);
 assert.deepEqual([...wordKanji('コーヒーを2つ')], []);
});

test('preserves rare glyphs and selectors while looking up their underlying characters',()=>{
 assert.deepEqual([...wordKanji('辻\u{E0100}辻𠮟神〇')], [['辻','辻\u{E0100}'],['𠮟','𠮟'],['神','神'],['〇','〇']]);
});
