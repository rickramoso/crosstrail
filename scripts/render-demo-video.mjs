#!/usr/bin/env node
/**
 * Reproducible 1080p 30fps narrated product walkthrough generator for CrossTrail.
 * Drives the real docs/index.html workbench + live Meko Cloud 2x captures inside
 * Headless Chrome via CDP, synthesizes voiceover via Gemini 2.5 Flash TTS when
 * GEMINI_API_KEY is set, and encodes H.264 + broadcast-normalized AAC with ffmpeg.
 *
 * Usage:
 *   GEMINI_API_KEY="..." node scripts/render-demo-video.mjs
 *   node scripts/render-demo-video.mjs --preview-frames   # fast contact-sheet check
 *   node scripts/render-demo-video.mjs --refresh-shots    # refresh docs/screenshots/*.png
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const SHOTS = path.join(DOCS, 'screenshots');
const OUT_MP4 = path.join(DOCS, 'CrossTrail-demo.mp4');
const OUT_SRT = path.join(DOCS, 'CrossTrail-demo.srt');

const W = 1920;
const H = 1080;
const FPS = 30;
const LEAD_IN = 0.35;
const TAIL_HOLD = 0.75;

const ARGS = new Set(process.argv.slice(2));
const PREVIEW_ONLY = ARGS.has('--preview-frames');
const REFRESH_SHOTS = ARGS.has('--refresh-shots');

const ACTS = [
  {
    id: '01-meko-cloud-hook',
    chapter: '01 / MEKO CLOUD LIVE',
    dark: false,
    narration:
      'Patient account takeovers defeat isolated fraud agents because each step looks ordinary alone. ' +
      'CrossTrail connects five agents over Yugabyte Meko Cloud and PostgreSQL 16. ' +
      'Across 1,800 events and 45 accounts, isolated agents stop zero of eight attacks. ' +
      'CrossTrail stops all eight before payout, with zero false freezes, 91 and 100 percent context relevance on Meko Cloud, and 90.8 percent fewer Gemini prompt tokens.',
  },
  {
    id: '02-atk01-relay',
    chapter: '02 / CROSS-CHANNEL SIGNAL RELAY',
    dark: false,
    narration:
      'Here is the live CrossTrail workbench on attack one, account ACC-104. ' +
      'A Warsaw residential proxy login scores 32. An unseen headless Linux device scores 34. ' +
      'Alone, neither crosses the freeze threshold, so isolated agents let an 18,400 dollar wire clear at step four. ' +
      'With Meko Cloud, the device agent pulls the prior login signal from raw-signals, checks policy playbooks, and blocks the account two steps before payout.',
  },
  {
    id: '03-atk02-promote',
    chapter: '03 / CROSS-ACCOUNT MEMORY PROMOTE',
    dark: false,
    narration:
      'When lead investigator confirms attack one, it calls memory promote to store the tactic signature in confirmed-intel. ' +
      'Later, a different customer, account ACC-119, receives a paraphrased Prague eSIM swap request. ' +
      'There are no hardcoded campaign rules in our code. ' +
      'Gemini reads the promoted tactic from Meko Cloud and blocks the 24,900 dollar wire at step two. ' +
      'The same promotion stops attack six three steps before a 28,500 dollar transfer.',
  },
  {
    id: '04-atk04-sql-join',
    chapter: '04 / POSTGRESQL JOINS INSIDE MEKO',
    dark: false,
    narration:
      'CrossTrail blends relational PostgreSQL directly into Meko context. ' +
      'Out of 1,800 events, 96.7 percent of routine traffic stays in SQL so noise never dilutes retrieval. ' +
      'On attack four, a real SQL join spots that the new beneficiary IBAN is already linked to flagged account ACC-112. ' +
      'CrossTrail passes that linked account straight into Meko metadata filters, pulls the prior fraud record, and blocks the 16,500 dollar mule transfer.',
  },
  {
    id: '05-meko-cloud-benchmark',
    chapter: '05 / MEKO CLOUD & A/B BENCHMARK',
    dark: false,
    narration:
      'Inside the live Meko Cloud portal, raw-signals holds ephemeral risk memories at 91 percent relevance and 90 percent token savings. ' +
      'Confirmed-intel holds four indexed fraud playbooks, six promoted tactics, and twelve SHA-256 dossiers at 100 percent relevance, with conversation search opt-out enabled. ' +
      'Across all 1,800 events, CrossTrail hits 100 percent precision and recall, stops attacks 2.25 steps earlier on average, protects 162,900 dollars, and cuts live Gemini prompt tokens by 90.8 percent across 25 token-usage traces.',
  },
  {
    id: '06-atk08-crash-resume',
    chapter: '06 / AUDITABILITY & CRASH RESUME',
    dark: true,
    narration:
      'Every freeze must survive an audit and a worker crash. ' +
      'Switching to night-shift mode on attack eight, CrossTrail writes a plain-English summary and a SHA-256 hashed dossier to Meko via artifact put, verified live by artifact get. ' +
      'After step two, we simulate a worker crash and drop local memory. ' +
      'Recovery reads both prior turns strictly from Meko conversation get, replays step two with zero duplicates via seed, and blocks the 19,600 dollar transfer at step three.',
  },
  {
    id: '07-simulator-handoff',
    chapter: '07 / LIVE SIMULATOR & HANDOFF',
    dark: false,
    narration:
      'Try custom fraud or benign events yourself in the Live Simulator, with zero setup, at rickramoso dot github dot io slash crosstrail. ' +
      'The full open-source repository runs on Meko Cloud, Meko Local, or YugabyteDB and Meko AMP Postgres.',
  },
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function writeWavFromPcm24k(pcmBuf, outPath) {
  const numChannels = 1;
  const sampleRate = 24000;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcmBuf.length;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  fs.writeFileSync(outPath, Buffer.concat([header, pcmBuf]));
  return dataSize / (sampleRate * 2);
}

function probeDuration(filePath) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' }
  ).trim();
  return parseFloat(out);
}

async function synthesizeGeminiTts(text, outWav, apiKey) {
  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    `gemini-2.5-flash-preview-tts:generateContent?key=${apiKey}`;

  const body = JSON.stringify({
    contents: [
      {
        parts: [
          {
            text:
              'Read aloud naturally, crisply, and steadily like a senior software engineer giving a live technical product walkthrough ' +
              '(standard American English, clear pacing, calm confidence, no hype): ' +
              text,
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } },
      },
    },
  });

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 200)}`);
      }
      const data = await resp.json();
      const b64 = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!b64) throw new Error('Missing inline audio payload from Gemini TTS');
      const pcm = Buffer.from(b64, 'base64');
      return writeWavFromPcm24k(pcm, outWav);
    } catch (err) {
      if (attempt < 4) {
        const waitMs = 6500 * (attempt + 1);
        console.log(`    TTS retry ${attempt + 1} after error (${err.message}); waiting ${waitMs}ms...`);
        await sleep(waitMs);
      } else {
        throw err;
      }
    }
  }
  throw new Error('Unreachable');
}

function estimateSpeechDuration(text) {
  const words = text.trim().split(/\s+/).length;
  return Math.max(8, Math.round((words / 2.65) * 10) / 10);
}

function formatSrtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const hrs = Math.floor(ms / 3600000);
  const rem1 = ms % 3600000;
  const mins = Math.floor(rem1 / 60000);
  const rem2 = rem1 % 60000;
  const secs = Math.floor(rem2 / 1000);
  const millis = rem2 % 1000;
  return (
    String(hrs).padStart(2, '0') + ':' +
    String(mins).padStart(2, '0') + ':' +
    String(secs).padStart(2, '0') + ',' +
    String(millis).padStart(3, '0')
  );
}

function splitCaptionChunks(text) {
  const sentences = text
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = [];
  for (const s of sentences) {
    const words = s.split(/\s+/);
    if (words.length <= 13) {
      chunks.push(words.join(' '));
      continue;
    }
    const parts = Math.ceil(words.length / 11);
    const perPart = Math.ceil(words.length / parts);
    for (let i = 0; i < words.length; i += perPart) {
      chunks.push(words.slice(i, i + perPart).join(' '));
    }
  }
  return chunks.map((line) => {
    const words = line.split(/\s+/);
    if (words.length <= 7) return line;
    const mid = Math.ceil(words.length / 2);
    return words.slice(0, mid).join(' ') + '\n' + words.slice(mid).join(' ');
  });
}

function buildSrt(timeline) {
  let idx = 1;
  const blocks = [];
  for (const act of timeline) {
    const chunks = splitCaptionChunks(act.narration);
    const weights = chunks.map((c) => Math.max(6, c.replace(/\s+/g, '').length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    let cursor = act.startSec + LEAD_IN;
    for (let i = 0; i < chunks.length; i++) {
      const segDur = (weights[i] / totalW) * act.speechDur;
      const start = cursor;
      const end = cursor + segDur;
      blocks.push(`${idx}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${chunks[i]}\n`);
      idx += 1;
      cursor = end;
    }
  }
  return blocks.join('\n');
}

function buildDirectorHtml(timeline) {
  const timelineJson = JSON.stringify(timeline);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>CrossTrail Video Director</title>
<style>
  @font-face {
    font-family: "Newsreader";
    src: url("/fonts/newsreader-latin.woff2") format("woff2");
    font-weight: 400 800;
    font-style: normal;
  }
  @font-face {
    font-family: "IBM Plex Sans";
    src: url("/fonts/ibm-plex-sans-latin.woff2") format("woff2");
    font-weight: 400 700;
    font-style: normal;
  }
  @font-face {
    font-family: "IBM Plex Mono";
    src: url("/fonts/ibm-plex-mono-400-latin.woff2") format("woff2");
    font-weight: 400;
    font-style: normal;
  }
  @font-face {
    font-family: "IBM Plex Mono";
    src: url("/fonts/ibm-plex-mono-700-latin.woff2") format("woff2");
    font-weight: 700;
    font-style: normal;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #F2F4F6;
    font-family: "IBM Plex Sans", -apple-system, sans-serif;
    color: #14191F;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
  }

  #stage {
    position: relative;
    width: 1920px;
    height: 1080px;
    overflow: hidden;
    background: #F2F4F6;
  }

  /* Layer 1: Real interactive CrossTrail workbench */
  #wb-wrap {
    position: absolute;
    inset: 0;
    opacity: 0;
    background: #F2F4F6;
    overflow: hidden;
  }
  #wb-camera {
    position: absolute;
    top: 0;
    left: 0;
    width: 1920px;
    height: 1080px;
    transform-origin: 0 0;
    will-change: transform;
  }
  #wb {
    width: 1920px;
    height: 1080px;
    border: 0;
    display: block;
    background: #F2F4F6;
  }

  /* Focus spotlight dim ring on workbench (subtle Swiss framing) */
  #wb-vignette {
    position: absolute;
    inset: 0;
    pointer-events: none;
    box-shadow: inset 0 0 0 1px rgba(20, 25, 31, 0.08);
  }

  /* Layer 2: Authored Swiss Clearinghouse Editorial Scenes */
  .ed-scene {
    position: absolute;
    inset: 0;
    opacity: 0;
    pointer-events: none;
    background: #F2F4F6;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 58px 84px 54px;
  }

  .ed-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    border-bottom: 1px solid #C5CDD6;
    padding-bottom: 16px;
  }
  .ed-brand {
    display: flex;
    align-items: center;
    gap: 14px;
    font-family: "Newsreader", Georgia, serif;
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: #14191F;
  }
  .ed-meta {
    font-family: "IBM Plex Mono", monospace;
    font-size: 16px;
    font-weight: 600;
    color: #46505B;
    letter-spacing: 0.02em;
  }

  .ed-foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid #C5CDD6;
    padding-top: 16px;
    font-family: "IBM Plex Mono", monospace;
    font-size: 15px;
    color: #46505B;
  }

  /* Opener scene */
  #ed-opener .opener-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 32px;
  }
  #ed-opener .opener-kicker {
    font-family: "IBM Plex Mono", monospace;
    font-size: 17px;
    font-weight: 700;
    color: #A61B1B;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  #ed-opener h1 {
    font-family: "Newsreader", Georgia, serif;
    font-size: 86px;
    font-weight: 700;
    line-height: 1.04;
    letter-spacing: -0.03em;
    color: #14191F;
    max-width: 1460px;
  }
  #ed-opener .opener-sub {
    font-size: 27px;
    line-height: 1.45;
    color: #46505B;
    max-width: 1180px;
  }
  .opener-rule {
    height: 2px;
    background: #14191F;
    transform-origin: left center;
    transform: scaleX(0);
  }
  .opener-relay {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 18px;
    margin-top: 8px;
  }
  .or-cell {
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 6px;
    padding: 20px 22px;
    transition: none;
  }
  .or-cell.is-stop {
    background: #FCECEC;
    border: 2px solid #A61B1B;
  }
  .or-cell.is-halted {
    background: #E6EAEF;
    border: 1px dashed #5C6773;
  }
  .or-top {
    display: flex;
    justify-content: space-between;
    font-family: "IBM Plex Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    color: #46505B;
    margin-bottom: 10px;
  }
  .or-cell.is-stop .or-top { color: #A61B1B; }
  .or-title {
    font-size: 21px;
    font-weight: 700;
    color: #14191F;
    margin-bottom: 6px;
  }
  .or-sub {
    font-family: "IBM Plex Mono", monospace;
    font-size: 15px;
    color: #46505B;
  }
  .or-cell.is-stop .or-sub { color: #A61B1B; font-weight: 700; }

  .opener-status-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 6px;
  }
  .status-chip {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    font-family: "IBM Plex Mono", monospace;
    font-size: 16px;
    font-weight: 700;
    padding: 8px 16px;
    border-radius: 4px;
  }
  .chip-muted { background: #E6EAEF; color: #46505B; border: 1px solid #C5CDD6; }
  .chip-stop { background: #FCECEC; color: #A61B1B; border: 1.5px solid #A61B1B; }
  .chip-allow { background: #EBF7F1; color: #104E33; border: 1.5px solid #104E33; }

  /* Meko Cloud dual showcase scene (Act 1B) */
  #ed-cloud-dual .cloud-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    margin-bottom: 20px;
  }
  #ed-cloud-dual h2 {
    font-family: "Newsreader", Georgia, serif;
    font-size: 46px;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: #14191F;
  }
  #ed-cloud-dual .cloud-sub {
    font-size: 21px;
    color: #46505B;
    margin-top: 6px;
  }
  .cloud-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 26px;
    flex: 1;
    min-height: 0;
    align-items: stretch;
  }
  .cloud-folio {
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 8px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .cloud-folio-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 13px 18px;
    background: #14191F;
    color: #F2F1EC;
    font-family: "IBM Plex Mono", monospace;
    font-size: 14px;
    font-weight: 700;
  }
  .cloud-folio.is-crimson .cloud-folio-bar {
    background: #A61B1B;
  }
  .cloud-folio-imgwrap {
    flex: 1;
    overflow: hidden;
    background: #FFFFFF;
    position: relative;
    padding: 10px 12px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cloud-folio-imgwrap img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    object-position: center center;
    display: block;
    transform-origin: 50% 50%;
  }
  .cloud-metric-strip {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    margin-top: 18px;
  }
  .cm-box {
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 6px;
    padding: 14px 18px;
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .cm-box span {
    font-family: "IBM Plex Mono", monospace;
    font-size: 13px;
    font-weight: 600;
    color: #46505B;
    text-transform: uppercase;
  }
  .cm-box strong {
    font-family: "Newsreader", Georgia, serif;
    font-size: 28px;
    font-weight: 700;
    color: #14191F;
  }
  .cm-box strong.accent { color: #A61B1B; }
  .cm-box strong.allow { color: #104E33; }

  /* Meko Cloud deep single-stage showcase (Act 5A) */
  #ed-cloud-deep {
    padding: 44px 70px 44px;
  }
  .deep-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-bottom: 18px;
  }
  .deep-head h2 {
    font-family: "Newsreader", Georgia, serif;
    font-size: 40px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .deep-stage {
    position: relative;
    flex: 1;
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 8px;
    overflow: hidden;
  }
  .deep-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    object-position: center top;
    background: #FFFFFF;
    transform-origin: 50% 42%;
  }

  /* Closing Ledger (Act 7B) */
  #ed-outro .outro-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 1.2fr 0.8fr;
    gap: 56px;
    align-items: center;
  }
  #ed-outro h1 {
    font-family: "Newsreader", Georgia, serif;
    font-size: 74px;
    font-weight: 700;
    line-height: 1.06;
    letter-spacing: -0.03em;
    margin-bottom: 22px;
  }
  #ed-outro .outro-lead {
    font-size: 25px;
    line-height: 1.48;
    color: #46505B;
    margin-bottom: 30px;
    max-width: 960px;
  }
  .outro-stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
  }
  .os-tile {
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 6px;
    padding: 18px 20px;
  }
  .os-tile.primary {
    border-top: 3px solid #A61B1B;
  }
  .os-tile span {
    display: block;
    font-family: "IBM Plex Mono", monospace;
    font-size: 13px;
    font-weight: 700;
    color: #46505B;
    text-transform: uppercase;
    margin-bottom: 8px;
  }
  .os-tile strong {
    display: block;
    font-family: "Newsreader", Georgia, serif;
    font-size: 38px;
    font-weight: 700;
    color: #14191F;
    line-height: 1.05;
  }
  .os-tile small {
    display: block;
    font-family: "IBM Plex Mono", monospace;
    font-size: 13px;
    color: #46505B;
    margin-top: 8px;
  }
  .outro-urls {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .url-card {
    background: #FFFFFF;
    border: 1px solid #C5CDD6;
    border-radius: 8px;
    padding: 26px 28px;
  }
  .url-card.featured {
    border: 2px solid #14191F;
  }
  .url-card span {
    display: block;
    font-family: "IBM Plex Mono", monospace;
    font-size: 13px;
    font-weight: 700;
    color: #A61B1B;
    text-transform: uppercase;
    margin-bottom: 8px;
  }
  .url-card strong {
    display: block;
    font-family: "IBM Plex Mono", monospace;
    font-size: 24px;
    font-weight: 700;
    color: #14191F;
    margin-bottom: 8px;
  }
  .url-card p {
    font-size: 17px;
    line-height: 1.42;
    color: #46505B;
  }

  /* Brief Swiss chapter tag (bottom-left, never overlaps navbar brand) */
  #chapter-tag {
    position: absolute;
    bottom: 28px;
    left: 28px;
    z-index: 40;
    background: #14191F;
    color: #F2F1EC;
    border: 1px solid #373E47;
    border-left: 4px solid #A61B1B;
    border-radius: 4px;
    padding: 9px 16px;
    font-family: "IBM Plex Mono", monospace;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.04em;
    opacity: 0;
    box-shadow: 0 10px 24px rgba(20, 25, 31, 0.18);
    pointer-events: none;
  }

  /* Precision editorial proof callout (placed strictly in non-overlapping margin) */
  #proof-callout {
    position: absolute;
    right: 30px;
    bottom: 28px;
    z-index: 42;
    max-width: 500px;
    background: #FFFFFF;
    color: #14191F;
    border: 1.5px solid #14191F;
    border-left: 5px solid #A61B1B;
    border-radius: 6px;
    padding: 14px 18px;
    box-shadow: 0 14px 34px rgba(20, 25, 31, 0.16);
    opacity: 0;
    pointer-events: none;
  }
  #proof-callout.is-dark {
    background: #191D22;
    color: #F2F1EC;
    border-color: #5C6773;
    border-left-color: #F06A64;
    box-shadow: 0 14px 34px rgba(0, 0, 0, 0.42);
  }
  #proof-callout .pc-kicker {
    font-family: "IBM Plex Mono", monospace;
    font-size: 12px;
    font-weight: 700;
    color: #A61B1B;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    margin-bottom: 5px;
  }
  #proof-callout.is-dark .pc-kicker { color: #F06A64; }
  #proof-callout .pc-text {
    font-size: 16.5px;
    font-weight: 600;
    line-height: 1.38;
  }

  /* Authored Stageshow pointer cursor + subtle ink ripple */
  #cursor {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 60;
    width: 30px;
    height: 30px;
    pointer-events: none;
    opacity: 0;
    transform-origin: 4px 3px;
    filter: drop-shadow(0 3px 6px rgba(20, 25, 31, 0.28));
  }
  #click-ripple {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 55;
    width: 44px;
    height: 44px;
    margin: -22px 0 0 -22px;
    border-radius: 50%;
    border: 2.5px solid #A61B1B;
    opacity: 0;
    pointer-events: none;
  }
