"""Per-user limits: month boundaries and AI call limit checks."""

import datetime as dt

from api.limits import AIUsage, month_start, next_month, over_limit_message


def usage(calls: int, call_limit: int = 100) -> AIUsage:
    return AIUsage(calls, call_limit, dt.date(2026, 11, 1))


def test_month_boundaries() -> None:
    now = dt.datetime(2026, 10, 6, 15, 30, tzinfo=dt.UTC)
    assert month_start(now) == dt.datetime(2026, 10, 1, tzinfo=dt.UTC)
    assert next_month(now) == dt.date(2026, 11, 1)
    assert next_month(dt.datetime(2026, 12, 31, 23, 59, tzinfo=dt.UTC)) == dt.date(2027, 1, 1)


def test_under_limits() -> None:
    assert usage(99).exceeded is None
    assert over_limit_message(usage(99)) is None


def test_call_limit() -> None:
    assert usage(100).exceeded == "100 of 100 AI calls this month"
    message = over_limit_message(usage(120))
    assert message and "resets on 01 November 2026" in message


def test_zero_means_no_limit() -> None:
    assert usage(10_000, call_limit=0).exceeded is None
