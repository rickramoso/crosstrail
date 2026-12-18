#!/usr/bin/env python3
"""
Generate CrossTrail's 1080p narrated English walkthrough video (<3 min) and matching SRT subtitles.
Captures live rendered views from docs/index.html + real native Yugabyte Meko dashboard screenshots,
synthesizes voiceover via Gemini TTS when GEMINI_API_KEY is present, and encodes with ffmpeg.
"""

import base64
import json
import os
import subprocess
import tempfile
import time
import urllib.request
import wave
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SHOTS = DOCS / "screenshots"
OUT_MP4 = DOCS / "CrossTrail-demo.mp4"
OUT_SRT = DOCS / "CrossTrail-demo.srt"

W, H = 1920, 1080
BAR_H = 74
STAGE_H = H - BAR_H
FPS = 30
XFADE = 0.45

SCENES = [
    {
        "id": "01-title",
        "mode": "title",
        "dark_bar": False,
        "caption": "CrossTrail: Cross-Channel Account-Takeover Defense on Yugabyte Meko & PostgreSQL",
        "narration": (
            "Account takeovers rarely look dangerous in one channel. "
            "CrossTrail connects five specialized fraud agents over Yugabyte Meko and PostgreSQL 16 "
            "so they share risk signals across channels and freeze attacks before outbound transfers clear."
        ),
        "zoom": (1.00, 1.03, 0.50, 0.50),
    },
    {
        "id": "02-atk01-relay",
        "mode": "html",
        "inject": "document.querySelector('[data-case-id=\"ATK-01\"]').click();",
        "dark_bar": False,
        "caption": "ATK-01: Isolated agents missed the takeover; Meko correlated 3 channels and blocked $18,400 early.",
        "narration": (
            "Watch attack one on account A C C 104. "
            "A Polish residential proxy login, a headless Linux device, and a roaming SIM support ticket "
            "each stay below the freeze threshold alone, so isolated agents miss the takeover. "
            "With Meko collective memory, the support agent recalls both earlier signals and blocks "
            "the eighteen thousand four hundred dollar wire one step early."
        ),
        "zoom": (1.00, 1.025, 0.56, 0.40),
    },
    {
        "id": "03-atk02-promotion",
        "mode": "html",
        "inject": (
            "document.querySelector('[data-case-id=\"ATK-02\"]').click();"
            "document.querySelector('[data-subtab=\"intel\"]').click();"
        ),
        "dark_bar": False,
        "caption": "memory_promote (ATK-01 -> ATK-02): Live Gemini recalled promoted TTP, blocking $24,900 early.",
        "narration": (
            "Next, the lead investigator promotes that confirmed attack pattern into the confirmed-intel datapack "
            "using memory promote. When a completely different customer, account A C C 119, "
            "gets a paraphrased Prague eSIM downgrade request, Gemini reads Meko's promoted signature "
            "and stops the twenty-four thousand nine hundred dollar transfer two steps before payout."
        ),
        "zoom": (1.00, 1.025, 0.58, 0.45),
    },
    {
        "id": "04-atk04-sql-blended",
        "mode": "html",
        "inject": (
            "document.querySelector('[data-case-id=\"ATK-04\"]').click();"
            "document.querySelector('[data-subtab=\"context\"]').click();"
        ),
        "dark_bar": False,
        "caption": "Blended PostgreSQL 16 + Meko: SQL mule IBAN join with ACC-112 feeds filtered Meko memory lookup.",
        "narration": (
            "Meko works hand-in-hand with relational PostgreSQL 16. "
            "On attack four, a real SQL join spots that the new beneficiary IBAN is already linked "
            "to flagged account A C C 112. CrossTrail passes both linked accounts into Meko's metadata filter "
            "and freezes the mule transfer before settlement."
        ),
        "zoom": (1.00, 1.03, 0.55, 0.58),
    },
    {
        "id": "05-meko-native-ui",
        "mode": "meko_dual",
        "dark_bar": False,
        "caption": "Live Meko UI: 2 governed datapacks (98% raw-signals saved, 90% confirmed-intel, 4 KB docs).",
        "narration": (
            "Here is Yugabyte Meko's live dashboard running our two separate governed datapacks. "
            "Out of one thousand eight hundred synthetic events in PostgreSQL, ninety-eight point nine percent "
            "of routine traffic stays out of Meko. Raw signals saves ninety-eight percent of tokens, "
            "and confirmed intel holds our four fraud playbooks, six promoted signatures, and twelve immutable artifacts "
            "at ninety percent savings."
        ),
        "zoom": (1.00, 1.03, 0.50, 0.46),
    },
    {
        "id": "06-ab-benchmark",
        "mode": "html",
        "inject": "document.querySelector('[data-view=\"benchmark\"]').click();",
        "dark_bar": False,
        "caption": "A/B Benchmark: 0/8 vs 8/8 blocked ($162,900 saved, 0 FP) · 92.8% Meko & 90.8% LLM savings.",
        "narration": (
            "Across all one thousand eight hundred events, isolated agents stop zero of eight attacks. "
            "Meko collective memory stops eight of eight with zero false freezes on benign lookalikes, "
            "protecting one hundred sixty-two thousand nine hundred dollars. "
            "Meko cuts retrieval tokens by ninety-two point eight percent, "
            "and cuts real Gemini adjudication prompt tokens by ninety point eight percent across eighteen live calls."
        ),
        "zoom": (1.00, 1.025, 0.54, 0.42),
    },
    {
        "id": "07-crash-resume-dark",
        "mode": "html",
        "inject": (
            "document.getElementById('theme-toggle').click();"
            "document.querySelector('[data-case-id=\"ATK-08\"]').click();"
            "document.querySelector('[data-subtab=\"resume\"]').click();"
            "const st=document.createElement('style');st.textContent='.relay-strip-wrap{display:none!important}';document.head.appendChild(st);"
        ),
        "dark_bar": True,
        "caption": "Crash & Resume (ATK-08): Reconstructed from Meko conversation_get, 0 duplicates, Step 3 BLOCK.",
        "narration": (
            "For production auditability, every decision writes a SHA-256 content-hashed dossier via artifact put "
            "and a two-minute plain-English explanation. On attack eight, we simulate a worker crash after step two, "
            "wipe all local memory, recover both prior scores strictly from Meko conversation get, "
            "replay step two with zero duplicates via seed, and block the wire at step three."
        ),
        "zoom": (1.00, 1.025, 0.56, 0.54),
    },
    {
        "id": "08-simulator-outro",
        "mode": "html",
        "inject": (
            "document.querySelector('[data-view=\"simulator\"]').click();"
            "document.querySelector('#sim-form button[type=\"submit\"]').click();"
        ),
        "dark_bar": False,
        "caption": "Try CrossTrail live (zero setup): rickramoso.github.io/crosstrail · github.com/rickramoso/crosstrail",
        "narration": (
            "CrossTrail is open source under Apache 2, connects directly to Meko Local, Meko Cloud, and Meko AMP Postgres, "
            "and runs with zero setup in your browser at rickramoso dot github dot io slash crosstrail."
        ),
        "zoom": (1.00, 1.025, 0.55, 0.48),
    },
]


