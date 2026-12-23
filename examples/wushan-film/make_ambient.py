#!/usr/bin/env python3
"""Synthesize a gentle, original ambient bed for the recorded film (no third-party audio)."""
import numpy as np, wave, sys
SR = 44100
DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 68.8
N = int(SR * DUR)
t = np.arange(N) / SR
rng = np.random.default_rng(20251004)
L = np.zeros(N); R = np.zeros(N)

def chord(start, dur, freqs, gain=0.085, atk=2.2, rel=3.0):
    i0 = int(start * SR); i1 = min(N, int((start + dur) * SR)); n = i1 - i0
    if n <= 0: return
    tt = np.arange(n) / SR
    env = np.minimum(1.0, tt / atk); env = env * env * (3 - 2 * env)
    r = np.clip((dur - tt) / rel, 0, 1); env *= r * r * (3 - 2 * r)
    l = np.zeros(n); rr = np.zeros(n)
    for k, f in enumerate(freqs):
        ph = rng.uniform(0, 2 * np.pi, 4)
        vib = 1 + 0.0018 * np.sin(2 * np.pi * (0.13 + 0.03 * k) * tt + ph[0])
        tone = (np.sin(2 * np.pi * f * vib * tt + ph[1])
                + 0.22 * np.sin(2 * np.pi * 2 * f * tt + ph[2])
                + 0.06 * np.sin(2 * np.pi * 3 * f * tt + ph[3])
                + 0.45 * np.sin(2 * np.pi * f * 1.0025 * tt + ph[0]))
        lfo = 0.82 + 0.18 * np.sin(2 * np.pi * (0.07 + 0.015 * k) * tt + ph[2])
        pan = 0.5 + 0.32 * np.sin(k * 1.7 + start * 0.21)       # gentle spread
        g = gain * (0.82 ** k) * lfo
        l += tone * g * np.sqrt(1 - pan); rr += tone * g * np.sqrt(pan)
    L[i0:i1] += l * env; R[i0:i1] += rr * env

Am9  = [110.00, 164.81, 246.94, 261.63, 329.63, 392.00]
Fmaj = [87.31, 130.81, 164.81, 220.00, 261.63, 329.63]
Cmaj = [130.81, 196.00, 246.94, 293.66, 329.63, 392.00]
G69  = [98.00, 146.83, 220.00, 246.94, 329.63, 392.00]
prog = [Am9, Fmaj, Cmaj, G69, Am9, Fmaj, Cmaj, G69, Cmaj]
step = 7.6
for i, ch in enumerate(prog):
    start = i * step
    dur = (DUR - start + 0.8) if i == len(prog) - 1 else step + 2.8
    chord(start, dur, ch, gain=0.085 if i not in (0, len(prog) - 1) else 0.075)

# warm low drone
dr = 0.032 * np.sin(2 * np.pi * 55.0 * t) * (0.8 + 0.2 * np.sin(2 * np.pi * 0.045 * t))
dr += 0.012 * np.sin(2 * np.pi * 82.41 * t + 1.0)
L += dr; R += dr

# soft wind / air bed (low-passed noise, slow swells)
def lowpass_noise(n, cutoff=420.0):
    x = rng.standard_normal(n + 20000)
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    X *= 1.0 / (1.0 + (f / cutoff) ** 2.2); X[0] = 0
    y = np.fft.irfft(X, len(x))[20000:]
    return y / (np.std(y) + 1e-9)
for buf, seed in ((L, 1), (R, 2)):
    w = lowpass_noise(len(buf) + 0, 380.0)
    w = lowpass_noise(N, 380.0 + 40 * seed)
    buf += 0.022 * w * (0.62 + 0.24 * np.sin(2 * np.pi * 0.06 * t + seed) + 0.14 * np.sin(2 * np.pi * 0.11 * t + 2 * seed))

# sparse soft bell notes on scene changes (A minor pentatonic)
notes = [440.00, 523.25, 587.33, 659.25, 783.99, 880.00]
bells = [(0.85, 1), (5.15, 2), (12.8, 4), (22.9, 2), (32.5, 3), (41.0, 1), (47.5, 2), (55.0, 4), (DUR - 7.2, 2), (DUR - 3.4, 0)]
bells = [b for b in bells if 0 < b[0] < DUR - 2.6]
for k, (ts, ni) in enumerate(bells):
    f = notes[ni]; dur = 3.2; i0 = int(ts * SR); n = min(N - i0, int(dur * SR)); tt = np.arange(n) / SR
    env = (1 - np.exp(-tt / 0.012)) * np.exp(-tt / 0.95)
    tone = np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(2 * np.pi * 2 * f * tt) * np.exp(-tt / 0.35) + 0.12 * np.sin(2 * np.pi * 3.01 * f * tt) * np.exp(-tt / 0.2)
    base = 0.058 * env * tone
    pan = 0.42 + 0.16 * np.sin(k * 1.9)
    L[i0:i0 + n] += base * (1 - pan); R[i0:i0 + n] += base * pan
    # simple stereo echo
    e0 = i0 + int(0.37 * SR)
    if e0 < N:
        ne = min(N - e0, n)
        L[e0:e0 + ne] += base[:ne] * pan * 0.42; R[e0:e0 + ne] += base[:ne] * (1 - pan) * 0.42

# master fades + normalise
fade_in = np.clip(t / 1.6, 0, 1); fade_in = fade_in * fade_in * (3 - 2 * fade_in)
fade_out = np.clip((DUR - t) / 2.8, 0, 1); fade_out = fade_out * fade_out * (3 - 2 * fade_out)
L *= fade_in * fade_out; R *= fade_in * fade_out
peak = max(np.max(np.abs(L)), np.max(np.abs(R)))
g = 0.62 / peak
L *= g; R *= g
out = np.stack([L, R], axis=1)
pcm = np.int16(np.clip(out, -1, 1) * 32767)
path = sys.argv[1] if len(sys.argv) > 1 else '/tmp/qs_ambient.wav'
with wave.open(path, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
rms = 20 * np.log10(np.sqrt(np.mean(out ** 2)) + 1e-9)
print(f'wrote {path}  dur={DUR}s  peak={20*np.log10(peak*g):.1f} dBFS  rms={rms:.1f} dBFS')
