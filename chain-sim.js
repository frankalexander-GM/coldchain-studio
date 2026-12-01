// ColdChain EVM Sim — réplica exacta en JavaScript de las reglas de ColdChainTracker.sol.
// Se usa en el navegador (window.*) y en Node (module.exports) para pruebas.
(function (root) {
  'use strict';

  const STATES = ['Created', 'InTransit', 'InQuarantine', 'Delivered'];
  const MIN_TEMP_CENTI = 200;
  const MAX_TEMP_CENTI = 800;

  class ChainRevert extends Error {
    constructor(message, txHash, block) {
      super(message);
      this.name = 'ChainRevert';
      this.txHash = txHash;
      this.block = block;
    }
  }

  function randHex(len) {
    const chars = '0123456789abcdef';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[(Math.random() * 16) | 0];
    return out;
  }

  class ColdChainSim {
    constructor(actors) {
      this.actors = {
        lab: actors.lab.toLowerCase(),
        carrier: actors.carrier.toLowerCase(),
        hospital: actors.hospital.toLowerCase(),
      };
      this.reset();
    }

    reset() {
      this.batchId = '';
      this.state = 0; // Created
      this.readingCount = 0;
      this.lastReading = null;
      this.block = 18240115;
      this.events = [];
    }

    _beginTx() {
      this.block += 1;
      return { txHash: '0x' + randHex(64), block: this.block };
    }

    _emit(type, args, meta, gasUsed, from) {
      const evt = {
        type,
        args,
        txHash: meta.txHash,
        block: meta.block,
        gasUsed,
        from,
        emittedAt: Date.now(),
      };
      this.events.push(evt);
      return evt;
    }

    createBatch(sender, batchId) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.lab) {
        throw new ChainRevert('Solo el LABORATORIO puede crear el lote', meta.txHash, meta.block);
      }
      if (!batchId || !String(batchId).trim()) {
        throw new ChainRevert('El ID del lote no puede estar vacio', meta.txHash, meta.block);
      }
      if (this.batchId) {
        throw new ChainRevert('El lote ya fue creado', meta.txHash, meta.block);
      }
      this.batchId = String(batchId).trim();
      const evt = this._emit(
        'BatchCreated',
        { batchId: this.batchId, lab: this.actors.lab, carrier: this.actors.carrier, hospital: this.actors.hospital },
        meta,
        31240,
        from
      );
      return { ...meta, events: [evt], state: this.state, gasUsed: 31240 };
    }

    recordTemperature(sender, tempCenti, timestamp, signature) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.carrier) {
        throw new ChainRevert('Solo el TRANSPORTISTA puede registrar lecturas', meta.txHash, meta.block);
      }
      if (!this.batchId) {
        throw new ChainRevert('El lote no ha sido creado', meta.txHash, meta.block);
      }
      if (this.state !== 0 && this.state !== 1) {
        throw new ChainRevert('El lote no admite lecturas en este estado', meta.txHash, meta.block);
      }
      if (!Number.isInteger(tempCenti) || tempCenti < -4000 || tempCenti > 8000) {
        throw new ChainRevert('Temperatura fuera del rango del sensor', meta.txHash, meta.block);
      }
      if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(signature)) {
        throw new ChainRevert('Firma SHA-256 invalida (bytes32)', meta.txHash, meta.block);
      }

      const events = [];
      if (this.state === 0) this.state = 1;

      this.lastReading = { tempCenti, timestamp, signature: signature.toLowerCase() };
      this.readingCount += 1;

      events.push(
        this._emit('TemperatureRecorded', { tempCenti, timestamp, signature: signature.toLowerCase() }, meta, 46812, from)
      );

      if (tempCenti < MIN_TEMP_CENTI || tempCenti > MAX_TEMP_CENTI) {
        this.state = 2; // InQuarantine
        events.push(
          this._emit(
            'QuarantineTriggered',
            { tempCenti, timestamp, reason: 'Ruptura de cadena de frio: fuera de 2-8 C' },
            meta,
            24317,
            from
          )
        );
      }
      return { ...meta, events, state: this.state, gasUsed: 46812 + (events.length > 1 ? 24317 : 0) };
    }

    confirmDelivery(sender) {
      const meta = this._beginTx();
      const from = String(sender || '').toLowerCase();
      if (from !== this.actors.hospital) {
        throw new ChainRevert('Solo el HOSPITAL puede confirmar la entrega', meta.txHash, meta.block);
      }
      if (!this.batchId) {
        throw new ChainRevert('El lote no ha sido creado', meta.txHash, meta.block);
      }
      if (this.state === 3) {
        throw new ChainRevert('El lote ya fue entregado', meta.txHash, meta.block);
      }
      if (this.state === 2) {
        throw new ChainRevert('Lote en CUARENTENA: entrega bloqueada', meta.txHash, meta.block);
      }
      if (this.state !== 1) {
        throw new ChainRevert('El lote aun no inicia transito', meta.txHash, meta.block);
      }
      this.state = 3;
      const evt = this._emit('BatchDelivered', { hospital: from, timestamp: Math.floor(Date.now() / 1000) }, meta, 28901, from);
      return { ...meta, events: [evt], state: this.state, gasUsed: 28901 };
    }
  }

  // ─────────────────────────── SHA-256 ───────────────────────────
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  const rotr = (x, n) => (x >>> n) | (x << (32 - n));

  function sha256Bytes(bytes) {
    const l = bytes.length;
    const padded = new Uint8Array((((l + 9 + 63) >> 6) << 6));
    padded.set(bytes);
    padded[l] = 0x80;
    const dv = new DataView(padded.buffer);
    const bitLen = l * 8;
    dv.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
    dv.setUint32(padded.length - 4, bitLen >>> 0);

    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);

    for (let off = 0; off < padded.length; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = w[i - 15];
        const y = w[i - 2];
        const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
    return hex;
  }

  function toHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  async function sha256Hex(message) {
    const data = new TextEncoder().encode(String(message));
    if (root.crypto && root.crypto.subtle) {
      try {
        const digest = await root.crypto.subtle.digest('SHA-256', data);
        return '0x' + toHex(new Uint8Array(digest));
      } catch (_) {
        /* fallback abajo */
      }
    }
    return '0x' + sha256Bytes(data);
  }

  // Payload exacto que firma el transportista off-chain (misma cadena para verificar).
  function buildPayload(batchId, tempCenti, timestamp, actor) {
    const id = String(batchId || 'SIN-LOTE');
    const who = String(actor || '0x0').toLowerCase();
    return 'COLDCHAIN|batch=' + id + '|temp=' + tempCenti + '|ts=' + timestamp + '|actor=' + who;
  }

  const api = { ColdChainSim, ChainRevert, sha256Hex, sha256Bytes, buildPayload, STATES, MIN_TEMP_CENTI, MAX_TEMP_CENTI };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ColdChain = api;
})(typeof window !== 'undefined' ? window : globalThis);
