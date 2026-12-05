"""Plain-language failure messages: what researchers see instead of exception names."""

import httpx
from openai import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AuthenticationError,
    BadRequestError,
    NotFoundError,
    RateLimitError,
)

from api.llm.client import StructuredOutputError
from api.llm.errors import DETAILS, describe, explain, retrying

REQUEST = httpx.Request("POST", "https://llm.test/v1/chat/completions")


def status(cls: type[APIStatusError], code: int, message: str = "error") -> APIStatusError:
    return cls(message, response=httpx.Response(code, request=REQUEST), body=None)


def test_unreadable_answer_points_to_a_stronger_model() -> None:
    text = explain(StructuredOutputError("ParsedRQ: no valid output after 3 attempts"))
    assert text.startswith("The AI's answer could not be read")
    assert "Settings" in text and "ParsedRQ" not in text


def test_provider_errors() -> None:
    assert "refused the API key" in explain(status(AuthenticationError, 401))
    assert "does not offer this model" in explain(status(NotFoundError, 404))
    assert "Please try again in 24 seconds" in explain(
        status(RateLimitError, 429, "Please retry in 24.4s.")
    )
    assert "usage limit" in explain(status(RateLimitError, 429, "quota exceeded"))
    assert "on its side" in explain(status(APIStatusError, 503))
    assert "too long for the AI model" in explain(
        status(BadRequestError, 400, "This model's maximum context length is 8192 tokens")
    )
    assert "rejected the request" in explain(status(BadRequestError, 400, "bad tool schema"))


def test_connection_and_timeout() -> None:
    assert "took too long" in explain(APITimeoutError(request=REQUEST))
    assert "could not be reached" in explain(APIConnectionError(request=REQUEST))


def test_describe_keeps_the_details_after_the_message() -> None:
    text = describe(ValueError("duckdb said no"))
    message, details = text.split(DETAILS)
    assert message.startswith("Something went wrong")
    assert details == "ValueError: duckdb said no"
    assert len(describe(ValueError("x" * 5000))) == 2000


def test_retrying_names_the_problem_and_the_wait() -> None:
    assert retrying(APIConnectionError(request=REQUEST), 60) == (
        "The AI service could not be reached. Trying again in 60 s."
    )
    assert retrying(status(APIStatusError, 503), 30) == (
        "The AI service had a problem on its side. Trying again in 30 s."
    )
