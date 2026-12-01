/* ═══════════════════════════════════════════════════════════════
   ColdChain Studio — Aplicación
   Modo EVM Local  : reglas exactas del contrato en JavaScript
   Modo MetaMask   : transacciones reales contra tu contrato
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const { ColdChainSim, ChainRevert, sha256Hex, buildPayload } = window.ColdChain;

  const ADDRESSES = {
    lab: '0x4a17de9c2f81b3f7aa0908ee11b7c3d5f6a21de2',
    carrier: '0x7c3eb9a04f12d8c5aa61e0fb93d27b8a4c5ef0d1',
    hospital: '0x9f08ac4b7d21ee35c6b8a0d4f72c9e1b3a6d5f80',
  };

  const ROLE_META = {
    lab: { label: 'Laboratorio' },
    carrier: { label: 'Transportista' },
    hospital: { label: 'Hospital' },
  };

  const STATE_META = [
    { label: 'Creado', cls: 's-created' },
    { label: 'En Tránsito', cls: 's-transit' },
    { label: 'En Cuarentena', cls: 's-quarantine' },
    { label: 'Entregado', cls: 's-delivered' },
  ];
  const STATE_NAMES = ['Created', 'InTransit', 'InQuarantine', 'Delivered'];

  const ABI = [
    'function lab() view returns (address)',
    'function carrier() view returns (address)',
    'function hospital() view returns (address)',
    'function batchId() view returns (string)',
    'function state() view returns (uint8)',
    'function readingCount() view returns (uint32)',
    'function lastReading() view returns (int16 tempCenti, uint64 timestamp, bytes32 signature)',
    'function createBatch(string _batchId)',
    'function recordTemperature(int16 tempCenti, uint64 timestamp, bytes32 signature)',
    'function confirmDelivery()',
    'event BatchCreated(string batchId, address indexed lab, address carrier, address hospital)',
    'event TemperatureRecorded(int16 tempCenti, uint64 timestamp, bytes32 signature)',
    'event QuarantineTriggered(int16 tempCenti, uint64 timestamp, string reason)',
    'event BatchDelivered(address indexed hospital, uint64 timestamp)',
  ];

  const SVG_LOCK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.5 10.5v-3a3.5 3.5 0 0 1 7 0v3"/></svg>';
  const SVG_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7"/></svg>';

  // ─────────────────────────── Helpers ───────────────────────────

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nowHM = () => new Date().toLocaleTimeString('es-CO', { hour12: false });

  function fmtTemp(centi) { return (Number(centi) / 100).toFixed(2); }
  function shortAddr(a) {
    const s = String(a || '');
    return s.length > 12 ? s.slice(0, 6) + '…' + s.slice(-4) : s;
  }
  function shortHex(h, head = 8, tail = 6) {
    const s = String(h || '');
    if (s.length <= head + tail + 3) return s;
    return s.slice(0, 2 + head) + '…' + s.slice(-tail);
  }
  function fmtUnix(ts) {
    return new Date(Number(ts) * 1000).toLocaleTimeString('es-CO', { hour12: false });
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function inRange(centi) { return Number(centi) >= 200 && Number(centi) <= 800; }
  function netName(id) {
    const map = { 1: 'Ethereum', 11155111: 'Sepolia', 11155420: 'OP Sepolia', 421614: 'Arbitrum Sepolia', 84532: 'Base Sepolia', 17000: 'Holesky', 31337: 'Hardhat local' };
    return map[id] || ('chain ' + id);
  }
  function friendlyMMError(e) {
    if (!e) return 'Error desconocido';
    const msg = e.shortMessage || e.reason || e.message || String(e);
    if (/user rejected|denied transaction|ACTION_REJECTED/i.test(msg)) return 'Transacción rechazada en la wallet.';
    return msg.replace(/^.*execution reverted:?\s*/i, 'revert: ').slice(0, 220);
  }

  // ─────────────────────────── Estado ───────────────────────────

  const sim = new ColdChainSim(ADDRESSES);

  const S = {
    mode: 'local',
    role: 'lab',
    busy: false,
    readings: [],
    alerts: [],
    chain: freshChain(),
    mm: { provider: null, signer: null, contract: null, account: null, chainId: null },
    highlight: null,
  };

  function freshChain() {
    return {
      exists: false,
      batchId: '',
      state: 0,
      actors: { ...ADDRESSES },
      lastReading: null,
      readingCount: 0,
    };
  }

  // ─────────────────────────── Elementos ───────────────────────────

  const els = {
    roleBtns: $$('.role-pill'),
    modeBtns: $$('.seg-btn'),
    btnCode: $('#btnCode'),
    btnReset: $('#btnReset'),

    mmBar: $('#mmBar'),
    mmAddress: $('#mmAddress'),
    btnConnect: $('#btnConnect'),
    mmStatus: $('#mmStatus'),

    steps: $$('#flowSteps .step'),
    flowGuide: $('#flowGuide'),

    chainTag: $('#chainTag'),
    stateBadge: $('#stateBadge'),
    stateText: $('#stateText'),
    batchLabel: $('#batchLabel'),
    addrRows: $$('[data-role-row]'),
    addrLab: $('#addrLab'),
    addrCarrier: $('#addrCarrier'),
    addrHospital: $('#addrHospital'),

    lastReadingCard: $('.last-reading'),
    lrCount: $('#lrCount'),
    lastTemp: $('#lastTemp'),
    lastTs: $('#lastTs'),
    lastSig: $('#lastSig'),

    evmLog: $('#evmLog'),

    chart: $('#chart'),
    statReadings: $('#statReadings'),
    statSafe: $('#statSafe'),
    statBreach: $('#statBreach'),
    statLast: $('#statLast'),

    activeRoleName: $('#activeRoleName'),
    signerAddr: $('#signerAddr'),
    actorPanels: $$('.actor-panel'),

    batchInput: $('#batchInput'),
    btnCreate: $('#btnCreate'),

    tempSlider: $('#tempSlider'),
    tempValue: $('#tempValue'),
    btnNormal: $('#btnNormal'),
    btnBreach: $('#btnBreach'),
    btnSendReading: $('#btnSendReading'),

    deliverHint: $('#deliverHint'),
    btnDeliver: $('#btnDeliver'),
    deliverLabel: $('#deliverLabel'),
    deliverIcon: $('#deliverIcon'),

    alertList: $('#alertList'),
    alertCount: $('#alertCount'),
    btnJson: $('#btnJson'),
    btnTxt: $('#btnTxt'),
    btnVerify: $('#btnVerify'),

    historyBody: $('#historyBody'),
    historyEmpty: $('#historyEmpty'),
    historyCount: $('#historyCount'),

    codeModal: $('#codeModal'),
    solCode: $('#solCode'),
    btnCloseCode: $('#btnCloseCode'),
    btnCopyCode: $('#btnCopyCode'),
    btnDownloadSol: $('#btnDownloadSol'),

    toasts: $('#toasts'),
  };

  const SOL = window.COLDCHAIN_SOLIDITY || '// ColdChainTracker.sol no disponible';
  const solLines = SOL.replace(/\r\n/g, '\n').split('\n');
  let lineEls = [];
  let codeRendered = false;

  // ─────────────────────────── Rol / firmante ───────────────────────────

  function currentActor() {
    if (S.mode === 'metamask') return S.mm.account || '0x…(conecta tu wallet)';
    return ADDRESSES[S.role];
  }

  function setRole(role) {
    if (!ROLE_META[role]) return;
    S.role = role;
    els.roleBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.role === role));
    els.activeRoleName.textContent = ROLE_META[role].label;
    els.actorPanels.forEach((p) => { p.hidden = p.dataset.panel !== role; });
    renderChain();
    renderStats();
  }

  function setMode(mode) {
    if (mode === S.mode) return;
    S.mode = mode;
    els.modeBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.mode === mode));
    els.mmBar.hidden = mode !== 'metamask';

    if (mode === 'metamask') {
      toast('info', 'Modo MetaMask', 'Conecta tu wallet y pega la dirección del contrato desplegado en testnet.');
      if (!window.ethereum) toast('warn', 'MetaMask no detectado', 'Puedes volver a EVM Local en cualquier momento.');
    } else {
      toast('info', 'EVM Local', 'Reglas del contrato ejecutadas al instante, sin red.');
    }
    resetView(false);
    addLogLine({
      cls: 'ev-info',
      pill: 'mode',
      text: mode === 'metamask'
        ? 'Modo MetaMask activo · cada acción firmará una transacción real en la testnet.'
        : 'Modo EVM Local activo · blockchain simulada y determinística.',
    });
  }

  // ─────────────────────────── Render: cadena ───────────────────────────

  function renderChain() {
    const st = S.chain;
    const meta = st.exists ? STATE_META[st.state] : { label: 'Sin lote', cls: 's-none' };
    els.stateBadge.className = 'state-badge ' + meta.cls;
    els.stateText.textContent = meta.label;

    els.batchLabel.textContent = st.exists ? st.batchId : '—';
    els.batchLabel.title = st.exists ? 'Lote ' + st.batchId : 'Aún no existe un lote';

    els.addrLab.textContent = shortAddr(st.actors.lab);
    els.addrLab.title = st.actors.lab;
    els.addrCarrier.textContent = shortAddr(st.actors.carrier);
    els.addrCarrier.title = st.actors.carrier;
    els.addrHospital.textContent = shortAddr(st.actors.hospital);
    els.addrHospital.title = st.actors.hospital;

    els.addrRows.forEach((row) => row.classList.toggle('is-active', row.dataset.roleRow === S.role));

    const lr = st.lastReading;
    if (lr) {
      const breach = !inRange(lr.tempCenti);
      els.lastTemp.textContent = fmtTemp(lr.tempCenti);
      els.lrCount.textContent = st.readingCount + (st.readingCount === 1 ? ' lectura on-chain' : ' lecturas on-chain');
      els.lastTs.textContent = fmtUnix(lr.timestamp);
      els.lastTs.title = new Date(Number(lr.timestamp) * 1000).toLocaleString('es-CO');
      els.lastSig.textContent = shortHex(lr.signature, 10, 8);
      els.lastSig.title = lr.signature;
      els.lastReadingCard.classList.toggle('is-breach', breach);
      els.lastTemp.closest('.lr-temp').classList.toggle('is-breach', breach);
    } else {
      els.lastTemp.textContent = '—';
      els.lrCount.textContent = '0 lecturas on-chain';
      els.lastTs.textContent = '—';
      els.lastSig.textContent = '—';
      els.lastSig.title = '';
      els.lastReadingCard.classList.remove('is-breach');
      els.lastTemp.closest('.lr-temp').classList.remove('is-breach');
    }

    els.chainTag.textContent = S.mode === 'metamask'
      ? (S.mm.contract ? netName(S.mm.chainId) : 'MetaMask')
      : 'Local EVM';

    els.signerAddr.textContent = shortAddr(currentActor());
    els.signerAddr.title = currentActor();
  }

  // ─────────────────────────── Render: flujo ───────────────────────────

  function renderFlow() {
    const st = S.chain;
    let classes;
    if (!st.exists) classes = ['is-active', '', '', ''];
    else if (st.state === 0) classes = ['is-done', 'is-active', '', ''];
    else if (st.state === 1) classes = ['is-done', 'is-done', 'is-active', ''];
    else if (st.state === 2) classes = ['is-done', 'is-done', 'is-warn', 'is-warn'];
    else classes = ['is-done', 'is-done', 'is-done', 'is-done'];

    els.steps.forEach((step, i) => {
      step.classList.remove('is-done', 'is-active', 'is-warn', 'is-locked');
      if (classes[i]) step.classList.add(classes[i]);
    });

    els.flowGuide.textContent = guideText();
  }

  function guideText() {
    const st = S.chain;
    if (!st.exists) return 'Paso 1 — El laboratorio crea el lote: la identidad del batch y los tres actores quedan anclados on-chain.';
    if (st.state === 0) return 'Paso 2 — Lote creado. Cambia a Transportista y envía lecturas firmadas: la primera lectura inicia el tránsito.';
    if (st.state === 1) return `Paso 3 — Validación viva: ${S.readings.length} lectura(s) auditadas contra la regla 2–8 °C. Todo en rango: la telemetría fluye off-chain.`;
    if (st.state === 2) return 'Paso 4 — Ruptura de frío detectada: QuarantineTriggered congeló el lote y la entrega quedó bloqueada en el contrato.';
    return 'Paso 4 — Entrega confirmada: el hospital firmó la recepción; el lote quedó Entregado on-chain.';
  }

  // ─────────────────────────── Render: entrega ───────────────────────────

  function renderDeliver() {
    const st = S.chain;
    const btn = els.btnDeliver;
    btn.classList.remove('btn-locked');
    btn.classList.add('btn-success');
    els.deliverHint.className = 'hospital-status';
    els.deliverIcon.innerHTML = SVG_CHECK;

    if (st.state === 2) {
      btn.disabled = true;
      btn.classList.remove('btn-success');
      btn.classList.add('btn-locked');
      els.deliverIcon.innerHTML = SVG_LOCK;
      els.deliverLabel.textContent = 'Entrega bloqueada — cuarentena';
      els.deliverHint.textContent = 'El contrato está en EnCuarentena: la entrega está bloqueada por el propio código.';
      els.deliverHint.classList.add('is-locked');
      return;
    }
    if (st.state === 3) {
      btn.disabled = true;
      btn.classList.remove('btn-success');
      els.deliverLabel.textContent = 'Lote ya entregado';
      els.deliverHint.textContent = 'Entrega confirmada on-chain por el hospital.';
      els.deliverHint.classList.add('is-ok');
      return;
    }
    btn.disabled = S.busy;
    els.deliverLabel.textContent = 'Confirmar recepción';
    if (st.state === 1) {
      els.deliverHint.textContent = 'Cadena de frío intacta: listo para confirmar la recepción.';
      els.deliverHint.classList.add('is-ok');
    } else {
      els.deliverHint.textContent = 'Aún no hay tránsito: la entrega revertiría con «El lote aun no inicia transito».';
    }
  }

  // ─────────────────────────── Render: estadísticas ───────────────────────────

  function renderStats() {
    const total = S.readings.length;
    const safe = S.readings.filter((r) => inRange(r.tempCenti)).length;
    els.statReadings.textContent = String(total);
    els.statSafe.textContent = String(safe);
    els.statBreach.textContent = String(total - safe);
    const last = S.readings[S.readings.length - 1];
    els.statLast.textContent = last ? fmtTemp(last.tempCenti) + ' °C' : '—';
  }

  // ─────────────────────────── Render: historial ───────────────────────────

  function renderHistory() {
    const n = S.readings.length;
    els.historyCount.textContent = String(n);
    els.historyEmpty.hidden = n > 0;

    els.historyBody.innerHTML = S.readings.map((r) => {
      const breach = !inRange(r.tempCenti);
      const shaCls = r.verified === true ? 'sha-ok' : r.verified === false ? 'sha-fail' : 'sha-idle';
      const shaTxt = r.verified === true ? '✓' : r.verified === false ? '✗' : '·';
      return `<tr class="${breach ? 'row-breach' : ''}">
        <td class="td-id">${r.idx}</td>
        <td class="mono" style="font-size:10px;color:#7c8ca3">${fmtUnix(r.timestamp)}</td>
        <td class="td-temp">${fmtTemp(r.tempCenti)}°</td>
        <td><span class="verdict ${breach ? 'bad' : 'ok'}">${breach ? 'RUPTURA' : 'OK'}</span></td>
        <td class="hash-cell" title="${escapeHtml(r.signature)}">${escapeHtml(shortHex(r.signature, 8, 6))}</td>
        <td class="${shaCls}" title="Verificación SHA-256">${shaTxt}</td>
      </tr>`;
    }).join('');
  }

  // ─────────────────────────── Render: alertas ───────────────────────────

  function renderAlerts() {
    els.alertCount.textContent = String(S.alerts.length);
    if (!S.alerts.length) {
      els.alertList.innerHTML = '<div class="empty-state small">Sin alertas — cadena de frío estable.</div>';
      return;
    }
    els.alertList.innerHTML = S.alerts.slice(0, 30).map((a) => {
      const ico = a.kind === 'success' ? '✓' : a.kind === 'info' || a.kind === 'verify' ? 'i' : '!';
      return `<div class="alert-item ${a.kind}">
        <span class="ai-ico">${ico}</span>
        <div><p>${escapeHtml(a.text)}</p><time>${a.time}</time></div>
      </div>`;
    }).join('');
  }

  function pushAlert(kind, text) {
    S.alerts.unshift({ kind, text, time: nowHM() });
    if (S.alerts.length > 30) S.alerts.length = 30;
    renderAlerts();
  }

  // ─────────────────────────── Render: gráfica ───────────────────────────

  function drawChart() {
    const canvas = els.chart;
    const wrap = canvas.parentElement;
    const cssW = wrap.clientWidth;
    const cssH = wrap.clientHeight;
    if (!cssW || !cssH) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const m = { l: 38, r: 14, t: 12, b: 24 };
    const iw = cssW - m.l - m.r;
    const ih = cssH - m.t - m.b;
    const readings = S.readings.slice(-40);
    const temps = readings.map((r) => r.tempCenti / 100);
    const lo = 0;
    const hi = Math.max(12, Math.ceil((temps.length ? Math.max(...temps) : 8) + 1));
    const y = (t) => m.t + ih - ((t - lo) / (hi - lo)) * ih;
    const x = (i) => m.l + (readings.length <= 1 ? iw / 2 : (i / (readings.length - 1)) * iw);

    // Banda segura 2–8 °C
    ctx.fillStyle = 'rgba(52,211,153,0.09)';
    ctx.fillRect(m.l, y(8), iw, Math.max(0, y(2) - y(8)));

    // Rejilla + etiquetas
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let t = 0; t <= hi; t += 2) {
      const yy = Math.round(y(t)) + 0.5;
      const isLimit = t === 2 || t === 8;
      ctx.strokeStyle = isLimit ? 'rgba(52,211,153,0.28)' : 'rgba(148,163,184,0.08)';
      ctx.setLineDash(isLimit ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(m.l, yy);
      ctx.lineTo(m.l + iw, yy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = isLimit ? 'rgba(110,231,183,0.65)' : '#475569';
      ctx.fillText(t + '°', m.l - 7, yy);
    }

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '9px "Inter", sans-serif';
    ctx.fillStyle = 'rgba(110,231,183,0.5)';
    ctx.fillText('zona segura', m.l + 6, y(8) + 8);

    if (!readings.length) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#475569';
      ctx.font = '12px "Inter", sans-serif';
      ctx.fillText('Sin telemetría todavía', m.l + iw / 2, m.t + ih / 2 - 9);
      ctx.fillStyle = '#334155';
      ctx.font = '10.5px "Inter", sans-serif';
      ctx.fillText('Registra la primera lectura firmada desde el panel del transportista.', m.l + iw / 2, m.t + ih / 2 + 9);
      return;
    }

    const pts = readings.map((r, i) => ({
      x: x(i),
      y: y(r.tempCenti / 100),
      breach: !inRange(r.tempCenti),
    }));

    // Área bajo la curva
    const grad = ctx.createLinearGradient(0, m.t, 0, m.t + ih);
    grad.addColorStop(0, 'rgba(34,211,238,0.16)');
    grad.addColorStop(1, 'rgba(34,211,238,0)');
    ctx.beginPath();
    ctx.moveTo(pts[0].x, m.t + ih);
    pts.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(pts[pts.length - 1].x, m.t + ih);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Línea
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.strokeStyle = 'rgba(34,211,238,0.9)';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(34,211,238,0.55)';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Puntos
    pts.forEach((p, i) => {
      const last = i === pts.length - 1;
      if (p.breach) {
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(251,113,133,0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x, m.t);
        ctx.lineTo(p.x, m.t + ih);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, last ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = p.breach ? '#fb7185' : '#34d399';
      ctx.shadowColor = p.breach ? 'rgba(251,113,133,0.8)' : 'rgba(52,211,153,0.7)';
      ctx.shadowBlur = p.breach ? 12 : 6;
      ctx.fill();
      ctx.shadowBlur = 0;
    });

    // Etiquetas de tiempo
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillStyle = '#475569';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(fmtUnix(readings[0].timestamp), m.l, m.t + ih + 8);
    if (readings.length > 1) {
      ctx.textAlign = 'right';
      ctx.fillText(fmtUnix(readings[readings.length - 1].timestamp), m.l + iw, m.t + ih + 8);
    }
  }

  function renderAll() {
    renderChain();
    renderFlow();
    renderDeliver();
    renderStats();
    renderHistory();
    renderAlerts();
    drawChart();
  }

  // ─────────────────────────── Consola EVM ───────────────────────────

  function addLogLine({ cls = '', pill = 'INFO', text = '', block = '', time = nowHM() }) {
    const empty = els.evmLog.querySelector('.log-empty');
    if (empty) empty.remove();

    const line = document.createElement('div');
    line.className = 'log-line ' + cls;
    line.innerHTML =
      `<span class="log-time">${escapeHtml(time)}</span>` +
      `<span class="log-block">${escapeHtml(block)}</span>` +
      `<span class="log-pill">${escapeHtml(pill)}</span>` +
      `<span class="log-text">${escapeHtml(text)}</span>`;
    els.evmLog.appendChild(line);
    while (els.evmLog.children.length > 200) els.evmLog.firstChild.remove();
    els.evmLog.scrollTop = els.evmLog.scrollHeight;
    return line;
  }

  function settleLine(line, res) {
    line.className = 'log-line ev-info';
    line.children[0].textContent = nowHM();
    line.children[1].textContent = res.block ? '#' + res.block : '';
    line.children[2].textContent = 'mined';
    line.querySelector('.log-text').textContent =
      `bloque #${res.block} · gas ${res.gasUsed != null ? res.gasUsed : '—'} · tx ${shortHex(res.txHash, 10, 6)}`;
    els.evmLog.scrollTop = els.evmLog.scrollHeight;
  }

  function failLine(line, err) {
    const isRevert = err instanceof ChainRevert;
    line.className = 'log-line ev-error';
    line.children[0].textContent = nowHM();
    line.children[1].textContent = err && err.block ? '#' + err.block : '';
    line.children[2].textContent = isRevert ? 'Revert' : 'Error';
    line.querySelector('.log-text').textContent = isRevert ? 'revert: ' + err.message : String(err.message || err);
    els.evmLog.scrollTop = els.evmLog.scrollHeight;

    setHighlightRevert(err.message || '');
    toast('error', 'Transacción revertida', err.message || 'Error de ejecución');
    shakePanels();
  }

  function shakePanels() {
    $$('.panel-chain, .alerts-card').forEach((el) => {
      el.classList.remove('shake');
      void el.offsetWidth;
      el.classList.add('shake');
    });
  }

  function describeEvent(evt) {
    const a = evt.args || {};
    const gas = evt.gasUsed != null ? ' · gas ' + evt.gasUsed : '';
    switch (evt.type) {
      case 'BatchCreated':
        return `lote "${a.batchId}" · lab ${shortAddr(a.lab)}${gas}`;
      case 'TemperatureRecorded':
        return `${fmtTemp(a.tempCenti)} °C · ts ${a.timestamp} · sig ${shortHex(String(a.signature), 8, 6)}${gas}`;
      case 'QuarantineTriggered':
        return `${fmtTemp(a.tempCenti)} °C → state = InQuarantine · ${a.reason}${gas}`;
      case 'BatchDelivered':
        return `hospital ${shortAddr(a.hospital)} · lote sellado${gas}`;
      default:
        return '';
    }
  }

  const EVENT_CLS = {
    BatchCreated: 'ev-created',
    TemperatureRecorded: 'ev-recorded',
    QuarantineTriggered: 'ev-quarantine',
    BatchDelivered: 'ev-delivered',
  };

  function handleEvent(evt) {
    const type = evt.type;
    addLogLine({
      cls: EVENT_CLS[type] || 'ev-info',
      pill: type,
      block: evt.block ? '#' + evt.block : '',
      text: describeEvent(evt),
    });

    if (type === 'BatchCreated') {
      S.chain.exists = true;
      S.chain.batchId = String(evt.args.batchId);
      S.chain.state = 0;
      S.chain.actors = {
        lab: String(evt.args.lab),
        carrier: String(evt.args.carrier),
        hospital: String(evt.args.hospital),
      };
      setHighlight('createBatch');
      toast('success', 'Lote creado on-chain', `BatchCreated · ${S.chain.batchId}`);
    } else if (type === 'TemperatureRecorded') {
      const tempCenti = Number(evt.args.tempCenti);
      const timestamp = Number(evt.args.timestamp);
      const signature = String(evt.args.signature);
      if (S.chain.state === 0) S.chain.state = 1;
      S.chain.lastReading = { tempCenti, timestamp, signature };
      S.chain.readingCount += 1;
      S.readings.push({
        idx: S.readings.length + 1,
        tempCenti,
        timestamp,
        signature,
        actor: evt.from || S.chain.actors.carrier,
        verified: null,
      });
      setHighlight('recordTemperature');
      if (inRange(tempCenti)) {
        toast('success', 'Lectura registrada', `${fmtTemp(tempCenti)} °C firmada · huella SHA-256 anclada`);
      }
    } else if (type === 'QuarantineTriggered') {
      S.chain.state = 2;
      setHighlight('quarantine');
      pushAlert('danger', `Ruptura térmica a ${fmtTemp(evt.args.tempCenti)} °C: QuarantineTriggered bloqueó la entrega.`);
      toast('error', 'CUARENTENA activada', `${fmtTemp(evt.args.tempCenti)} °C fuera de 2–8 °C · entrega bloqueada por el contrato`);
      shakePanels();
    } else if (type === 'BatchDelivered') {
      S.chain.state = 3;
      setHighlight('confirmDelivery');
      pushAlert('success', 'Entrega confirmada por el hospital: el lote quedó Entregado on-chain.');
      toast('success', 'Lote entregado', 'BatchDelivered · ciclo cerrado');
    }

    renderAll();
  }

  // ─────────────────────────── Highlights del código ───────────────────────────

  const HIGHLIGHTS = {
    createBatch: ['function createBatch', 'emit BatchCreated'],
    recordTemperature: ['function recordTemperature', 'emit TemperatureRecorded'],
    quarantine: [
      'function recordTemperature',
      'if (tempCenti_ < MIN_TEMP_CENTI',
      'state = State.InQuarantine;',
      'emit QuarantineTriggered',
    ],
    confirmDelivery: ['function confirmDelivery', 'emit BatchDelivered'],
  };

  function setHighlight(key, mode = 'hl') {
    S.highlight = { patterns: HIGHLIGHTS[key] || [], mode, single: null };
    if (!els.codeModal.hidden) applyHighlight();
  }

  function setHighlightRevert(message) {
    S.highlight = { patterns: [], mode: 'hl-error', single: message };
    if (!els.codeModal.hidden) applyHighlight();
  }

  function applyHighlight() {
    if (!lineEls.length) return;
    lineEls.forEach((el) => el.classList.remove('hl', 'hl-error'));
    const h = S.highlight;
    if (!h) return;

    const targets = new Set();
    if (h.single) {
      const idx = solLines.findIndex((l) => l.includes(h.single));
      if (idx >= 0) targets.add(idx);
    }
    (h.patterns || []).forEach((p) => {
      solLines.forEach((l, i) => { if (l.includes(p)) targets.add(i); });
    });
    if (!targets.size) return;

    targets.forEach((i) => lineEls[i].classList.add(h.mode || 'hl'));
    const first = Math.min.apply(null, Array.from(targets));
    if (!els.codeModal.hidden) {
      lineEls[first].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  // ─────────────────────────── Modal código ───────────────────────────

  const TOKEN_RE = /(\/\/.*$)|("(?:[^"\\]|\\.)*")|(\b(?:pragma|solidity|contract|function|modifier|constructor|event|emit|require|revert|if|else|return|public|private|external|internal|pure|view|payable|constant|immutable|memory|calldata|storage|indexed|enum|struct|returns|msg|block|new|this|true|false|override|unchecked|assembly)\b)|(\b(?:uint256|uint64|uint32|int16|uint8|uint|int|bytes32|address|string|bool|bytes)\b)|(\b\d[\d_]*\b)/g;

  function highlightSolidity(line) {
    let out = '';
    let last = 0;
    let m;
    TOKEN_RE.lastIndex = 0;
    while ((m = TOKEN_RE.exec(line))) {
      out += escapeHtml(line.slice(last, m.index));
      let cls = 'tok-kw';
      if (m[1]) cls = 'tok-com';
      else if (m[2]) cls = 'tok-str';
      else if (m[4]) cls = 'tok-typ';
      else if (m[5]) cls = 'tok-num';
      out += `<span class="${cls}">${escapeHtml(m[0])}</span>`;
      last = m.index + m[0].length;
      if (m[0].length === 0) TOKEN_RE.lastIndex += 1;
    }
    out += escapeHtml(line.slice(last));
    return out;
  }

  function renderCode() {
    if (codeRendered) { applyHighlight(); return; }
    const frag = document.createDocumentFragment();
    lineEls = [];
    solLines.forEach((ln, i) => {
      const row = document.createElement('div');
      row.className = 'cl';
      row.dataset.line = String(i + 1);
      const num = document.createElement('span');
      num.className = 'ln';
      num.textContent = String(i + 1);
      const code = document.createElement('span');
      code.className = 'code';
      code.innerHTML = highlightSolidity(ln);
      row.appendChild(num);
      row.appendChild(code);
      frag.appendChild(row);
      lineEls.push(row);
    });
    els.solCode.innerHTML = '';
    els.solCode.appendChild(frag);
    codeRendered = true;
    applyHighlight();
  }

  function openCode() {
    els.codeModal.hidden = false;
    document.body.classList.add('modal-open');
    renderCode();
  }

  function closeCode() {
    els.codeModal.hidden = true;
    document.body.classList.remove('modal-open');
  }

  // ─────────────────────────── Toasts ───────────────────────────

  function toast(kind, title, msg) {
    const icons = { success: '✓', error: '!', warn: '!', info: 'i' };
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.innerHTML = `<span class="t-ico">${icons[kind] || 'i'}</span><div><strong></strong><p></p></div>`;
    el.querySelector('strong').textContent = title;
    const p = el.querySelector('p');
    if (msg) p.textContent = msg; else p.remove();
    els.toasts.appendChild(el);
    while (els.toasts.children.length > 4) els.toasts.firstChild.remove();
    setTimeout(() => {
      el.classList.add('is-out');
      setTimeout(() => el.remove(), 320);
    }, 4200);
  }

  // ─────────────────────────── Acciones: local ───────────────────────────

  function setBusy(v) {
    S.busy = v;
    [els.btnCreate, els.btnSendReading, els.btnNormal, els.btnBreach, els.btnConnect].forEach((b) => { b.disabled = v; });
    if (v) els.btnDeliver.disabled = true;
    else renderDeliver();
  }

  async function localTx(kind, args, label) {
    setBusy(true);
    const actor = ADDRESSES[S.role];
    const line = addLogLine({
      cls: 'ev-pending',
      pill: 'tx',
      text: `${label} · firmando como ${shortAddr(actor)} · esperando bloque…`,
    });
    await sleep(480 + Math.random() * 280);
    try {
      let res;
      if (kind === 'create') res = sim.createBatch(actor, args.batchId);
      else if (kind === 'reading') res = sim.recordTemperature(actor, args.tempCenti, args.timestamp, args.signature);
      else res = sim.confirmDelivery(actor);
      settleLine(line, res);
      res.events.forEach(handleEvent);
    } catch (e) {
      failLine(line, e);
    } finally {
      setBusy(false);
    }
  }

  // ─────────────────────────── Acciones: MetaMask ───────────────────────────

  async function mmTx(fnName, args, label) {
    if (!S.mm.contract) {
      toast('warn', 'MetaMask no conectado', 'Pega la dirección del contrato y pulsa «Conectar wallet».');
      return;
    }
    setBusy(true);
    const line = addLogLine({ cls: 'ev-pending', pill: 'tx', text: `${label} · esperando firma en la wallet…` });
    try {
      const tx = await S.mm.contract[fnName](...args);
      line.querySelector('.log-text').textContent = `${label} · tx ${shortHex(tx.hash, 10, 6)} enviada, esperando bloque…`;
      const receipt = await tx.wait();
      settleLine(line, {
        block: receipt.blockNumber,
        txHash: receipt.hash,
        gasUsed: receipt.gasUsed != null ? String(receipt.gasUsed) : '—',
      });
      for (const lg of receipt.logs) {
        let parsed = null;
        try { parsed = S.mm.contract.interface.parseLog(lg); } catch (_) { /* log ajeno */ }
        if (!parsed) continue;
        handleEvent({
          type: parsed.name,
          args: parsed.args,
          txHash: receipt.hash,
          block: receipt.blockNumber,
          gasUsed: receipt.gasUsed != null ? String(receipt.gasUsed) : null,
          from: receipt.from,
        });
      }
      await syncFromChain();
    } catch (e) {
      failLine(line, new Error(friendlyMMError(e)));
    } finally {
      setBusy(false);
      renderAll();
    }
  }

  async function syncFromChain() {
    if (!S.mm.contract) return;
    try {
      const c = S.mm.contract;
      const [lab, carrier, hospital, batchId, state, count, lr] = await Promise.all([
        c.lab(), c.carrier(), c.hospital(), c.batchId(), c.state(), c.readingCount(), c.lastReading(),
      ]);
      const sig = String(lr[2]);
      S.chain.actors = { lab: String(lab), carrier: String(carrier), hospital: String(hospital) };
      S.chain.exists = String(batchId).length > 0;
      S.chain.batchId = String(batchId);
      S.chain.state = Number(state);
      S.chain.readingCount = Number(count);
      S.chain.lastReading = /^0x0{64}$/i.test(sig)
        ? null
        : { tempCenti: Number(lr[0]), timestamp: Number(lr[1]), signature: sig };
      if (S.chain.exists) els.batchInput.value = S.chain.batchId;
      renderAll();
    } catch (_) {
      /* lectura fallida: dejamos el estado visible */
    }
  }

  async function connectMetaMask() {
    if (!window.ethereum) {
      toast('error', 'MetaMask no detectado', 'Instala la extensión o vuelve al modo EVM Local.');
      return;
    }
    if (typeof ethers === 'undefined') {
      toast('error', 'ethers.js no disponible', 'Necesitas conexión a internet para cargar la librería desde el CDN.');
      return;
    }
    const addr = els.mmAddress.value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      toast('warn', 'Dirección inválida', 'Pega la dirección 0x… del contrato desplegado.');
      return;
    }

    setBusy(true);
    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send('eth_requestAccounts', []);
      const signer = await provider.getSigner();
      const contract = new ethers.Contract(addr, ABI, signer);
      await contract.lab(); // valida que el contrato responda
      const account = await signer.getAddress();
      const net = await provider.getNetwork();

      S.mm = { provider, signer, contract, account, chainId: Number(net.chainId) };
      els.mmStatus.textContent = `Conectado · ${netName(S.mm.chainId)} · ${shortAddr(account)}`;
      els.mmStatus.classList.add('ok');
      toast('success', 'Wallet conectada', `${netName(S.mm.chainId)} · ${shortAddr(account)}`);

      await syncFromChain();
      autoDetectRole();
    } catch (e) {
      els.mmStatus.textContent = 'Error de conexión';
      els.mmStatus.classList.remove('ok');
      toast('error', 'No se pudo conectar', friendlyMMError(e));
    } finally {
      setBusy(false);
    }
  }

  function autoDetectRole() {
    if (S.mode !== 'metamask' || !S.mm.account) return;
    const acc = S.mm.account.toLowerCase();
    const found = Object.entries(S.chain.actors).find(([, a]) => String(a).toLowerCase() === acc);
    if (found) {
      if (found[0] !== S.role) {
        setRole(found[0]);
        toast('info', 'Rol detectado', `Tu wallet corresponde al ${ROLE_META[found[0]].label}.`);
      }
    } else {
      toast('info', 'Cuenta sin rol', 'Esta cuenta no es LAB, transportista ni hospital: las acciones revertirán.');
    }
  }

  // ─────────────────────────── Acciones públicas ───────────────────────────

  async function actCreate() {
    if (S.busy) return;
    const batchId = els.batchInput.value.trim();
    if (S.mode === 'metamask') {
      return mmTx('createBatch', [batchId], `createBatch("${batchId || '—'}")`);
    }
    return localTx('create', { batchId }, `createBatch("${batchId || '—'}")`);
  }

  async function actReading(tempCenti) {
    if (S.busy) return;
    const actor = currentActor();
    const timestamp = Math.floor(Date.now() / 1000);
    const batchId = S.chain.batchId || (S.mode === 'local' ? sim.batchId : '') || '';
    const signature = await sha256Hex(buildPayload(batchId, tempCenti, timestamp, actor));
    if (S.mode === 'metamask') {
      return mmTx('recordTemperature', [tempCenti, timestamp, signature], `recordTemperature(${fmtTemp(tempCenti)} °C)`);
    }
    return localTx('reading', { tempCenti, timestamp, signature }, `recordTemperature(${fmtTemp(tempCenti)} °C)`);
  }

  async function actDeliver() {
    if (S.busy) return;
    if (S.mode === 'metamask') return mmTx('confirmDelivery', [], 'confirmDelivery()');
    return localTx('deliver', {}, 'confirmDelivery()');
  }

  // ─────────────────────────── Auditoría y reportes ───────────────────────────

  async function verifyReadings(silent) {
    let ok = 0;
    let bad = 0;
    for (const r of S.readings) {
      const payload = buildPayload(S.chain.batchId, r.tempCenti, r.timestamp, r.actor);
      const recomputed = await sha256Hex(payload);
      r.recomputed = recomputed;
      r.verified = recomputed.toLowerCase() === String(r.signature).toLowerCase();
      if (r.verified) ok += 1; else bad += 1;
    }
    renderHistory();

    if (!silent) {
      if (!S.readings.length) {
        toast('warn', 'Sin lecturas', 'Registra al menos una lectura para auditar.');
        return { ok: 0, bad: 0 };
      }
      pushAlert(
        bad ? 'danger' : 'verify',
        bad
          ? `Auditoría: ${bad} firma(s) no coinciden con la huella on-chain.`
          : `Auditoría OK: ${ok} lectura(s) verificadas contra la blockchain (SHA-256).`
      );
      toast(bad ? 'error' : 'success', 'Auditoría SHA-256', bad ? `${bad} firma(s) alteradas` : `${ok} lecturas íntegras`);
    }
    return { ok, bad };
  }

  function downloadText(filename, content, type) {
    const blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function buildTxtReport(report) {
    const line = '─'.repeat(66);
    const pad = (s, n) => (String(s) + ' '.repeat(n)).slice(0, n);
    const parts = [
      line,
      '  COLDCHAIN STUDIO — REPORTE OFF-CHAIN DE AUDITORÍA TÉRMICA',
      line,
      `Generado      : ${new Date(report.generatedAt).toLocaleString('es-CO')}`,
      `Modo          : ${report.mode}`,
      `Contrato      : ${report.contract.name}`,
      `Dirección     : ${report.contract.address}`,
      `Lote          : ${report.batch.id} · estado on-chain: ${report.batch.state}`,
      '',
      'ACTORES REGISTRADOS ON-CHAIN',
      `  LAB (Laboratorio)  : ${report.actors.lab}`,
      `  TRA (Transportista): ${report.actors.carrier}`,
      `  HOS (Hospital)     : ${report.actors.hospital}`,
      '',
      'REGLA DEL CONTRATO',
      '  Rango válido de temperatura: 2.00 °C a 8.00 °C',
      '  Una lectura fuera de rango dispara QuarantineTriggered',
      '  En cuarentena la entrega queda bloqueada por el contrato',
      '',
      'LECTURAS OFF-CHAIN · VERIFICACIÓN SHA-256 CONTRA ON-CHAIN',
      `  ${pad('#', 3)} ${pad('HORA', 10)} ${pad('TEMP', 8)} ${pad('ESTADO', 9)} ${pad('SHA256', 10)} FIRMA`,
    ];
    report.offchain.forEach((r) => {
      parts.push(
        `  ${pad(r.index, 3)} ${pad(fmtUnix(r.timestamp), 10)} ${pad(r.tempC + '°C', 8)} ${pad(r.verdict, 9)} ${pad(r.hashValid ? 'VÁLIDA' : 'ALTERADA', 10)} ${r.signature}`
      );
    });
    parts.push(
      '',
      `Lecturas on-chain: ${report.onchain.readingCount}`,
      `Integridad       : ${report.integrity.status} · ${report.integrity.verified} válidas / ${report.integrity.failed} alteradas`,
      `Algoritmo        : ${report.integrity.algorithm}`,
      `Payload firmado  : ${report.integrity.payloadFormat}`,
      '',
      'NOTA: la telemetría y este reporte viven off-chain para ahorrar gas;',
      'la blockchain solo custodia la huella SHA-256 de cada lectura firmada.',
      line
    );
    return parts.join('\n');
  }

  async function downloadReport(kind) {
    if (!S.readings.length) {
      toast('warn', 'Sin telemetría', 'Registra al menos una lectura antes de generar el reporte.');
      return;
    }
    const v = await verifyReadings(true);
    const rows = S.readings.map((r) => ({
      index: r.idx,
      timestamp: r.timestamp,
      timestampISO: new Date(Number(r.timestamp) * 1000).toISOString(),
      tempCenti: r.tempCenti,
      tempC: Number(fmtTemp(r.tempCenti)),
      verdict: inRange(r.tempCenti) ? 'OK' : 'RUPTURA',
      actor: r.actor,
      signature: r.signature,
      payload: buildPayload(S.chain.batchId, r.tempCenti, r.timestamp, r.actor),
      recomputedSha256: r.recomputed,
      hashValid: r.verified,
    }));

    const report = {
      app: 'ColdChain Studio',
      generatedAt: new Date().toISOString(),
      mode: S.mode === 'metamask' ? 'MetaMask / Remix' : 'Simulador EVM Local',
      contract: {
        name: 'ColdChainTracker.sol',
        address: S.mode === 'metamask' && S.mm.contract
          ? S.mm.contract.target
          : 'N/A (EVM local simulada)',
        chainId: S.mm.chainId || null,
      },
      batch: {
        id: S.chain.batchId || 'SIN-LOTE',
        state: S.chain.exists ? STATE_NAMES[S.chain.state] : 'NOT_CREATED',
      },
      actors: S.chain.actors,
      onchain: {
        readingCount: S.chain.readingCount,
        lastReading: S.chain.lastReading,
      },
      offchain: rows,
      integrity: {
        algorithm: 'SHA-256',
        payloadFormat: 'COLDCHAIN|batch=<id>|temp=<centésimas>|ts=<unix>|actor=<address>',
        verified: v.ok,
        failed: v.bad,
        status: v.bad ? 'ALTERED' : 'OK',
      },
      rules: { minTempC: 2, maxTempC: 8, quarantineBlocksDelivery: true },
    };

    const safeId = (S.chain.batchId || 'reporte').replace(/[^a-z0-9_-]+/gi, '_');
    const base = `coldchain-${safeId}-${Date.now()}`;
    if (kind === 'json') downloadText(`${base}.json`, JSON.stringify(report, null, 2), 'application/json');
    else downloadText(`${base}.txt`, buildTxtReport(report), 'text/plain;charset=utf-8');

    toast('success', `Reporte ${kind.toUpperCase()} descargado`, 'Incluye la verificación SHA-256 contra la blockchain.');
  }

  // ─────────────────────────── Reinicio ───────────────────────────

  function resetView(announce) {
    S.readings = [];
    S.alerts = [];
    S.highlight = null;
    S.chain = freshChain();
    els.evmLog.innerHTML = '';
    if (S.mode === 'local') sim.reset();

    addLogLine({
      cls: 'ev-info',
      pill: 'reset',
      text: S.mode === 'local'
        ? 'Demo reiniciada · blockchain local regenerada.'
        : 'Vista limpia · sincronizando con el contrato…',
    });
    renderAll();
    if (S.mode === 'metamask' && S.mm.contract) syncFromChain();
    if (announce) {
      toast('info', S.mode === 'local' ? 'Demo reiniciada' : 'Vista reiniciada',
        S.mode === 'local' ? 'Puedes empezar otra vez desde el Paso 1.' : 'El contrato desplegado no fue modificado.');
    }
  }

  // ─────────────────────────── Eventos UI ───────────────────────────

  function bind() {
    els.roleBtns.forEach((btn) => btn.addEventListener('click', () => setRole(btn.dataset.role)));
    els.modeBtns.forEach((btn) => btn.addEventListener('click', () => setMode(btn.dataset.mode)));

    els.btnCreate.addEventListener('click', actCreate);
    els.btnSendReading.addEventListener('click', () => {
      actReading(Math.round(parseFloat(els.tempSlider.value) * 100));
    });
    els.btnNormal.addEventListener('click', () => { setSlider(4.8); actReading(480); });
    els.btnBreach.addEventListener('click', () => { setSlider(10.5); actReading(1050); });
    els.btnDeliver.addEventListener('click', actDeliver);

    els.tempSlider.addEventListener('input', () => {
      const v = parseFloat(els.tempSlider.value);
      els.tempValue.textContent = v.toFixed(1) + ' °C';
      els.tempValue.classList.toggle('is-out', v < 2 || v > 8);
    });

    els.btnJson.addEventListener('click', () => downloadReport('json'));
    els.btnTxt.addEventListener('click', () => downloadReport('txt'));
    els.btnVerify.addEventListener('click', () => verifyReadings(false));

    els.btnConnect.addEventListener('click', connectMetaMask);
    els.mmAddress.addEventListener('keydown', (e) => { if (e.key === 'Enter') connectMetaMask(); });

    els.btnCode.addEventListener('click', openCode);
    els.btnCloseCode.addEventListener('click', closeCode);
    $('#codeModal').querySelector('[data-close-code]').addEventListener('click', closeCode);
    els.btnCopyCode.addEventListener('click', async () => {
      const ok = await copyText(SOL);
      toast(ok ? 'success' : 'warn', ok ? 'Código copiado' : 'No se pudo copiar', ok ? 'Listo para pegar en Remix.' : 'Copia manualmente desde el panel.');
    });
    els.btnDownloadSol.addEventListener('click', () => {
      downloadText('ColdChainTracker.sol', SOL, 'text/plain;charset=utf-8');
      toast('success', 'Contrato descargado', 'ColdChainTracker.sol');
    });

    els.btnReset.addEventListener('click', () => resetView(true));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !els.codeModal.hidden) closeCode();
    });

    window.addEventListener('resize', drawChart);
    if (window.ResizeObserver) {
      new ResizeObserver(() => drawChart()).observe(els.chart.parentElement);
    }
  }

  function setSlider(v) {
    els.tempSlider.value = String(v);
    els.tempValue.textContent = Number(v).toFixed(1) + ' °C';
    els.tempValue.classList.toggle('is-out', v < 2 || v > 8);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  // ─────────────────────────── Init ───────────────────────────

  function init() {
    bind();
    setRole('lab');
    setSlider(4.8);
    renderAll();
    addLogLine({
      cls: 'ev-info',
      pill: 'boot',
      text: 'ColdChainTracker listo · reglas cargadas en EVM local · esperando BatchCreated…',
    });
    if (location.protocol === 'file:') {
      addLogLine({ cls: 'ev-info', pill: 'tip', text: 'Tip: para MetaMask usa `python -m http.server` y abre http://localhost:8000 — file:// bloquea wallets.' });
    }
  }

  init();
})();
