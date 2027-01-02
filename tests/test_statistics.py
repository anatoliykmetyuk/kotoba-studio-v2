"""Daily reading and distinct canonical-word graduation history across write paths."""
from uuid import uuid4

import pytest

from api.schema import InvalidGraph, validate_properties

from api import statistics
from api.app import app
from test_practice import client, import_lesson


def daily(client, day):
    response = client.get('/api/v1/statistics/history')
    assert response.status_code == 200, response.text
    history = response.json()
    assert history['today'] == statistics.tokyo_day()
    assert [row['day'] for row in history['days']] == sorted(row['day'] for row in history['days'])
    return next((row for row in history['days'] if row['day'] == day), {})


def difference(before, after, **expected):
    for measure in ('reading', 'newToLearning', 'learning', 'familiar', 'known', 'firstLearning', 'firstFamiliar', 'firstKnown'):
        assert after.get(measure, 0) - before.get(measure, 0) == expected.get(measure, 0), measure


def graduates(client, day, state):
    response = client.get('/api/v1/statistics/graduations', params={'day': day, 'state': state})
    assert response.status_code == 200, response.text
    return {word['id']: word['surface'] for word in response.json()['words']}


def test_reading_and_vocabulary_history_across_paths(client, monkeypatch):
    # Distinct Japanese spellings allow the additive fixture to be run repeatedly.
    suffix = ''.join(chr(0x4e00 + int(c, 16)) for c in uuid4().hex[:12])
    base, form, cat, dog = (word + suffix for word in ('統計語', '統計形', '統計猫', '統計犬'))
    lesson = import_lesson(client, 'Statistics', [
        [(form, 'かたち', 'form', base), (base, 'もと', 'base'), (cat, 'ねこ', 'cat')],
        [(dog, 'いぬ', 'dog')]])
    inflection, root, cat_word = lesson['sentences'][0]['tokens']
    dog_word = lesson['sentences'][1]['tokens'][0]
    assert inflection['baseId'] == root['baseId']

    day, next_day = '2024-12-31', '2025-01-01'
    monkeypatch.setattr(statistics, 'tokyo_day', lambda: day)
    initial = daily(client, day)
    tomorrow_initial = daily(client, next_day)
    word = '/api/v1/words/' + inflection['wordId']
    assert client.post(word + '/learn').status_code == 200
    assert client.post('/api/v1/words/' + root['wordId'] + '/learn').status_code == 200
    difference(initial, daily(client, day), newToLearning=1, learning=1, firstLearning=1)
    assert client.put(word + '/status', json={'state': 'new'}).status_code == 200
    assert client.post('/api/v1/statuses/batch', json={
        'ids': [inflection['wordId'], root['wordId']], 'state': 'learning'}).status_code == 200
    assert client.post('/api/v1/statuses/batch', json={
        'ids': [inflection['wordId'], root['wordId']], 'state': 'familiar'}).status_code == 200
    # The second visit to Familiar today is the same word and destination.
    for state in ('new', 'familiar', 'familiar'):
        assert client.put(word + '/status', json={'state': state}).status_code == 200
    # Checking a section goes straight from New to Known for the cat only.
    first = lesson['sentences'][0]
    endpoint = '/api/v1/texts/' + lesson['id']
    action = {'start': first['start'], 'end': first['end'], 'completed': True, 'requestId': str(uuid4())}
    for _ in range(2):
        assert client.post(endpoint + '/checkpoints', json={'changes': [action]}).status_code == 200
    # Full-lesson completion graduates the remaining untouched word.
    assert client.put(endpoint + '/status', json={'state': 'completed'}).status_code == 200
    difference(initial, daily(client, day), reading=4, newToLearning=2, learning=1, familiar=1, known=2,
               firstLearning=1, firstFamiliar=1, firstKnown=2)
    assert graduates(client, day, 'learning')[root['baseId']] == base
    assert graduates(client, day, 'familiar')[root['baseId']] == base
    known = graduates(client, day, 'known')
    assert known[cat_word['baseId']] == cat and known[dog_word['baseId']] == dog
    assert root['baseId'] not in known

    monkeypatch.setattr(statistics, 'tokyo_day', lambda: next_day)
    assert client.put(word + '/status', json={'state': 'learning'}).status_code == 200
    query = '''MATCH (:Word {id:$word})-[:STATUS]->(s:LearningStatus) SET s.state=$state'''
    payload = {'statements': [{'query': query, 'params': {'word': root['baseId'], 'state': 'familiar'}}]}
    assert client.post('/api/v1/graph/transaction', json=payload | {'dryRun': True}).status_code == 200
    difference(tomorrow_initial, daily(client, next_day))
    assert client.post('/api/v1/graph/transaction', json=payload).status_code == 200
    difference(tomorrow_initial, daily(client, next_day), familiar=1)
    assert graduates(client, next_day, 'familiar')[root['baseId']] == base
    assert client.put(word + '/status', json={'state': 'new'}).status_code == 200
    payload['statements'][0]['params']['state'] = 'learning'
    assert client.post('/api/v1/graph/transaction', json=payload | {'dryRun': True}).status_code == 200
    difference(tomorrow_initial, daily(client, next_day), familiar=1)
    for _ in range(2):
        assert client.post('/api/v1/graph/transaction', json=payload).status_code == 200
    difference(tomorrow_initial, daily(client, next_day), familiar=1, learning=1, newToLearning=1)

    before_conflict = daily(client, next_day)
    failed = client.put(word + '/status', json={'state': 'known', 'revision': 0})
    assert failed.status_code == 409
    difference(before_conflict, daily(client, next_day))
    assert client.get('/api/v1/statistics/graduations', params={'day': next_day, 'state': 'new'}).status_code == 422
    assert client.get('/api/v1/statistics/graduations', params={'day': '2025-02-30', 'state': 'known'}).status_code == 422
    assert client.get('/api/v1/graph/audit').json()['valid']