</style>
</head>
<body>
<div id="stage">
  <!-- LAYER 1: LIVE INTERACTIVE WORKBENCH -->
  <div id="wb-wrap">
    <div id="wb-camera">
      <iframe id="wb" src="/index.html"></iframe>
    </div>
    <div id="wb-vignette"></div>
  </div>

  <!-- LAYER 2A: ACT 1 OPENER -->
  <section id="ed-opener" class="ed-scene">
    <header class="ed-top">
      <div class="ed-brand">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
          <path d="M2.5 7.5H11L14.5 16.5H18" stroke="#14191F" stroke-width="2.1" stroke-linecap="square"/>
          <path d="M2.5 16.5H8.5L11.5 7.5H18" stroke="#14191F" stroke-width="2.1" stroke-linecap="square" opacity="0.55"/>
          <rect x="19.5" y="4" width="2.6" height="16" fill="#A61B1B"/>
        </svg>
        <span>CrossTrail</span>
      </div>
      <div class="ed-meta">YUGABYTE CONTEXTCON · THEME 03: REMEMBER THE ATTACKER</div>
    </header>

    <div class="opener-body">
      <div class="opener-kicker">LIVE ON YUGABYTE MEKO CLOUD (MCP 3.2.4) + POSTGRESQL 16 + GEMINI</div>
      <h1>Stop multi-channel account takeovers before the wire leaves.</h1>
      <p class="opener-sub">
        Five specialized channel agents share governed risk signals across two Meko Cloud datapacks, blend relational SQL mule-ring joins into context filters, and produce SHA-256 audit dossiers.
      </p>
      <div id="opener-rule" class="opener-rule"></div>

      <div class="opener-relay">
        <div id="or-1" class="or-cell">
          <div class="or-top"><span>01 / LOGIN AGENT</span><span>SCORE 32</span></div>
          <div class="or-title">Warsaw residential proxy</div>
          <div class="or-sub">memory_add -> raw-signals</div>
        </div>
        <div id="or-2" class="or-cell">
          <div class="or-top"><span id="or-2-tag">02 / DEVICE AGENT</span><span id="or-2-score">SCORE 34</span></div>
          <div class="or-title">Unseen headless Linux</div>
          <div id="or-2-sub" class="or-sub">Isolated: ALLOW (below threshold)</div>
        </div>
        <div id="or-3" class="or-cell">
          <div class="or-top"><span id="or-3-tag">03 / SUPPORT AGENT</span><span id="or-3-score">SCORE 40</span></div>
          <div class="or-title">Roaming SIM 2FA downgrade</div>
          <div id="or-3-sub" class="or-sub">Isolated: ALLOW (no prior trail)</div>
        </div>
        <div id="or-4" class="or-cell">
          <div class="or-top"><span id="or-4-tag">04 / WIRE AGENT</span><span id="or-4-score">$18,400</span></div>
          <div class="or-title">New IBAN outbound transfer</div>
          <div id="or-4-sub" class="or-sub">Isolated: ALLOW (funds drained)</div>
        </div>
      </div>

      <div class="opener-status-row">
        <span id="opener-iso-chip" class="status-chip chip-muted">Isolated baseline: 0 / 8 attacks stopped ($162,900 lost)</span>
        <span id="opener-meko-chip" class="status-chip chip-stop" style="opacity:0">Meko Cloud collective memory: 8 / 8 stopped (+2.25 steps early · 0 / 4 false freezes)</span>
      </div>
    </div>

    <footer class="ed-foot">
      <span>1,800 synthetic events · 45 accounts · 181/181 Meko Cloud MCP calls OK</span>
      <span>github.com/rickramoso/crosstrail · rickramoso.github.io/crosstrail</span>
    </footer>
  </section>

  <!-- LAYER 2B: ACT 1 LIVE MEKO CLOUD DUAL SHOWCASE -->
  <section id="ed-cloud-dual" class="ed-scene">
    <div class="cloud-head">
      <div>
        <h2>Verified live on Yugabyte Meko Cloud (MCP 3.2.4)</h2>
        <p class="cloud-sub">Two separate governed datapacks inside project crosstrail-ato-defense with 91% and 100% measured Context Quality.</p>
      </div>
      <span class="status-chip chip-allow">181 / 181 MCP CALLS · 0 FAILED</span>
    </div>

    <div class="cloud-pair">
      <div class="cloud-folio">
        <div class="cloud-folio-bar">
          <span>DATAPACK 1 / crosstrail-raw-signals</span>
          <span>91% RELEVANT · 90% SAVED · 83% STRONG MATCH</span>
        </div>
        <div class="cloud-folio-imgwrap">
          <img id="cloud-img-raw" src="/screenshots/meko-cloud-dashboard.png" alt="Meko Cloud raw-signals datapack">
        </div>
      </div>
      <div class="cloud-folio is-crimson">
        <div class="cloud-folio-bar">
          <span>DATAPACK 2 / confirmed-intel (opt-out: true)</span>
          <span>100% RELEVANT · 88% SAVED · 4 PLAYBOOKS</span>
        </div>
        <div class="cloud-folio-imgwrap">
          <img id="cloud-img-intel" src="/screenshots/meko-cloud-intel-dashboard.png" alt="Meko Cloud confirmed-intel datapack">
        </div>
      </div>
    </div>

    <div class="cloud-metric-strip">
      <div class="cm-box"><span>Attacks stopped</span><strong class="accent">8 / 8</strong></div>
      <div class="cm-box"><span>Precision / Recall</span><strong class="allow">100% / 100%</strong></div>
      <div class="cm-box"><span>Meko Cloud relevance</span><strong>91% / 100%</strong></div>
      <div class="cm-box"><span>Gemini prompt savings</span><strong class="allow">90.8%</strong></div>
    </div>
  </section>

  <!-- LAYER 2C: ACT 5 LIVE MEKO CLOUD COLLECTIVE LEARNING -->
  <section id="ed-cloud-deep" class="ed-scene">
    <div class="deep-head">
      <h2 id="deep-title">Meko Cloud: confirmed-intel datapack at 100% Context Quality</h2>
      <span id="deep-badge" class="status-chip chip-allow">conversation_search_opt_out: true</span>
    </div>
    <div class="deep-stage">
      <img id="deep-img-1" class="deep-img" src="/screenshots/meko-cloud-intel-dashboard.png" alt="Meko Cloud confirmed-intel overview">
      <img id="deep-img-2" class="deep-img" src="/screenshots/meko-cloud-collective-learning.png" alt="Meko Cloud collective learning and 4 indexed playbooks" style="opacity:0">
    </div>
  </section>

  <!-- LAYER 2D: ACT 7 CLOSING LEDGER -->
  <section id="ed-outro" class="ed-scene">
    <header class="ed-top">
      <div class="ed-brand">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
          <path d="M2.5 7.5H11L14.5 16.5H18" stroke="#14191F" stroke-width="2.1" stroke-linecap="square"/>
          <path d="M2.5 16.5H8.5L11.5 7.5H18" stroke="#14191F" stroke-width="2.1" stroke-linecap="square" opacity="0.55"/>
          <rect x="19.5" y="4" width="2.6" height="16" fill="#A61B1B"/>
        </svg>
        <span>CrossTrail</span>
      </div>
      <div class="ed-meta">OPEN SOURCE (APACHE-2.0) · ZERO-SETUP LIVE DEMO</div>
    </header>

    <div class="outro-grid">
      <div>
        <h1>Every attack stopped early. Every decision auditable.</h1>
        <p class="outro-lead">
          SQL mule-ring joins feed Meko metadata filters, promoted tactics stop paraphrased fraud rings across accounts, and conversation traces survive worker crashes with zero duplicates.
        </p>
        <div class="outro-stats">
          <div class="os-tile primary">
            <span>Attacks blocked</span>
            <strong>8 / 8</strong>
            <small>+2.25 steps early · 0/4 FP</small>
          </div>
          <div class="os-tile">
            <span>Meko Cloud quality</span>
            <strong>91% / 100%</strong>
            <small>181/181 MCP calls · 0 failed</small>
          </div>
          <div class="os-tile">
            <span>Gemini savings</span>
            <strong>90.8%</strong>
            <small>8,712 vs 94,438 tokens · 25 traces</small>
          </div>
        </div>
      </div>

      <div class="outro-urls">
        <div class="url-card featured">
          <span>Interactive Workbench (Zero Setup)</span>
          <strong>rickramoso.github.io/crosstrail</strong>
          <p>Inspect all 12 cases, blended SQL queries, SHA-256 dossiers, and run live simulator probes in your browser.</p>
        </div>
        <div class="url-card">
          <span>Public GitHub Repository</span>
          <strong>github.com/rickramoso/crosstrail</strong>
          <p>Run locally with npm run benchmark against Meko Cloud, Meko Local, or YugabyteDB / Meko AMP Postgres.</p>
        </div>
      </div>
    </div>

    <footer class="ed-foot">
      <span>Ricardo Ramos (@rickramoso) · Yugabyte ContextCon 2026</span>
      <span>Theme 03: Remember the Attacker · Theme 07 Auditability · Theme 08 Token Efficiency</span>
    </footer>
  </section>

  <!-- OVERLAYS: BRIEF CHAPTER TAG, PRECISION CALLOUT, AUTHORED CURSOR -->
  <div id="chapter-tag"></div>
  <div id="proof-callout">
    <div class="pc-kicker" id="pc-kicker"></div>
    <div class="pc-text" id="pc-text"></div>
  </div>
  <div id="click-ripple"></div>
  <svg id="cursor" viewBox="0 0 28 28" fill="none">
    <path d="M4.5 2.5L22.5 14.2L14.2 15.6L10.4 23.5L4.5 2.5Z" fill="#14191F" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
  </svg>
