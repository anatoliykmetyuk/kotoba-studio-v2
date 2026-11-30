"""Transport and data adaptation for the pinned, local Ichiran dictionary service.

The adapter never invents segment boundaries or conjugation rules. Source spans,
ranked analyses, and conjugation roots all come from Ichiran.
"""
import asyncio
import copy
import hashlib
import os
import threading
import unicodedata
from functools import lru_cache

import httpx
import jaconv

_local = threading.local()


def _url():
    return os.getenv('KOTOBA_ICHIRAN_URL', 'http://127.0.0.1:'+os.getenv('KOTOBA_ICHIRAN_PORT','8091')).rstrip('/')


def _request(path, text):
    url = _url()
    if not hasattr(_local, 'client'):
        _local.client = httpx.Client(timeout=httpx.Timeout(120, connect=5), trust_env=False)
    try:
        response = _local.client.post(url + path, json={'text': text})
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise RuntimeError(f'Local Ichiran service unavailable or invalid at {url}: {error}') from error


@lru_cache(maxsize=1024)
def analyze(text):
    result = _request('/analyze', text)
    rows = result.get('tokens') if isinstance(result, dict) else None
    if not isinstance(rows, list):
        raise RuntimeError('Invalid Ichiran token response')
    return rows


@lru_cache(maxsize=16000)
def lookup(text):
    return _entries(_request('/dictionary', text))


def _entries(result):
    entries = result.get('entries') if isinstance(result, dict) else None
    if not isinstance(entries, list):
        raise RuntimeError('Invalid Ichiran dictionary response')
    return entries


def kana(value):
    if isinstance(value, list):
        value = value[0] if value else ''
    return jaconv.kata2hira(''.join(c for c in (value or '') if not c.isspace() and unicodedata.category(c) != 'Cf'))


def reading_parts(value):
    """Ichiran's public gloss format uses `spelling 【reading】`."""
    spelling, separator, reading = (value or '').partition(' 【')
    return spelling, kana(reading.rstrip('】') if separator else spelling)


def alternatives(word):
    return word.get('alternative') or [word]


def roots(word):
    """Yield upstream conjugation roots, including chains such as passive/past."""
    for conjugation in word.get('conj') or word.get('via') or []:
        if conjugation.get('via'):
            yield from roots(conjugation)
        elif conjugation.get('reading'):
            yield conjugation


def lexical_head(word):
    """Follow Ichiran's primary component, never guess from Japanese endings."""
    word = alternatives(word)[0]
    if word.get('components'):
        primary = next((part for part in word['components'] if part.get('primary')), None)
        if primary is None:
            raise RuntimeError('Ichiran compound is missing its primary lexical component')
        return lexical_head(primary)
    return word


def canonical_root(variants):
    """Prefer an explicit adjectival adverbial analysis over its lexical alias.

    Ichiran also lists some inflected adjectives as independent adverbs. Their
    canonical learning family still follows the supplied adjective conjugation,
    including its exact kanji spelling. Other homographs retain upstream rank.
    """
    primary = lexical_head(variants[0])
    for variant in variants:
        head = lexical_head(variant)
        if head.get('text') != primary.get('text') or kana(head.get('kana')) != kana(primary.get('kana')):
            continue
        for root in roots(head):
            if any(prop.get('pos') == 'adj-i' and prop.get('type') == 'Adverbial'
                   for prop in root.get('prop', [])):
                return root
    return next(roots(primary), None) if not primary.get('gloss') else None


def word_details(word, surface):
    variants = alternatives(word)
    primary = variants[0]
    reading = kana(primary.get('kana'))
    # A direct dictionary headword (including expressions such as にとって)
    # retains its exact spelling. Only upstream conjugations change the base.
    head = lexical_head(primary)
    original = canonical_root(variants)
    if original:
        base, base_reading = reading_parts(original['reading'])
    elif head is not primary:
        base, base_reading = head['text'], kana(head.get('kana'))
    else:
        base, base_reading = surface, reading
    choices = []
    for variant in variants:
        head = lexical_head(variant)
        sources = [head] if head.get('gloss') else list(roots(head))
        if head.get('gloss') and original and original in list(roots(head)):
            sources.append(original)
        for source in sources:
            source_base, source_reading = reading_parts(source.get('reading'))
            # Direct headwords retain the exact source spelling, including
            # upstream-normalized kana. Conjugation roots keep their own lemma.
            if source is head:
                source_base = surface if head is variant else head.get('text', source_base)
            source_base = source_base or head.get('text', surface)
            source_reading = source_reading or kana(source.get('kana'))
            for ordinal, sense in enumerate(source.get('gloss') or []):
                gloss = sense.get('gloss', '').strip()
                if not gloss:
                    continue
                pos = sense.get('pos', '').strip('[]')
                key = hashlib.sha256((source_base + '\0' + pos + '\0' + gloss).encode()).hexdigest()
                sense_key = f"jmdict:{source['seq']}:{sense.get('ordinal', ordinal)}" if isinstance(source.get('seq'), int) else 'ichiran:jmdict:' + key
                choices.append({'sense': sense_key, 'meaning': gloss,
                                'base': source_base, 'baseReading': source_reading,
                                'partOfSpeech': pos, 'sourceType': 'JMdict'})
    unique = {}
    for choice in choices:
        # A shared JMdict sequence may cover distinct spellings. Keep the
        # upstream root beside its sense until ownership is resolved by Word.
        unique.setdefault((choice['sense'], choice['base']), choice)
    base_choices = [choice for choice in choices if choice['base'] == base]
    return {'base': base, 'reading': reading, 'baseReading': base_reading,
            'partOfSpeech': base_choices[0]['partOfSpeech'] if base_choices else 'unknown',
            'choices': list(unique.values())}


def dictionary_meanings(surface, reading=''):
    return _ranked_meanings(lookup(surface), surface, reading)


# Ichiran serializes requests. A busy dictionary leaves the reader's durable
# worker path available after one bounded attempt, including connection time.
READER_LOOKUP_SECONDS = 1.0


async def reader_meanings(surface, reading):
    try:
        async with asyncio.timeout(READER_LOOKUP_SECONDS):
            async with httpx.AsyncClient(timeout=READER_LOOKUP_SECONDS, trust_env=False) as client:
                response = await client.post(_url() + '/dictionary', json={'text': surface})
                response.raise_for_status()
                entries = _entries(response.json())
                return _ranked_meanings(entries, surface, reading)['meanings']
    except (TimeoutError, httpx.HTTPError, RuntimeError, ValueError, TypeError, KeyError, IndexError, AttributeError):
        # The worker owns retries, errors, and the decision to use model fallback.
        return []


def _ranked_meanings(entries, surface, reading):
    # Reading is a ranking hint, never evidence that a dictionary entry is absent.
    ranked = sorted(entries, key=lambda entry: kana(entry.get('kana')) != kana(reading)) if reading else entries
    choices = [choice for entry in ranked
               for choice in word_details(entry, surface)['choices']]
    unique = {}
    for choice in choices:
        unique.setdefault(choice['sense'], choice)
    return {'found': bool(entries), 'meanings': copy.deepcopy(list(unique.values()))}
