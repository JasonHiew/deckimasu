# providers/model_download.py
# Downloads one file of an OCR or translation model. A connection that drops
# continues where it stopped: these files are up to 1.4 GB, and a Deck going to
# sleep or weak Wi-Fi used to mean starting over.

import hashlib
import os
import time

RETRIES = 10  # in a row without a new byte; Wi-Fi takes a while after sleep
RETRY_DELAY = 5  # seconds


class DownloadError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status  # HTTP status, when the server answered


def download_file(url, dest, on_bytes, is_cancelled, timeout=30, on_total=None):
    """
    on_bytes(n) is called as bytes arrive, with a negative n when the server
    cannot continue and the file starts over, and on_total(n) with the size of
    the whole file once it is known. Raises DownloadError.
    """
    import requests

    name = os.path.basename(dest)
    have = best = failures = 0
    total = None
    with open(dest, "wb") as f:
        while True:
            if is_cancelled():
                raise DownloadError("Download cancelled")
            # Not compressed, or the positions would not be those of the file
            headers = {"Accept-Encoding": "identity"}
            if have:
                headers["Range"] = f"bytes={have}-"
            try:
                with requests.get(url, headers=headers, stream=True, timeout=timeout) as resp:
                    if resp.status_code == 404:
                        raise DownloadError(f"Required file not found: {name}", 404)
                    if resp.status_code == 429:
                        raise DownloadError("Too many requests. Try again later.", 429)
                    if resp.status_code >= 500 and have:
                        raise requests.ConnectionError(f"HTTP {resp.status_code}")
                    if resp.status_code not in (200, 206):
                        raise DownloadError(f"HTTP {resp.status_code} downloading {name}", resp.status_code)
                    size = int(resp.headers.get("content-length") or 0)
                    if have and (resp.status_code != 206 or have + size != total):
                        # The whole file again, or another version of it
                        on_bytes(-have)
                        have = 0
                        f.seek(0)
                        f.truncate()
                        if resp.status_code == 206:
                            continue
                    if not have:
                        total = size
                        if on_total:
                            on_total(total)
                    for chunk in resp.iter_content(chunk_size=1024 * 256):
                        if is_cancelled():
                            raise DownloadError("Download cancelled")
                        f.write(chunk)
                        have += len(chunk)
                        on_bytes(len(chunk))
                return
            except (requests.ConnectionError, requests.Timeout, requests.exceptions.ChunkedEncodingError) as e:
                failures = 0 if have > best else failures + 1
                best = max(best, have)
                if not have or failures >= RETRIES:
                    if isinstance(e, requests.Timeout):
                        raise DownloadError("Download timed out. Check internet connection.") from e
                    raise DownloadError("Cannot reach the download server. Check internet connection.") from e
                time.sleep(RETRY_DELAY)


def check_file(path, digest, algorithm="sha256"):
    """Raises DownloadError when the file is not the one with this digest."""
    found = hashlib.new(algorithm)
    with open(path, "rb") as f:
        while chunk := f.read(1024 * 1024):
            found.update(chunk)
    if found.hexdigest() != digest:
        raise DownloadError(f"The downloaded file is damaged. {os.path.basename(path)} has {algorithm.upper()} {found.hexdigest()}")