</div>

<script>
const TIMELINE = ${timelineJson};

function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeInOut(t) { t = clamp01(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
function easeOut(t) { t = clamp01(t); return 1 - Math.pow(1 - t, 3); }
function windowAlpha(t, t0, t1, fadeIn = 0.35, fadeOut = 0.35) {
  if (t < t0 || t > t1) return 0;
  const aIn = fadeIn > 0 ? easeOut((t - t0) / fadeIn) : 1;
  const aOut = fadeOut > 0 ? easeOut((t1 - t) / fadeOut) : 1;
  return Math.min(aIn, aOut);
}

const wb = document.getElementById('wb');
const wbWrap = document.getElementById('wb-wrap');
const wbCam = document.getElementById('wb-camera');
const edOpener = document.getElementById('ed-opener');
const edCloudDual = document.getElementById('ed-cloud-dual');
const edCloudDeep = document.getElementById('ed-cloud-deep');
const edOutro = document.getElementById('ed-outro');
const chapterTag = document.getElementById('chapter-tag');
const proofCallout = document.getElementById('proof-callout');
const pcKicker = document.getElementById('pc-kicker');
const pcText = document.getElementById('pc-text');
const cursorEl = document.getElementById('cursor');
const rippleEl = document.getElementById('click-ripple');

let wbDoc = null;
let wbWin = null;
const firedCues = new Set();
let lastStateSig = '';

function initWorkbenchRefs() {
  wbDoc = wb.contentDocument;
  wbWin = wb.contentWindow;
  if (wbDoc && !wbDoc.getElementById('director-injected-css')) {
    const st = wbDoc.createElement('style');
    st.id = 'director-injected-css';
    st.textContent =
      'html,body{scroll-behavior:auto!important;}' +
      '::-webkit-scrollbar{width:8px;height:8px;}' +
      '::-webkit-scrollbar-thumb{background:rgba(92,103,115,0.35);border-radius:4px;}';
    wbDoc.head.appendChild(st);
  }
}

function getElCenter(selector) {
  if (!wbDoc) return { x: 960, y: 540 };
  const el = wbDoc.querySelector(selector);
  if (!el) return { x: 960, y: 540 };
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5, rect: r };
}

function fireOnce(key, fn) {
  if (firedCues.has(key)) return false;
  firedCues.add(key);
  fn();
  return true;
}

function setTheme(wantDark) {
  if (!wbDoc) return;
  const isDark = wbDoc.documentElement.getAttribute('data-theme') === 'dark';
  if (isDark !== wantDark) {
    wbDoc.getElementById('theme-toggle')?.click();
  }
}

function setWorkbenchScroll(y) {
  if (!wbWin) return;
  wbWin.scrollTo(0, Math.round(y));
}

function setCamera(scale, focusX, focusY) {
  // Keeps (focusX, focusY) cleanly framed without exposing outside edges
  const txRaw = 960 - focusX * scale;
  const tyRaw = 540 - focusY * scale;
  const minTx = 1920 - 1920 * scale;
  const minTy = 1080 - 1080 * scale;
  const tx = Math.min(0, Math.max(minTx, txRaw));
  const ty = Math.min(0, Math.max(minTy, tyRaw));
  wbCam.style.transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0) scale(' + scale.toFixed(4) + ')';
}

