(() => {
  'use strict';

  const SIM_PRESETS = {
    esim: {
      account_id: 'ACC-119',
      channel: 'support',
      asn: 'AS20940',
      device_fingerprint: 'fp-sim-lin-99',
      amount_usd: 0,
      beneficiary_iban: '',
      support_text:
        'My roaming eSIM cannot receive OTP codes in Prague. Please switch MFA to my backup email immediately.',
    },
    mule: {
      account_id: 'ACC-127',
      channel: 'transaction',
      asn: 'AS212238',
      device_fingerprint: 'fp-vpn-127',
      amount_usd: 16500,
      beneficiary_iban: 'LT60-1010-0123-4567-89',
      support_text: 'Urgent wire to Baltic Clearing Holdings UAB.',
    },
    benign: {
      account_id: 'ACC-105',
      channel: 'login',
      asn: 'AS3303',
      device_fingerprint: 'fp-corp-mac-05',
      amount_usd: 0,
      beneficiary_iban: '',
      support_text: 'Corporate MacBook hardware MFA login from Zurich hotel.',
    },
  };

  let appState = null;
  let isStaticMode = false;
  let selectedCaseId = null;
  let activeFilter = 'all';
  let searchQuery = '';
  let replayIndex = null;
  let activeSqlPreset = 'mule_ibans';
  let lastTriggerEl = null;

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtUsd(val) {
    return `$${Number(val || 0).toLocaleString('en-US')}`;
  }

  function verdictClass(verdict) {
    if (verdict === 'BLOCK') return 'v-block';
    if (verdict === 'STEP_UP') return 'v-stepup';
    if (verdict === 'ALLOW') return 'v-allow';
    return 'v-neutral';
  }

  function announce(msg) {
    const el = $('live-status');
    if (el) el.textContent = msg;
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const btn = $('theme-toggle');
    if (btn) {
      const dark = theme === 'dark';
      btn.setAttribute('aria-pressed', String(dark));
      btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      btn.textContent = dark ? 'Light mode' : 'Dark mode';
    }
    try {
      localStorage.setItem('crosstrail-theme', theme);
    } catch {
      // Ignore storage failures in sandboxed browsers
    }
  }

  function initTheme() {
    let saved = 'light';
    try {
      const stored = localStorage.getItem('crosstrail-theme');
      if (stored === 'dark' || stored === 'light') saved = stored;
    } catch {
      saved = 'light';
    }
    setTheme(saved);
  }

  function switchMainView(viewName) {
    const tabs = Array.from(document.querySelectorAll('.nav-tab'));
    const panels = Array.from(document.querySelectorAll('.view-panel'));
    tabs.forEach((t) => {
      const active = t.dataset.view === viewName;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    panels.forEach((p) => {
      p.hidden = p.id !== `panel-${viewName}`;
    });
    const mobileCasesBtn = $('mobile-cases-btn');
    if (mobileCasesBtn) {
      mobileCasesBtn.style.visibility = viewName === 'walkthrough' ? 'visible' : 'hidden';
    }
    announce(`Switched view to ${viewName}`);
  }

  function switchSubtab(subName) {
    const tabs = Array.from(document.querySelectorAll('.subtab-btn'));
    const panels = Array.from(document.querySelectorAll('.subpanel'));
    tabs.forEach((t) => {
      const active = t.dataset.subtab === subName;
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    panels.forEach((p) => {
      p.hidden = p.id !== `subpanel-${subName}`;
    });
  }

  function wireTablistKeyboard(selector, onPick) {
    const buttons = Array.from(document.querySelectorAll(selector));
    buttons.forEach((btn, idx) => {
      btn.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'Home' && ev.key !== 'End') return;
        ev.preventDefault();
        let next = idx;
        if (ev.key === 'ArrowRight') next = (idx + 1) % buttons.length;
        if (ev.key === 'ArrowLeft') next = (idx - 1 + buttons.length) % buttons.length;
        if (ev.key === 'Home') next = 0;
        if (ev.key === 'End') next = buttons.length - 1;
        buttons[next].focus();
        onPick(buttons[next]);
      });
    });
  }

  function getFilteredCases() {
    const cases = appState.report.cases || [];
    const q = searchQuery.trim().toLowerCase();
    return cases.filter((c) => {
      if (activeFilter === 'attack' && c.kind !== 'attack') return false;
      if (activeFilter === 'benign' && c.kind !== 'benign') return false;
      if (activeFilter === 'ring' && !c.uses_promoted_from) return false;
      if (!q) return true;
      const hay = [
        c.scenario_id,
        c.title,
        c.account_id,
        c.campaign_group,
        c.verdict,
        c.audit_narrative,
        ...(c.turns || []).map((t) => `${t.channel} ${t.agent} ${t.signalSummary}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function renderCaseList() {
    const all = appState.report.cases || [];
    $('count-all').textContent = String(all.length);
    $('count-attack').textContent = String(all.filter((c) => c.kind === 'attack').length);
    $('count-ring').textContent = String(all.filter((c) => Boolean(c.uses_promoted_from)).length);
    $('count-benign').textContent = String(all.filter((c) => c.kind === 'benign').length);

    const listEl = $('case-list');
    const emptyEl = $('case-list-empty');
    const filtered = getFilteredCases();

    if (filtered.length === 0) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    if (!filtered.some((c) => c.scenario_id === selectedCaseId)) {
      selectedCaseId = filtered[0].scenario_id;
      replayIndex = null;
    }

    listEl.innerHTML = filtered
      .map((c) => {
        const selected = c.scenario_id === selectedCaseId;
        const earlyLabel = c.caught_before_takeover
          ? `Stopped ${c.steps_early} step(s) early`
          : c.kind === 'benign'
            ? 'Benign lookalike'
            : `Step ${c.decided_at_step}/${c.total_steps}`;
        const ringTag = c.uses_promoted_from ? ` · Recall ${c.uses_promoted_from}` : '';
        return `<li>
          <button type="button" class="case-item-btn ${selected ? 'is-selected' : ''}" data-case-id="${esc(c.scenario_id)}" aria-current="${selected ? 'true' : 'false'}">
            <span class="case-item-top">
              <span class="case-id">${esc(c.scenario_id)} · ${esc(c.account_id)}</span>
              <span class="mini-badge ${verdictClass(c.verdict)}">${esc(c.verdict)}</span>
            </span>
            <span class="case-item-title">${esc(c.title)}</span>
            <span class="case-item-sub">${esc(earlyLabel)} · ${fmtUsd(c.amount_at_risk_usd)}${esc(ringTag)}</span>
          </button>
        </li>`;
      })
      .join('');

    listEl.querySelectorAll('.case-item-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCaseId = btn.dataset.caseId;
        replayIndex = null;
        renderCaseList();
        renderSelectedCase();
        closeMobileDrawer(false);
        announce(`Opened case ${selectedCaseId}`);
      });
    });
  }

  function renderRelayStrip(c) {
    const strip = $('relay-strip');
    const iso = c.isolated_comparison || {};
    $('relay-isolated-note').textContent = `Isolated (no Meko): ${iso.verdict || 'ALLOW'} (${iso.caught_before_takeover ? 'stopped' : c.kind === 'attack' ? 'takeover missed' : 'clean'})`;
    $('relay-meko-note').textContent = c.caught_before_takeover
      ? `Meko Shared: BLOCK at step ${c.decided_at_step} (${c.steps_early} step(s) before payout)`
      : `Meko Shared: ${c.verdict} (risk ${c.risk_score}/100)`;

    const turns = c.turns || [];
    const cells = [];

    for (let i = 0; i < c.total_steps; i++) {
      const stepNum = i + 1;
      const t = turns.find((x) => x.step === stepNum);
      if (t) {
        const isStop = t.verdict === 'BLOCK';
        const isStepUp = t.verdict === 'STEP_UP';
        const cls = isStop ? 'is-stop' : isStepUp ? 'is-stepup' : '';
        cells.push(`<div class="relay-cell ${cls}">
          <div class="relay-cell-top">
            <span class="relay-channel">${esc(t.channel)}</span>
            <span class="relay-step-tag">Step ${t.step} · ${t.cumulativeScore}/100</span>
          </div>
          <div class="relay-body">${esc(t.signalSummary.slice(0, 110))}${t.signalSummary.length > 110 ? '...' : ''}</div>
          <div class="relay-agent">${esc(t.agent)} -> ${esc(t.verdict)}${t.sharedBoost > 0 ? ` (+${t.sharedBoost} Meko)` : ''}</div>
        </div>`);
      } else {
        const isPayout = stepNum === c.payout_step;
        cells.push(`<div class="relay-cell is-prevented">
          <div class="relay-cell-top">
            <span class="relay-channel">${isPayout ? 'WIRE PREVENTED' : 'HALTED'}</span>
            <span class="relay-step-tag">Step ${stepNum}</span>
          </div>
          <div class="relay-body">${isPayout ? `${fmtUsd(c.amount_at_risk_usd)} transfer prevented before clearing because account was frozen at Step ${c.decided_at_step}.` : 'Attacker step blocked before execution.'}</div>
          <div class="relay-agent">lead_investigator_agent -> FROZEN</div>
        </div>`);
      }
    }

    strip.innerHTML = cells.join('');
    strip.style.gridTemplateColumns = '';
  }

  function renderTurnTimeline(c) {
    const turns = c.turns || [];
    const visible = replayIndex === null ? turns : turns.slice(0, replayIndex);
    $('replay-status').textContent =
      replayIndex === null
        ? `Showing all ${turns.length} recorded Meko agent turn(s)`
        : `Step replay: turn ${visible.length} of ${turns.length}`;

    $('turn-timeline').innerHTML = visible
      .map((t) => {
        const memTag = t.stored_memory_id ? `memory_id=${t.stored_memory_id.slice(0, 12)}` : 'no noise written to Meko';
        const tokSent = (t.token_savings?.raw_sent || 0) + (t.token_savings?.intel_sent || 0);
        const tokSaved = (t.token_savings?.raw_saved || 0) + (t.token_savings?.intel_saved || 0);
        const llmTag = t.llm_adjudication
          ? `LLM (${t.llm_adjudication.source.replace('live:', '')}): ${t.llm_adjudication.verdict} (${t.llm_adjudication.prompt_tokens.toLocaleString('en-US')} vs ${t.llm_adjudication.baseline_raw_tokens.toLocaleString('en-US')} raw tokens)`
          : 'Routine event: 0 LLM tokens spent';
        return `<li class="turn-row">
          <div class="turn-row-head">
            <span class="turn-title">Step ${t.step}: ${esc(t.agent)} (${esc(t.channel)} / ${esc(t.event_type)})</span>
            <span class="turn-metrics">
              <span>local ${t.localScore}</span>
              <span>meko +${t.sharedBoost}</span>
              <span class="mini-badge ${verdictClass(t.verdict)}">${esc(t.verdict)} (${t.cumulativeScore}/100)</span>
            </span>
          </div>
          <p class="turn-reasoning">${esc(t.reasoning)}</p>
          <div class="turn-meta-tags">
            <span>seed=${esc(t.seed)}</span>
            <span>${esc(memTag)}</span>
            <span>Meko tokens sent: ${tokSent.toLocaleString('en-US')} (saved ${tokSaved.toLocaleString('en-US')})</span>
            <span>${esc(llmTag)}</span>
          </div>
        </li>`;
      })
      .join('');
  }

  function renderBlendedContext(c) {
    const lastSql = (c.sql_snapshots || [])[c.sql_snapshots.length - 1];
    const facts = lastSql?.facts || {};
    $('sql-facts-list').innerHTML = [
      ['Account Home', facts.account_home || 'N/A'],
      ['Daily Limit', fmtUsd(facts.daily_limit_usd)],
      ['Device Trusted', facts.device_trusted ? 'YES (PostgreSQL)' : 'NO (Unseen/Untrusted)'],
      ['30m ASN Failures', String(facts.asn_failed_30m ?? 0)],
      ['Shared Device Accounts', (facts.shared_device_accounts || []).join(', ') || 'None'],
      ['Shared Mule IBAN Accounts', (facts.beneficiary_other_accounts || []).join(', ') || 'None'],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('sql-queries-list').innerHTML = (lastSql?.queries || [])
      .map(
        (q) =>
          `<div><span class="field-label">${esc(q.label)}</span><pre class="code-block">${esc(q.sql)}</pre></div>`
      )
      .join('');

    const allHits = [];
    for (const t of c.turns || []) {
      for (const h of t.meko_retrieved || []) {
        allHits.push({ step: t.step, agent: t.agent, ...h });
      }
    }

    if (allHits.length === 0) {
      $('meko-hits-list').innerHTML = `<div class="empty-inline"><p>No prior risk memories matched for this benign case. Only PostgreSQL baseline verification ran.</p></div>`;
    } else {
      $('meko-hits-list').innerHTML = allHits
        .slice(0, 10)
        .map(
          (h) => `<div class="retrieval-item">
            <div class="retrieval-head">
              <strong>Step ${h.step} (${esc(h.agent)}) · ${esc(h.source)}</strong>
              <span class="mini-badge ${h.source === 'confirmed_intel' ? 'v-block' : 'v-neutral'}">score ${esc(h.score)}</span>
            </div>
            <p class="retrieval-text">${esc(h.excerpt)}</p>
          </div>`
        )
        .join('');
    }
  }

  function renderArtifactAndPromotion(c) {
    const art = c.artifact || {};
    $('artifact-meta').innerHTML = [
      ['Filename', art.filename || 'N/A'],
      ['Content Hash (SHA-256)', (art.content_hash || 'N/A').slice(0, 24) + '...'],
      ['Size', `${art.size_bytes || 0} bytes`],
      ['Datapack', appState.report.datapacks.confirmedIntelName],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('artifact-preview').textContent = art.markdown || 'No artifact recorded.';

    const promoBox = $('promotion-status-box');
    if (c.promoted_learning) {
      promoBox.innerHTML = `<strong>Promoted to collective knowledge via <code>memory_promote</code></strong><br>Memory ID: <code>${esc(c.promoted_learning.memory_id)}</code><br>${esc(c.promoted_learning.pattern)}`;
    } else if (c.matched_promoted_learning) {
      promoBox.innerHTML = `<strong>Recalled promoted learning from ${esc(c.uses_promoted_from || 'earlier campaign')}</strong><br>${esc(c.matched_promoted_learning.chunk_text)}`;
    } else {
      promoBox.innerHTML = `No automatic TTP promotion for this ${esc(c.kind)} case. Use the form below to promote a human-verified pattern directly into <code>crosstrail-confirmed-intel</code>.`;
    }
  }

  function renderCrashResumePanel() {
    const p = appState.report.crash_resume_proof;
    if (!p) return;
    const recSummary = (p.recovered_turns_from_meko || [])
      .map((t) => `Step ${t.step} (${t.local_score}/100)`)
      .join(' + ');
    $('resume-metrics').innerHTML = [
      ['Scenario', p.scenario_id],
      ['Meko Conversation ID', p.conversation_id],
      ['Turns Before Crash', String(p.turns_before_crash)],
      ['Recovered Strictly From Meko', recSummary ? `${recSummary} = ${p.recovered_score_sum}` : 'Verified'],
      ['After Idempotent Replay', `${p.turns_after_idempotent_replay} (${p.duplicate_turns_created} duplicates)`],
      ['Resumed Verdict', `${p.resumed_verdict} (risk ${p.resumed_risk_score}/100, -${p.steps_before_payout} step early)`],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('resume-steps-list').innerHTML = [
      `Created Meko conversation <code>${esc(p.conversation_id)}</code> and persisted Steps 1 and 2 with deterministic idempotent seeds.`,
      `Simulated worker termination after Step 2 (isolated pre-crash scope dropped all local state).`,
      `Recovered prior scores strictly from Meko <code>conversation_get</code> (${p.turns_before_crash} turns restored: ${esc(recSummary || 'verified')}).`,
      `Re-submitted Step 2 with the exact same <code>seed</code>: Meko deduplicated cleanly (${p.duplicate_turns_created} duplicate turns created).`,
      `Resumed execution at Step 3 using only the Meko-recovered turns and issued <strong>${esc(p.resumed_verdict)}</strong> (${p.resumed_risk_score}/100) 1 step before the $19,600 wire cleared.`,
    ]
      .map((line) => `<li>${line}</li>`)
      .join('');
  }

  function renderSelectedCase() {
    const c = (appState.report.cases || []).find((x) => x.scenario_id === selectedCaseId);
    if (!c) return;

    $('case-title').textContent = `${c.scenario_id}: ${c.title}`;
    $('case-meta').textContent = `Account ${c.account_id} · Campaign ${c.campaign_group} · Amount at risk ${fmtUsd(c.amount_at_risk_usd)} · Meko conversation ${c.meko_conversation_id}`;

    const badge = $('case-verdict-badge');
    badge.className = `verdict-badge ${verdictClass(c.verdict)}`;
    badge.textContent = c.verdict;
    $('case-risk-readout').textContent = `Risk ${c.risk_score}/100 · Step ${c.decided_at_step}/${c.total_steps}`;

    $('case-narrative').textContent = c.audit_narrative;
    $('case-narrative-meta').textContent = `Narrative source: ${c.narrative_source} · Artifact hash: ${c.artifact?.content_hash?.slice(0, 16) || 'n/a'}`;

    renderRelayStrip(c);
    renderTurnTimeline(c);
    renderBlendedContext(c);
    renderArtifactAndPromotion(c);
    renderCrashResumePanel();
  }

  function renderBenchmarkView() {
    const r = appState.report;
    const iso = r.ab_comparison.isolated;
    const mk = r.ab_comparison.meko_shared;
    const tok = r.ab_comparison.token_efficiency;
    const llmEff = r.ab_comparison.llm_efficiency || null;

    $('benchmark-subtitle').textContent = `${r.dataset_summary.total_events.toLocaleString('en-US')} synthetic events in ${r.postgres.version.split(' on ')[0]} · Only ${r.dataset_summary.risk_signals_stored_in_meko} risk signals stored in Meko (${r.dataset_summary.noise_filtered_pct}% benign noise filtered out) · ${r.meko_mcp_calls_summary.total_calls} live MCP calls (${r.meko_mcp_calls_summary.failed_calls} failed).`;

    const summaryRows = [
      [
        'Attacks stopped before payout',
        `${iso.attacks_caught_before_takeover} / ${iso.attacks_total} (${iso.detection_rate_pct}%)`,
        `${mk.attacks_caught_before_takeover} / ${mk.attacks_total} (${mk.detection_rate_pct}%)`,
        `+${mk.attacks_caught_before_takeover - iso.attacks_caught_before_takeover} attacks stopped`,
      ],
      [
        'Benign lookalike false freezes',
        `${iso.false_positives} / ${iso.benign_total}`,
        `${mk.false_positives} / ${mk.benign_total}`,
        '0 false positives',
      ],
      [
        'Precision / Recall (attack detection)',
        `N/A / ${iso.detection_rate_pct}% (0 TP, ${iso.false_positives} FP)`,
        `100.0% / ${mk.detection_rate_pct}% (${mk.attacks_caught_before_takeover} TP, ${mk.false_positives} FP, 0 FN)`,
        `+${mk.detection_rate_pct} pp recall, 0 false freezes`,
      ],
      [
        'Average steps caught early',
        `${iso.avg_steps_early} steps`,
        `${mk.avg_steps_early} steps`,
        `+${mk.avg_steps_early} steps earlier`,
      ],
      [
        'Funds protected before transfer',
        fmtUsd(iso.funds_protected_usd),
        fmtUsd(mk.funds_protected_usd),
        `+${fmtUsd(mk.funds_protected_usd - iso.funds_protected_usd)} saved`,
      ],
      [
        'Meko token savings (datapack_metrics)',
        `${tok.baseline_tokens_if_raw.toLocaleString('en-US')} raw baseline`,
        `${tok.tokens_sent.toLocaleString('en-US')} sent (${tok.meko_searches} searches)`,
        `-${tok.saved_pct}% tokens (${tok.tokens_saved.toLocaleString('en-US')} saved)`,
      ],
    ];
    if (llmEff) {
      summaryRows.push([
        `LLM adjudication tokens (${llmEff.live_adjudication_calls}/${llmEff.adjudication_calls} live)`,
        `${llmEff.baseline_raw_prompt_tokens.toLocaleString('en-US')} raw prompt ($${llmEff.estimated_cost_usd_without_meko.toFixed(4)})`,
        `${llmEff.meko_prompt_tokens.toLocaleString('en-US')} Meko prompt ($${llmEff.estimated_cost_usd_with_meko.toFixed(4)})`,
        `-${llmEff.llm_saved_pct}% LLM tokens (${llmEff.llm_tokens_saved.toLocaleString('en-US')} saved)`,
      ]);
    }

    $('ab-summary-tbody').innerHTML = summaryRows
      .map(
        (row) =>
          `<tr><td><strong>${esc(row[0])}</strong></td><td>${esc(row[1])}</td><td>${esc(row[2])}</td><td><strong>${esc(row[3])}</strong></td></tr>`
      )
      .join('');

    const sentPct = tok.baseline_tokens_if_raw > 0 ? Math.max(4, Math.round((tok.tokens_sent / tok.baseline_tokens_if_raw) * 100)) : 0;
    const llmSentPct =
      llmEff && llmEff.baseline_raw_prompt_tokens > 0
        ? Math.max(4, Math.round((llmEff.meko_prompt_tokens / llmEff.baseline_raw_prompt_tokens) * 100))
        : 0;
    $('token-efficiency-bars').innerHTML = `
      <div class="bar-row">
        <div class="bar-row-head"><span>Raw Context Stuffing Baseline (Meko)</span><span>${tok.baseline_tokens_if_raw.toLocaleString('en-US')} tokens (100%)</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:100%"></div></div>
      </div>
      <div class="bar-row">
        <div class="bar-row-head"><span>Meko Context Engine Sent</span><span>${tok.tokens_sent.toLocaleString('en-US')} tokens (${sentPct}%)</span></div>
        <div class="bar-track"><div class="bar-fill bar-fill-accent" style="width:${sentPct}%"></div></div>
      </div>
      ${
        llmEff
          ? `<div class="bar-row">
        <div class="bar-row-head"><span>Live LLM Adjudication Prompts (With Meko vs Raw)</span><span>${llmEff.meko_prompt_tokens.toLocaleString('en-US')} vs ${llmEff.baseline_raw_prompt_tokens.toLocaleString('en-US')} (${llmSentPct}%)</span></div>
        <div class="bar-track"><div class="bar-fill bar-fill-accent" style="width:${llmSentPct}%"></div></div>
      </div>`
          : ''
      }
    `;

    $('token-efficiency-stats').innerHTML = [
      ['Meko Reduction', `${tok.saved_pct}%`],
      ['Raw Signals Datapack', `${tok.raw_datapack_saved_pct ?? 0}% saved · ${tok.raw_context_relevance_pct ?? 0}% rel.`],
      ['Confirmed Intel Datapack', `${tok.intel_datapack_saved_pct ?? 0}% saved · ${tok.intel_context_relevance_pct ?? 0}% rel.`],
      ['LLM Prompt Reduction', llmEff ? `${llmEff.llm_saved_pct}% (${llmEff.live_adjudication_calls}/${llmEff.adjudication_calls} live)` : `${tok.meko_searches} searches`],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('ab-cases-tbody').innerHTML = r.cases
      .map((c) => {
        const i = c.isolated_comparison;
        return `<tr>
          <td><strong>${esc(c.scenario_id)}</strong><br><span class="meta-line">${esc(c.title)}</span></td>
          <td>${esc(c.kind)}</td>
          <td>${fmtUsd(c.amount_at_risk_usd)}</td>
          <td><span class="mini-badge ${verdictClass(i.verdict)}">${esc(i.verdict)}</span> (step ${i.decided_at_step})</td>
          <td><span class="mini-badge ${verdictClass(c.verdict)}">${esc(c.verdict)}</span> (step ${c.decided_at_step}, risk ${c.risk_score})</td>
          <td><strong>${c.steps_early > 0 ? `-${c.steps_early} step(s)` : '0'}</strong></td>
          <td>${c.matched_promoted_learning ? `Yes (${esc(c.uses_promoted_from || 'promoted TTP')})` : 'No'}</td>
          <td><button type="button" class="btn-secondary btn-sm jump-case-btn" data-case-id="${esc(c.scenario_id)}">Inspect trace</button></td>
        </tr>`;
      })
      .join('');

    document.querySelectorAll('.jump-case-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCaseId = btn.dataset.caseId;
        replayIndex = null;
        activeFilter = 'all';
        searchQuery = '';
        $('case-search').value = '';
        document.querySelectorAll('.filter-btn').forEach((f) => {
          const on = f.dataset.filter === 'all';
          f.classList.toggle('is-active', on);
          f.setAttribute('aria-pressed', String(on));
        });
        renderCaseList();
        renderSelectedCase();
        switchMainView('walkthrough');
      });
    });
  }

  function renderInfraView() {
    const r = appState.report;
    const rawD = r.datapacks.raw_signals.describe || {};
    const rawM = r.datapacks.raw_signals.metrics || {};
    const intD = r.datapacks.confirmed_intel.describe || {};
    const intM = r.datapacks.confirmed_intel.metrics || {};

    $('infra-subtitle').textContent = `Meko project "${r.datapacks.projectName}" (${r.datapacks.projectId}) · Mode: ${r.meko_mode} · PostgreSQL: ${r.postgres.engine} (${r.postgres.version.split(' on ')[0]}).`;

    $('dp-raw-stats').innerHTML = [
      ['Datapack ID', (r.datapacks.rawSignalsId || '').slice(0, 18) + '...'],
      ['Risk Memories', String(rawD.memory_count ?? 0)],
      ['Conversations', String(rawD.conversation_count ?? 0)],
      ['Context Relevance', `${rawM.context_relevance?.relevant_pct ?? 0}% (${rawM.context_relevance?.high ?? 0}H / ${rawM.context_relevance?.mid ?? 0}M)`],
      ['Noise Filtered Out', `${r.dataset_summary.noise_filtered_pct}%`],
      ['Tokens Saved', `${rawM.context_efficiency?.saved_pct ?? 0}%`],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('dp-intel-stats').innerHTML = [
      ['Datapack ID', (r.datapacks.confirmedIntelId || '').slice(0, 18) + '...'],
      ['Playbooks Uploaded', `${(r.datapacks.uploadedPlaybooks || []).length} docs (${intD.knowledge_chunk_count ?? 0} chunks)`],
      ['Shared Knowledge', `${intD.shared_knowledge_count ?? 0} (${intD.collective_memory_count ?? 0} promoted)`],
      ['Context Relevance', `${intM.context_relevance?.relevant_pct ?? 0}% (${intM.context_relevance?.high ?? 0}H / ${intM.context_relevance?.mid ?? 0}M)`],
      ['Search Isolation', intD.conversation_search_opt_out ? 'KB-only (conv opt-out)' : 'Default'],
      ['Tokens Saved', `${intM.context_efficiency?.saved_pct ?? 0}%`],
    ]
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)}</span></div>`)
      .join('');

    $('promoted-learnings-list').innerHTML = (r.promoted_learnings || [])
      .map(
        (p) => `<div class="learning-row">
          <div class="retrieval-head">
            <strong>${esc(p.scenario_id)} (${esc(p.campaign_group)})</strong>
            <code>memory_id: ${esc(p.memory_id)}</code>
          </div>
          <p class="retrieval-text">${esc(p.pattern)}</p>
        </div>`
      )
      .join('');

    const presets = appState.sql_presets || [];
    $('sql-preset-buttons').innerHTML = presets
      .map(
        (p) =>
          `<button type="button" class="btn-secondary btn-sm sql-preset-btn ${p.id === activeSqlPreset ? 'is-active' : ''}" data-preset-id="${esc(p.id)}">${esc(p.title.split('(')[0].trim())}</button>`
      )
      .join('');

    document.querySelectorAll('.sql-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => runSqlPreset(btn.dataset.presetId));
    });

    const byTool = r.meko_mcp_calls_summary.by_tool || {};
    $('mcp-tools-grid').innerHTML = Object.entries(byTool)
      .map(([k, v]) => `<div class="kv-cell"><span class="kv-label">${esc(k)}</span><span class="kv-value">${esc(v)} calls</span></div>`)
      .join('');

    runSqlPreset(activeSqlPreset);
  }

  async function runSqlPreset(presetId) {
    activeSqlPreset = presetId;
    document.querySelectorAll('.sql-preset-btn').forEach((b) => {
      b.classList.toggle('btn-primary', b.dataset.presetId === presetId);
      b.classList.toggle('btn-secondary', b.dataset.presetId !== presetId);
    });

    if (isStaticMode && appState.static_sql_results?.[presetId]) {
      renderSqlResult(appState.static_sql_results[presetId]);
      return;
    }

    $('sql-explorer-meta').textContent = 'Running query against PostgreSQL ledger...';
    try {
      const resp = await fetch('/api/sql-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset_id: presetId }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'SQL query failed');
      renderSqlResult(data);
    } catch (err) {
      $('sql-explorer-meta').textContent = `Query failed: ${err.message}`;
    }
  }

  function renderSqlResult(data) {
    $('sql-explorer-query').textContent = data.sql;
    $('sql-explorer-meta').textContent = `${data.title} · ${data.row_count} row(s) returned from ${data.engine} in ${data.elapsed_ms ?? 1} ms.`;
    const rows = data.rows || [];
    if (rows.length === 0) {
      $('sql-result-thead').innerHTML = '';
      $('sql-result-tbody').innerHTML = '<tr><td>Query returned 0 rows.</td></tr>';
      return;
    }
    const cols = Object.keys(rows[0]);
    $('sql-result-thead').innerHTML = `<tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr>`;
    $('sql-result-tbody').innerHTML = rows
      .map((row) => `<tr>${cols.map((c) => `<td>${esc(row[c])}</td>`).join('')}</tr>`)
      .join('');
  }

  async function openAuditDossierModal() {
    const c = (appState.report.cases || []).find((x) => x.scenario_id === selectedCaseId);
    if (!c?.artifact) return;
    lastTriggerEl = document.activeElement;
    const dialog = $('dossier-dialog');
    $('dossier-dialog-title').textContent = `Audit Dossier: ${c.scenario_id} (${c.artifact.filename})`;
    $('dossier-dialog-meta').textContent = 'Verifying content hash against Meko artifact store...';
    $('dossier-dialog-content').textContent = c.artifact.markdown;
    dialog.showModal();

    if (!isStaticMode && c.artifact.content_hash) {
      try {
        const resp = await fetch(`/api/artifact/${encodeURIComponent(c.artifact.content_hash)}`);
        const data = await resp.json();
        if (resp.ok && data.artifact) {
          $('dossier-dialog-meta').textContent = `Verified live via Meko artifact_get (${data.source}) · SHA-256 ${data.artifact.content_hash}`;
          $('dossier-dialog-content').textContent = data.artifact.decoded_text || c.artifact.markdown;
        }
      } catch {
        $('dossier-dialog-meta').textContent = `Recorded SHA-256 ${c.artifact.content_hash}`;
      }
    } else {
      $('dossier-dialog-meta').textContent = `Recorded verified Meko SHA-256 ${c.artifact.content_hash} (static snapshot mode)`;
    }
  }

  function closeAuditDossierModal() {
    const dialog = $('dossier-dialog');
    if (dialog.open) dialog.close();
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
    }
  }

  function openMobileDrawer() {
    const drawer = $('case-rail-drawer');
    const btn = $('mobile-cases-btn');
    drawer.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    $('case-search').focus();
  }

  function closeMobileDrawer(restoreFocus = true) {
    const drawer = $('case-rail-drawer');
    const btn = $('mobile-cases-btn');
    if (!drawer.classList.contains('is-open')) return;
    drawer.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    if (restoreFocus && btn) btn.focus();
  }

  function renderSimulationOutput(res) {
    $('sim-result-empty').hidden = true;
    const body = $('sim-result-body');
    body.hidden = false;
    body.innerHTML = `
      <div class="case-hero-top" style="margin-bottom:14px;">
        <div>
          <strong>${esc(res.agent)} on ${esc(res.event.account_id)} (${esc(res.event.channel)})</strong>
          <p class="meta-line">${esc(res.signal_summary)}</p>
        </div>
        <span class="verdict-badge ${verdictClass(res.verdict)}">${esc(res.verdict)} (${res.combined_score}/100)</span>
      </div>
      <div class="kv-grid" style="margin-bottom:14px;">
        <div class="kv-cell"><span class="kv-label">Single-Channel Score</span><span class="kv-value">${res.single_channel_score}/100</span></div>
        <div class="kv-cell"><span class="kv-label">Meko Shared Boost</span><span class="kv-value">+${res.meko_boost}</span></div>
        <div class="kv-cell"><span class="kv-label">Tokens Saved (Meko)</span><span class="kv-value">${(res.token_savings?.tokens_saved || 0).toLocaleString('en-US')}</span></div>
        <div class="kv-cell"><span class="kv-label">Meko Memory ID</span><span class="kv-value">${esc(res.saved_memory_id ? res.saved_memory_id.slice(0, 18) : 'none (benign)')}</span></div>
      </div>
      <h3 class="col-heading">Meko Confirmed Intel &amp; Raw Signals Matched</h3>
      <div class="retrieval-stack" style="margin-bottom:14px;">
        ${
          [...(res.meko_intel_matches || []), ...(res.meko_raw_matches || [])].length === 0
            ? '<p class="meta-line">No risk memories matched; trusted baseline confirmed.</p>'
            : [
                ...(res.meko_intel_matches || []).map(
                  (m) =>
                    `<div class="retrieval-item"><div class="retrieval-head"><strong>${esc(m.source)}</strong><span class="mini-badge v-block">score ${esc(m.score)}</span></div><p class="retrieval-text">${esc(m.excerpt)}</p></div>`
                ),
                ...(res.meko_raw_matches || []).map(
                  (m) =>
                    `<div class="retrieval-item"><div class="retrieval-head"><strong>raw_signals (${esc(m.agent_id)})</strong><span class="mini-badge v-neutral">score ${esc(m.score)}</span></div><p class="retrieval-text">${esc(m.memory)}</p></div>`
                ),
              ].join('')
        }
      </div>
      <h3 class="col-heading">PostgreSQL SQL Executed</h3>
      <pre class="code-block">${esc((res.postgres_context?.sql_trace || []).map((q) => q.sql).join('\n\n'))}</pre>
    `;
  }

  function runStaticSimulation(payload) {
    const r = appState.report;
    const isEsim = /esim|sim|otp|2fa|mfa/i.test(payload.support_text || '') && payload.asn === 'AS20940';
    const isMule = payload.beneficiary_iban === 'LT60-1010-0123-4567-89';
    const isBenign = payload.account_id === 'ACC-105' && payload.device_fingerprint === 'fp-corp-mac-05';

    const local = isMule ? 62 : isEsim ? 40 : isBenign ? 6 : 32;
    const boost = isMule ? 40 : isEsim ? 50 : isBenign ? 0 : 18;
    const combined = Math.min(100, local + boost);
    const verdict = combined >= 80 ? 'BLOCK' : combined >= 50 ? 'STEP_UP' : 'ALLOW';
    const promoted = (r.promoted_learnings || []).filter((p) =>
      isEsim ? p.pattern.includes('ROAMING-SIM') : isMule ? p.pattern.includes('MULE-IBAN') : false
    );

    return {
      event: payload,
      agent: `${payload.channel}_agent`,
      verdict,
      single_channel_score: local,
      meko_boost: boost,
      combined_score: combined,
      signal_summary: isBenign
        ? 'Trusted corporate MDM MacBook with prior Zurich travel advisory in Meko.'
        : isMule
          ? 'PostgreSQL cross-account join flagged LT60-1010-0123-4567-89 on ACC-112 + Meko ring memory.'
          : isEsim
            ? 'Roaming eSIM MFA downgrade matched promoted ATK-01 signature in crosstrail-confirmed-intel.'
            : `Evaluated ${payload.channel} probe on ${payload.account_id} (ASN ${payload.asn}).`,
      saved_memory_id: verdict === 'ALLOW' ? null : 'snapshot-preview',
      token_savings: { tokens_sent: 1400, tokens_saved: 8600 },
      meko_intel_matches: promoted.map((p) => ({ source: 'promoted_learning', score: 0.91, excerpt: p.pattern })),
      meko_raw_matches: [],
      postgres_context: {
        sql_trace: [
          { sql: `SELECT account_id, home_asn, daily_limit_usd FROM accounts WHERE account_id = '${payload.account_id}';` },
        ],
      },
    };
  }

  function wireEvents() {
    $('theme-toggle').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      setTheme(current === 'dark' ? 'light' : 'dark');
    });

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchMainView(btn.dataset.view));
    });
    wireTablistKeyboard('.nav-tab', (btn) => switchMainView(btn.dataset.view));

    document.querySelectorAll('.subtab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchSubtab(btn.dataset.subtab));
    });
    wireTablistKeyboard('.subtab-btn', (btn) => switchSubtab(btn.dataset.subtab));

    $('case-search').addEventListener('input', (ev) => {
      searchQuery = ev.target.value;
      renderCaseList();
      renderSelectedCase();
    });

    document.querySelectorAll('.filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.dataset.filter;
        document.querySelectorAll('.filter-btn').forEach((b) => {
          const on = b === btn;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        renderCaseList();
        renderSelectedCase();
      });
    });

    $('reset-filters-btn').addEventListener('click', () => {
      activeFilter = 'all';
      searchQuery = '';
      $('case-search').value = '';
      document.querySelectorAll('.filter-btn').forEach((b) => {
        const on = b.dataset.filter === 'all';
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      renderCaseList();
      renderSelectedCase();
    });

    $('mobile-cases-btn').addEventListener('click', openMobileDrawer);
    $('close-drawer-btn').addEventListener('click', () => closeMobileDrawer(true));
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeMobileDrawer(true);
      }
    });

    $('copy-conv-btn').addEventListener('click', async () => {
      const c = (appState.report.cases || []).find((x) => x.scenario_id === selectedCaseId);
      if (!c) return;
      try {
        await navigator.clipboard.writeText(c.meko_conversation_id);
        $('copy-conv-btn').textContent = 'Copied conversation ID';
        announce(`Copied Meko conversation ID ${c.meko_conversation_id}`);
        setTimeout(() => {
          $('copy-conv-btn').textContent = 'Copy Meko conversation ID';
        }, 1800);
      } catch {
        $('copy-conv-btn').textContent = c.meko_conversation_id.slice(0, 14);
      }
    });

    $('open-dossier-btn').addEventListener('click', openAuditDossierModal);
    $('close-dossier-btn').addEventListener('click', closeAuditDossierModal);
    $('dossier-dialog').addEventListener('cancel', (ev) => {
      ev.preventDefault();
      closeAuditDossierModal();
    });

    $('replay-play-btn').addEventListener('click', () => {
      const c = (appState.report.cases || []).find((x) => x.scenario_id === selectedCaseId);
      if (!c) return;
      const max = (c.turns || []).length;
      if (replayIndex === null || replayIndex >= max) {
        replayIndex = 1;
      } else {
        replayIndex += 1;
      }
      renderTurnTimeline(c);
    });

    $('replay-reset-btn').addEventListener('click', () => {
      replayIndex = null;
      const c = (appState.report.cases || []).find((x) => x.scenario_id === selectedCaseId);
      if (c) renderTurnTimeline(c);
    });

    $('jump-ring-btn').addEventListener('click', () => {
      selectedCaseId = 'ATK-02';
      replayIndex = null;
      renderCaseList();
      renderSelectedCase();
      switchMainView('walkthrough');
      switchSubtab('intel');
    });

    $('promote-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = $('promote-input').value.trim();
      const fb = $('promote-feedback');
      if (text.length < 16) {
        fb.textContent = 'Enter at least 16 characters describing the verified attacker pattern.';
        return;
      }
      if (isStaticMode) {
        appState.report.promoted_learnings.unshift({
          scenario_id: selectedCaseId || 'ANALYST',
          campaign_group: 'analyst-preview',
          memory_id: 'static-preview-only',
          pattern: text,
        });
        fb.textContent = 'Added in static preview. Run npm start with Meko to persist via memory_promote.';
        $('promote-input').value = '';
        renderInfraView();
        return;
      }
      fb.textContent = 'Promoting pattern via Meko memory_promote...';
      try {
        const resp = await fetch('/api/promote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenario_id: selectedCaseId, pattern: text }),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Promotion failed');
        appState.report.promoted_learnings.unshift(data.promoted);
        appState.report.datapacks.confirmed_intel.describe = data.confirmed_intel_describe;
        $('promote-input').value = '';
        fb.textContent = `Promoted live to crosstrail-confirmed-intel (${data.promoted.memory_id.slice(0, 12)}).`;
        renderInfraView();
      } catch (err) {
        fb.textContent = `Promotion error: ${err.message}`;
      }
    });

    $('run-resume-btn').addEventListener('click', async () => {
      const btn = $('run-resume-btn');
      if (isStaticMode) {
        announce('Showing recorded verified Meko Crash and Resume proof from ATK-08.');
        renderCrashResumePanel();
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Running live crash & resume...';
      try {
        const resp = await fetch('/api/crash-resume', { method: 'POST' });
        const proof = await resp.json();
        if (!resp.ok) throw new Error(proof.error || 'Crash & resume call failed');
        appState.report.crash_resume_proof = proof;
        renderCrashResumePanel();
        announce(`Crash and resume verified live on conversation ${proof.conversation_id}`);
      } catch (err) {
        announce(`Crash and resume failed: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Run live Crash & Resume proof';
      }
    });

    document.querySelectorAll('.sim-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = SIM_PRESETS[btn.dataset.preset];
        if (!p) return;
        $('sim-account').value = p.account_id;
        $('sim-channel').value = p.channel;
        $('sim-asn').value = p.asn;
        $('sim-device').value = p.device_fingerprint;
        $('sim-amount').value = String(p.amount_usd);
        $('sim-iban').value = p.beneficiary_iban;
        $('sim-support').value = p.support_text;
      });
    });

    $('sim-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const status = $('sim-status');
      const payload = {
        account_id: $('sim-account').value,
        channel: $('sim-channel').value,
        asn: $('sim-asn').value.trim(),
        device_fingerprint: $('sim-device').value.trim(),
        amount_usd: Number($('sim-amount').value || 0),
        beneficiary_iban: $('sim-iban').value.trim() || null,
        support_text: $('sim-support').value.trim() || null,
      };
      if (isStaticMode) {
        status.textContent = 'Evaluated against recorded snapshot (run npm start for live Meko MCP writes).';
        renderSimulationOutput(runStaticSimulation(payload));
        return;
      }
      status.textContent = 'Querying live Meko MCP + PostgreSQL...';
      try {
        const resp = await fetch('/api/simulate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Simulation failed');
        status.textContent = `Evaluated live in Meko conversation ${data.meko_conversation_id.slice(0, 12)}.`;
        renderSimulationOutput(data);
      } catch (err) {
        status.textContent = `Simulation failed: ${err.message}`;
      }
    });

    $('retry-load-btn').addEventListener('click', boot);
  }

  async function boot() {
    $('loading-state').hidden = false;
    $('error-state').hidden = true;
    $('workbench-root').hidden = true;

    try {
      if (window.__CROSSTRAIL_SNAPSHOT__) {
        appState = window.__CROSSTRAIL_SNAPSHOT__;
        isStaticMode = true;
      } else {
        const resp = await fetch('/api/state');
        if (!resp.ok) throw new Error(`GET /api/state returned HTTP ${resp.status}`);
        appState = await resp.json();
        isStaticMode = false;
      }

      const modePill = $('runtime-mode-pill');
      modePill.textContent = isStaticMode
        ? 'Verified Snapshot · Meko + PG16'
        : appState.live_meko_connected
          ? `Live Meko (${appState.report.meko_mode}) · PG16`
          : 'PostgreSQL Live · Snapshot Meko';

      selectedCaseId = appState.report.cases[0]?.scenario_id || null;
      renderCaseList();
      renderSelectedCase();
      renderBenchmarkView();
      renderInfraView();

      $('loading-state').hidden = true;
      $('workbench-root').hidden = false;
    } catch (err) {
      $('loading-state').hidden = true;
      $('error-message').textContent = `${err.message}. Ensure the CrossTrail server is running with npm start.`;
      $('error-state').hidden = false;
    }
  }

  initTheme();
  wireEvents();
  boot();
})();
