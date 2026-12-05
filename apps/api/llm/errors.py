"""Plain-language messages for failures, mostly from the AI provider.

Researchers see these instead of exception names. The technical text is kept after DETAILS,
so the web app can fold it away under "Details" (see apps/web/src/components/error-text.tsx)
and it is still there when someone reports a problem.
"""

import re

from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AuthenticationError,
    BadRequestError,
    NotFoundError,
    PermissionDeniedError,
    RateLimitError,
)

from api.llm.client import StructuredOutputError

DETAILS = "\n\nDetails: "
SETTINGS = "the project's Settings tab"

RETRY_IN = re.compile(r"retry in (?:(\d+)m)?([\d.]+)s", re.IGNORECASE)
CONTEXT = re.compile(r"context|too long|maximum.{0,20}tokens|token limit", re.IGNORECASE)


def retry_after(exc: Exception) -> float | None:
    """Seconds the provider asks us to wait, if it says (Gemini: "Please retry in 24.4s")."""
    m = RETRY_IN.search(str(exc))  # "retry in 14h39m30s" (a daily limit) does not match
    if m is None:
        return None
    return int(m.group(1) or 0) * 60 + float(m.group(2))


def rate_limited(wait: float | None) -> str:
    if wait is None:
        return (
            "The AI service's usage limit has been reached (it may be a daily limit). "
            "Please try again later."
        )
    return f"The AI service is busy (rate limit). Please try again in {wait:.0f} seconds."


def explain(exc: BaseException) -> str:
    """One or two plain sentences: what went wrong and what to do about it."""
    if isinstance(exc, StructuredOutputError):
        return (
            "The AI's answer could not be read: it did not follow the required format. "
            f"Try again, or choose a stronger model in {SETTINGS}."
        )
    if isinstance(exc, RateLimitError):
        return rate_limited(retry_after(exc))
    if isinstance(exc, AuthenticationError | PermissionDeniedError):
        return f"The AI provider refused the API key. Check the key in {SETTINGS}."
    if isinstance(exc, NotFoundError):
        return f"The AI provider does not offer this model. Choose another model in {SETTINGS}."
    if isinstance(exc, BadRequestError):
        if CONTEXT.search(str(exc)):
            return (
                "This was too long for the AI model. Choose a model with a larger context "
                f"window in {SETTINGS}."
            )
        return "The AI provider rejected the request. Try again, or try another model."
    if isinstance(exc, APITimeoutError):  # before APIConnectionError, its parent
        return "The AI service took too long to answer. Please try again."
    if isinstance(exc, APIConnectionError):
        return (
            "The AI service could not be reached. Check that it is running (for Ollama, "
            f"start it) and that its address in {SETTINGS} is right."
        )
    if isinstance(exc, APIStatusError) and exc.status_code >= 500:
        return "The AI service had a problem on its side. Please try again in a few minutes."
    return "Something went wrong. Please try again; if it keeps happening, report the details."


def describe(exc: BaseException, limit: int = 2000) -> str:
    """The plain message, then the technical details, for storing on the failed item."""
    return f"{explain(exc)}{DETAILS}{type(exc).__name__}: {exc}"[:limit]


def retrying(exc: BaseException, delay: float) -> str:
    """Shown while a background job waits to try again after a temporary failure."""
    first = explain(exc).split(". ")[0].rstrip(".")
    return f"{first}. Trying again in {delay:.0f} s."
