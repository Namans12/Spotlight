import json
from pathlib import Path

import pytest

from lib_py.calendar_guard import is_withheld

CASES = json.loads((Path(__file__).resolve().parents[1] / 'shared' / 'calendar-guard.cases.json').read_text(encoding='utf-8'))['cases']


@pytest.mark.parametrize('case', CASES, ids=lambda case: case['name'])
def test_is_withheld(case):
    assert is_withheld(case['title'], case['mediaType'], case['tmdbId'], case['established']) is case['withheld']