def resolve_font(names, size):
    search_dirs = [
        ROOT.parent / ".agents/skills/canvas-design/canvas-fonts",
        Path("/usr/share/fonts/truetype/dejavu"),
        Path("/usr/share/fonts/truetype/liberation"),
    ]
    for d in search_dirs:
        if not d.exists():
            continue
        for name in names:
            p = d / name
            if p.exists():
                return ImageFont.truetype(str(p), size)
    return ImageFont.load_default()


F_SERIF_H1 = resolve_font(["CrimsonPro-Bold.ttf", "Newsreader-Bold.ttf", "LiberationSerif-Bold.ttf", "DejaVuSerif-Bold.ttf"], 72)
F_SERIF_H2 = resolve_font(["CrimsonPro-Regular.ttf", "LiberationSerif-Regular.ttf", "DejaVuSerif.ttf"], 34)
F_SANS_BOLD = resolve_font(["WorkSans-Bold.ttf", "IBMPlexSans-Bold.ttf", "DejaVuSans-Bold.ttf"], 24)
F_SANS_REG = resolve_font(["WorkSans-Regular.ttf", "IBMPlexSans-Regular.ttf", "DejaVuSans.ttf"], 21)
F_MONO_BOLD = resolve_font(["RedHatMono-Bold.ttf", "DMMono-Regular.ttf", "DejaVuSansMono-Bold.ttf"], 20)
F_MONO_SM = resolve_font(["RedHatMono-Regular.ttf", "DMMono-Regular.ttf", "DejaVuSansMono.ttf"], 16)