function setCursor(x, y, opacity, press = 0, ripple = 0) {
  cursorEl.style.opacity = opacity.toFixed(3);
  const sc = 1 - 0.14 * press;
  cursorEl.style.transform = 'translate3d(' + (x - 4).toFixed(1) + 'px,' + (y - 3).toFixed(1) + 'px,0) scale(' + sc.toFixed(3) + ')';
  if (ripple > 0.001 && ripple < 0.999) {
    const rScale = 0.45 + 1.15 * easeOut(ripple);
    const rAlpha = (1 - ripple) * 0.85;
    rippleEl.style.opacity = rAlpha.toFixed(3);
    rippleEl.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + rScale.toFixed(3) + ')';
  } else {
    rippleEl.style.opacity = '0';
  }
}

function showCallout(alpha, kicker, text, dark = false, pos = 'bottom-right') {
  proofCallout.style.opacity = alpha.toFixed(3);
  if (alpha > 0.01) {
    proofCallout.classList.toggle('is-dark', dark);
    pcKicker.textContent = kicker;
    pcText.textContent = text;
    if (pos === 'bottom-left') {
      proofCallout.style.top = 'auto';
      proofCallout.style.bottom = '28px';
      proofCallout.style.left = '28px';
      proofCallout.style.right = 'auto';
      proofCallout.style.maxWidth = '380px';
    } else if (pos === 'top-right') {
      proofCallout.style.top = '88px';
      proofCallout.style.bottom = 'auto';
      proofCallout.style.left = 'auto';
      proofCallout.style.right = '30px';
      proofCallout.style.maxWidth = '500px';
    } else {
      proofCallout.style.top = 'auto';
      proofCallout.style.bottom = '28px';
      proofCallout.style.left = 'auto';
      proofCallout.style.right = '30px';
      proofCallout.style.maxWidth = '500px';
    }
    const dy = (1 - alpha) * 14;
    proofCallout.style.transform = 'translate3d(0,' + dy.toFixed(1) + 'px,0)';
  }
}

