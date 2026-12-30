"""parse_table's rowspan-walking and the OTT-platform skip.

Wikipedia's per-language release tables carry month and day only on the
first row of each group, via rowspan — every following row in that group
omits those cells entirely, so the column count of a <tr> (7 / 6 / 5) is
the only signal for how much of the date to carry forward. Reproduced here
with a small fixture table shaped exactly like the real one (see
release_tables' docstring) rather than a live fetch, so a future edit to
the walking logic can't silently break without a fast, offline signal.

The OTT-platform skip is tested against a genuine ambiguity in the source
data: Wikipedia's per-year film lists don't mark which entries are
theatrical vs. straight-to-streaming, so a production/studio cell naming a
known streaming platform is treated as disqualifying rather than guessed
at (see module docstring in sync_theatrical_wikipedia.py).
"""

from __future__ import annotations

import sys
from pathlib import Path

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import sync_theatrical_wikipedia as w  # noqa: E402

FIXTURE_HTML = """
<table class="wikitable sortable">
<tbody>
<tr><th colspan="2">Opening</th><th>Title</th><th>Director</th><th>Cast</th><th>Studio</th><th>Ref.</th></tr>
<tr>
  <td rowspan="3"><b>J<br/>A<br/>N<br/>U<br/>A<br/>R<br/>Y</b></td>
  <td rowspan="2">2</td>
  <td><i>First Film</i></td>
  <td>Dir A</td>
  <td>Cast A</td>
  <td>Indie Studio</td>
  <td>[1]</td>
</tr>
<tr>
  <td><i>Second Film</i></td>
  <td>Dir B</td>
  <td>Cast B</td>
  <td>Netflix Productions</td>
  <td>[2]</td>
</tr>
<tr>
  <td>9</td>
  <td><i>Third Film</i></td>
  <td>Dir C</td>
  <td>Cast C</td>
  <td>Another Studio</td>
  <td>[3]</td>
</tr>
</tbody>
</table>
"""

OTHER_TABLE_HTML = """
<table class="wikitable"><tr><th>Rank</th><th>Title</th><th>Studio</th></tr>
<tr><td>1</td><td>Highest Grosser</td><td>Some Studio</td></tr></table>
"""


def test_release_tables_finds_only_the_opening_header_table():
    soup = BeautifulSoup(FIXTURE_HTML + OTHER_TABLE_HTML, "html.parser")
    tables = w.release_tables(soup)
    assert len(tables) == 1
    assert tables[0].find("th").get_text(strip=True) == "Opening"


def test_parse_table_carries_month_and_day_across_rowspan_rows():
    soup = BeautifulSoup(FIXTURE_HTML, "html.parser")
    table = w.release_tables(soup)[0]
    table._sync_wikipedia_year = 2026
    rows = w.parse_table(table, "https://en.wikipedia.org/wiki/Fixture")
    titles_by_date = {r["title"]: r["release_date"] for r in rows}

    # Second Film is dropped for naming a known OTT platform as its studio,
    # not because the date-carrying logic failed on it too.
    assert titles_by_date == {
        "First Film": "2026-01-02",
        "Third Film": "2026-01-09",
    }


def test_parse_table_skips_rows_naming_a_streaming_platform():
    soup = BeautifulSoup(FIXTURE_HTML, "html.parser")
    table = w.release_tables(soup)[0]
    table._sync_wikipedia_year = 2026
    rows = w.parse_table(table, "https://en.wikipedia.org/wiki/Fixture")
    assert all(r["title"] != "Second Film" for r in rows)


def test_wikipedia_same_title_same_day_with_distinct_source_rows_stays_distinct():
    html = FIXTURE_HTML.replace('Second Film', 'First Film').replace('Netflix Productions', 'Other Studio')
    soup = BeautifulSoup(html, 'html.parser')
    table = w.release_tables(soup)[0]
    table._sync_wikipedia_year = 2026
    rows = [r for r in w.parse_table(table, 'https://en.wikipedia.org/wiki/Fixture') if r['title'] == 'First Film']
    assert len(rows) == 2
    assert rows[0]['source_fingerprint'] != rows[1]['source_fingerprint']


def _rows(body, year=2027, url="https://en.wikipedia.org/wiki/Fixture"):
    html = (
        '<table class="wikitable"><tr><th colspan="2">Opening</th><th>Title</th><th>Director</th>'
        f"<th>Cast</th><th>Studio</th><th>Ref.</th></tr>{body}</table>"
    )
    table = w.release_tables(BeautifulSoup(html, "html.parser"))[0]
    table._sync_wikipedia_year = year
    return w.parse_table(table, url)


def _film(title, director="Dir", cast="Cast", studio="Studio", ref="[1]"):
    return f"<td><i>{title}</i></td><td>{director}</td><td>{cast}</td><td>{studio}</td><td>{ref}</td>"


