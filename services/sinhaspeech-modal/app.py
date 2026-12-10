import hmac
import os
import subprocess
import tempfile
import time
from pathlib import Path

import modal

MODEL_ID = "SinhaSpeech/whisper-small-sinhala-run12-best"
MAX_UPLOAD_BYTES = 8 * 1024 * 1024

app = modal.App("sinhaline-stt")


def download_model() -> None:
    from huggingface_hub import snapshot_download

    snapshot_download(MODEL_ID)


image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg")
    .pip_install(
        "torch",
        "transformers>=4.46,<5",
        "accelerate",
        "numpy",
        "huggingface_hub",
        "fastapi[standard]",
        "python-multipart",
    )
    .env({"HF_HUB_CACHE": "/models"})
    .run_function(download_model)
)


def _decode_audio_to_f32(data: bytes, suffix: str):
    import numpy as np

    safe_suffix = suffix if suffix.startswith(".") and len(suffix) <= 10 else ".bin"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=safe_suffix, delete=False) as tmp:
            tmp.write(data)
            tmp_path = tmp.name

        proc = subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                tmp_path,
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "f32le",
                "pipe:1",
            ],
            capture_output=True,
            check=False,
        )
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            return None, err or "ffmpeg failed to decode audio"

        arr = np.frombuffer(proc.stdout, dtype=np.float32).copy()
        return arr, None
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


@app.cls(
    image=image,
    gpu="T4",
    scaledown_window=300,
    timeout=120,
    max_containers=1,
    secrets=[modal.Secret.from_name("sinhaline-stt")],
)
@modal.concurrent(max_inputs=4)
class Whisper:
    @modal.enter()
    def load(self) -> None:
        import numpy as np
        from transformers import pipeline

        self.asr = pipeline(
            "automatic-speech-recognition",
            model=MODEL_ID,
            device=0,
            chunk_length_s=30,
        )
        # Warm up CUDA kernels so first user request is fast
        _ = self.asr(
            {"raw": np.zeros(16000, dtype=np.float32), "sampling_rate": 16000},
            generate_kwargs={"language": "sinhala", "task": "transcribe"},
        )

    @modal.asgi_app()
    def web(self):
        from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile

        web_app = FastAPI(title="Sinhaline SinhaSpeech STT")

        def verify_auth(authorization: str | None) -> None:
            expected = os.environ.get("SINHASPEECH_API_TOKEN", "").strip()
            if not expected:
                raise HTTPException(status_code=500, detail="Server token not configured")
            if not authorization or not authorization.startswith("Bearer "):
                raise HTTPException(status_code=401, detail="Missing bearer token")
            provided = authorization[len("Bearer ") :].strip()
            if not hmac.compare_digest(provided, expected):
                raise HTTPException(status_code=401, detail="Invalid bearer token")

        @web_app.get("/health")
        def health(authorization: str | None = Header(default=None)):
            verify_auth(authorization)
            return {"ok": True, "model": MODEL_ID}

        @web_app.post("/transcribe")
        async def transcribe(
            file: UploadFile = File(...),
            language: str = Form("si"),
            authorization: str | None = Header(default=None),
        ):
            verify_auth(authorization)
            _ = language  # Model is Sinhala-finetuned; keep field for adapter compatibility

            data = await file.read(MAX_UPLOAD_BYTES + 1)
            if len(data) > MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail="Audio exceeds 8 MB limit")
            if not data:
                raise HTTPException(status_code=400, detail="Empty audio upload")

            suffix = Path(file.filename or "").suffix.lower() or ".webm"
            arr, decode_err = _decode_audio_to_f32(data, suffix)
            if decode_err is not None or arr is None:
                raise HTTPException(status_code=415, detail=decode_err or "Unsupported audio format")

            duration_sec = len(arr) / 16000.0
            if duration_sec < 0.2:
                return {"text": "", "durationSec": round(duration_sec, 3)}

            t0 = time.perf_counter()
            out = self.asr(
                {"raw": arr, "sampling_rate": 16000},
                generate_kwargs={"language": "sinhala", "task": "transcribe"},
            )
            inference_ms = round((time.perf_counter() - t0) * 1000)
            text = (out.get("text") or "").strip() if isinstance(out, dict) else ""
            return {
                "text": text,
                "durationSec": round(duration_sec, 3),
                "latencyMs": inference_ms,
            }

        return web_app


@app.function(image=image)
def make_webm(wav: bytes) -> bytes:
    in_path = None
    out_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_in:
            tmp_in.write(wav)
            in_path = tmp_in.name
        with tempfile.NamedTemporaryFile(suffix=".webm", delete=False) as tmp_out:
            out_path = tmp_out.name

        proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-i",
                in_path,
                "-c:a",
                "libopus",
                "-b:a",
                "24k",
                "-ac",
                "1",
                out_path,
            ],
            capture_output=True,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(proc.stderr.decode("utf-8", errors="replace"))
        return Path(out_path).read_bytes()
    finally:
        for p in (in_path, out_path):
            if p and os.path.exists(p):
                try:
                    os.unlink(p)
                except OSError:
                    pass


@app.local_entrypoint()
def main(clip: str) -> None:
    clip_path = Path(clip)
    wav_bytes = clip_path.read_bytes()
    webm_bytes = make_webm.remote(wav_bytes)
    out_path = clip_path.with_suffix(".webm")
    out_path.write_bytes(webm_bytes)
    print(f"Wrote {out_path} ({len(webm_bytes)} bytes)")