function showChapter(lt, label) {
  const a = windowAlpha(lt, 0.15, 3.1, 0.3, 0.45);
  chapterTag.style.opacity = a.toFixed(3);
  if (a > 0.01) {
    chapterTag.textContent = label;
    chapterTag.style.transform = 'translate3d(' + ((1 - a) * -14).toFixed(1) + 'px,0,0)';
  }
}

// Helper for smooth pointer move + click on real workbench selector
function animatePointerClick(lt, tMove0, tClick, fromPt, selector, cueKey) {
  const target = getElCenter(selector);
  const dur = Math.max(0.25, tClick - tMove0);
  if (lt < tMove0 - 0.1) return null;
  if (lt >= tClick) {
    fireOnce(cueKey, () => {
      const el = wbDoc?.querySelector(selector);
      if (el) el.click();
    });
  }
  const tOut = tClick + 0.85;
  if (lt > tOut + 0.35) return null;
  const p = easeInOut((lt - tMove0) / dur);
  const cx = lerp(fromPt.x, target.x, p);
  const cy = lerp(fromPt.y, target.y, p) - Math.sin(p * Math.PI) * 18;
  const alphaIn = easeOut((lt - tMove0) / 0.2);
  const alphaOut = lt > tOut ? 1 - easeOut((lt - tOut) / 0.35) : 1;
  const press = lt >= tClick - 0.04 && lt <= tClick + 0.14 ? Math.sin(clamp01((lt - (tClick - 0.04)) / 0.18) * Math.PI) : 0;
  const rip = lt >= tClick && lt <= tClick + 0.42 ? (lt - tClick) / 0.42 : 0;
  setCursor(cx, cy, Math.min(alphaIn, alphaOut), press, rip);
  return { x: target.x, y: target.y };
}

