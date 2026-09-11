#!/usr/bin/env python3
"""
Register ElevenLabs library voices into the local Fish Speech backend and
stage static preview WAVs for the fish-speech-ui app.

For each voice it:
  1. Converts the source MP3 -> WAV (mono, 44.1 kHz, PCM16, trimmed to <=15 s)
  2. Transcribes the clip with faster-whisper -> reference text
  3. POSTs /v1/references/add  (id, text, audio)  so Fish can clone the voice
  4. Copies the WAV to fish-speech-ui/public/previews/<id>.wav  (STATIC sample)

Run:  python register_el_voices.py  <mp3_dir>
The mp3 filenames map to ref ids via SLUGS below.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent  # fish-speech-ui/
PREVIEWS = REPO / "public" / "previews"
FISH_URL = "http://localhost:8080"
MAX_SECONDS = 15

# mp3 filename (in mp3_dir)  ->  fish reference id
SLUGS = {
    "el-aerisita.mp3": "el-aerisita",
    "el-andrea-motherly.mp3": "el-andrea",
    "el-sillyman-oxley.mp3": "el-sillyman-oxley",
    "el-cherry-twinkle.mp3": "el-cherry-twinkle",
    "el-hopsi.mp3": "el-hopsi",
    "el-leo.mp3": "el-leo",
}

_whisper = None


def transcribe(wav: Path) -> str:
    global _whisper
    if _whisper is None:
        from faster_whisper import WhisperModel
        # CPU int8 — the GPU is busy hosting Fish Speech (~15 GB).
        _whisper = WhisperModel("base.en", device="cpu", compute_type="int8")
    segments, _ = _whisper.transcribe(str(wav), language="en", beam_size=5)
    text = " ".join(s.text.strip() for s in segments).strip()
    return text


def to_wav(mp3: Path, wav: Path) -> None:
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", str(mp3),
            "-t", str(MAX_SECONDS),
            "-ac", "1", "-ar", "44100",
            "-af", "loudnorm=I=-18:TP=-2:LRA=11",
            "-c:a", "pcm_s16le",
            str(wav),
        ],
        check=True,
        capture_output=True,
    )


def register(ref_id: str, wav: Path, text: str) -> bool:
    url = FISH_URL + "/v1/references/add"
    with open(wav, "rb") as f:
        files = {
            "id": (None, ref_id),
            "text": (None, text),
            "audio": (wav.name, f, "audio/wav"),
        }
        r = requests.post(url, files=files, timeout=60)
    if r.status_code != 200:
        print(f"  REGISTER FAILED {ref_id}: HTTP {r.status_code} {r.text[:160]}")
        return False
    return True


def main() -> None:
    mp3_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    work = HERE / "wav"
    work.mkdir(exist_ok=True)

    done = []
    for mp3_name, ref_id in SLUGS.items():
        mp3 = mp3_dir / mp3_name
        if not mp3.exists():
            print(f"-- skip {ref_id}: {mp3_name} not present")
            continue
        wav = work / f"{ref_id}.wav"
        print(f"\n== {ref_id} ==")
        to_wav(mp3, wav)
        text = transcribe(wav)
        if not text:
            text = "Hi there! This is a sample of my voice."
        print(f"  transcript: {text[:90]}")
        if not register(ref_id, wav, text):
            continue
        dst = PREVIEWS / f"{ref_id}.wav"
        shutil.copyfile(wav, dst)
        print(f"  registered + static preview -> public/previews/{ref_id}.wav")
        done.append(ref_id)

    print(f"\nDONE: {len(done)} voices -> {done}")


if __name__ == "__main__":
    main()
