"""Tokyo-day reading volume and upward entries into vocabulary levels."""
import json
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

STATES = ('new', 'learning', 'familiar', 'known')
GRADUATION_KINDS = {f'graduation:{state}': state for state in STATES[1:]}
TOKYO = ZoneInfo('Asia/Tokyo')

MATCH_READING_ACTIVITY = "MATCH (a:Activity {kind:'reading'})"
READING_TOTALS_BY_DAY = "WITH a.day AS day, sum(a.amount) AS reading"


def tokyo_day():
    return datetime.now(TOKYO).date().isoformat()


def calendar_day(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def valid_graduation(props):
    try:
        word = json.loads(props['details'])
    except ValueError:
        return False
    valid_amount = props['amount'] >= 1 if props['kind'] == 'graduation:learning' else props['amount'] == 1
    return (isinstance(word, dict) and word.keys() == {'id', 'surface'}
            and all(isinstance(value, str) and value for value in word.values())
            and valid_amount and calendar_day(props['day'])
            and props['identityKey'] == f"{props['kind']}:{word['id']}:{props['day']}")


def raw_graduations(before, after):
    """Compare committed states by owner, even when Cypher replaces a status node."""
    def by_owner(snapshot):
        statuses = {row['properties'].get('id'): row['properties'].get('state')
                    for row in snapshot['nodes'] if 'LearningStatus' in row['labels']}
        return {edge['from']: (edge['to'], statuses.get(edge['to']))
                for edge in snapshot['edges'] if edge['type'] == 'STATUS'}

    old = by_owner(before)
    result = set()
    for owner, (status_id, state) in by_owner(after).items():
        if owner in old and state in STATES and STATES.index(state) > STATES.index(old[owner][1]):
            result.add((status_id, state))
    return result


def totals(t):
    return t.run('RETURN COUNT { MATCH (w:Word) WHERE w.id=w.family } AS meanings, COUNT { MATCH (s:Sentence) } AS sentences')[0]


def history(t, *, snapshot=False):
    # Each graduation key is <kind>:<family id>:<day>. Removing its date
    # groups all entries for that family and destination, even after a rename.
    rows = t.run(MATCH_READING_ACTIVITY + '\n' + READING_TOTALS_BY_DAY + """
        RETURN day, 'reading' AS kind, reading AS amount, 0 AS first, 0 AS transitions
        UNION ALL
        MATCH (a:Activity) WHERE a.kind IN $kinds
        WITH a.kind AS kind, left(a.identityKey, size(a.identityKey)-size(a.day)-1) AS familyMilestone,
             collect({day:a.day, amount:a.amount}) AS entries, min(a.day) AS firstDay
        UNWIND entries AS entry
        RETURN entry.day AS day, kind, count(*) AS amount,
               sum(CASE WHEN entry.day=firstDay THEN 1 ELSE 0 END) AS first, sum(entry.amount) AS transitions
    """, kinds=list(GRADUATION_KINDS))
    counts = dict.fromkeys(('reading', 'newToLearning', *STATES[1:], 'firstLearning', 'firstFamiliar', 'firstKnown'), 0)
    days = defaultdict(counts.copy)
    recorded = []
    for row in rows:
        if not calendar_day(row['day']):
            continue  # Historical reading activities can have undated, free-form day values.
        day = days[row['day']]
        if row['kind'] == 'reading':
            recorded.append(row['day'])
            day['reading'] = row['amount']
        else:
            state = GRADUATION_KINDS[row['kind']]
            day[state] = row['amount']
            day['first' + state.capitalize()] = row['first']
            if state == 'learning':
                day['newToLearning'] = row['transitions']
    result = [{'day': day, **days[day]} for day in sorted(days)]
    if snapshot:
        # Include every reading date, even zero-count days outside today's window.
        return {'totals': totals(t), 'days': result, 'recorded': sorted(recorded)}
    return {'today': tokyo_day(), 'days': result}


def reading_history(t):
    today = tokyo_day()
    first_day = (date.fromisoformat(today) - timedelta(days=364)).isoformat()
    rows = t.run(f"""
        {MATCH_READING_ACTIVITY}
        WHERE a.day >= $first_day AND a.day <= $today
        {READING_TOTALS_BY_DAY}
        RETURN day, reading ORDER BY day
    """, first_day=first_day, today=today)
    return {'days': [row for row in rows if calendar_day(row['day'])]}


def graduated_words(t, day, state):
    # Keep the recorded spelling accessible if a later corpus cleanup removes the Word.
    rows = t.run('MATCH (a:Activity {kind:$kind,day:$day}) RETURN a.details AS details',
                 kind='graduation:' + state, day=day)
    words = [json.loads(row['details']) for row in rows]
    return {'words': sorted(words, key=lambda word: (word['surface'], word['id']))}