def test_abbreviated_month_headings_are_read():
    """The Hindi, Tamil and Kannada pages head their months JAN, FEB, ...;
    only MAY matched, so the rest of the year was dropped in silence."""
    rows = _rows(
        f"<tr><td rowspan='2'><b>J<br/>A<br/>N</b></td><td>8</td>{_film('One')}</tr>"
        f"<tr><td>15</td>{_film('Two')}</tr>"
        f"<tr><td>SEPT</td><td>3</td>{_film('Three')}</tr>"
    )
    assert [(r["title"], r["release_date"]) for r in rows] == [
        ("One", "2027-01-08"), ("Two", "2027-01-15"), ("Three", "2027-09-03"),
    ]


def test_dates_in_header_cells_are_not_replaced_by_the_previous_date():
    """Some pages put the month or day in a <th>. Counting only <td> made such
    a row look like another film on the date above it."""
    rows = _rows(
        f"<tr><td>MAY</td><td>5</td>{_film('May Film')}</tr>"
        f"<tr><th>JUNE</th><td>5</td>{_film('June Film')}</tr>"
        f"<tr><th>12</th>{_film('Later June Film')}</tr>"
    )
    assert [(r["title"], r["release_date"]) for r in rows] == [
        ("May Film", "2027-05-05"), ("June Film", "2027-06-05"), ("Later June Film", "2027-06-12"),
    ]


def test_month_opened_without_a_day_does_not_keep_the_old_month():
    rows = _rows(
        f"<tr><td>MAY</td><td>5</td>{_film('May Film')}</tr>"
        f"<tr><td>JUNE</td>{_film('Undated June Film')}</tr>"
        f"<tr><td>12</td>{_film('June Film')}</tr>"
    )
    assert [(r["title"], r["release_date"]) for r in rows] == [
        ("May Film", "2027-05-05"), ("June Film", "2027-06-12"),
    ]


def test_mostly_undated_table_is_reported(capsys):
    _rows(f"<tr><td>???</td><td>1</td>{_film('A')}</tr><tr><td>2</td>{_film('B')}</tr>")
    err = capsys.readouterr().err
    assert "::warning::" in err and "2 of 2" in err


def test_footnote_markers_are_not_part_of_the_title():
    rows = _rows(f"<tr><td>JAN</td><td>1</td>{_film('Film<sup class=reference>[β]</sup>')}</tr>")
    assert rows[0]["title"] == "Film"


def test_renumbered_citations_and_edited_cast_keep_the_same_identity():
    """Every citation added higher up the page renumbers the ones below it, so
    a key built from the Ref cell re-inserted nearly the whole page."""
    before = _rows(f"<tr><td>JAN</td><td>1</td>{_film('Film', ref='[41]')}</tr>")
    after = _rows(
        "<tr><td>JAN</td><td>1</td>"
        + _film('<a href="/wiki/Film">Film</a>', director="Dir<sup class=reference>[2]</sup>", cast="Cast, More", ref="[42]")
        + "</tr>"
    )
    assert before[0]["source_fingerprint"] == after[0]["source_fingerprint"]
    moved = _rows(f"<tr><td>JAN</td><td>2</td>{_film('Film')}</tr>")
    assert before[0]["source_fingerprint"] != moved[0]["source_fingerprint"]


def test_a_reference_shared_by_two_films_keeps_both_and_their_dates():
    shared = _film('One').replace("<td>[1]</td>", "<td rowspan='3'>[1]</td>")
    without_ref = lambda title: _film(title).replace("<td>[1]</td>", "")
    rows = _rows(
        f"<tr><td rowspan='4'>JAN</td><td rowspan='2'>8</td>{shared}</tr>"
        f"<tr>{without_ref('Two')}</tr>"
        f"<tr><td>15</td>{without_ref('Three')}</tr>"
        f"<tr><td>22</td>{_film('Four')}</tr>")
    assert [(r["title"], r["release_date"]) for r in rows] == [
        ("One", "2027-01-08"), ("Two", "2027-01-08"), ("Three", "2027-01-15"), ("Four", "2027-01-22")]


def test_a_wrong_rowspan_does_not_shift_the_columns():
    rows = _rows(
        f"<tr><td rowspan='5'>JAN</td><td rowspan='1'>8</td>{_film('One')}</tr>"
        f"<tr>{_film('Two')}</tr>"
        f"<tr><td>FEB</td><td>3</td>{_film('Three')}</tr>")
    assert [(r["title"], r["release_date"]) for r in rows] == [
        ("One", "2027-01-08"), ("Two", "2027-01-08"), ("Three", "2027-02-03")]


def test_reading_nothing_at_all_is_a_failure(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "fixture")
    monkeypatch.setattr(sys, "argv", ["sync"])
    monkeypatch.setattr(w, "collect", lambda *_: [])
    assert w.main() == 1
