# providers/ntfy_provider.py
# Sends recognized text to a phone via an ntfy (https://ntfy.sh) push notification

import logging

import requests

from .base import NetworkError, ApiKeyError, RateLimitError

logger = logging.getLogger(__name__)

REQUEST_TIMEOUT = 15


class NtfyProvider:
    """Publishes a plain-text notification to an ntfy topic."""

    def __init__(self, server_url: str = "", topic: str = "", token: str = ""):
        self._server_url = (server_url or "").strip().rstrip("/")
        if self._server_url and "://" not in self._server_url:
            self._server_url = f"https://{self._server_url}"
        self._topic = topic or ""
        self._token = token or ""

    def is_configured(self) -> bool:
        return bool(self._server_url and self._topic)

    def send(self, message: str, click_url: str = "") -> None:
        """
        Publish message to the configured ntfy topic. Raises on failure.
        click_url, if given, is opened when the notification is tapped (any
        scheme the phone can handle, e.g. an app's lookup link).
        """
        if not self.is_configured():
            raise ApiKeyError("ntfy server URL and topic must be configured")

        url = f"{self._server_url}/{self._topic}"
        headers = {}
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        if click_url:
            # Headers cannot hold a link with, say, Japanese in it
            headers["Click"] = requests.utils.requote_uri(click_url)

        try:
            response = requests.post(
                url,
                data=message.encode("utf-8"),
                headers=headers,
                timeout=REQUEST_TIMEOUT,
            )
        except requests.exceptions.ConnectionError as e:
            # Not the exception text: it holds the topic, which works as a password
            raise NetworkError("Cannot reach ntfy server") from e
        except requests.exceptions.Timeout as e:
            raise NetworkError("ntfy request timed out") from e

        if response.request.method != "POST":
            # A redirect turned it into a GET: that answers 200 and sends nothing
            raise NetworkError("ntfy server redirected the message. Check that the server URL starts with https://")
        if response.status_code == 401 or response.status_code == 403:
            raise ApiKeyError("ntfy rejected the request (invalid or missing token)")
        elif response.status_code == 429:
            raise RateLimitError("ntfy rate limit exceeded")
        elif response.status_code != 200:
            raise NetworkError(f"ntfy error ({response.status_code}): {response.text[:200]}")

        logger.info("ntfy notification sent")