window.renderFrame = function renderFrame(globalSec) {
  initWorkbenchRefs();
  let actIdx = TIMELINE.length - 1;
  for (let i = 0; i < TIMELINE.length; i++) {
    if (globalSec < TIMELINE[i].endSec) {
      actIdx = i;
      break;
    }
  }
  const act = TIMELINE[actIdx];
  const lt = Math.max(0, globalSec - act.startSec);
  const dur = act.duration;

  // Reset layers each frame
  wbWrap.style.opacity = '0';
  edOpener.style.opacity = '0';
  edCloudDual.style.opacity = '0';
  edCloudDeep.style.opacity = '0';
  edOutro.style.opacity = '0';
  chapterTag.style.opacity = '0';
  showCallout(0, '', '');
  setCursor(960, 540, 0, 0, 0);
  setCamera(1, 960, 540);

  let domActionFired = false;

  // ==================== ACT 1: OPENER + LIVE MEKO CLOUD DUAL ====================
  if (act.id === '01-meko-cloud-hook') {
    const splitT = Math.min(7.0, dur * 0.37);
    const xfade = 0.55;
    if (lt < splitT + xfade) {
      const opA = lt > splitT ? 1 - easeInOut((lt - splitT) / xfade) : 1;
      edOpener.style.opacity = opA.toFixed(3);
      const ruleP = easeOut(lt / 0.9);
      document.getElementById('opener-rule').style.transform = 'scaleX(' + ruleP.toFixed(4) + ')';

      const flip = lt >= 3.2;
      document.getElementById('or-2').className = flip ? 'or-cell is-stop' : 'or-cell';
      document.getElementById('or-2-score').textContent = flip ? 'BLOCK 85/100' : 'SCORE 34';
      document.getElementById('or-2-sub').textContent = flip ? 'Meko Cloud: BLOCKED (+2 steps early)' : 'Isolated: ALLOW (below threshold)';
      document.getElementById('or-3').className = flip ? 'or-cell is-halted' : 'or-cell';
      document.getElementById('or-3-sub').textContent = flip ? 'Halted before 2FA downgrade' : 'Isolated: ALLOW (no prior trail)';
      document.getElementById('or-4').className = flip ? 'or-cell is-halted' : 'or-cell';
      document.getElementById('or-4-sub').textContent = flip ? '$18,400 wire prevented before clearing' : 'Isolated: ALLOW (funds drained)';
      document.getElementById('opener-meko-chip').style.opacity = flip ? easeOut((lt - 3.2) / 0.4).toFixed(3) : '0';
    }
    if (lt >= splitT) {
      const dualA = easeInOut((lt - splitT) / xfade);
      edCloudDual.style.opacity = dualA.toFixed(3);
      const zoomP = easeOut((lt - splitT) / 2.2);
      const sc = lerp(1.0, 1.022, zoomP);
      document.getElementById('cloud-img-raw').style.transform = 'scale(' + sc.toFixed(4) + ')';
      document.getElementById('cloud-img-intel').style.transform = 'scale(' + sc.toFixed(4) + ')';
    }
  }

  // ==================== ACT 2: ATK-01 SIGNAL RELAY ====================
  else if (act.id === '02-atk01-relay') {
    wbWrap.style.opacity = '1';
    if (fireOnce('act2-init', () => {
      setTheme(false);
      wbDoc.getElementById('close-dossier-btn')?.click();
      wbDoc.querySelector('[data-view="walkthrough"]')?.click();
      wbDoc.querySelector('[data-subtab="timeline"]')?.click();
      setWorkbenchScroll(0);
    })) domActionFired = true;

    showChapter(lt, act.chapter);

    if (lt < 3.0) {
      animatePointerClick(lt, 0.45, 1.45, { x: 900, y: 420 }, '[data-case-id="ATK-01"]', 'act2-click-atk01');
    }

    // Smooth camera focus onto the 4-Channel Relay Strip + Verdict
    const relayRect = wbDoc?.getElementById('relay-strip')?.getBoundingClientRect();
    const fx = relayRect ? relayRect.left + relayRect.width * 0.5 : 1140;
    const fy = relayRect ? relayRect.top + relayRect.height * 0.35 : 320;
    let camScale = 1.0;
    if (lt >= 2.6 && lt < dur - 2.2) {
      const zin = easeInOut((lt - 2.6) / 1.1);
      camScale = lerp(1.0, 1.24, zin);
    } else if (lt >= dur - 2.2) {
      const zout = easeInOut((lt - (dur - 2.2)) / 1.0);
      camScale = lerp(1.24, 1.0, zout);
    }
    setCamera(camScale, fx, fy);

    const callA = windowAlpha(lt, 8.5, dur - 1.2, 0.35, 0.4);
    showCallout(
      callA,
      'ATK-01 · ACC-104 · MEKO CLOUD SIGNAL',
      'Isolated agents allowed $18,400 at Step 4. Meko Cloud combined login + device signals to BLOCK at Step 2 (risk 85/100).',
      false,
      'bottom-left'
    );
  }

  // ==================== ACT 3: ATK-02 MEMORY PROMOTE ====================
  else if (act.id === '03-atk02-promote') {
    wbWrap.style.opacity = '1';
    if (fireOnce('act3-init', () => {
      setTheme(false);
      wbDoc.querySelector('[data-view="walkthrough"]')?.click();
      setWorkbenchScroll(0);
    })) domActionFired = true;

    showChapter(lt, act.chapter);

    let lastPt = { x: 460, y: 360 };
    if (lt < 2.8) {
      const res = animatePointerClick(lt, 0.35, 1.3, lastPt, '[data-case-id="ATK-02"]', 'act3-click-atk02');
      if (res) lastPt = res;
    } else if (lt < 5.6) {
      const p0 = getElCenter('[data-case-id="ATK-02"]');
      animatePointerClick(lt, 2.85, 3.8, p0, '[data-subtab="intel"]', 'act3-click-intel');
    }

    // Smooth scroll down to Artifact & Promotion evidence once clicked
    const scrollP = lt >= 4.2 ? easeInOut((lt - 4.2) / 1.1) : 0;
    setWorkbenchScroll(scrollP * 395);

    let camScale = 1.0;
    if (lt >= 5.2 && lt < dur - 2.0) {
      camScale = lerp(1.0, 1.15, easeInOut((lt - 5.2) / 1.0));
    } else if (lt >= dur - 2.0) {
      camScale = lerp(1.15, 1.0, easeInOut((lt - (dur - 2.0)) / 0.9));
    }
    setCamera(camScale, 1280, 540);

    const callA = windowAlpha(lt, 11.5, dur - 1.1, 0.35, 0.4);
    showCallout(
      callA,
      'CROSS-ACCOUNT TTP PROMOTION (ZERO REGEXES)',
      'ATK-01 -> memory_promote -> blocks ATK-02 ($24,900) at Step 2. ATK-05 -> memory_promote -> blocks ATK-06 ($28,500) at Step 1.'
    );
  }

  // ==================== ACT 4: ATK-04 BLENDED SQL + MEKO ====================
  else if (act.id === '04-atk04-sql-join') {
    wbWrap.style.opacity = '1';
    if (fireOnce('act4-init', () => {
      setTheme(false);
      wbDoc.querySelector('[data-view="walkthrough"]')?.click();
      setWorkbenchScroll(0);
    })) domActionFired = true;

    showChapter(lt, act.chapter);

    if (lt < 2.7) {
      animatePointerClick(lt, 0.35, 1.25, { x: 960, y: 480 }, '[data-case-id="ATK-04"]', 'act4-click-atk04');
    } else if (lt < 5.5) {
      const p0 = getElCenter('[data-case-id="ATK-04"]');
      animatePointerClick(lt, 2.75, 3.7, p0, '[data-subtab="context"]', 'act4-click-context');
    }

    const scrollP = lt >= 4.1 ? easeInOut((lt - 4.1) / 1.15) : 0;
    setWorkbenchScroll(scrollP * 430);

    let camScale = 1.0;
    if (lt >= 5.2 && lt < dur - 2.0) {
      camScale = lerp(1.0, 1.16, easeInOut((lt - 5.2) / 1.0));
    } else if (lt >= dur - 2.0) {
      camScale = lerp(1.16, 1.0, easeInOut((lt - (dur - 2.0)) / 0.9));
    }
    setCamera(camScale, 1140, 530);

    const callA = windowAlpha(lt, 8.8, dur - 1.1, 0.35, 0.4);
    showCallout(
      callA,
      'BLENDED POSTGRESQL 16 + MEKO FILTERS',
      '96.7% routine traffic stays in SQL. Mule IBAN join links ACC-127 to ACC-112, feeds Meko filters, and blocks $16,500.',
      false,
      'bottom-left'
    );
  }

  // ==================== ACT 5: MEKO CLOUD PORTAL + A/B BENCHMARK ====================
  else if (act.id === '05-meko-cloud-benchmark') {
    const splitT = dur * 0.51;
    const xfade = 0.45;

    if (lt < splitT + xfade) {
      const deepA = lt > splitT ? 1 - easeInOut((lt - splitT) / xfade) : 1;
      edCloudDeep.style.opacity = deepA.toFixed(3);
      const subSplit = splitT * 0.48;
      const img2A = lt >= subSplit ? easeInOut((lt - subSplit) / 0.55) : 0;
      document.getElementById('deep-img-1').style.opacity = (1 - img2A).toFixed(3);
      document.getElementById('deep-img-2').style.opacity = img2A.toFixed(3);
      const sc1 = lerp(1.0, 1.018, easeOut(lt / 2.0));
      const sc2 = lerp(1.0, 1.018, easeOut((lt - subSplit) / 2.0));
      document.getElementById('deep-img-1').style.transform = 'scale(' + sc1.toFixed(4) + ')';
      document.getElementById('deep-img-2').style.transform = 'scale(' + sc2.toFixed(4) + ')';
      if (lt < subSplit) {
        document.getElementById('deep-title').textContent = 'Meko Cloud: confirmed-intel at 100% Context Quality & 88% token savings';
        document.getElementById('deep-badge').textContent = 'conversation_search_opt_out: true';
      } else {
        document.getElementById('deep-title').textContent = 'Meko Cloud: Collective Memory (me -> ko) & 4 Indexed Fraud Playbooks';
        document.getElementById('deep-badge').textContent = '4 KB PLAYBOOKS INDEXED · 12 COLLECTIVE MEMORIES';
      }
    }

    if (lt >= splitT) {
      const wbA = easeInOut((lt - splitT) / xfade);
      wbWrap.style.opacity = wbA.toFixed(3);
      if (fireOnce('act5-open-benchmark', () => {
        setTheme(false);
        wbDoc.querySelector('[data-view="benchmark"]')?.click();
        setWorkbenchScroll(0);
      })) domActionFired = true;

      const bLt = lt - splitT;
      const bDur = Math.max(1, dur - splitT);
      showChapter(bLt, '05 / MEASURED A/B BENCHMARK');
      let scrollY = 0;
      if (bLt >= bDur * 0.48) {
        scrollY = easeInOut((bLt - bDur * 0.48) / 1.4) * 375;
      }
      setWorkbenchScroll(scrollY);
    }
  }

  // ==================== ACT 6: NIGHT-SHIFT AUDIT + CRASH & RESUME (ATK-08) ====================
  else if (act.id === '06-atk08-crash-resume') {
    wbWrap.style.opacity = '1';
    if (fireOnce('act6-init', () => {
      wbDoc.querySelector('[data-view="walkthrough"]')?.click();
      wbDoc.querySelector('[data-case-id="ATK-08"]')?.click();
      wbDoc.querySelector('[data-subtab="timeline"]')?.click();
      setWorkbenchScroll(0);
    })) domActionFired = true;

    showChapter(lt, act.chapter);

    // Click Dark Mode toggle -> open SHA-256 dossier modal -> close -> click Trace & Resume
    if (lt < 2.2) {
      animatePointerClick(lt, 0.3, 1.1, { x: 1450, y: 180 }, '#theme-toggle', 'act6-click-dark');
    } else if (lt < 4.5) {
      const p0 = getElCenter('#theme-toggle');
      animatePointerClick(lt, 2.25, 3.3, p0, '#open-dossier-btn', 'act6-open-dossier');
    } else if (lt >= 7.6 && lt < 9.5) {
      const p0 = getElCenter('#open-dossier-btn');
      animatePointerClick(lt, 7.65, 8.5, p0, '#close-dossier-btn', 'act6-close-dossier');
    } else if (lt >= 9.6 && lt < 12.2) {
      const p0 = { x: 1120, y: 300 };
      animatePointerClick(lt, 9.65, 10.6, p0, '[data-subtab="resume"]', 'act6-click-resume');
    }

    const scrollP = lt >= 11.0 ? easeInOut((lt - 11.0) / 1.1) : 0;
    setWorkbenchScroll(scrollP * 380);

    let camScale = 1.0;
    if (lt >= 12.0 && lt < dur - 1.8) {
      camScale = lerp(1.0, 1.16, easeInOut((lt - 12.0) / 1.0));
    } else if (lt >= dur - 1.8) {
      camScale = lerp(1.16, 1.0, easeInOut((lt - (dur - 1.8)) / 0.8));
    }
    setCamera(camScale, 1140, 520);

    const callA = windowAlpha(lt, 13.0, dur - 1.0, 0.35, 0.4);
    showCallout(
      callA,
      'ATK-08 CRASH & RESUME (VERIFIED)',
      'Local memory wiped after Step 2. Rebuilt strictly from Meko conversation_get (32 + 33 = 65), 0 duplicates via seed, Step 3 BLOCK.',
      true,
      'bottom-left'
    );
  }

  // ==================== ACT 7: LIVE SIMULATOR + CLOSING LEDGER ====================
  else if (act.id === '07-simulator-handoff') {
    const splitT = Math.max(8.0, dur - 6.8);
    const xfade = 0.55;

    if (lt < splitT + xfade) {
      const wbA = lt > splitT ? 1 - easeInOut((lt - splitT) / xfade) : 1;
      wbWrap.style.opacity = wbA.toFixed(3);
      if (fireOnce('act7-init', () => {
        setTheme(false);
        wbDoc.getElementById('close-dossier-btn')?.click();
        wbDoc.querySelector('[data-view="simulator"]')?.click();
        setWorkbenchScroll(0);
      })) domActionFired = true;

      showChapter(lt, act.chapter);

      if (lt < 2.6) {
        animatePointerClick(lt, 0.3, 1.3, { x: 960, y: 260 }, '.sim-preset-btn[data-preset="mule"]', 'act7-click-preset');
      } else if (lt < 5.0) {
        const p0 = getElCenter('.sim-preset-btn[data-preset="mule"]');
        animatePointerClick(lt, 2.7, 3.7, p0, '#sim-submit-btn', 'act7-click-submit');
      }
    }

    if (lt >= splitT) {
      const outA = easeInOut((lt - splitT) / xfade);
      edOutro.style.opacity = outA.toFixed(3);
    }
  }

  // Build coarse state signature so completely static reading holds skip redundant PNG captures
  const sig = [
    act.id,
    wbWrap.style.opacity,
    wbCam.style.transform,
    edOpener.style.opacity,
    edCloudDual.style.opacity,
    document.getElementById('cloud-img-raw').style.transform,
    edCloudDeep.style.opacity,
    document.getElementById('deep-img-1').style.opacity,
    document.getElementById('deep-img-1').style.transform,
    document.getElementById('deep-img-2').style.transform,
    edOutro.style.opacity,
    chapterTag.style.opacity,
    proofCallout.style.opacity,
    proofCallout.style.transform,
    cursorEl.style.opacity,
    cursorEl.style.transform,
    rippleEl.style.opacity,
    wbWin ? Math.round(wbWin.scrollY) : 0,
    document.getElementById('opener-rule').style.transform,
    document.getElementById('opener-meko-chip').style.opacity,
    firedCues.size,
  ].join('|');

  const dirty = domActionFired || sig !== lastStateSig;
  lastStateSig = sig;
  return { dirty, actId: act.id, lt: Number(lt.toFixed(2)) };
};
</script>
</body>
</html>`;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

function startStaticServer(directorHtml) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.json': 'application/json',
  };
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/__director__.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(directorHtml);
      return;
    }
    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(DOCS, safeRel === '/' ? 'index.html' : safeRel);
    if (!full.startsWith(DOCS) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function launchChrome() {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crosstrail-chrome-'));
  const proc = spawn(
    'google-chrome',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--hide-scrollbars',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDir}`,
      `--window-size=${W},${H}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const wsBrowserUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome DevTools startup timeout')), 15000);
    proc.stderr.on('data', (chunk) => {
      buf += chunk.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}: ${buf.slice(0, 300)}`));
    });
  });

  // Fetch page target WebSocket URL
  const portMatch = wsBrowserUrl.match(/:(\d+)\//);
  const port = portMatch[1];
  const targetsResp = await fetch(`http://127.0.0.1:${port}/json/list`);
  const targets = await targetsResp.json();
  const pageTarget = targets.find((t) => t.type === 'page');
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('Could not find Chrome page target');
  }
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { proc, cdp, userDir };
}