def test_history_uses_recorded_reading_amounts(client):
    day = '2020-05-01'
    before = daily(client, day)
    app.state.graph.write('test.history', lambda t: t.create(
        'Activity', 'legacy:event:' + str(uuid4()), day=day, kind='reading', amount=13,
        details='{"context":{"fromPosition":1,"toPosition":14}}'))
    difference(before, daily(client, day), reading=13)


def test_wishbook_reading_history_limits_data_and_cors(client, monkeypatch):
    endpoint = '/api/v1/statistics/reading-history'
    origin = 'https://wishbook.example'
    monkeypatch.delenv('KOTOBA_WISHBOOK_ORIGIN', raising=False)
    assert client.get(endpoint, headers={'Origin': origin}).status_code == 403
    monkeypatch.setenv('KOTOBA_WISHBOOK_ORIGIN', origin)

    today = '2025-01-01'
    first_day, ordinary_day = '2024-01-03', '2024-05-02'
    too_old, future = '2024-01-02', '2025-01-02'
    monkeypatch.setattr(statistics, 'tokyo_day', lambda: today)

    def add_reading_records(tx):
        for day in (too_old, first_day, ordinary_day, today, future):
            tx.create('Activity', 'legacy:event:' + str(uuid4()), day=day, kind='reading', amount=13,
                      details='{"context":{"fromPosition":1,"toPosition":14}}')

    app.state.graph.write('test.reading_history', add_reading_records)
    result = client.get(endpoint, headers={'Origin': origin})
    assert result.status_code == 200
    assert result.headers['Access-Control-Allow-Origin'] == origin
    assert result.headers['Cache-Control'] == 'private, no-store'
    assert result.headers['Vary'] == 'Origin'
    assert 'Access-Control-Allow-Credentials' not in result.headers
    assert result.json().keys() == {'days'}
    days = result.json()['days']
    assert all(entry.keys() == {'day', 'reading'} for entry in days)
    by_day = {entry['day']: entry['reading'] for entry in days}
    assert all(first_day <= day <= today for day in by_day)

    direct = client.get(endpoint)
    assert direct.json() == result.json()
    assert 'Access-Control-Allow-Origin' not in direct.headers
    unrelated = client.get('/api/v1/statistics/history', headers={'Origin': origin})
    assert 'Access-Control-Allow-Origin' not in unrelated.headers
    full_history = {entry['day']: entry['reading'] for entry in unrelated.json()['days']}
    for day in (first_day, ordinary_day, today):
        assert by_day[day] == full_history[day] >= 13
    for day in (too_old, future):
        assert day not in by_day
        assert full_history[day] >= 13
    denied = client.get(endpoint, headers={'Origin': 'https://untrusted.example'})
    assert denied.status_code == 403
    assert 'Access-Control-Allow-Origin' not in denied.headers

    preflight = {'Origin': origin, 'Access-Control-Request-Method': 'GET',
                 'Access-Control-Request-Private-Network': 'true'}
    response = client.options(endpoint, headers=preflight)
    assert response.status_code == 204
    assert response.headers['Access-Control-Allow-Origin'] == origin
    assert response.headers['Access-Control-Allow-Methods'] == 'GET'
    assert response.headers['Access-Control-Allow-Private-Network'] == 'true'
    assert 'Access-Control-Allow-Credentials' not in response.headers
    assert client.options(endpoint, headers=preflight | {'Access-Control-Request-Method': 'PUT'}).status_code == 403
    assert client.options(endpoint, headers=preflight | {'Origin': 'https://untrusted.example'}).status_code == 403

    snapshot = '/api/v1/worker/sleep-statistics'
    assert client.get(snapshot).status_code == 401
    saved = client.get(snapshot, headers={'Authorization':'Bearer practice-test-worker'})
    assert saved.status_code == 200 and saved.headers['Cache-Control'] == 'no-store'
    assert saved.json()['days'] == unrelated.json()['days']
    assert saved.json()['totals'] == client.get('/api/v1/statistics').json()
    assert {too_old, first_day, ordinary_day, today, future} <= set(saved.json()['recorded'])


