#!/usr/bin/env python3
"""Generate the bundled notification chimes for the PracticePro APK.

Unified Pass (2026-12-15), Part 3: Settings -> Notification Sounds lets users
pick a distinct tone per category from the BUNDLED chimes. The default
notification.wav already exists (res/raw); this script renders three more
distinct, pleasant, short alert chimes as 22.05kHz 16-bit mono PCM WAV:

  chime_soft.wav   - gentle two-note rise (client/resident pings)
  chime_alert.wav  - bright triple chime (team messages)
  chime_urgent.wav - insistent high-low-high (deadlines/overdue)

Pure stdlib (wave + math + array) so it runs anywhere Python does.

Usage: python3 scripts/generate-notification-chimes.py
"""
import array
import math
import os
import wave

SR = 22050


def render(path, notes):
    """notes = list of (freq_hz, start_s, dur_s, amp) — enveloped sines
    with a touch of second harmonic for a bell-ish timbre."""
    total = int((max(s + d for (_, s, d, _) in notes) + 0.3) * SR)
    buf = [0.0] * total
    for (freq, start, dur, amp) in notes:
        n0 = int(start * SR)
        nd = int(dur * SR)
        for i in range(nd):
            t = i / SR
            env = 1.0
            if t < 0.008:
                env = t / 0.008
            if t > dur - 0.06:
                env = min(env, max(0.0, (dur - t) / 0.06))
            s = 0.78 * math.sin(2 * math.pi * freq * t) + 0.22 * math.sin(4 * math.pi * freq * t)
            j = n0 + i
            if j < total:
                buf[j] += env * amp * s
    frames = array.array('h', (int(max(-0.95, min(0.95, v)) * 32767) for v in buf))
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(frames.tobytes())
    print("wrote", path, f"({len(buf)/SR:.2f}s)")


if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "..", "android", "app", "src", "main", "res", "raw")
    out_dir = os.path.abspath(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    # chime_soft: gentle two-note rise (E5 -> A5)
    render(os.path.join(out_dir, "chime_soft.wav"), [
        (659.25, 0.00, 0.28, 0.62),
        (880.00, 0.16, 0.42, 0.55),
    ])
    # chime_alert: bright triple chime (D5 -> F#5 -> A5)
    render(os.path.join(out_dir, "chime_alert.wav"), [
        (587.33, 0.00, 0.18, 0.60),
        (739.99, 0.12, 0.18, 0.58),
        (880.00, 0.24, 0.40, 0.55),
    ])
    # chime_urgent: insistent high-low-high (A5 -> D5 -> A5, staccato)
    render(os.path.join(out_dir, "chime_urgent.wav"), [
        (880.00, 0.00, 0.14, 0.66),
        (587.33, 0.15, 0.14, 0.60),
        (880.00, 0.30, 0.34, 0.62),
    ])
