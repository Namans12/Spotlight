"""What a run does when one part of alert delivery fails.

Every case here once ended with either a repeated alert, a title nobody was
told about, or a green run that had sent nothing.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

import releasebot as rb

IST = timezone(timedelta(hours=5, minutes=30))


class Database:
    """Commits and rolls back like Postgres, for the queries the senders make."""

    def __init__(self, sent=(), watchlist=()):
        self.sent = set(sent)  # (tmdb_id, media_type, channel, user_id or None)
        self.watchlist = list(watchlist)  # (user_id, email, name, tmdb_id, media_type)
        self.pending: set[tuple] = set()
        self.locked = False
        self.aborted = False
        self.result: list[tuple] = []

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def commit(self):
        self.sent |= self.pending
        self.pending, self.locked = set(), False

    def rollback(self):
        self.pending, self.locked, self.aborted = set(), False, False

    def close(self):
        self.rollback()

    def execute(self, sql, params=()):
        text = " ".join(sql.split())
        if self.aborted:
            raise RuntimeError("current transaction is aborted")
        if text.startswith("SELECT pg_advisory_xact_lock"):
            self.locked = True
        elif text.startswith("SELECT u.id, u.email"):
            self.result = list(self.watchlist)
        elif text.startswith("SELECT wi.tmdb_id"):
            self.result = [(row[3], row[4]) for row in self.watchlist]
        elif text.startswith(("SELECT 1 FROM users", "SELECT 1 FROM watchlist_items")):
            assert self.locked, "delivery checks must run under the alert lock"
            self.result = [(1,)]
        elif text.startswith("SELECT 1 FROM sent_notifications"):
            assert self.locked, "delivery checks must run under the alert lock"
            rows = self.sent | self.pending
            if "user_id=%s" in text:
                found = (params[0], params[1], "email", params[2]) in rows
            elif "user_id IS NULL" in text:
                found = (*params, None) in rows
            else:
                found = any(row[:3] == tuple(params) for row in rows)
            self.result = [(1,)] if found else []
        elif text.startswith("INSERT INTO sent_notifications"):
            self.pending.add((params[0], params[1], "email", params[2]) if "user_id" in text else (*params, None))
        else:
            raise AssertionError(f"unexpected query: {text[:80]}")

    def fetchone(self):
        return self.result[0] if self.result else None

    def fetchall(self):
        return self.result


def match(tmdb_id, title):
    return {"tmdb_id": tmdb_id, "media_type": "movie", "title": title, "providers": ["Netflix"]}


def test_a_failed_owner_alert_neither_repeats_the_others_nor_blocks_them():
    db, delivered = Database(), []

    def telegram(text):
        if "Second" in text:
            raise RuntimeError("rejected")
        delivered.append(text)

    matches = [match(1, "First"), match(2, "Second"), match(3, "Third")]
    failures: list[str] = []
    assert rb.send_watchlist_alerts(matches, db, telegram_sender=telegram, failures=failures) == 2
    assert len(failures) == 1 and "RuntimeError" in failures[0]
    db.close()

    assert rb.send_watchlist_alerts(matches, db, telegram_sender=telegram, failures=failures) == 0
    assert [t.split(":")[1].split(" is ")[0].strip() for t in delivered] == ["First", "Third"]


def test_owner_email_is_not_suppressed_by_another_accounts_record():
    db, delivered = Database(sent={(1, "movie", "email", 7)}), []
    assert rb.send_watchlist_alerts([match(1, "Film")], db, email_sender=delivered.append) == 1
    assert len(delivered) == 1


def test_accounts_already_emailed_are_recorded_even_if_the_run_dies():
    db, delivered = Database(), []

    class Killed(BaseException):
        pass

    def email(to, _subject, _text):
        delivered.append(to)
        if to == "b@example.com":
            raise Killed

    entries = [
        {"user_id": 7, "email": "a@example.com", "display_name": "Ada", "matches": [match(1, "Film")]},
        {"user_id": 9, "email": "b@example.com", "display_name": "Bo", "matches": [match(1, "Film")]},
    ]
    with pytest.raises(Killed):
        rb.send_user_watchlist_alerts(entries, db, email)
    db.close()
    assert db.sent == {(1, "movie", "email", 7)}


# --------------------------------------------------------------------------
# main(): what the run reports
# --------------------------------------------------------------------------


@pytest.fixture
def run_main(monkeypatch):
    """main() against a fake database and no network. Returns (exit code, telegram texts, emails)."""
    now = datetime.now(IST)

    def run(db, titles=("Film",), env=(), write=lambda *_: 1, digest_extra=()):
        def item(tmdb_id, title):
            url = rb.tmdb_item_url("movie", tmdb_id)
            evidence = rb.ReleaseEvidence("IN", "tmdb_regional_digital", "tmdb_regional_availability",
                                          now.isoformat(), "day", "digital", url)
            return rb.ReleaseItem(tmdb_id, title, "movie", "hi", now.date().isoformat(), 7.0, 5.0, "", url,
                                  None, ("Netflix",), evidence)

        def window(first, last, items):
            return {"start": (now.date() + timedelta(first)).isoformat(),
                    "end": (now.date() + timedelta(last)).isoformat(), "sections": {"hindi": items}}

        digest = {"region": "IN", "generated_at": now.isoformat(), "dashboard_url": "",
                  "out_now": window(-6, 0, [item(i, t) for i, t in enumerate(titles, 1)]),
                  "coming_up": window(1, 7, []), **dict(digest_extra)}
        for name in ("DRY_RUN", "TMDB_CACHE_DIR", "SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD", "EMAIL_FROM",
                     "EMAIL_ENABLED", "TELEGRAM_ENABLED", "USE_SAMPLE_DATA"):
            monkeypatch.delenv(name, raising=False)
        settings = {"DATABASE_URL": "fixture", "TMDB_API_KEY": "fixture", "TELEGRAM_BOT_TOKEN": "fixture",
                    "TELEGRAM_CHAT_ID": "fixture", "NOTIFY_OWNER_EMAILS": "owner@example.com",
                    "SEND_BROADCAST_DIGEST": "false", **dict(env)}
        for name, value in settings.items():
            monkeypatch.setenv(name, value)
        telegrams, emails = [], []
        monkeypatch.setattr("lib_py.db.get_connection", lambda: db)
        monkeypatch.setattr(rb, "build_digest", lambda **_: digest)
        monkeypatch.setattr(rb, "build_watchlist_alert_digest", lambda digest, *_: digest)
        monkeypatch.setattr(rb, "write_release_items_to_db", write)
        monkeypatch.setattr(rb, "send_telegram_message", lambda _token, _chat, text: telegrams.append(text))
        monkeypatch.setattr(rb, "send_email_message", lambda **kwargs: emails.append(kwargs))
        return rb.main(), telegrams, emails

    return run


def watching(*tmdb_ids):
    return Database(watchlist=[(7, "a@example.com", "Ada", i, "movie") for i in tmdb_ids])


def test_a_failed_owner_alert_fails_the_run_and_is_not_called_already_notified(run_main, monkeypatch, capsys):
    db = watching(1)

    def refuse(*_):
        raise RuntimeError("rejected")

    real = rb.send_watchlist_alerts
    monkeypatch.setattr(rb, "send_watchlist_alerts",
                        lambda matches, conn, _telegram, email, failures: real(matches, conn, refuse, email, failures))
    code, _, _ = run_main(db)
    assert code == 1
    out = capsys.readouterr()
    assert "already notified" not in out.out
    assert "movie/1" not in out.err  # The log is public.


@pytest.mark.parametrize("refused, code", [({"a@example.com", "b@example.com"}, 1), ({"a@example.com"}, 0)])
def test_the_run_fails_when_no_account_could_be_emailed(run_main, monkeypatch, capsys, refused, code):
    db = Database(watchlist=[(7, "a@example.com", "Ada", 1, "movie"), (8, "b@example.com", "Bea", 1, "movie")])
    real = rb.send_user_watchlist_alerts

    def deliver(address, *_):
        if address in refused:
            raise RuntimeError("rejected")

    monkeypatch.setattr(rb, "send_user_watchlist_alerts", lambda users, conn, _send, failures: real(users, conn, deliver, failures))
    env = {"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "bot@example.com", "SMTP_PASSWORD": "x"}
    assert run_main(db, env=env)[0] == code
    out = capsys.readouterr()
    assert f"{len(refused)} failed" in out.out
    assert "@example.com" not in out.out + out.err


@pytest.mark.parametrize("step", ["find_watchlist_matches", "find_watchlist_matches_by_user"])
def test_an_alert_step_that_breaks_fails_the_run(run_main, monkeypatch, step):
    def broken(*_):
        raise RuntimeError("query failed")

    monkeypatch.setattr(rb, step, broken)
    env = {"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "bot@example.com", "SMTP_PASSWORD": "x"}
    assert run_main(watching(1), env=env)[0] == 1


def test_the_mail_server_must_prove_who_it_is(monkeypatch):
    seen = {}

    class Server:
        def __init__(self, *_args, **_kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *_exc): return False
        def starttls(self, context=None): seen["context"] = context
        def login(self, *_args): pass
        def send_message(self, _message): pass

    monkeypatch.setattr(rb.smtplib, "SMTP", Server)
    rb.send_email_message("host", 587, "user", "password", "a@example.com", "b@example.com", "Subject", "text", "<p>text</p>")
    assert seen["context"].check_hostname and seen["context"].verify_mode == rb.ssl.CERT_REQUIRED


def test_telegram_alert_escapes_the_title(run_main):
    code, telegrams, _ = run_main(watching(1), titles=("I <3 You & Me",))
    assert code == 0
    assert "I &lt;3 You &amp; Me" in telegrams[0]


def test_a_failed_digest_write_does_not_cost_the_alerts(run_main):
    db = watching(1)

    def write(_digest, conn):
        conn.aborted = True
        raise RuntimeError("write failed")

    code, telegrams, _ = run_main(db, write=write)
    assert code == 1
    assert len(telegrams) == 1


def test_missing_mail_settings_fail_the_run_when_someone_is_waiting(run_main, capsys):
    env = {"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "", "SMTP_PASSWORD": ""}
    code, _, emails = run_main(watching(1), env=env)
    assert code == 1 and emails == []
    err = capsys.readouterr().err
    assert "SMTP_USERNAME" in err and "SMTP_PASSWORD" in err and "a@example.com" not in err


def test_missing_mail_settings_are_ignored_when_nobody_is_waiting(run_main):
    code, _, _ = run_main(watching(), env={"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "", "SMTP_PASSWORD": ""})
    assert code == 0


def test_blank_sender_falls_back_to_the_mail_account(run_main):
    """GitHub passes an absent secret as an empty string, not as unset."""
    env = {"SMTP_HOST": "smtp.example.com", "SMTP_USERNAME": "bot@example.com", "SMTP_PASSWORD": "x", "EMAIL_FROM": ""}
    code, _, emails = run_main(watching(1), env=env)
    assert code == 0
    assert emails[0]["email_from"] == "bot@example.com"


# --------------------------------------------------------------------------
# A TMDB outage must not replace the published digest with an empty one
# --------------------------------------------------------------------------


def outage_client(fail):
    client = rb.TmdbClient("fixture", "IN")
    client.discover = lambda *_a, **_k: [{"id": i, "title": f"F{i}", "original_language": "hi"} for i in range(1, 11)]

    def get(path, **_params):
        tmdb_id = int(path.rsplit("/", 1)[1])
        if fail(tmdb_id):
            raise rb.requests.ConnectionError("down")
        return {"id": tmdb_id, "release_dates": {"results": [{"iso_3166_1": "IN", "release_dates": [
            {"type": 4, "release_date": date(2026, 12, 24).isoformat()}]}]}}

    client.get = get
    return client


def digest_during(monkeypatch, fail):
    monkeypatch.setenv("TMDB_API_KEY", "fixture")
    monkeypatch.setenv("NEWS_ENABLED", "false")
    client = outage_client(fail)
    monkeypatch.setattr(rb, "TmdbClient", lambda *_: client)
    return rb.build_digest(datetime(2026, 12, 24, 14, tzinfo=IST))


@pytest.mark.parametrize("fail, incomplete", [
    (lambda _id: True, True),
    (lambda i: i <= 5, True),
    (lambda i: i == 1, False),
    (lambda _id: False, False),
])
def test_digest_records_whether_tmdb_answered(monkeypatch, fail, incomplete):
    assert digest_during(monkeypatch, fail)["incomplete"] is incomplete


def test_an_empty_digest_with_any_failure_is_incomplete(monkeypatch):
    client = outage_client(lambda i: i == 1)
    client.discover = lambda *_a, **_k: [{"id": 1, "title": "F", "original_language": "hi"}]
    monkeypatch.setenv("TMDB_API_KEY", "fixture")
    monkeypatch.setenv("NEWS_ENABLED", "false")
    monkeypatch.setattr(rb, "TmdbClient", lambda *_: client)
    assert rb.build_digest(datetime(2026, 12, 24, 14, tzinfo=IST))["incomplete"] is True


def test_an_incomplete_digest_is_not_published_and_fails_the_run(run_main):
    writes = []
    code, telegrams, _ = run_main(watching(1), write=lambda *_: writes.append(1), digest_extra={"incomplete": True})
    assert code == 1 and writes == []
    assert len(telegrams) == 1, "titles that were confirmed are still announced"
