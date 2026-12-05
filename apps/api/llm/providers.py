"""AI providers a project can use, all through the OpenAI-compatible chat completions API.

Each project may set its own provider, model and API key (stored encrypted); a project without
settings uses LLM_* from the environment, as before.
"""

import base64
import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlparse

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


@dataclass(frozen=True)
class Provider:
    id: str
    label: str
    base_url: str  # empty: the user enters one
    model: str  # suggested default
    embedding_model: str  # suggested default; empty: none offered
    needs_key: bool = True
    # False: the endpoint ignores response_format json_schema, so the schema goes in the prompt.
    json_schema: bool = True
    key_url: str = ""  # where to create a key


PROVIDERS: dict[str, Provider] = {
    p.id: p
    for p in [
        Provider(
            "openai",
            "OpenAI",
            "https://api.openai.com/v1",
            "gpt-5-mini",
            "text-embedding-3-small",
            key_url="https://platform.openai.com/api-keys",
        ),
        Provider(
            "anthropic",
            "Anthropic (Claude)",
            "https://api.anthropic.com/v1/",
            "claude-haiku-5-5",
            "",
            json_schema=False,
            key_url="https://console.anthropic.com/settings/keys",
        ),
        Provider(
            "gemini",
            "Google Gemini",
            "https://generativelanguage.googleapis.com/v1beta/openai/",
            "gemini-3.7-flash",
            "gemini-embedding-001",
            key_url="https://aistudio.google.com/apikey",
        ),
        Provider(
            "huggingface",
            "Hugging Face",
            "https://router.huggingface.co/v1",
            "Qwen/Qwen3-8B",
            "",
            key_url="https://huggingface.co/settings/tokens",
        ),
        Provider(
            "ollama",
            "Ollama (local)",
            "http://host.docker.internal:11434/v1",
            "qwen3:8b",
            "",
            needs_key=False,
        ),
        Provider("custom", "Other OpenAI-compatible", "", "", "", needs_key=False),
    ]
}

# Providers whose base URL is fixed; the others (Ollama, custom) take the user's URL.
FIXED_URL = {"openai", "anthropic", "gemini", "huggingface"}


def provider_for_url(base_url: str) -> str:
    """The provider a base URL belongs to (for the server's LLM_* default), else "custom"."""
    host = urlparse(base_url).hostname or ""
    for p in PROVIDERS.values():
        if p.base_url and urlparse(p.base_url).hostname == host:
            return p.id
    return "ollama" if urlparse(base_url).port == 11434 else "custom"


def fernet(secret: str) -> Fernet:
    """Fernet key derived from the app secret, so no extra key needs to be configured."""
    if not secret:
        raise ValueError("API_JWT_SECRET is not set, so API keys cannot be stored.")
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=b"rq-lens", info=b"project-llm-api-keys"
    ).derive(secret.encode())
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt_key(api_key: str, secret: str) -> str:
    return fernet(secret).encrypt(api_key.encode()).decode()


def decrypt_key(token: str, secret: str) -> str | None:
    """None when the secret has changed since the key was stored."""
    try:
        return fernet(secret).decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def key_hint(api_key: str) -> str:
    return f"…{api_key[-4:]}" if len(api_key) >= 8 else "…"


class UnsafeURLError(ValueError):
    pass


def check_base_url(url: str, *, allow_private: bool) -> str:
    """The URL, normalised. Rejects non-HTTP schemes and, unless allowed, hosts on private,
    loopback or link-local addresses (so a hosted server cannot be pointed at its own network).
    """
    url = url.strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise UnsafeURLError("Enter a full http:// or https:// URL.")
    if allow_private:
        return url
    try:
        infos = socket.getaddrinfo(parsed.hostname, parsed.port or 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise UnsafeURLError(f"Cannot resolve {parsed.hostname}.") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise UnsafeURLError(
                "Local and private network addresses are not allowed on this server."
            )
    return url
