# providers/dictionary/manager.py
# Front door for the dictionary feature: lookups, installing dictionaries from
# the recommended list / a URL / a local zip, Yomitan-style updates
# (index.json isUpdatable + indexUrl + downloadUrl + revision), and the
# management operations behind the Dictionary settings tab.
#
# Downloads and imports run one at a time on a background worker thread; the
# frontend polls get_status() for progress.

import logging
import os
import queue
import threading
import time
import uuid

from .importer import DictionaryImportError, ImportCancelled, import_dictionary, read_index
from .lookup import LookupEngine
from .store import DictionaryStore

logger = logging.getLogger(__name__)

_JMDICT_RELEASES = "https://github.com/yomidevs/jmdict-yomitan/releases/latest/download"

# How often an idle worker looks whether automatic updates are due
_AUTO_UPDATE_RETRY_SECONDS = 30 * 60

# Dictionaries shipped inside the plugin (no stable public download exists)
_BUNDLED_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bundled")

# Same defaults Aidoku offers: JMdict + JMnedict for terms, Jiten for frequency.
RECOMMENDED_DICTIONARIES = [
    {
        "key": "jmdict",
        "name": "JMdict (English)",
        "description": "Japanese-English dictionary",
        "indexUrl": f"{_JMDICT_RELEASES}/JMdict_english_without_proper_names.json",
        "downloadUrl": f"{_JMDICT_RELEASES}/JMdict_english_without_proper_names.zip",
        "approxDownloadMb": 15,
        "approxInstalledMb": 80,
    },
    {
        "key": "jmnedict",
        "name": "JMnedict",
        "description": "Japanese names: people, places, organisations",
        "indexUrl": f"{_JMDICT_RELEASES}/JMnedict.json",
        "downloadUrl": f"{_JMDICT_RELEASES}/JMnedict.zip",
        "approxDownloadMb": 11,
        "approxInstalledMb": 65,
    },
    {
        "key": "jiten",
        "name": "Jiten frequency",
        "description": "Word frequency ranks from jiten.moe",
        "indexUrl": "https://api.jiten.moe/api/frequency-list/index",
        "downloadUrl": "https://api.jiten.moe/api/frequency-list/download",
        "approxDownloadMb": 8,
        "approxInstalledMb": 70,
    },
    {
        "key": "pitch",
        "name": "Kanjium pitch accents",
        "description": "Pitch accent for about 124,000 words, drawn as a graph under the reading",
        # Bundled: installed from the plugin folder, recognised by its title.
        # Built from Kanjium (CC BY-SA 4.0) by tools/build-kanjium-pitch.py
        "bundledFile": os.path.join(_BUNDLED_DIR, "kanjium-pitch-accents.zip"),
        "bundledTitle": "Kanjium Pitch Accents",
        "indexUrl": "",
        "downloadUrl": "",
        "approxDownloadMb": 0,
        "approxInstalledMb": 13,
    },
]

ATTRIBUTION = (
    "JMdict and JMnedict are the property of the Electronic Dictionary Research and "
    "Development Group (EDRDG), used under CC BY-SA 4.0 (edrdg.org). Jiten frequency "
    "data from jiten.moe, CC BY-SA 4.0. Pitch accents from Kanjium (github.com/mifunetoshiro/kanjium), "
    "provided by Uros O. through his free database, CC BY-SA 4.0. Dictionary lookup ported "
    "from Yomitan (GPL-3.0)."
)

_HTTP_TIMEOUT = 30
_USER_AGENT = "deckimasu-dictionary/1.0"


_DOWNLOAD_ATTEMPTS = 3
_RETRY_DELAY = 3  # seconds, multiplied by the attempt number


class _TransientDownloadError(RuntimeError):
    """A connection that failed, stalled or dropped; worth trying again."""


def _host(url):
    from urllib.parse import urlparse
    return urlparse(url).hostname or url


def _download_message(downloaded, total, speed):
    """'Downloading 2.3 / 8.0 MB · 1.1 MB/s · 5s left', leaving out what is unknown."""
    parts = [f"Downloading {downloaded / 1e6:.1f}" + (f" / {total / 1e6:.1f} MB" if total else " MB")]
    if speed > 0:
        parts.append(f"{speed / 1e6:.1f} MB/s" if speed >= 1e5 else f"{speed / 1e3:.0f} KB/s")
        if total > downloaded:
            left = int((total - downloaded) / speed)
            parts.append(f"{left // 60}m {left % 60}s left" if left >= 60 else f"{left}s left")
    return " · ".join(parts)


