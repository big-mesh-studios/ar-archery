#!/usr/bin/env python3
"""Synthesise the small, original archery sound effects shipped with the game.

Everything here is procedural: no third-party samples are copied, so the
resulting Ogg Vorbis files can be distributed under CC0 with the game. The
sounds cover the bow release, the arrow's flight loop, and impacts on target,
ground, tree and water.

Usage:
    python3 apps/archery/scripts/generate-sfx.py

Requires numpy and ffmpeg (for Vorbis encoding).
"""

from __future__ import annotations

import math
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

FS = 44_100
OUT = Path(__file__).resolve().parent.parent / "public" / "sounds"
RNG = np.random.default_rng(20261212)


def envelope(t: np.ndarray, points: list[tuple[float, float]]) -> np.ndarray:
    return np.interp(t, [p[0] for p in points], [p[1] for p in points])


def bandpass(
    x: np.ndarray,
    centre: np.ndarray | float,
    q: float,
) -> np.ndarray:
    """A time-varying RBJ band-pass biquad, one sample at a time."""
    centre = np.broadcast_to(np.asarray(centre, dtype=float), x.shape)
    y = np.empty_like(x)
    b0 = b1 = b2 = a1 = a2 = 0.0
    x1 = x2 = y1 = y2 = 0.0
    block = 32
    for i, sample in enumerate(x):
        if i % block == 0:
            f = max(30.0, min(centre[i], FS * 0.45))
            w0 = 2.0 * math.pi * f / FS
            alpha = math.sin(w0) / (2.0 * q)
            a0 = 1.0 + alpha
            b0 = alpha / a0
            b1 = 0.0
            b2 = -alpha / a0
            a1 = (-2.0 * math.cos(w0)) / a0
            a2 = (1.0 - alpha) / a0
        value = b0 * sample + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, sample
        y2, y1 = y1, value
        y[i] = value
    return y