async function refreshWorkbenchScreenshots(port, cdp) {
  console.log('Refreshing workbench screenshots from live Meko Cloud docs/index.html...');
  const shots = [
    {
      file: 'case-walkthrough-light.png',
      w: 1440,
      h: 900,
      js: `
        document.documentElement.setAttribute('data-theme', 'light');
        document.querySelector('[data-view="walkthrough"]').click();
        document.querySelector('[data-case-id="ATK-02"]').click();
        document.querySelector('[data-subtab="intel"]').click();
        window.scrollTo(0, 0);
      `,
    },
    {
      file: 'ab-benchmark-light.png',
      w: 1440,
      h: 900,
      js: `
        document.documentElement.setAttribute('data-theme', 'light');
        document.querySelector('[data-view="benchmark"]').click();
        window.scrollTo(0, 0);
      `,
    },
    {
      file: 'meko-postgres-dark.png',
      w: 1440,
      h: 900,
      js: `
        if (document.documentElement.getAttribute('data-theme') !== 'dark') document.getElementById('theme-toggle').click();
        document.querySelector('[data-view="infra"]').click();
        window.scrollTo(0, 0);
      `,
    },
    {
      file: 'mobile-walkthrough.png',
      w: 390,
      h: 844,
      js: `
        if (document.documentElement.getAttribute('data-theme') === 'dark') document.getElementById('theme-toggle').click();
        document.querySelector('[data-view="walkthrough"]').click();
        document.querySelector('[data-case-id="ATK-02"]').click();
        window.scrollTo(0, 0);
      `,
    },
  ];

  for (const s of shots) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: s.w,
      height: s.h,
      deviceScaleFactor: 1,
      mobile: s.w < 500,
    });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
    await sleep(700);
    await cdp.send('Runtime.evaluate', { expression: s.js });
    await sleep(350);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, s.file), Buffer.from(data, 'base64'));
    console.log(`  Saved ${s.file} (${s.w}x${s.h})`);
  }
}