def synthesize_tts_wav(text: str, out_wav: Path, api_key: str) -> float:
    """Synthesize natural English voiceover via Gemini TTS and return audio duration in seconds."""
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash-preview-tts:generateContent?key={api_key}"
    )
    payload = json.dumps(
        {
            "contents": [
                {
                    "parts": [
                        {
                            "text": (
                                "Read clearly, naturally, and concisely in a calm technical demo narrator voice "
                                "(standard American English, steady moderate pace): " + text
                            )
                        }
                    ]
                }
            ],
            "generationConfig": {
                "responseModalities": ["AUDIO"],
                "speechConfig": {
                    "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Charon"}}
                },
            },
        }
    ).encode("utf-8")

    for attempt in range(4):
        req = urllib.request.Request(url, data=payload, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                part = data["candidates"][0]["content"]["parts"][0]["inlineData"]
                pcm = base64.b64decode(part["data"])
                with wave.open(str(out_wav), "wb") as wf:
                    wf.setnchannels(1)
                    wf.setsampwidth(2)
                    wf.setframerate(24000)
                    wf.writeframes(pcm)
                dur = len(pcm) / (24000 * 2)
                return dur
        except Exception as err:
            if attempt < 3:
                time.sleep(6 * (attempt + 1))
            else:
                raise RuntimeError(f"Gemini TTS failed after retries: {err}") from err
    raise RuntimeError("Unreachable")


def render_title_stage() -> Image.Image:
    im = Image.new("RGB", (W, STAGE_H), "#F2F4F6")
    draw = ImageDraw.Draw(im)

    # Editorial Swiss Clearinghouse card framing
    pad_x, pad_y = 120, 96
    card = (pad_x, pad_y, W - pad_x, STAGE_H - pad_y)
    draw.rectangle(card, fill="#FFFFFF", outline="#CBD2D9", width=2)
    # Single Crimson Accent Rule on left edge
    draw.rectangle((pad_x, pad_y, pad_x + 12, STAGE_H - pad_y), fill="#A61B1B")

    x0 = pad_x + 76
    y = pad_y + 72
    draw.text((x0, y), "YUGABYTE CONTEXTCON · THEME 03: AGENTIC FRAUD DETECTION", fill="#A61B1B", font=F_MONO_BOLD)
    y += 56
    draw.text((x0, y), "CrossTrail", fill="#14191F", font=F_SERIF_H1)
    y += 96
    draw.text(
        (x0, y),
        "Cross-channel account-takeover defense powered by Yugabyte Meko",
        fill="#27313C",
        font=F_SERIF_H2,
    )
    y += 46
    draw.text(
        (x0, y),
        "collective memory, dual governed datapacks, live Gemini adjudication, and PostgreSQL 16.",
        fill="#4E5B69",
        font=F_SERIF_H2,
    )
    y += 88

    # Rule divider
    draw.line((x0, y, W - pad_x - 76, y), fill="#D8DEE6", width=2)
    y += 44

    # 4 Verified metric tiles (2x2 or 4x1 row)
    metrics = [
        ("ATTACKS BLOCKED", "8 / 8 (100%)", "Isolated baseline: 0 / 8"),
        ("FUNDS PROTECTED", "$162,900", "0 / 4 benign false freezes"),
        ("MEKO TOKEN SAVINGS", "92.8% saved", "25,000 sent vs 347,000 raw"),
        ("LIVE LLM SAVINGS", "90.8% saved", "18 / 18 live Gemini calls"),
    ]
    box_w = (W - pad_x - 76 - x0 - 3 * 22) // 4
    box_h = 166
    for i, (label, big, sub) in enumerate(metrics):
        bx = x0 + i * (box_w + 22)
        draw.rectangle((bx, y, bx + box_w, y + box_h), fill="#F8FAFC", outline="#CBD2D9", width=2)
        if i == 0:
            draw.rectangle((bx, y, bx + box_w, y + 6), fill="#A61B1B")
        draw.text((bx + 22, y + 22), label, fill="#52606D", font=F_MONO_SM)
        draw.text((bx + 22, y + 58), big, fill="#14191F", font=resolve_font(["WorkSans-Bold.ttf", "DejaVuSans-Bold.ttf"], 34))
        draw.text((bx + 22, y + 116), sub, fill="#4E5B69", font=F_MONO_SM)

    y += box_h + 52
    draw.text(
        (x0, y),
        "5 Channel Agents · 2 Governed Datapacks · 1,800 Events · 169 Live Meko MCP Calls (0 Failed) · Crash & Resume Verified",
        fill="#3E4C59",
        font=F_MONO_BOLD,
    )
    return im


def render_meko_dual_stage() -> Image.Image:
    im = Image.new("RGB", (W, STAGE_H), "#F2F4F6")
    draw = ImageDraw.Draw(im)
    draw.text((64, 34), "Live Yugabyte Meko 1.20261215.0 Native Dashboard (http://127.0.0.1:7777)", fill="#14191F", font=resolve_font(["WorkSans-Bold.ttf", "DejaVuSans-Bold.ttf"], 28))
    draw.text((64, 72), "Two separate governed datapacks inside project crosstrail-ato-defense: 98% saved on raw signals, 90% saved on confirmed intel.", fill="#4E5B69", font=F_SANS_REG)

    left = Image.open(SHOTS / "meko-raw-signals-dashboard.png").convert("RGB")
    right = Image.open(SHOTS / "meko-native-dashboard.png").convert("RGB")

    gap = 28
    margin_x = 52
    card_w = (W - 2 * margin_x - gap) // 2
    top_y = 122
    card_h = STAGE_H - top_y - 44

    for idx, (img, title, accent) in enumerate([
        (left, "Datapack 1: crosstrail-raw-signals (98% saved · 19 memories · 98.9% filtered)", "#14191F"),
        (right, "Datapack 2: crosstrail-confirmed-intel (90% saved · 4 docs · 6 promoted · 12 artifacts)", "#A61B1B"),
    ]):
        cx = margin_x + idx * (card_w + gap)
        draw.rectangle((cx, top_y, cx + card_w, top_y + card_h), fill="#FFFFFF", outline="#CBD2D9", width=2)
        draw.rectangle((cx, top_y, cx + card_w, top_y + 44), fill=accent)
        draw.text((cx + 16, top_y + 12), title, fill="#FFFFFF", font=F_MONO_SM)

        inner_w = card_w - 20
        inner_h = card_h - 64
        scale = min(inner_w / img.width, inner_h / img.height)
        nw, nh = int(img.width * scale), int(img.height * scale)
        resized = img.resize((nw, nh), Image.Resampling.LANCZOS)
        ox = cx + 10 + (inner_w - nw) // 2
        oy = top_y + 54 + (inner_h - nh) // 2
        im.paste(resized, (ox, oy))
    return im


def snap_html_stage(html_src: str, out_png: Path, inject_js: str):
    tmp_html = DOCS / f".tmp-vid-{out_png.stem}.html"
    try:
        patched = html_src.replace(
            "</head>",
            "<style>*,*::before,*::after{transition:none!important;animation:none!important;}</style></head>",
        )
        head, tail = patched.rsplit("</body>", 1)
        hook = f"<script>window.addEventListener('load', () => setTimeout(() => {{ {inject_js} }}, 140));</script>"
        tmp_html.write_text(head + hook + "</body>" + tail, encoding="utf-8")
        subprocess.run(
            [
                "google-chrome",
                "--headless=new",
                "--no-sandbox",
                "--disable-gpu",
                f"--window-size={W},{STAGE_H}",
                "--hide-scrollbars",
                "--virtual-time-budget=2500",
                f"--screenshot={out_png}",
                f"file://{tmp_html.resolve()}",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    finally:
        if tmp_html.exists():
            tmp_html.unlink()


def render_bottom_bar(index: int, total: int, caption: str, dark_bar: bool) -> Image.Image:
    bar = Image.new("RGB", (W, BAR_H), "#14191F" if dark_bar else "#FFFFFF")
    draw = ImageDraw.Draw(bar)

    rule_col = "#36414D" if dark_bar else "#CBD2D9"
    text_col = "#F2F1EC" if dark_bar else "#14191F"
    muted_col = "#9FB0C0" if dark_bar else "#52606D"

    draw.line((0, 0, W, 0), fill=rule_col, width=2)
    draw.rectangle((0, 0, 8, BAR_H), fill="#A61B1B")

    badge = f"{index:02d}/{total:02d}"
    draw.rectangle((28, 18, 108, 56), fill="#A61B1B")
    draw.text((40, 26), badge, fill="#FFFFFF", font=F_MONO_BOLD)

    draw.text((130, 23), caption, fill=text_col, font=F_SANS_BOLD)
    brand = "CrossTrail · Yugabyte Meko + PG16"
    bbox = draw.textbbox((0, 0), brand, font=F_MONO_SM)
    bw = bbox[2] - bbox[0]
    draw.text((W - bw - 34, 27), brand, fill=muted_col, font=F_MONO_SM)
    return bar


def format_srt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    hrs, rem = divmod(ms, 3_600_000)
    mins, rem = divmod(rem, 60_000)
    secs, millis = divmod(rem, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{millis:03d}"


def main():
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    html_src = (DOCS / "index.html").read_text(encoding="utf-8")
    tmp = Path(tempfile.mkdtemp(prefix="crosstrail-vid-"))

    try:
        clips = []
        srt_entries = []
        cursor = 0.0
        total = len(SCENES)

        for idx, sc in enumerate(SCENES, start=1):
            print(f"[{idx}/{total}] Preparing scene {sc['id']}...", flush=True)
            stage_png = tmp / f"{sc['id']}_stage.png"
            if sc["mode"] == "title":
                stage_im = render_title_stage()
            elif sc["mode"] == "meko_dual":
                stage_im = render_meko_dual_stage()
            else:
                snap_html_stage(html_src, stage_png, sc["inject"])
                stage_im = Image.open(stage_png).convert("RGB").resize((W, STAGE_H), Image.Resampling.LANCZOS)

            full_frame = Image.new("RGB", (W, H), "#111316" if sc["dark_bar"] else "#FFFFFF")
            full_frame.paste(stage_im, (0, 0))
            full_frame.paste(render_bottom_bar(idx, total, sc["caption"], sc["dark_bar"]), (0, STAGE_H))
            frame_png = tmp / f"{sc['id']}_frame.png"
            full_frame.save(frame_png, "PNG")

            wav_path = tmp / f"{sc['id']}.wav"
            cache_dir = Path(os.environ.get("CROSSTRAIL_TTS_CACHE", "")) if os.environ.get("CROSSTRAIL_TTS_CACHE") else None
            cached_wav = (cache_dir / f"{sc['id']}.wav") if cache_dir else None
            if cached_wav and cached_wav.exists():
                import shutil as _sh
                _sh.copy2(cached_wav, wav_path)
                with wave.open(str(wav_path), "rb") as wf:
                    speech_dur = wf.getnframes() / float(wf.getframerate())
                clip_dur = round(speech_dur + 1.0, 2)
                print(f"    TTS cached: {speech_dur:.2f}s -> clip {clip_dur:.2f}s", flush=True)
            elif api_key:
                if idx > 1:
                    time.sleep(3.6)  # Keep comfortably below Gemini TTS RPM limit
                speech_dur = synthesize_tts_wav(sc["narration"], wav_path, api_key)
                if cached_wav:
                    cache_dir.mkdir(parents=True, exist_ok=True)
                    import shutil as _sh
                    _sh.copy2(wav_path, cached_wav)
                clip_dur = round(speech_dur + 1.0, 2)
                print(f"    TTS OK: {speech_dur:.2f}s -> clip {clip_dur:.2f}s", flush=True)
            else:
                clip_dur = 8.0
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
                        "-t", str(clip_dur), str(wav_path),
                    ],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )

            # Pad audio cleanly with 0.35s lead-in and tail silence so transitions breathe naturally
            padded_wav = tmp / f"{sc['id']}_pad.wav"
            subprocess.run(
                [
                    "ffmpeg", "-y", "-i", str(wav_path),
                    "-af", f"adelay=350|350,apad=whole_dur={clip_dur}",
                    "-ar", "48000", "-ac", "2", str(padded_wav),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            # Encode pixel-sharp 1:1 1920x1080 30fps segment (zero resampling blur on monospace SQL & UI labels)
            seg_mp4 = tmp / f"{sc['id']}.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-y",
                    "-framerate", str(FPS), "-loop", "1", "-i", str(frame_png),
                    "-i", str(padded_wav),
                    "-vf", f"fps={FPS},format=yuv420p",
                    "-c:v", "libx264", "-preset", "fast", "-crf", "22", "-tune", "stillimage", "-pix_fmt", "yuv420p",
                    "-c:a", "aac", "-b:a", "128k",
                    "-t", str(clip_dur), "-shortest",
                    str(seg_mp4),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

            clips.append((seg_mp4, clip_dur))
            start_t = cursor + 0.30
            end_t = cursor + clip_dur - 0.30
            srt_entries.append((idx, start_t, end_t, sc["narration"]))
            cursor += clip_dur - XFADE

        # Concatenate segments with smooth crossfades (video xfade + audio acrossfade)
        inputs = []
        for seg, _ in clips:
            inputs.extend(["-i", str(seg)])

        v_filters = []
        a_filters = []
        prev_v = "[0:v]"
        prev_a = "[0:a]"
        offset = clips[0][1] - XFADE
        for i in range(1, len(clips)):
            out_v = f"[v{i}]" if i < len(clips) - 1 else "[vout]"
            out_a = f"[a{i}]" if i < len(clips) - 1 else "[aout]"
            v_filters.append(f"{prev_v}[{i}:v]xfade=transition=fade:duration={XFADE}:offset={offset:.3f}{out_v}")
            a_filters.append(f"{prev_a}[{i}:a]acrossfade=d={XFADE}:c1=tri:c2=tri{out_a}")
            prev_v = out_v
            prev_a = out_a
            offset += clips[i][1] - XFADE

        filter_complex = ";".join(v_filters + a_filters)
        subprocess.run(
            [
                "ffmpeg", "-y",
                *inputs,
                "-filter_complex", filter_complex,
                "-map", "[vout]", "-map", "[aout]",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-tune", "stillimage", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart",
                "-c:a", "aac", "-b:a", "128k",
                str(OUT_MP4),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        # Write matching SRT subtitles
        srt_lines = []
        for idx, st, en, txt in srt_entries:
            srt_lines.append(f"{idx}\n{format_srt_time(st)} --> {format_srt_time(en)}\n{txt}\n")
        OUT_SRT.write_text("\n".join(srt_lines), encoding="utf-8")

        size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
        probe = subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(OUT_MP4)],
            text=True,
        ).strip()
        print(f"DONE: {OUT_MP4} ({size_mb:.2f} MB, duration {float(probe):.1f}s) + {OUT_SRT}")
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
