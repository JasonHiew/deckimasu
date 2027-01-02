# providers/hf_downloader.py
# Generic HuggingFace model download, storage, and lifecycle management

import logging
import os
import shutil
import threading
from typing import Dict

from .model_download import DownloadError, check_file, download_file

logger = logging.getLogger(__name__)


class HFModelDownloader:
    def __init__(self, models_dir: str, repo: str, revision: str, model_dir_name: str,
                 required_files: Dict[str, str], optional_files: Dict[str, str],
                 approx_mb: int, display_name: str, legacy_dirs: tuple = ()):
        self._models_dir = models_dir
        self._repo = repo
        self._model_dir_name = model_dir_name
        self._required_files = list(required_files)
        self._optional_files = list(optional_files)
        self._sha256 = {**required_files, **optional_files}
        self._approx_mb = approx_mb
        self._display_name = display_name
        self._legacy_dirs = tuple(legacy_dirs)
        self._base_url = f"https://huggingface.co/{repo}/resolve/{revision}/{{filename}}"

        self._downloading = False
        self._download_progress = 0.0
        self._download_error = None
        self._download_cancel = False
        self._download_thread = None
        self.on_finished = None  # called from the download thread, also after a failure
        self._lock = threading.Lock()

        os.makedirs(models_dir, exist_ok=True)
        self._cleanup_partial_downloads()
        self._cleanup_legacy_models()

    def _cleanup_partial_downloads(self):
        try:
            for item in os.listdir(self._models_dir):
                if item.endswith(".downloading"):
                    path = os.path.join(self._models_dir, item)
                    if os.path.isdir(path):
                        shutil.rmtree(path, ignore_errors=True)
                        logger.info(f"Cleaned up partial download: {item}")
        except Exception as e:
            logger.error(f"Error cleaning up partial downloads: {e}")

    def _cleanup_legacy_models(self):
        for name in self._legacy_dirs:
            path = os.path.join(self._models_dir, name)
            if os.path.isdir(path):
                try:
                    shutil.rmtree(path)
                    logger.info(f"Removed legacy model directory: {name}")
                except Exception as e:
                    logger.error(f"Could not remove legacy model {name}: {e}")

    def get_model_dir(self) -> str:
        return os.path.join(self._models_dir, self._model_dir_name)

    def is_model_downloaded(self) -> bool:
        model_dir = self.get_model_dir()
        if not os.path.isdir(model_dir):
            return False
        return all(
            os.path.exists(os.path.join(model_dir, f))
            for f in self._required_files
        )

    def get_model_size(self) -> int:
        model_dir = self.get_model_dir()
        if not os.path.isdir(model_dir):
            return 0
        total = 0
        for f in os.listdir(model_dir):
            fp = os.path.join(model_dir, f)
            if os.path.isfile(fp):
                total += os.path.getsize(fp)
        return total

    def get_approx_size_mb(self) -> int:
        return self._approx_mb

    def start_download(self) -> bool:
        with self._lock:
            if self._downloading:
                return False
            self._downloading = True
            self._download_progress = 0.0
            self._download_error = None
            self._download_cancel = False

        self._download_thread = threading.Thread(
            target=self._run_download, daemon=True
        )
        self._download_thread.start()
        return True

    def _run_download(self):
        try:
            self._download_model()
        finally:
            if self.on_finished:
                self.on_finished()

    def _download_model(self):
        temp_dir = os.path.join(self._models_dir, f"{self._model_dir_name}.downloading")
        final_dir = self.get_model_dir()

        try:
            os.makedirs(temp_dir, exist_ok=True)

            all_files = self._required_files + self._optional_files

            for filename in all_files:
                if self._download_cancel:
                    raise Exception("Download cancelled")

                dest = os.path.join(temp_dir, filename)
                total = downloaded = 0

                def on_total(n):
                    nonlocal total
                    total = n

                def on_bytes(n):
                    nonlocal downloaded
                    downloaded += n
                    if filename == "model.bin" and total > 0:
                        with self._lock:
                            self._download_progress = downloaded / total

                try:
                    download_file(self._base_url.format(filename=filename), dest,
                                  on_bytes, lambda: self._download_cancel, on_total=on_total)
                except DownloadError as e:
                    if filename in self._required_files or e.status in (None, 429):
                        raise
                    os.remove(dest)
                    continue
                check_file(dest, self._sha256[filename])

            for req_file in self._required_files:
                if not os.path.exists(os.path.join(temp_dir, req_file)):
                    raise Exception(f"Missing required file after download: {req_file}")

            if os.path.exists(final_dir):
                shutil.rmtree(final_dir)
            os.rename(temp_dir, final_dir)

            with self._lock:
                self._download_progress = 1.0
                self._downloading = False

            logger.info(f"{self._display_name} model downloaded successfully")

        except Exception as e:
            if os.path.exists(temp_dir):
                shutil.rmtree(temp_dir, ignore_errors=True)

            with self._lock:
                self._download_error = str(e)
                self._downloading = False

            logger.error(f"{self._display_name} model download failed: {e}")

    def cancel_download(self):
        with self._lock:
            self._download_cancel = True

    def get_download_status(self) -> Dict:
        with self._lock:
            return {
                "downloading": self._downloading,
                "progress": self._download_progress,
                "error": self._download_error,
            }

    def clear_download_error(self):
        with self._lock:
            self._download_error = None

    def delete_model(self) -> bool:
        model_dir = self.get_model_dir()
        if os.path.isdir(model_dir):
            try:
                shutil.rmtree(model_dir)
                logger.info(f"Deleted {self._display_name} model")
                return True
            except Exception as e:
                logger.error(f"Error deleting {self._display_name} model: {e}")
                return False
        return True