def graduation(**overrides):
    return {'id': str(uuid4()), 'identityKey': 'graduation:known:word:2024-02-29', 'revision': 0,
            'createdAt': '2024-02-29', 'updatedAt': '2024-02-29', 'kind': 'graduation:known',
            'amount': 1, 'day': '2024-02-29', 'details': '{"id":"word","surface":"猫"}', **overrides}


@pytest.mark.parametrize('overrides', [
    {'details': '{'}, {'details': 'null'}, {'details': '{"id":1,"surface":"猫"}'},
    {'details': '{"id":"word","surface":[]}'}, {'details': '{"id":"word","surface":"猫","extra":1}'},
    {'identityKey': 'different'}, {'amount': 2},
    {'day': '2024-02-30', 'identityKey': 'graduation:known:word:2024-02-30'},
])
def test_invalid_graduation_shape_is_rejected(overrides):
    validate_properties('Activity', graduation())
    with pytest.raises(InvalidGraph, match='graduation'):
        validate_properties('Activity', graduation(**overrides))


def test_learning_graduation_amount_counts_transitions():
    record = graduation(kind='graduation:learning', identityKey='graduation:learning:word:2024-02-29')
    validate_properties('Activity', record)
    validate_properties('Activity', record | {'amount': 2})
    with pytest.raises(InvalidGraph, match='graduation'):
        validate_properties('Activity', record | {'amount': 0})


def test_malformed_graduation_rolls_back_entire_agent_write(client):
    reading = graduation(kind='reading', identityKey='activity:' + str(uuid4()), day='unknown')
    add = 'CREATE (a:Entity:Activity) SET a=$props'
    payload = {'statements': [{'query': add, 'params': {'props': props}}
                              for props in (reading, graduation(details='{}'))]}
    assert client.post('/api/v1/graph/transaction', json=payload).status_code == 422
    assert app.state.graph.read(lambda t: t.find(reading['identityKey'])) is None
    assert client.post('/api/v1/graph/transaction', json={'statements': payload['statements'][:1]}).status_code == 200
    history = client.get('/api/v1/statistics/history').json()
    assert all(row['day'] != 'unknown' for row in history['days'])


@pytest.mark.parametrize('timestamp', ['2024-06-10', '2024-06-10T23:20:19', 1718064000, '1718064000'])
def test_checkpoint_timestamp_requires_offset_and_time(timestamp):
    from pydantic import ValidationError
    from api.app import Checkpoint
    with pytest.raises(ValidationError):
        Checkpoint(start=0, end=1, completed=True, occurredAt=timestamp)


def test_offline_checkpoints_keep_each_tokyo_day_across_sync_and_replay(client, monkeypatch):
    suffix = ''.join(chr(0x4e00 + int(c, 16)) for c in uuid4().hex[:12])
    lesson = import_lesson(client, 'Offline statistics', [
        [(word + suffix, 'ひ', 'day')] for word in ('統計朝', '統計昼', '統計夜')])
    jan1, jan2, jan3, sync_day = ('2024-01-01', '2024-01-02', '2024-01-03', '2024-01-04')
    monkeypatch.setattr(statistics, 'tokyo_day', lambda: sync_day)
    before = {day: daily(client, day) for day in (jan1, jan2, jan3, sync_day)}
    # A backdated graduation must move the family's first recorded Known day earlier.
    first = lesson['sentences'][0]['tokens'][0]
    for state in ('known', 'new'):
        assert client.put('/api/v1/words/' + first['wordId'] + '/status', json={'state': state}).status_code == 200
    timestamps = ('2024-01-01T14:59:59Z', '2024-01-01T15:00:00Z', '2024-01-02T11:30:00-08:00')
    actions = [{'requestId': str(uuid4()), 'start': sentence['start'], 'end': sentence['end'],
                'completed': True, 'occurredAt': timestamp}
               for sentence, timestamp in zip(lesson['sentences'], timestamps)]
    endpoint = '/api/v1/texts/' + lesson['id']
    single = actions[2].copy()
    headers = {'Idempotency-Key': single.pop('requestId')}
    for _ in range(2):
        result = client.post(endpoint + '/checkpoints', json={'changes': actions[:2]})
        assert result.status_code == 200, result.text
        result = client.put(endpoint + '/checkpoint', json=single, headers=headers)
        assert result.status_code == 200, result.text
    for day in (jan1, jan2, jan3):
        difference(before[day], daily(client, day), reading=1, known=1, firstKnown=1)
    difference(before[sync_day], daily(client, sync_day), known=1)
