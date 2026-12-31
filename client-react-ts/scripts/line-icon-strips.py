"""Turn the Line view WebP clips into horizontal sprite strips (one PNG per clip).

The toggle plays a strip with a CSS `steps()` transform animation, which runs on the
compositor, so it stays smooth while the page is busy switching views. The WebP clips
(animated images) are decoded on the main thread and stutter then.

Usage: python3 scripts/line-icon-strips.py
Writes src/assets/icons/line-view/<accent>-<theme>-<clip>-strip.png (frames side by side).
"""
import glob
import os

from PIL import Image

FRAME_PX = 78  # 26 CSS px at 3x
DIR = os.path.join(os.path.dirname(__file__), "..", "src", "assets", "icons", "line-view")

for path in sorted(glob.glob(os.path.join(DIR, "*-roll*.webp")) + glob.glob(os.path.join(DIR, "*-unroll.webp"))):
    clip = Image.open(path)
    frames = []
    for i in range(clip.n_frames):
        clip.seek(i)
        frames.append(clip.convert("RGBA").resize((FRAME_PX, FRAME_PX), Image.LANCZOS))
    strip = Image.new("RGBA", (FRAME_PX * len(frames), FRAME_PX), (0, 0, 0, 0))
    for i, frame in enumerate(frames):
        strip.paste(frame, (i * FRAME_PX, 0))
    out = path[: -len(".webp")] + "-strip.png"
    strip.save(out, optimize=True)
    print(os.path.basename(out), len(frames), "frames")
