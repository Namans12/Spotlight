"""Listings that must never reach the calendar. Twin of lib/calendarGuard.ts."""
import json
import re
import unicodedata
from functools import lru_cache
from pathlib import Path

_DATA = Path(__file__).resolve().parents[1] / 'shared' / 'calendar-guard.json'
_PHONE = re.compile(r'\+?\d(?:[\s().\-–—]*\d){9,}')


@lru_cache(maxsize=1)
def _rules() -> dict:
    rules = json.loads(_DATA.read_text(encoding='utf-8'))
    return {**rules, 'abusiveWords': {unicodedata.normalize('NFKC', w) for w in rules['abusiveWords']}}


def _words(text: str) -> list[str]:
    """Letters, marks and digits. A \\b pattern splits Devanagari at its vowel signs."""
    folded = unicodedata.normalize('NFKC', text).lower()
    return ''.join(c if unicodedata.category(c)[0] in 'LMN' else ' ' for c in folded).split()


def is_withheld(title: str | None, media_type: str | None, tmdb_id: int | None, established: bool = False) -> bool:
    """`established` means the film has an IMDb id and a production company."""
    rules = _rules()
    if tmdb_id is not None and tmdb_id in rules['blocked'].get(media_type or '', []):
        return True
    text = title or ''
    if any(mark in text for mark in rules['spamMarks']) or _PHONE.search(text):
        return True
    words = _words(text)
    spaced = f" {' '.join(words)} "
    if any(f' {phrase} ' in spaced for phrase in rules['spamPhrases']):
        return True
    return not established and any(word in rules['abusiveWords'] for word in words)
