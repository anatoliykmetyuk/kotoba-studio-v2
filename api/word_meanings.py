"""Lazy dictionary-first word meanings, persisted through validated graph writes."""
from dataclasses import dataclass
from api import domain
from api.graph import Missing, packed


@dataclass
class Lookup:
    payload: dict
    previous_job: dict | None


def _job_response(payload, job):
    return {'wordId':payload['wordId'],'state':job['jobState'],'meanings':[],
            'jobId':job['id'],'error':job['error'],'cached':False}


def inspect(t, id):
    word = t.get(id)
    if word['type'] != 'Word':
        raise Missing('Word not found')
    base = word if word['family'] == id else t.get(word['family'])
    meanings = domain.word_meanings(t, id)
    if meanings:
        return {'wordId':base['id'],'state':'ready','meanings':meanings,'cached':True}
    payload = {'wordId':base['id'],'text':base['surface'],'reading':base['reading'],'partOfSpeech':base['partOfSpeech']}
    job = t.find('word-meaning:' + base['id'])
    if job and job['jobState'] != 'ready':
        return _job_response(payload, job)
    return Lookup(payload, job)


def submit(t, id, expected, choices):
    current = inspect(t, id)
    if not isinstance(current, Lookup):
        return current
    payload = current.payload
    if current.previous_job:
        # An agent can remove the meanings of a completed job. Reuse its retry path.
        job = t.update(current.previous_job['id'], payload=packed(payload), jobState='pending', error='', result='{}', lease='')
    else:
        job = domain.create_job(t, 'word-meaning', payload, 'word-meaning:' + payload['wordId'])
        if choices and expected == payload:
            # Rechecked canonical spelling, reading and ownership under the writer lock.
            result = complete(t, payload, {'meanings':choices})
            t.update(job['id'], attempts=1, result=packed(result), jobState='ready')
            return result
    return _job_response(payload, job)


def validate_choices(choices):
    if not isinstance(choices,list) or not choices:raise ValueError('Worker did not return word meanings')
    for choice in choices:
        if not isinstance(choice,dict):raise ValueError('Invalid word meaning')
        body=choice.get('meaning')
        if not isinstance(body,str) or not 1<=len(body.strip())<=2000:raise ValueError('Invalid word meaning')
        if choice.get('sourceType') not in ('JMdict','local-model'):raise ValueError('Invalid word meaning source')
        if not isinstance(choice.get('sense'),str) or not choice['sense']:raise ValueError('Missing word meaning provenance')


def complete(t,payload,result):
    word=t.get(payload['wordId'])
    if word['type']!='Word':raise Missing('Word not found')
    meanings=domain.word_meanings(t,word['id'])
    # A dictionary import or user edit may have supplied meanings while queued.
    if not meanings:
        choices=result.get('meanings')
        validate_choices(choices)
        # These choices came from a lookup of this exact stored spelling. A
        # retained legacy family can differ from Ichiran's current lemma; attach
        # its dictionary analysis without rewiring that family's learning status.
        domain.add_meanings(t,word,choices,direct_lookup=True)
        meanings=domain.word_meanings(t,word['id'])
        if not meanings:raise ValueError('Word meanings were not persisted')
    return {'wordId':word['id'],'state':'ready','meanings':meanings,'cached':False}