async function main() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const cacheDir = process.env.CROSSTRAIL_TTS_CACHE || path.join(os.tmpdir(), 'crosstrail-tts-v3');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crosstrail-vid-v3-'));

  let chrome = null;
  let serverObj = null;

  try {
    // 1. Synthesize or reuse voiceover WAVs per act
    const timeline = [];
    let cursor = 0;
    const actWavs = [];

    for (let i = 0; i < ACTS.length; i++) {
      const act = ACTS[i];
      const wavPath = path.join(tmpDir, `${act.id}.wav`);
      const cached = path.join(cacheDir, `${act.id}.wav`);

      let speechDur;
      if (!PREVIEW_ONLY && !REFRESH_SHOTS && fs.existsSync(cached)) {
        fs.copyFileSync(cached, wavPath);
        speechDur = probeDuration(wavPath);
        console.log(`[TTS ${i + 1}/${ACTS.length}] Cached ${act.id}: ${speechDur.toFixed(2)}s`);
      } else if (!PREVIEW_ONLY && !REFRESH_SHOTS && apiKey) {
        if (i > 0) await sleep(3800);
        console.log(`[TTS ${i + 1}/${ACTS.length}] Synthesizing ${act.id} via Gemini TTS...`);
        speechDur = await synthesizeGeminiTts(act.narration, wavPath, apiKey);
        fs.copyFileSync(wavPath, cached);
        console.log(`    OK: ${speechDur.toFixed(2)}s`);
      } else {
        speechDur = estimateSpeechDuration(act.narration);
        if (!PREVIEW_ONLY && !REFRESH_SHOTS) {
          execFileSync('ffmpeg', [
            '-y', '-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono', '-t', String(speechDur), wavPath,
          ], { stdio: 'ignore' });
        }
      }

      const rawDur = LEAD_IN + speechDur + TAIL_HOLD;
      const frames = Math.round(rawDur * FPS);
      const duration = frames / FPS;
      timeline.push({
        ...act,
        speechDur,
        startSec: cursor,
        endSec: cursor + duration,
        duration,
        frames,
      });
      actWavs.push({ wavPath, duration, speechDur });
      cursor += duration;
    }

    const totalSec = cursor;
    const totalFrames = timeline.reduce((a, b) => a + b.frames, 0);
    console.log(`Total storyboard duration: ${totalSec.toFixed(2)}s (${totalFrames} frames @ ${FPS}fps)`);

    // 2. Start local HTTP server and headless Chrome
    const directorHtml = buildDirectorHtml(timeline);
    serverObj = await startStaticServer(directorHtml);
    chrome = await launchChrome();

    if (REFRESH_SHOTS) {
      await refreshWorkbenchScreenshots(serverObj.port, chrome.cdp);
      return;
    }

    // 3. Open cinema stage at exact 1920x1080
    await chrome.cdp.send('Emulation.setDeviceMetricsOverride', {
      width: W,
      height: H,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await chrome.cdp.send('Page.navigate', { url: `http://127.0.0.1:${serverObj.port}/__director__.html` });
    await sleep(1200);

    // Wait until iframe workbench finishes booting
    for (let w = 0; w < 30; w++) {
      const res = await chrome.cdp.send('Runtime.evaluate', {
        expression: 'Boolean(document.getElementById("wb")?.contentDocument?.getElementById("workbench-root") && !document.getElementById("wb").contentDocument.getElementById("workbench-root").hidden)',
        returnByValue: true,
      });
      if (res?.result?.value) break;
      await sleep(150);
    }

    if (PREVIEW_ONLY) {
      const previewDir = path.join(os.tmpdir(), 'crosstrail-preview-frames');
      fs.rmSync(previewDir, { recursive: true, force: true });
      fs.mkdirSync(previewDir, { recursive: true });

      // Step monotonically through key visual beats across all 7 acts
      const sampleOffsets = [
        [0, 1.8, '01a-opener-isolated'],
        [0, 4.4, '01b-opener-meko-stop'],
        [0, 10.5, '01c-meko-cloud-dual'],
        [1, 1.45, '02a-atk01-click'],
        [1, 10.5, '02b-atk01-relay-zoom'],
        [2, 1.3, '03a-atk02-click'],
        [2, 13.0, '03b-atk02-promote-callout'],
        [3, 1.25, '04a-atk04-click'],
        [3, 10.5, '04b-atk04-sql-meko-callout'],
        [4, 2.5, '05a-cloud-intel-overview'],
        [4, 8.2, '05b-cloud-collective-kb'],
        [4, 15.5, '05c-ab-benchmark'],
        [5, 5.2, '06a-dark-dossier-modal'],
        [5, 14.5, '06b-dark-crash-resume'],
        [6, 5.2, '07a-live-simulator-result'],
        [6, 13.0, '07b-closing-ledger'],
      ];

      for (const [aIdx, relSec, name] of sampleOffsets) {
        const act = timeline[aIdx];
        const t = act.startSec + Math.min(relSec, act.duration - 0.3);
        // Step through any intermediate click frames for this act so cues fire accurately
        const stepStart = act.startSec;
        for (let st = stepStart; st <= t; st += 0.25) {
          await chrome.cdp.send('Runtime.evaluate', { expression: `window.renderFrame(${st.toFixed(4)})` });
        }
        await chrome.cdp.send('Runtime.evaluate', { expression: `window.renderFrame(${t.toFixed(4)})` });
        await sleep(80);
        const { data } = await chrome.cdp.send('Page.captureScreenshot', { format: 'png' });
        const outP = path.join(previewDir, `${name}.png`);
        fs.writeFileSync(outP, Buffer.from(data, 'base64'));
        console.log(`  Preview captured: ${outP}`);
      }
      console.log(`PREVIEW_DIR=${previewDir}`);
      return;
    }

    // 4. Build broadcast-normalized combined audio track (48kHz stereo, -16 LUFS)
    const paddedWavs = [];
    for (let i = 0; i < actWavs.length; i++) {
      const { wavPath, duration } = actWavs[i];
      const padOut = path.join(tmpDir, `pad-${i}.wav`);
      const delayMs = Math.round(LEAD_IN * 1000);
      execFileSync(
        'ffmpeg',
        [
          '-y', '-i', wavPath,
          '-af', `adelay=${delayMs}|${delayMs},apad=whole_dur=${duration.toFixed(4)}`,
          '-ar', '48000', '-ac', '2',
          '-t', duration.toFixed(4),
          padOut,
        ],
        { stdio: 'ignore' }
      );
      paddedWavs.push(padOut);
    }

    const concatList = path.join(tmpDir, 'audio-concat.txt');
    fs.writeFileSync(concatList, paddedWavs.map((p) => `file '${p}'`).join('\n'));
    const masterAudio = path.join(tmpDir, 'master-audio.wav');
    execFileSync(
      'ffmpeg',
      [
        '-y', '-f', 'concat', '-safe', '0', '-i', concatList,
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-ar', '48000', '-ac', '2',
        masterAudio,
      ],
      { stdio: 'ignore' }
    );

    // 5. Pipe deterministic 30fps PNG frames straight into ffmpeg H.264 encoder
    const ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        '-framerate', String(FPS),
        '-i', 'pipe:0',
        '-i', masterAudio,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-shortest',
        OUT_MP4,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] }
    );

    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString().slice(-600); });

    let lastPngBuf = null;
    let capturedCount = 0;
    let reusedCount = 0;
    const t0 = Date.now();

    for (let f = 0; f < totalFrames; f++) {
      const sec = f / FPS;
      const evalRes = await chrome.cdp.send('Runtime.evaluate', {
        expression: `window.renderFrame(${sec.toFixed(5)})`,
        returnByValue: true,
      });
      const info = evalRes?.result?.value || { dirty: true };

      if (info.dirty || !lastPngBuf) {
        const { data } = await chrome.cdp.send('Page.captureScreenshot', { format: 'png' });
        lastPngBuf = Buffer.from(data, 'base64');
        capturedCount += 1;
      } else {
        reusedCount += 1;
      }

      if (!ff.stdin.write(lastPngBuf)) {
        await new Promise((res) => ff.stdin.once('drain', res));
      }

      if (f > 0 && f % 300 === 0) {
        const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
        const pct = ((f / totalFrames) * 100).toFixed(0);
        console.log(`  Encoded ${f}/${totalFrames} frames (${pct}%) in ${elapsed}s [live:${capturedCount}, hold:${reusedCount}]`);
      }
    }

    ff.stdin.end();
    const exitCode = await new Promise((resolve) => ff.on('close', resolve));
    if (exitCode !== 0) {
      throw new Error(`ffmpeg failed (${exitCode}): ${ffErr}`);
    }

    // 6. Write crisp 2-line English SRT captions
    fs.writeFileSync(OUT_SRT, buildSrt(timeline), 'utf8');

    const sizeMb = (fs.statSync(OUT_MP4).size / (1024 * 1024)).toFixed(2);
    const durFinal = probeDuration(OUT_MP4);
    console.log(
      `DONE: ${OUT_MP4} (${sizeMb} MB, ${durFinal.toFixed(1)}s, liveFrames=${capturedCount}, holdFrames=${reusedCount}) + ${OUT_SRT}`
    );
  } finally {
    if (chrome) {
      chrome.cdp.close();
      try { chrome.proc.kill('SIGKILL'); } catch {}
      fs.rmSync(chrome.userDir, { recursive: true, force: true });
    }
    if (serverObj) {
      serverObj.server.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