def lowpass(x: np.ndarray, cutoff: float, q: float = 0.707) -> np.ndarray:
    w0 = 2.0 * math.pi * cutoff / FS
    alpha = math.sin(w0) / (2.0 * q)
    cosw = math.cos(w0)
    b0 = (1.0 - cosw) / 2.0
    b1 = 1.0 - cosw
    b2 = b0
    a0 = 1.0 + alpha
    a1 = -2.0 * cosw
    a2 = 1.0 - alpha
    y = np.empty_like(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, sample in enumerate(x):
        value = (
            b0 / a0 * sample
            + b1 / a0 * x1
            + b2 / a0 * x2
            - a1 / a0 * y1
            - a2 / a0 * y2
        )
        x2, x1 = x1, sample
        y2, y1 = y1, value
        y[i] = value
    return y


def sweep(freq: np.ndarray) -> np.ndarray:
    return np.cumsum(2.0 * math.pi * freq / FS)


def normalise(signal: np.ndarray, peak: float = 0.89) -> np.ndarray:
    signal = signal - float(np.mean(signal))
    top = float(np.max(np.abs(signal)))
    return signal if top == 0 else signal * (peak / top)


def loopify(signal: np.ndarray, loop_seconds: float, fade_seconds: float = 0.12):
    """Fold a longer signal into a seamless loop of `loop_seconds`."""
    n = int(loop_seconds * FS)
    fade = int(fade_seconds * FS)
    raw = signal
    if len(raw) < n + fade:
        raw = np.concatenate([raw, np.zeros(n + fade - len(raw))])
    out = raw[:n].copy()
    # Blend the natural continuation (raw[n:]) into the head, so the last
    # sample flows into the first with no click at the loop seam.
    ramp = np.linspace(0.0, 1.0, fade, endpoint=False)
    out[:fade] = raw[n : n + fade] * (1.0 - ramp) + raw[:fade] * ramp
    return out


def make_release() -> np.ndarray:
    """Bow limbs relaxing + string twang + a short puff of air."""
    duration = 0.5
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    snap = bandpass(noise, 3_400.0, 0.55) * np.exp(-t / 0.0035)
    twang_phase = sweep(np.linspace(210.0, 150.0, t.size))
    twang = (np.sin(twang_phase) + 0.35 * np.sin(2.0 * twang_phase)) * np.exp(
        -t / 0.1
    )
    thump = np.sin(sweep(np.linspace(115.0, 62.0, t.size))) * np.exp(-t / 0.075)
    air_centre = envelope(
        t, [(0.0, 1_800.0), (0.04, 1_200.0), (0.18, 700.0), (0.5, 500.0)]
    )
    air = bandpass(noise, air_centre, 1.1) * envelope(
        t, [(0.0, 0.0), (0.005, 0.6), (0.12, 0.45), (0.5, 0.0)]
    )
    signal = 0.5 * snap + 0.85 * twang + 0.9 * thump + 0.55 * air
    return normalise(np.tanh(signal * 1.3), 0.92)


def make_flight() -> np.ndarray:
    """A soft, airy rush: filtered noise with slow random gusting.

    Deliberately contains no steady sine partials. A previous version used a
    620 Hz tone for an "arrow whistle"; through a phone speaker that read as a
    distant aircraft engine rather than air over fletching.
    """
    loop_seconds = 2.0
    t = np.arange(int((loop_seconds + 0.4) * FS)) / FS
    noise = RNG.standard_normal(t.size)
    # Wide, high bands carry the rush; a little 850 Hz body gives the arrow
    # some weight without turning into a drone.
    air = bandpass(noise, 2_100.0, 0.6) + 0.5 * bandpass(noise, 3_800.0, 0.75)
    body = bandpass(noise, 800.0, 0.95)
    # Slow random flutter, not a periodic tremolo.
    flutter = lowpass(RNG.standard_normal(t.size), 2.2)
    flutter /= float(np.max(np.abs(flutter))) or 1.0
    flutter = 1.0 + 0.22 * flutter
    raw = (air + 0.18 * body) * flutter
    return normalise(loopify(raw, loop_seconds, 0.25), 0.5)


def make_target() -> np.ndarray:
    """A solid straw-and-paper thump with a bright strike transient."""
    duration = 0.34
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    click = bandpass(noise, 2_800.0, 0.65) * np.exp(-t / 0.003)
    body = (
        np.sin(2.0 * math.pi * 560.0 * t) * np.exp(-t / 0.045)
        + 0.45 * np.sin(2.0 * math.pi * 1_120.0 * t) * np.exp(-t / 0.026)
        + 0.2 * np.sin(2.0 * math.pi * 2_100.0 * t) * np.exp(-t / 0.012)
    )
    thump = np.sin(sweep(np.linspace(150.0, 78.0, t.size))) * np.exp(-t / 0.085)
    straw = bandpass(noise, 900.0, 1.2) * np.exp(-t / 0.022)
    signal = 0.6 * click + 0.8 * body + 0.75 * thump + 0.35 * straw
    return normalise(np.tanh(signal * 1.4), 0.93)


def make_ground() -> np.ndarray:
    """A dull earth thud: little ring, lots of low-frequency dirt."""
    duration = 0.4
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    thud = np.sin(sweep(np.linspace(140.0, 55.0, t.size))) * np.exp(-t / 0.1)
    dirt = lowpass(noise, 850.0) * np.exp(-t / 0.04)
    grit = bandpass(noise, 2_600.0, 0.8) * np.exp(-t / 0.05)
    shaft = bandpass(noise, 1_300.0, 0.7) * np.exp(-t / 0.008)
    signal = 0.95 * thud + 0.65 * dirt + 0.18 * grit + 0.22 * shaft
    return normalise(np.tanh(signal * 1.3), 0.88)


def make_tree() -> np.ndarray:
    """A woody knock with several decaying bark/limb modes."""
    duration = 0.55
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    modes = [
        (176.0, 0.14, 0.95),
        (342.0, 0.1, 0.7),
        (615.0, 0.075, 0.5),
        (1_040.0, 0.052, 0.32),
        (1_760.0, 0.034, 0.16),
        (2_940.0, 0.021, 0.07),
    ]
    body = np.zeros_like(t)
    for frequency, decay, gain in modes:
        body += gain * np.sin(2.0 * math.pi * frequency * t) * np.exp(-t / decay)
    knock = bandpass(noise, 1_250.0, 0.65) * np.exp(-t / 0.014)
    bark = bandpass(noise, 4_100.0, 0.8) * np.exp(-t / 0.006)
    signal = 0.82 * body + 0.55 * knock + 0.18 * bark
    return normalise(np.tanh(signal * 1.2), 0.9)


def make_water() -> np.ndarray:
    """A low plop, a broadband splash and a handful of rising bubbles."""
    duration = 0.85
    t = np.arange(int(duration * FS)) / FS
    noise = RNG.standard_normal(t.size)
    plop = np.sin(sweep(np.linspace(520.0, 130.0, t.size))) * np.exp(-t / 0.06)
    centre = envelope(
        t, [(0.0, 2_600.0), (0.06, 1_400.0), (0.25, 700.0), (0.85, 400.0)]
    )
    splash = bandpass(noise, centre, 0.9) * envelope(
        t, [(0.0, 0.0), (0.006, 1.0), (0.15, 0.55), (0.5, 0.18), (0.85, 0.0)]
    )
    bubbles = np.zeros_like(t)
    for _ in range(9):
        start = RNG.uniform(0.03, 0.42)
        length = RNG.uniform(0.03, 0.11)
        count = int(length * FS)
        local = np.arange(count) / FS
        f0 = RNG.uniform(400.0, 1_100.0)
        f1 = f0 * RNG.uniform(1.4, 2.4)
        phase = np.cumsum(2.0 * math.pi * np.linspace(f0, f1, count) / FS)
        tone = np.sin(phase) * np.exp(-local / RNG.uniform(0.012, 0.035))
        at = int(start * FS)
        end = min(len(bubbles), at + count)
        bubbles[at:end] += tone[: end - at]
    signal = 0.8 * plop + 0.9 * splash + 0.35 * bubbles
    return normalise(np.tanh(signal * 1.15), 0.9)


def write_wav(path: Path, samples: np.ndarray) -> None:
    pcm = np.clip(samples, -1.0, 1.0)
    pcm = (pcm * 32767.0).astype(np.int16)
    with wave.open(str(path), "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(FS)
        handle.writeframes(pcm.tobytes())


def encode_ogg(wav: Path, ogg: Path) -> None:
    subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(wav),
            "-c:a",
            "libvorbis",
            "-q:a",
            "5",
            str(ogg),
        ],
        check=True,
    )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    effects = {
        "release": make_release(),
        "flight": make_flight(),
        "target": make_target(),
        "ground": make_ground(),
        "tree": make_tree(),
        "water": make_water(),
    }
    with tempfile.TemporaryDirectory() as temp:
        temp_dir = Path(temp)
        for name, samples in effects.items():
            wav = temp_dir / f"{name}.wav"
            write_wav(wav, samples)
            encode_ogg(wav, OUT / f"{name}.ogg")
            print(f"wrote {OUT / f'{name}.ogg'}")


if __name__ == "__main__":
    main()