class DictionaryManager:
    def __init__(self, root_dir):
        self.root_dir = root_dir
        self.store = DictionaryStore(root_dir)
        self.engine = LookupEngine(self.store)

        self._jobs = queue.Queue()
        self._lock = threading.Lock()
        self._annotate_cache = {}
        self._annotate_key = None
        self._cancel = threading.Event()
        self._status = self._idle_status()
        self._last_error = None
        self._last_message = None
        self._auto_update_days = 0
        self._worker = threading.Thread(target=self._run_worker, name="dictionary-worker", daemon=True)
        self._worker.start()

    # Lookup

    def lookup(self, text, offset=0):
        return self.engine.lookup(text, offset)

    def annotate(self, text):
        """Furigana segments for text. Cached, since the overlay asks for the same
        captions again; the cache resets when the enabled dictionaries change."""
        # By id, not title: an update gets a new id but can keep its title
        key = tuple(h.id for h in self.store.enabled_handles())
        with self._lock:
            if key != self._annotate_key:
                self._annotate_cache.clear()
                self._annotate_key = key
            hit = self._annotate_cache.get(text)
        if hit is not None:
            return hit
        segments = self.engine.annotate(text)
        with self._lock:
            self._annotate_cache[text] = segments
            while len(self._annotate_cache) > 300:
                self._annotate_cache.pop(next(iter(self._annotate_cache)))
        return segments

    def has_term_dictionaries(self):
        return any(h.info.get("counts", {}).get("terms") for h in self.store.enabled_handles())

    # Listing / management

    def list_dictionaries(self):
        result = []
        for e in self.store.list():
            latest = e.get("latestRevision")
            result.append({
                "id": e["id"],
                "title": e["title"],
                "revision": e["revision"],
                "enabled": e.get("enabled", True),
                "kinds": e.get("kinds", []),
                "counts": e.get("counts", {}),
                "sizeBytes": e.get("sizeBytes", 0),
                "importedAt": e.get("importedAt", 0),
                "author": e.get("index", {}).get("author", ""),
                "attribution": e.get("index", {}).get("attribution", ""),
                "description": e.get("index", {}).get("description", ""),
                "url": e.get("index", {}).get("url", ""),
                "isUpdatable": bool(e.get("index", {}).get("isUpdatable") and e.get("index", {}).get("downloadUrl")),
                "latestRevision": latest,
                "updateAvailable": bool(latest and latest != e["revision"]),
            })
        return result

    def recommended(self):
        entries = self.store.list()
        installed_urls = {e.get("index", {}).get("indexUrl") for e in entries}
        installed_titles = {e.get("title") for e in entries}
        result = []
        for r in RECOMMENDED_DICTIONARIES:
            installed = (r["bundledTitle"] in installed_titles) if r.get("bundledFile")                 else r["indexUrl"] in installed_urls
            result.append({k: v for k, v in r.items() if k not in ("bundledFile", "bundledTitle")}
                          | {"installed": installed})
        return result

    def set_enabled(self, dict_id, enabled):
        return self.store.set_enabled(dict_id, enabled)

    def move(self, dict_id, delta):
        return self.store.move(dict_id, delta)

    def delete(self, dict_id):
        if self._status.get("dictId") == dict_id:
            return False
        return self.store.remove(dict_id)

    # Jobs

    def install_recommended(self, keys=None):
        queued = 0
        sources = {r["key"]: r for r in RECOMMENDED_DICTIONARIES}
        for r in self.recommended():
            if r["installed"] or (keys and r["key"] not in keys):
                continue
            bundled = sources[r["key"]].get("bundledFile")
            if bundled:
                if not os.path.isfile(bundled):
                    logger.error(f"Bundled dictionary is missing: {bundled}")
                    continue
                self._enqueue({"kind": "file", "title": r["name"], "path": bundled})
            else:
                self._enqueue({"kind": "download", "title": r["name"], "url": r["downloadUrl"],
                               "indexUrl": r["indexUrl"]})
            queued += 1
        return queued

    def install_from_url(self, url):
        url = (url or "").strip()
        if not url.lower().startswith(("http://", "https://")):
            raise ValueError("URL must start with http:// or https://")
        self._enqueue({"kind": "download", "title": url.rsplit("/", 1)[-1] or url, "url": url,
                       "resolveIndex": url.lower().split("?")[0].endswith(".json")})
        return True

    def install_from_file(self, path):
        if not path or not os.path.isfile(path):
            raise ValueError("File not found")
        self._enqueue({"kind": "file", "title": os.path.basename(path), "path": path})
        return True

    def check_updates(self):
        self._enqueue({"kind": "check", "title": "Checking for updates"})
        return True

    def update(self, dict_id=None):
        """Queues updates for one dictionary, or every dictionary with a newer revision."""
        queued = 0
        for e in self.store.list():
            if dict_id is not None and e["id"] != dict_id:
                continue
            index = e.get("index", {})
            if not (index.get("isUpdatable") and index.get("downloadUrl")):
                continue
            if dict_id is None:
                latest = e.get("latestRevision")
                if not latest or latest == e["revision"]:
                    continue
            self._enqueue({"kind": "download", "title": e["title"], "url": index["downloadUrl"],
                           "replaceId": e["id"]})
            queued += 1
        return queued

    def last_update_check(self):
        return max((e.get("checkedAt", 0) for e in self.store.list()), default=0)

    def auto_update(self, interval_days):
        """Checks for and installs updates if the interval has elapsed. Returns True if it ran.

        The worker asks again while it is idle: at boot Wi-Fi is usually not up yet,
        and a handheld that only sleeps may not start the plugin again for weeks.
        """
        self._auto_update_days = interval_days or 0
        if not interval_days or interval_days <= 0:
            return False
        last_check = self.last_update_check()
        if last_check and time.time() - last_check < interval_days * 86400:
            return False
        if not any(e.get("index", {}).get("isUpdatable") for e in self.store.list()):
            return False
        self._enqueue({"kind": "check", "title": "Checking for updates", "thenUpdate": True})
        return True

    def cancel(self):
        self._cancel.set()
        drained = 0
        while True:
            try:
                self._jobs.get_nowait()
                drained += 1
            except queue.Empty:
                break
        return drained

    def get_status(self):
        with self._lock:
            status = dict(self._status)
            status["queued"] = self._jobs.qsize()
            status["lastError"] = self._last_error
            status["lastMessage"] = self._last_message
        status["lastUpdateCheck"] = self.last_update_check()
        return status

    def clear_last_error(self):
        with self._lock:
            self._last_error = None
            self._last_message = None

    def shutdown(self):
        self.cancel()
        self._jobs.put(None)
        self.store.close()

    # Worker

    @staticmethod
    def _idle_status():
        return {"busy": False, "title": "", "phase": "", "progress": 0.0, "message": "", "dictId": None}

    def _enqueue(self, job):
        self._jobs.put(job)

    def _set_status(self, **fields):
        with self._lock:
            self._status.update(fields)

    def _run_worker(self):
        while True:
            try:
                job = self._jobs.get(timeout=_AUTO_UPDATE_RETRY_SECONDS)
            except queue.Empty:
                try:
                    self.auto_update(self._auto_update_days)
                except Exception as e:
                    logger.warning(f"Automatic dictionary update failed: {e}")
                continue
            if job is None:
                return
            self._cancel.clear()
            self._set_status(busy=True, title=job.get("title", ""), phase="starting", progress=0.0,
                             message="", dictId=job.get("replaceId"))
            try:
                if job["kind"] == "check":
                    self._do_check(then_update=job.get("thenUpdate", False))
                elif job["kind"] == "download":
                    self._do_download(job)
                elif job["kind"] == "file":
                    self._do_import(job["path"], job.get("replaceId"))
            except ImportCancelled:
                logger.info("Dictionary job cancelled")
                with self._lock:
                    self._last_message = "Cancelled"
            except Exception as e:
                logger.error(f"Dictionary job '{job.get('title')}' failed: {e}")
                with self._lock:
                    self._last_error = f"{job.get('title', 'Dictionary')}: {e}"
            finally:
                with self._lock:
                    self._status = self._idle_status()

    def _http_get(self, url, stream=False):
        import requests
        headers = {"User-Agent": _USER_AGENT}
        if stream:
            # Dictionary zips are already compressed. Asking for gzip makes some
            # servers (api.jiten.moe) compress on the fly and drop Content-Length,
            # which leaves the download with no known size or progress.
            headers["Accept-Encoding"] = "identity"
        try:
            resp = requests.get(url, stream=stream, timeout=_HTTP_TIMEOUT, headers=headers)
        except requests.Timeout:
            # Checked first: ConnectTimeout is also a ConnectionError
            raise _TransientDownloadError(f"{_host(url)} timed out.")
        except requests.ConnectionError:
            raise _TransientDownloadError(f"Cannot reach {_host(url)}. Check your internet connection.")
        if resp.status_code != 200:
            resp.close()
            raise RuntimeError(f"HTTP {resp.status_code} from {url}")
        return resp

    def _do_check(self, then_update=False):
        entries = [e for e in self.store.list()
                   if e.get("index", {}).get("isUpdatable") and e.get("index", {}).get("indexUrl")]
        failed = 0
        for i, e in enumerate(entries):
            if self._cancel.is_set():
                raise ImportCancelled()
            self._set_status(phase="checking", progress=i / max(1, len(entries)),
                             message=f"Checking {e['title']}")
            try:
                resp = self._http_get(e["index"]["indexUrl"])
                remote = resp.json()
                self.store.update_info(e["id"], latestRevision=remote.get("revision"), checkedAt=time.time())
            except Exception as ex:
                logger.warning(f"Update check failed for {e['title']}: {ex}")
                failed += 1
        available = sum(1 for d in self.list_dictionaries() if d["updateAvailable"])
        with self._lock:
            if available:
                self._last_message = f"{available} update(s) available"
            elif not failed:
                self._last_message = "All dictionaries are up to date"
            else:
                self._last_message = f"Could not check {failed} of {len(entries)} dictionaries for updates"
        if then_update and available:
            self.update()

    def _do_download(self, job):
        url = job["url"]
        if job.get("resolveIndex"):
            self._set_status(phase="downloading", message="Reading index.json")
            index = self._http_get(url).json()
            url = index.get("downloadUrl")
            if not url:
                raise DictionaryImportError("index.json has no downloadUrl")
            self._set_status(title=index.get("title", job["title"]))

        replace_id = job.get("replaceId")
        if replace_id is not None and self.store.get(replace_id) is None:
            return  # Deleted while the update was waiting its turn
        temp_path = os.path.join(self.root_dir, f"{uuid.uuid4().hex[:12]}.download")
        try:
            # A stalled or dropped connection starts the download over (servers
            # such as api.jiten.moe do not support resuming with Range)
            for attempt in range(1, _DOWNLOAD_ATTEMPTS + 1):
                try:
                    self._stream_to_file(url, temp_path)
                    break
                except _TransientDownloadError as e:
                    logger.warning(f"Dictionary download attempt {attempt} failed: {e}")
                    if attempt == _DOWNLOAD_ATTEMPTS:
                        raise RuntimeError(f"Download failed after {attempt} tries: {e}")
                    self._set_status(phase="downloading", progress=None,
                                     message=f"{e} Retrying ({attempt + 1}/{_DOWNLOAD_ATTEMPTS})")
                    if self._cancel.wait(_RETRY_DELAY * attempt):
                        raise ImportCancelled()
            self._do_import(temp_path, replace_id)
        finally:
            if os.path.exists(temp_path):
                os.remove(temp_path)

    def _stream_to_file(self, url, temp_path):
        import requests
        resp = self._http_get(url, stream=True)
        # Content-Length is the size on the wire, so it is only usable when
        # the body is not content-encoded
        encoded = resp.headers.get("content-encoding", "identity").lower() != "identity"
        total = 0 if encoded else int(resp.headers.get("content-length") or 0)
        downloaded = 0
        # (time, bytes) samples from the last few seconds, for the speed shown
        samples = [(time.monotonic(), 0)]
        try:
            with open(temp_path, "wb") as f:
                for chunk in resp.iter_content(chunk_size=64 * 1024):
                    if self._cancel.is_set():
                        raise ImportCancelled()
                    f.write(chunk)
                    downloaded += len(chunk)
                    now = time.monotonic()
                    samples.append((now, downloaded))
                    while len(samples) > 2 and now - samples[0][0] > 3:
                        samples.pop(0)
                    elapsed = now - samples[0][0]
                    speed = (downloaded - samples[0][1]) / elapsed if elapsed > 0.2 else 0
                    self._set_status(
                        phase="downloading",
                        # None tells the UI the size is unknown (no Content-Length)
                        progress=(downloaded / total) if total else None,
                        message=_download_message(downloaded, total, speed),
                    )
        except (requests.ConnectionError, requests.Timeout,
                requests.exceptions.ChunkedEncodingError):
            # requests reports a read timeout mid-body as a ConnectionError
            # whose text is the raw "HTTPSConnectionPool(...): Read timed out.",
            # and a dropped connection as a ChunkedEncodingError, which is not one
            raise _TransientDownloadError(
                f"Connection to {_host(url)} stalled at {downloaded / 1e6:.1f} MB.")
        finally:
            resp.close()
        if total and downloaded < total:
            raise _TransientDownloadError(
                f"Download from {_host(url)} ended early ({downloaded / 1e6:.1f} / {total / 1e6:.1f} MB).")

    def _do_import(self, zip_path, replace_id=None):
        index = read_index(zip_path)
        if replace_id is None:
            existing = self.store.find_by_source(index)
            if existing is not None:
                if existing["revision"] == index["revision"]:
                    with self._lock:
                        self._last_message = f"{existing['title']} is already installed"
                    return
                replace_id = existing["id"]
        self._set_status(title=index["title"], phase="importing", progress=0.0, message="Importing",
                         dictId=replace_id)

        def progress(fraction, message):
            self._set_status(progress=fraction, message=message)

        info = import_dictionary(zip_path, self.root_dir, progress=progress, cancel_event=self._cancel)
        self.store.add(info, replace_id=replace_id)
        with self._lock:
            self._last_message = f"{'Updated' if replace_id else 'Installed'} {info['title']}"
