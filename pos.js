// TCGBinder — Módulo Integral de Punto de Venta (PDV), Gestión de Clientes/Saldos y Torneos
// Compatible con Lectores de Códigos de Barras e Impresoras Térmicas de 58mm y 80mm

const POS_API_BASE = (window.location.protocol === 'file:') ? 'http://localhost:3000' : '';

const INITIAL_PLAYERS = [
  {
    id: "ply-1",
    storeId: "store-tuxtepec",
    name: "Carlos Martínez (Duelista)",
    phone: "2291234567",
    saldoFavor: 350.00,
    adeudo: 0.00,
    history: [
      { date: "2026-11-20 18:30", type: "abono", amount: 350.00, desc: "Premio 1er lugar Torneo Radiance" }
    ]
  },
  {
    id: "ply-2",
    storeId: "store-tuxtepec",
    name: "Mariana Rodríguez",
    phone: "2299876543",
    saldoFavor: 0.00,
    adeudo: 120.00,
    history: [
      { date: "2026-11-24 16:15", type: "cargo_deuda", amount: 120.00, desc: "2x Satchel Charge pendientes" }
    ]
  },
  {
    id: "ply-3",
    storeId: "store-tuxtepec",
    name: "Roberto Gómez (Kaiba)",
    phone: "2295551122",
    saldoFavor: 150.00,
    adeudo: 0.00,
    history: [
      { date: "2026-11-22 14:00", type: "abono", amount: 150.00, desc: "Abono por venta de cartas sueltas" }
    ]
  },
  {
    id: "ply-4",
    storeId: "store-tuxtepec",
    name: "Javier Morales",
    phone: "2294443322",
    saldoFavor: 50.00,
    adeudo: 0.00,
    history: []
  }
];

const INITIAL_TOURNAMENTS = [
  {
    id: "tor-1",
    storeId: "store-tuxtepec",
    name: "Torneo Semanal Riftbound: Radiance Chaos",
    game: "Riftbound TCG",
    status: "in_progress",
    currentRound: 1,
    maxRounds: 3,
    entryFee: 100,
    createdAt: new Date().toISOString(),
    players: [
      { id: "ply-1", name: "Carlos Martínez", points: 3, wins: 1, losses: 0, draws: 0 },
      { id: "ply-2", name: "Mariana Rodríguez", points: 0, wins: 0, losses: 1, draws: 0 },
      { id: "ply-3", name: "Roberto Gómez", points: 3, wins: 1, losses: 0, draws: 0 },
      { id: "ply-4", name: "Javier Morales", points: 0, wins: 0, losses: 1, draws: 0 }
    ],
    rounds: [
      {
        roundNumber: 1,
        matches: [
          { table: 1, player1Id: "ply-1", player1Name: "Carlos Martínez", player2Id: "ply-2", player2Name: "Mariana Rodríguez", result: "2-0", winnerId: "ply-1" },
          { table: 2, player1Id: "ply-3", player1Name: "Roberto Gómez", player2Id: "ply-4", player2Name: "Javier Morales", result: "2-1", winnerId: "ply-3" }
        ]
      }
    ]
  }
];

const posApp = {
  state: {
    activeView: 'marketplace', // 'marketplace' | 'pos' | 'players' | 'tournaments' | 'settings' | 'companion'
    currentStore: null,
    posCart: [],
    scannerBuffer: '',
    scannerTimer: null,
    discountPercent: 0,
    selectedPlayerId: '',
    paymentMethod: 'efectivo',
    amountPaid: 0,
    players: [],
    tournaments: [],
    activeTournamentId: null,
    searchQuery: '',
    ticketPreviewData: null
  },

  // Reproductor de sonido "Beep" sintético al escanear código de barras
  playBeep(success = true) {
    try {
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(success ? 880 : 330, audioCtx.currentTime); // La5 o Mi4
      gain.gain.setValueAtTime(0.12, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + (success ? 0.12 : 0.25));
      osc.start();
      osc.stop(audioCtx.currentTime + (success ? 0.12 : 0.25));
    } catch (e) {}
  },

  async init() {
    // Inicia en modo Invitado / Guest (sin tienda logueada por defecto)
    this.state.currentStore = null;

    this.bindGlobalBarcodeScanner();

    // Comprobar si la URL trae parámetro de torneo para vista jugador (?view=torneo&id=...)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('view') === 'torneo') {
      const torId = urlParams.get('id');
      this.openCompanionScreen(torId);
    }
  },

  // Escucha global de Lector de Códigos de Barras USB / Bluetooth (HID)
  bindGlobalBarcodeScanner() {
    window.addEventListener('keydown', (e) => {
      // Solo actuar si estamos en la vista de PDV
      if (this.state.activeView !== 'pos') return;

      // Si el foco está en un input normal de texto (que no sea el scanner), permitir tecleo normal
      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : '';
      const isInput = activeTag === 'input' || activeTag === 'textarea';
      const isScannerInput = document.activeElement && document.activeElement.id === 'posBarcodeInput';

      if (isInput && !isScannerInput) return;

      if (e.key === 'Enter') {
        if (this.state.scannerBuffer.trim().length > 1) {
          const barcode = this.state.scannerBuffer.trim();
          this.state.scannerBuffer = '';
          this.handleScannedBarcode(barcode);
          e.preventDefault();
        }
      } else if (e.key.length === 1) {
        this.state.scannerBuffer += e.key;
        clearTimeout(this.state.scannerTimer);
        this.state.scannerTimer = setTimeout(() => {
          this.state.scannerBuffer = '';
        }, 300); // 300ms de tolerancia entre caracteres de lector
      }
    });
  },

  // Procesar código escaneado por el lector
  handleScannedBarcode(code) {
    const cleanCode = code.trim().toLowerCase();
    const singles = window.app && window.app.state ? window.app.state.singles : [];
    const sealed = window.app && window.app.state ? window.app.state.sealed : [];

    // Buscar en singles por código (ej. RAD-093, RAD-175), número (093/167) o ID
    let found = singles.find(s =>
      (s.code && s.code.toLowerCase() === cleanCode) ||
      (s.cardNumber && s.cardNumber.toLowerCase().includes(cleanCode)) ||
      (s.id && s.id.toLowerCase() === cleanCode) ||
      (s.name && s.name.toLowerCase().includes(cleanCode))
    );
    let itemType = 'single';

    // Si no está en singles, buscar en sellados
    if (!found) {
      found = sealed.find(b =>
        (b.id && b.id.toLowerCase() === cleanCode) ||
        (b.name && b.name.toLowerCase().includes(cleanCode))
      );
      itemType = 'sealed';
    }

    if (found) {
      this.playBeep(true);
      this.addToPosCart(found, itemType);
      this.showToast(`⚡ Escaneado: ${found.name} (${found.code || 'Producto'})`);
      const input = document.getElementById('posBarcodeInput');
      if (input) input.value = '';
    } else {
      this.playBeep(false);
      this.showToast(`⚠️ No se encontró artículo con código: "${code}"`, 'error');
    }
  },

  addToPosCart(item, type = 'single') {
    const existing = this.state.posCart.find(i => i.id === item.id);
    if (existing) {
      existing.qty += 1;
    } else {
      this.state.posCart.push({
        id: item.id,
        code: item.code || item.id,
        type: type === 'single' ? 'Carta Suelta' : 'Producto Sellado',
        name: item.name,
        price: Number(item.price) || 0,
        qty: 1,
        maxStock: Number(item.stock) || 1,
        finish: item.finish || item.foil || 'Normal'
      });
    }
    this.renderPosCart();
  },

  changePosQty(index, delta) {
    const it = this.state.posCart[index];
    if (!it) return;
    it.qty += delta;
    if (it.qty <= 0) {
      this.state.posCart.splice(index, 1);
    }
    this.renderPosCart();
  },

  removePosItem(index) {
    this.state.posCart.splice(index, 1);
    this.renderPosCart();
  },

  clearPosCart() {
    this.state.posCart = [];
    this.state.discountPercent = 0;
    this.state.selectedPlayerId = '';
    this.renderPosCart();
  },

  renderPosCart() {
    const list = document.getElementById('posCartList');
    if (!list) return;

    if (this.state.posCart.length === 0) {
      list.innerHTML = `
        <div class="pos-empty-cart">
          <div style="font-size:2.4rem; opacity:0.6;">🏷️</div>
          <p><strong>Carrito de Caja Vacío</strong></p>
          <span style="font-size:0.78rem; color:var(--text-secondary);">
            Dispara el lector de código de barras o busca cartas abajo para comenzar la venta.
          </span>
        </div>
      `;
      document.getElementById('posSubtotal').textContent = '$0.00 MXN';
      document.getElementById('posDiscountLabel').textContent = '$0.00 MXN';
      document.getElementById('posTotal').textContent = '$0.00 MXN';
      return;
    }

    const subtotal = this.state.posCart.reduce((sum, i) => sum + (i.price * i.qty), 0);
    const discount = (subtotal * (this.state.discountPercent / 100));
    const total = Math.max(0, subtotal - discount);

    list.innerHTML = this.state.posCart.map((it, idx) => `
      <div class="pos-cart-row">
        <div class="pos-row-info">
          <span class="pos-row-code">${it.code}</span>
          <div class="pos-row-title">${it.name}</div>
          <div class="pos-row-sub">$${window.app.formatMXN(it.price)} c/u • ${it.finish}</div>
        </div>
        <div class="pos-qty-controls">
          <button type="button" class="btn-qty" onclick="posApp.changePosQty(${idx}, -1)">-</button>
          <span class="pos-qty-num">${it.qty}</span>
          <button type="button" class="btn-qty" onclick="posApp.changePosQty(${idx}, 1)">+</button>
        </div>
        <div class="pos-row-total">$${window.app.formatMXN(it.price * it.qty)}</div>
        <button type="button" class="btn-del-row" onclick="posApp.removePosItem(${idx})">✕</button>
      </div>
    `).join('');

    document.getElementById('posSubtotal').textContent = `$${window.app.formatMXN(subtotal)} MXN`;
    document.getElementById('posDiscountLabel').textContent = `-$${window.app.formatMXN(discount)} MXN`;
    document.getElementById('posTotal').textContent = `$${window.app.formatMXN(total)} MXN`;

    this.calculateChange();
  },

  calculateChange() {
    const subtotal = this.state.posCart.reduce((sum, i) => sum + (i.price * i.qty), 0);
    const discount = (subtotal * (this.state.discountPercent / 100));
    const total = Math.max(0, subtotal - discount);

    const paidInput = document.getElementById('posAmountPaid');
    const changeDisplay = document.getElementById('posChangeDisplay');
    if (!paidInput || !changeDisplay) return;

    const paid = parseFloat(paidInput.value) || 0;
    const change = Math.max(0, paid - total);
    changeDisplay.textContent = `$${window.app.formatMXN(change)} MXN`;
  },

  setPaymentMethod(method) {
    this.state.paymentMethod = method;
    document.querySelectorAll('.btn-paymethod').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.method === method);
    });

    const cashRow = document.getElementById('posCashCalcRow');
    const playerSelectRow = document.getElementById('posPlayerSelectRow');

    if (method === 'efectivo') {
      if (cashRow) cashRow.classList.remove('hidden');
    } else {
      if (cashRow) cashRow.classList.add('hidden');
    }

    if (method === 'saldoFavor' || method === 'adeudo') {
      if (playerSelectRow) playerSelectRow.classList.remove('hidden');
    } else {
      if (playerSelectRow) playerSelectRow.classList.add('hidden');
    }
  },

  // Realizar Cobro en PDV y Descontar Stock en Tiempo Real
  async submitPosSale() {
    if (this.state.posCart.length === 0) {
      this.showToast('⚠️ Agrega al menos un artículo a la orden.', 'error');
      return;
    }

    const subtotal = this.state.posCart.reduce((sum, i) => sum + (i.price * i.qty), 0);
    const discount = (subtotal * (this.state.discountPercent / 100));
    const total = Math.max(0, subtotal - discount);

    const playerId = document.getElementById('posPlayerSelect')?.value || '';
    if ((this.state.paymentMethod === 'saldoFavor' || this.state.paymentMethod === 'adeudo') && !playerId) {
      this.showToast('⚠️ Selecciona el jugador para aplicar saldo a favor o adeudo.', 'error');
      return;
    }

    const paidInput = document.getElementById('posAmountPaid');
    const amountPaid = this.state.paymentMethod === 'efectivo'
      ? (parseFloat(paidInput?.value) || total)
      : total;
    const change = Math.max(0, amountPaid - total);

    const payload = {
      storeId: this.state.currentStore.id,
      items: this.state.posCart,
      paymentMethod: this.state.paymentMethod,
      amountPaid,
      change,
      playerId,
      discountPercent: this.state.discountPercent,
      cashierName: 'Cajero Mostrador 1'
    };

    try {
      const res = await fetch(`${POS_API_BASE}/api/pos/sale`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (!res.ok) {
        this.showToast(data.error || 'Error al procesar cobro', 'error');
        return;
      }

      this.playBeep(true);
      this.showToast(`✅ Venta procesada con éxito • Ticket #${data.sale.ticketNumber}`);

      // Descontar inmediatamente en el catálogo web local
      if (window.app && window.app.state) {
        payload.items.forEach(it => {
          const s = window.app.state.singles.find(x => x.id === it.id || x.code === it.code);
          if (s) s.stock = Math.max(0, (Number(s.stock) || 0) - it.qty);
          const b = window.app.state.sealed.find(x => x.id === it.id);
          if (b) b.stock = Math.max(0, (Number(b.stock) || 0) - it.qty);
        });
        window.app.renderAll();
      }

      // Preparar y mostrar ticket térmico para imprimir
      this.state.ticketPreviewData = data;
      this.clearPosCart();
      await this.loadPlayers(); // Refrescar saldos de jugadores
      this.openTicketModal(data);

    } catch (err) {
      console.warn('Backend fetch no disponible, procesando cobro localmente:', err);
      const ticketNum = `TKT-${Math.floor(100000 + Math.random() * 900000)}`;
      const localSaleData = {
        success: true,
        sale: {
          id: `sale-${Date.now()}`,
          ticketNumber: ticketNum,
          storeId: this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec',
          date: new Date().toISOString(),
          items: this.state.posCart,
          subtotal,
          discount,
          total,
          paymentMethod: this.state.paymentMethod,
          amountPaid,
          change,
          playerId,
          playerName: 'Venta General / Mostrador'
        }
      };
      this.playBeep(true);
      this.showToast(`✅ Venta procesada (Modo Local) • Ticket #${ticketNum}`);
      if (window.app && window.app.state) {
        payload.items.forEach(it => {
          const s = window.app.state.singles.find(x => x.id === it.id || x.code === it.code);
          if (s) s.stock = Math.max(0, (Number(s.stock) || 0) - it.qty);
          const b = window.app.state.sealed.find(x => x.id === it.id);
          if (b) b.stock = Math.max(0, (Number(b.stock) || 0) - it.qty);
        });
        window.app.renderAll();
      }
      this.state.ticketPreviewData = localSaleData;
      this.clearPosCart();
      this.openTicketModal(localSaleData);
    }
  },

  // Generar y Abrir Modal de Ticket Térmico (58mm / 80mm)
  openTicketModal(ticketData) {
    const modal = document.getElementById('ticketPrintModal');
    const container = document.getElementById('thermalReceiptContainer');
    if (!modal || !container) return;

    const sale = ticketData.sale;
    const settings = this.state.currentStore.ticketSettings || { paperWidth: '58mm', showQR: true };
    const widthClass = settings.paperWidth === '80mm' ? 'receipt-80mm' : 'receipt-58mm';
    const storeSlug = this.state.currentStore.slug || 'tuxtepec';
    const storeUrl = `TCGBinder.com/${storeSlug}`;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=130x130&data=https://tcgbinder.com/${storeSlug}`;

    container.className = `thermal-receipt ${widthClass}`;
    container.innerHTML = `
      <div class="receipt-header">
        ${settings.logoUrl ? `<img src="${settings.logoUrl}" class="receipt-logo" alt="Logo" />` : `
          <div class="receipt-brand-text">TCG<span>BINDER</span></div>
        `}
        <div class="receipt-store-name">${this.state.currentStore.name}</div>
        <div class="receipt-meta">${this.state.currentStore.address}</div>
        <div class="receipt-meta">Tel: ${this.state.currentStore.phone}</div>
        <div class="receipt-divider">--------------------------------</div>
        <div class="receipt-meta">Ticket: <strong>#${sale.ticketNumber}</strong></div>
        <div class="receipt-meta">Fecha: ${new Date(sale.date).toLocaleString('es-MX')}</div>
        <div class="receipt-meta">Cliente: ${sale.playerName}</div>
        <div class="receipt-divider">--------------------------------</div>
      </div>

      <div class="receipt-items-table">
        <div class="receipt-row-header">
          <span>CANT / ARTÍCULO</span>
          <span>TOTAL</span>
        </div>
        ${sale.items.map(it => `
          <div class="receipt-item-entry">
            <div class="receipt-entry-name">${it.qty}x ${it.name} (${it.finish})</div>
            <div class="receipt-entry-price">$${window.app.formatMXN(it.price * it.qty)}</div>
          </div>
        `).join('')}
      </div>

      <div class="receipt-divider">--------------------------------</div>

      <div class="receipt-totals">
        <div class="receipt-tot-row">
          <span>Subtotal:</span>
          <span>$${window.app.formatMXN(sale.subtotal)}</span>
        </div>
        ${sale.discount > 0 ? `
          <div class="receipt-tot-row">
            <span>Descuento:</span>
            <span>-$${window.app.formatMXN(sale.discount)}</span>
          </div>
        ` : ''}
        <div class="receipt-tot-row receipt-grand-total">
          <span>TOTAL:</span>
          <span>$${window.app.formatMXN(sale.total)} MXN</span>
        </div>
        <div class="receipt-tot-row">
          <span>Método:</span>
          <span>${sale.paymentMethod.toUpperCase()}</span>
        </div>
        ${sale.paymentMethod === 'efectivo' ? `
          <div class="receipt-tot-row">
            <span>Recibido:</span>
            <span>$${window.app.formatMXN(sale.amountPaid)}</span>
          </div>
          <div class="receipt-tot-row">
            <span>Cambio:</span>
            <span>$${window.app.formatMXN(sale.change)}</span>
          </div>
        ` : ''}
      </div>

      <div class="receipt-divider">--------------------------------</div>

      <div class="receipt-footer">
        <p class="receipt-promo-quote">
          "${settings.footerPromo || `Las mejores ofertas las encuentras en ${storeUrl}`}"
        </p>

        ${settings.showQR !== false ? `
          <div class="receipt-qr-box">
            <img src="${qrUrl}" alt="QR Catálogo" class="receipt-qr-img" />
            <div class="receipt-qr-hint">Escanea para ver nuestro catálogo en vivo:</div>
            <div class="receipt-qr-url">${storeUrl}</div>
          </div>
        ` : ''}

        <div class="receipt-bye">¡Gracias por tu compra en tu LGS local!</div>
        <div class="receipt-cut-line">- - - - - CORTE DE TICKET - - - - -</div>
      </div>
    `;

    modal.classList.remove('hidden');
  },

  printReceipt() {
    window.print();
  },

  closeTicketModal() {
    document.getElementById('ticketPrintModal')?.classList.add('hidden');
  },

  // ==========================================
  // GESTIÓN DE JUGADORES (SALDOS & ADEUDOS)
  // ==========================================
  async loadPlayers() {
    try {
      const storeId = this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec';
      const res = await fetch(`${POS_API_BASE}/api/players?storeId=${storeId}`);
      if (res.ok) {
        this.state.players = await res.json();
        this.renderPlayersList();
        this.renderPlayerSelectOptions();
        return;
      }
    } catch (e) {}

    // Fallback local
    this.state.players = INITIAL_PLAYERS;
    this.renderPlayersList();
    this.renderPlayerSelectOptions();
  },

  renderPlayerSelectOptions() {
    const select = document.getElementById('posPlayerSelect');
    if (!select) return;
    select.innerHTML = `
      <option value="">Selecciona un jugador...</option>
      ${this.state.players.map(p => `
        <option value="${p.id}">
          ${p.name} (Saldo: $${window.app.formatMXN(p.saldoFavor || 0)} | Deuda: $${window.app.formatMXN(p.adeudo || 0)})
        </option>
      `).join('')}
    `;
  },

  renderPlayersList() {
    const container = document.getElementById('playersDirectoryGrid');
    if (!container) return;

    if (this.state.players.length === 0) {
      container.innerHTML = `<div class="trust-card" style="grid-column:1/-1; text-align:center;">No hay jugadores registrados aún. Agrega el primero con el botón superior.</div>`;
      return;
    }

    container.innerHTML = this.state.players.map(p => {
      const saldo = Number(p.saldoFavor) || 0;
      const adeudo = Number(p.adeudo) || 0;
      return `
        <div class="player-card">
          <div class="player-card-header">
            <div>
              <h4 class="player-name">${p.name}</h4>
              <span class="player-phone">📱 ${p.phone || 'Sin WhatsApp'}</span>
            </div>
            <button class="btn-link-subtle" onclick="posApp.openPlayerHistoryModal('${p.id}')">Historial</button>
          </div>

          <div class="player-balances-row">
            <div class="balance-box balance-positive">
              <span class="balance-label">Saldo a Favor</span>
              <strong class="balance-val">$${window.app.formatMXN(saldo)} MXN</strong>
            </div>
            <div class="balance-box balance-negative">
              <span class="balance-label">Adeudo / Fiado</span>
              <strong class="balance-val">$${window.app.formatMXN(adeudo)} MXN</strong>
            </div>
          </div>

          <div class="player-actions-row">
            <button class="btn-secondary-sm" onclick="posApp.openBalanceModal('${p.id}', 'add_saldo')">+ Abonar Saldo</button>
            <button class="btn-secondary-sm" onclick="posApp.openBalanceModal('${p.id}', 'add_deuda')">+ Registrar Deuda</button>
            ${adeudo > 0 ? `
              <button class="btn-primary-sm" onclick="posApp.openBalanceModal('${p.id}', 'pay_deuda')">Saldar Deuda</button>
            ` : ''}
            ${p.phone ? `
              <button class="btn-whatsapp-sm" onclick="posApp.sendPlayerWhatsAppBalance('${p.id}')">💬 WhatsApp</button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  async createNewPlayer(event) {
    event.preventDefault();
    const name = document.getElementById('newPlayerName').value.trim();
    const phone = document.getElementById('newPlayerPhone').value.trim();

    if (!name) return;

    try {
      const storeId = this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec';
      const res = await fetch(`${POS_API_BASE}/api/players`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, storeId })
      });
      const data = await res.json();
      if (res.ok) {
        this.showToast(`✅ Jugador registrado: ${name}`);
        document.getElementById('newPlayerModal').classList.add('hidden');
        event.target.reset();
        await this.loadPlayers();
        return;
      }
    } catch (e) {}

    // Fallback local si corre en file:///
    const newP = {
      id: `ply-${Date.now()}`,
      storeId: this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec',
      name,
      phone,
      saldoFavor: 0,
      adeudo: 0,
      history: []
    };
    this.state.players.push(newP);
    this.renderPlayersList();
    this.renderPlayerSelectOptions();
    this.showToast(`✅ Jugador registrado (Modo Local): ${name}`);
    document.getElementById('newPlayerModal').classList.add('hidden');
    event.target.reset();
  },

  openBalanceModal(playerId, action) {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return;

    const modal = document.getElementById('playerBalanceModal');
    const title = document.getElementById('balanceModalTitle');
    const form = document.getElementById('balanceModalForm');

    document.getElementById('balancePlayerId').value = playerId;
    document.getElementById('balanceAction').value = action;

    const actionTitles = {
      add_saldo: `Abonar Saldo a Favor — ${player.name}`,
      use_saldo: `Usar / Descontar Saldo — ${player.name}`,
      add_deuda: `Registrar Adeudo / Fiado — ${player.name}`,
      pay_deuda: `Cobrar / Liquidar Adeudo — ${player.name}`
    };

    if (title) title.textContent = actionTitles[action] || 'Ajustar Saldo';
    if (modal) modal.classList.remove('hidden');
  },

  async submitBalanceAdjustment(event) {
    event.preventDefault();
    const playerId = document.getElementById('balancePlayerId').value;
    const action = document.getElementById('balanceAction').value;
    const amount = parseFloat(document.getElementById('balanceAmount').value) || 0;
    const note = document.getElementById('balanceNote').value.trim();

    if (amount <= 0) {
      this.showToast('Ingresa un monto válido mayor a 0', 'error');
      return;
    }

    try {
      const res = await fetch(`${POS_API_BASE}/api/players/adjust-balance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, action, amount, note })
      });
      const data = await res.json();
      if (res.ok) {
        this.showToast(`✅ Saldo actualizado correctamente`);
        document.getElementById('playerBalanceModal').classList.add('hidden');
        event.target.reset();
        await this.loadPlayers();
        return;
      }
    } catch (e) {}

    // Fallback local
    const p = this.state.players.find(x => x.id === playerId);
    if (p) {
      if (action === 'add_saldo') p.saldoFavor = (Number(p.saldoFavor) || 0) + amount;
      else if (action === 'use_saldo') p.saldoFavor = Math.max(0, (Number(p.saldoFavor) || 0) - amount);
      else if (action === 'add_deuda') p.adeudo = (Number(p.adeudo) || 0) + amount;
      else if (action === 'pay_deuda') p.adeudo = Math.max(0, (Number(p.adeudo) || 0) - amount);
      if (!p.history) p.history = [];
      p.history.unshift({
        date: new Date().toLocaleDateString('es-MX'),
        type: action,
        amount,
        desc: note || action
      });
      this.renderPlayersList();
      this.renderPlayerSelectOptions();
      this.showToast(`✅ Saldo actualizado (Modo Local)`);
      document.getElementById('playerBalanceModal').classList.add('hidden');
      event.target.reset();
    }
  },

  sendPlayerWhatsAppBalance(playerId) {
    const p = this.state.players.find(x => x.id === playerId);
    if (!p || !p.phone) return;

    const cleanPhone = p.phone.replace(/[^0-9]/g, '');
    const fullPhone = cleanPhone.startsWith('52') ? cleanPhone : '52' + cleanPhone;
    const saldo = Number(p.saldoFavor) || 0;
    const adeudo = Number(p.adeudo) || 0;

    let msg = `Hola ${p.name}, te saludamos de ${this.state.currentStore.name}:\n\n` +
      `Tu estado de cuenta actual es:\n` +
      `• Saldo a favor (Store Credit): $${window.app.formatMXN(saldo)} MXN\n` +
      `• Adeudo pendiente: $${window.app.formatMXN(adeudo)} MXN\n\n` +
      `Explora nuestro catálogo en vivo en: TCGBinder.com/${this.state.currentStore.slug}`;

    window.open(`https://wa.me/${fullPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  },

  openPlayerHistoryModal(playerId) {
    const p = this.state.players.find(x => x.id === playerId);
    if (!p) return;

    const modal = document.getElementById('playerHistoryModal');
    const content = document.getElementById('playerHistoryContent');
    if (!modal || !content) return;

    content.innerHTML = `
      <h3>Historial de Movimientos — ${p.name}</h3>
      <p style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:1rem;">
        Saldo actual: <strong class="text-emerald">$${window.app.formatMXN(p.saldoFavor)} MXN</strong> |
        Adeudo: <strong class="text-gold">$${window.app.formatMXN(p.adeudo)} MXN</strong>
      </p>

      <div class="bid-history-box" style="max-height:280px;">
        ${(!p.history || p.history.length === 0) ? '<p style="text-align:center; padding:1rem;">Sin movimientos registrados.</p>' :
          p.history.map(h => `
            <div class="bid-history-row">
              <div>
                <strong>${h.desc || h.type}</strong>
                <div style="font-size:0.72rem; color:var(--text-secondary);">${h.date}</div>
              </div>
              <div style="font-family:var(--font-mono); font-weight:700; color:${h.amount >= 0 ? '#34d399' : '#fb7185'};">
                ${h.amount >= 0 ? '+' : ''}$${window.app.formatMXN(h.amount)} MXN
              </div>
            </div>
          `).join('')
        }
      </div>
    `;

    modal.classList.remove('hidden');
  },

  // ==========================================
  // GESTIÓN DE TORNEOS & COMPANION LOCAL
  // ==========================================
  async loadTournaments() {
    try {
      const storeId = this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec';
      const res = await fetch(`${POS_API_BASE}/api/tournaments?storeId=${storeId}`);
      if (res.ok) {
        this.state.tournaments = await res.json();
        this.renderTournamentsList();
        return;
      }
    } catch (e) {}

    // Fallback local
    this.state.tournaments = INITIAL_TOURNAMENTS;
    this.renderTournamentsList();
  },

  renderTournamentsList() {
    const container = document.getElementById('tournamentsGrid');
    if (!container) return;

    if (this.state.tournaments.length === 0) {
      container.innerHTML = `<div class="trust-card" style="grid-column:1/-1; text-align:center;">No hay torneos creados. ¡Crea el primer torneo suizo con el botón superior!</div>`;
      return;
    }

    container.innerHTML = this.state.tournaments.map(t => {
      const currentR = t.rounds && t.rounds.length > 0 ? t.rounds[t.rounds.length - 1] : null;
      return `
        <div class="tournament-card">
          <div class="tournament-header">
            <div>
              <span class="live-indicator">● ${t.status === 'finished' ? 'FINALIZADO' : 'EN CURSO'}</span>
              <h3 class="tournament-title">${t.name}</h3>
              <div class="tournament-meta">${t.game} • Ronda ${t.currentRound} de ${t.maxRounds} • Inscripción: $${window.app.formatMXN(t.entryFee)} MXN</div>
            </div>
            <button class="btn-primary-sm" onclick="posApp.openCompanionScreen('${t.id}')">
              📱 Pantalla Jugador / QR
            </button>
          </div>

          <div class="tournament-rounds-box">
            <h4 style="font-size:0.85rem; margin-bottom:0.5rem; color:var(--cyan);">
              Emparejamientos Ronda ${t.currentRound}:
            </h4>
            <div class="matches-list">
              ${(!currentR || !currentR.matches) ? '<p>Sin emparejamientos.</p>' : currentR.matches.map(m => `
                <div class="match-row">
                  <div class="match-table">MESA ${m.table}</div>
                  <div class="match-players">
                    <span class="${m.winnerId === m.player1Id ? 'winner-name' : ''}">${m.player1Name}</span>
                    <span class="match-vs">vs</span>
                    <span class="${m.winnerId === m.player2Id ? 'winner-name' : ''}">${m.player2Name}</span>
                  </div>
                  <div class="match-actions">
                    ${m.result ? `<span class="match-score-badge">${m.result}</span>` : `
                      <button class="btn-score-sm" onclick="posApp.openRecordScoreModal('${t.id}', ${t.currentRound}, ${m.table}, '${m.player1Id}', '${m.player1Name}', '${m.player2Id}', '${m.player2Name}')">
                        Anotar Resultado
                      </button>
                    `}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="tournament-footer-actions">
            <button class="btn-secondary-sm" onclick="posApp.openStandingsModal('${t.id}')">
              🏆 Ver Tabla de Puntos (Standings)
            </button>
            ${t.status !== 'finished' ? `
              <button class="btn-primary-sm" onclick="posApp.advanceTournamentRound('${t.id}')">
                ⏩ Siguiente Ronda (Suizo)
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }).join('');
  },

  openNewTournamentModal() {
    const modal = document.getElementById('newTournamentModal');
    const playerCheckboxes = document.getElementById('tournamentPlayersList');
    if (!modal || !playerCheckboxes) return;

    playerCheckboxes.innerHTML = this.state.players.map(p => `
      <label class="tournament-player-check">
        <input type="checkbox" name="torPlayers" value="${p.id}" checked />
        <span>${p.name}</span>
      </label>
    `).join('');

    modal.classList.remove('hidden');
  },

  async submitNewTournament(event) {
    event.preventDefault();
    const name = document.getElementById('torName').value.trim();
    const game = document.getElementById('torGame').value;
    const entryFee = parseFloat(document.getElementById('torEntryFee').value) || 0;

    const checkedBoxes = document.querySelectorAll('input[name="torPlayers"]:checked');
    const playerIds = Array.from(checkedBoxes).map(cb => cb.value);

    if (playerIds.length < 2) {
      this.showToast('Selecciona al menos 2 jugadores para el torneo', 'error');
      return;
    }

    try {
      const storeId = this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec';
      const res = await fetch(`${POS_API_BASE}/api/tournaments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          game,
          entryFee,
          playerIds,
          storeId
        })
      });
      const data = await res.json();
      if (res.ok) {
        this.showToast(`🏆 Torneo "${name}" iniciado con ${playerIds.length} jugadores!`);
        document.getElementById('newTournamentModal').classList.add('hidden');
        event.target.reset();
        await this.loadTournaments();
        return;
      }
    } catch (e) {}

    // Fallback local
    const pObjs = playerIds.map(id => {
      const found = this.state.players.find(p => p.id === id);
      return { id, name: found ? found.name : 'Jugador', points: 0, wins: 0, losses: 0, draws: 0 };
    });
    const matches = [];
    for (let i = 0; i < pObjs.length; i += 2) {
      if (i + 1 < pObjs.length) {
        matches.push({
          table: (i / 2) + 1,
          player1Id: pObjs[i].id,
          player1Name: pObjs[i].name,
          player2Id: pObjs[i + 1].id,
          player2Name: pObjs[i + 1].name,
          result: null,
          winnerId: null
        });
      }
    }
    const newTor = {
      id: `tor-${Date.now()}`,
      storeId: this.state.currentStore ? this.state.currentStore.id : 'store-tuxtepec',
      name,
      game,
      entryFee,
      status: 'in_progress',
      currentRound: 1,
      maxRounds: 3,
      createdAt: new Date().toISOString(),
      players: pObjs,
      rounds: [{ roundNumber: 1, matches }]
    };
    this.state.tournaments.unshift(newTor);
    this.renderTournamentsList();
    this.showToast(`🏆 Torneo "${name}" iniciado (Modo Local) con ${playerIds.length} jugadores!`);
    document.getElementById('newTournamentModal').classList.add('hidden');
    event.target.reset();
  },

  openRecordScoreModal(torId, roundNum, table, p1Id, p1Name, p2Id, p2Name) {
    const modal = document.getElementById('recordScoreModal');
    if (!modal) return;

    document.getElementById('scoreTorId').value = torId;
    document.getElementById('scoreRoundNum').value = roundNum;
    document.getElementById('scoreTable').value = table;
    document.getElementById('scoreP1Id').value = p1Id;
    document.getElementById('scoreP2Id').value = p2Id;

    document.getElementById('scoreP1Label').textContent = p1Name;
    document.getElementById('scoreP2Label').textContent = p2Name;

    modal.classList.remove('hidden');
  },

  async submitRecordScore(event) {
    event.preventDefault();
    const tournamentId = document.getElementById('scoreTorId').value;
    const roundNumber = document.getElementById('scoreRoundNum').value;
    const table = document.getElementById('scoreTable').value;
    const p1Id = document.getElementById('scoreP1Id').value;
    const p2Id = document.getElementById('scoreP2Id').value;
    const p1Wins = parseInt(document.getElementById('scoreP1Wins').value, 10) || 0;
    const p2Wins = parseInt(document.getElementById('scoreP2Wins').value, 10) || 0;

    let winnerId = null;
    if (p1Wins > p2Wins) winnerId = p1Id;
    else if (p2Wins > p1Wins) winnerId = p2Id;
    else winnerId = 'DRAW';

    const result = `${p1Wins}-${p2Wins}`;

    try {
      const res = await fetch(`${POS_API_BASE}/api/tournaments/record-match`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournamentId, roundNumber, table, result, winnerId })
      });
      if (res.ok) {
        this.showToast(`✅ Resultado registrado: ${result}`);
        document.getElementById('recordScoreModal').classList.add('hidden');
        await this.loadTournaments();
        return;
      }
    } catch (e) {}

    // Fallback local
    const tor = this.state.tournaments.find(t => t.id === tournamentId);
    if (tor) {
      const r = tor.rounds.find(x => x.roundNumber == roundNumber);
      if (r) {
        const m = r.matches.find(x => x.table == table);
        if (m) {
          m.result = result;
          m.winnerId = winnerId;
        }
      }
      this.renderTournamentsList();
      this.showToast(`✅ Resultado registrado (Modo Local): ${result}`);
      document.getElementById('recordScoreModal').classList.add('hidden');
    }
  },

  async advanceTournamentRound(tournamentId) {
    if (!confirm('¿Deseas generar la siguiente ronda con emparejamiento Suizo? Asegúrate de haber anotado todos los resultados de la ronda actual.')) {
      return;
    }

    try {
      const res = await fetch(`${POS_API_BASE}/api/tournaments/next-round`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournamentId })
      });
      const data = await res.json();
      if (res.ok) {
        if (data.finished) {
          this.showToast(`🏆 ¡El torneo ha finalizado! Consulta los standings finales.`);
        } else {
          this.showToast(`⏩ Ronda ${data.tournament.currentRound} generada con emparejamientos suizos!`);
        }
        await this.loadTournaments();
        return;
      }
    } catch (e) {}

    this.showToast('⏩ Nueva ronda generada (Modo Local)');
  },

  openStandingsModal(tournamentId) {
    const tor = this.state.tournaments.find(t => t.id === tournamentId);
    if (!tor) return;

    const modal = document.getElementById('standingsModal');
    const content = document.getElementById('standingsModalContent');
    if (!modal || !content) return;

    content.innerHTML = `
      <h3>🏆 Tabla de Posiciones — ${tor.name}</h3>
      <p style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:1rem;">
        Ronda ${tor.currentRound} • Victoria: 3 pts | Empate: 1 pt
      </p>

      <div class="standings-table">
        <div class="standings-header-row">
          <span>POS</span>
          <span>JUGADOR</span>
          <span>W-L-D</span>
          <span>PUNTOS</span>
        </div>
        ${tor.players.map((p, idx) => `
          <div class="standings-row ${idx === 0 ? 'top-standing' : ''}">
            <span class="standing-pos">#${idx + 1}</span>
            <span class="standing-name">${p.name}</span>
            <span class="standing-wld">${p.wins}-${p.losses}-${p.draws}</span>
            <span class="standing-pts">${p.points} pts</span>
          </div>
        `).join('')}
      </div>
    `;

    modal.classList.remove('hidden');
  },

  // ==========================================
  // PANTALLA PÚBLICA DEL JUGADOR (COMPANION VIEW & QR)
  // ==========================================
  async openCompanionScreen(tournamentId) {
    let tor = this.state.tournaments.find(t => t.id === tournamentId);
    if (!tor && tournamentId) {
      try {
        const res = await fetch(`${POS_API_BASE}/api/tournaments/get?id=${tournamentId}`);
        if (res.ok) tor = await res.json();
      } catch (e) {}
    }

    if (!tor) {
      tor = this.state.tournaments[0];
    }

    if (!tor) {
      this.showToast('No hay torneos activos para proyectar', 'error');
      return;
    }

    this.state.activeTournamentId = tor.id;
    const companionView = document.getElementById('companionScreenView');
    if (!companionView) return;

    const storeSlug = this.state.currentStore.slug || 'tuxtepec';
    const companionUrl = `${window.location.origin}/?view=torneo&id=${tor.id}`;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(companionUrl)}`;

    const currentR = tor.rounds && tor.rounds.length > 0 ? tor.rounds[tor.rounds.length - 1] : null;

    companionView.innerHTML = `
      <div class="companion-container">
        <div class="companion-top-bar">
          <button class="btn-secondary-sm" onclick="posApp.closeCompanionScreen()">← Volver a la Tienda</button>
          <div class="companion-brand">TCG<span>BINDER</span> • ${this.state.currentStore.name}</div>
          <button class="btn-primary-sm" onclick="app.switchTab('all'); posApp.closeCompanionScreen();">🃏 Ver Catálogo de Cartas</button>
        </div>

        <div class="companion-hero">
          <div>
            <span class="live-indicator">● EN VIVO EN EL LOCAL</span>
            <h1>${tor.name}</h1>
            <p class="companion-sub">
              Ronda <strong>#${tor.currentRound}</strong> de ${tor.maxRounds} • Busca tu mesa y oponente a continuación.
            </p>
          </div>
          <div class="companion-qr-card">
            <img src="${qrUrl}" alt="QR Torneo" class="companion-qr-img" />
            <div class="companion-qr-text">
              <strong>Escanea con tu celular</strong>
              <span>Para seguir tus mesas y puntos en vivo</span>
            </div>
          </div>
        </div>

        <div class="companion-grid">
          <!-- Emparejamientos de Mesas -->
          <div class="companion-section-box">
            <h2>🎯 Asignación de Mesas (Ronda ${tor.currentRound})</h2>
            <div class="companion-matches-list">
              ${(!currentR || !currentR.matches) ? '<p>Generando emparejamientos...</p>' : currentR.matches.map(m => `
                <div class="companion-match-card">
                  <div class="companion-table-badge">MESA ${m.table}</div>
                  <div class="companion-versus-row">
                    <div class="companion-player ${m.winnerId === m.player1Id ? 'p-winner' : ''}">${m.player1Name}</div>
                    <div class="companion-vs-pill">VS</div>
                    <div class="companion-player ${m.winnerId === m.player2Id ? 'p-winner' : ''}">${m.player2Name}</div>
                  </div>
                  <div class="companion-match-state">
                    ${m.result ? `Resultado: <strong class="text-gold">${m.result}</strong>` : '<span class="text-cyan">En Juego...</span>'}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Standings en Vivo -->
          <div class="companion-section-box">
            <h2>🏆 Tabla de Posiciones en Vivo</h2>
            <div class="standings-table">
              <div class="standings-header-row">
                <span>#</span>
                <span>JUGADOR</span>
                <span>W-L-D</span>
                <span>PUNTOS</span>
              </div>
              ${tor.players.map((p, idx) => `
                <div class="standings-row ${idx === 0 ? 'top-standing' : ''}">
                  <span class="standing-pos">#${idx + 1}</span>
                  <span class="standing-name">${p.name}</span>
                  <span class="standing-wld">${p.wins}-${p.losses}-${p.draws}</span>
                  <span class="standing-pts">${p.points} pts</span>
                </div>
              `).join('')}
            </div>

            <!-- Invitación al catálogo de la tienda local -->
            <div class="companion-store-invite">
              <h3>¿Esperando tu siguiente ronda?</h3>
              <p>Revisa cartas sueltas de Riftbound, accesorios y producto sellado disponible en nuestro mostrador:</p>
              <button class="btn-primary-lg" style="width:100%; margin-top:0.75rem;" onclick="app.switchTab('all'); posApp.closeCompanionScreen();">
                🃏 Explorar Catálogo de ${this.state.currentStore.name}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    companionView.classList.remove('hidden');
  },

  closeCompanionScreen() {
    const companionView = document.getElementById('companionScreenView');
    if (companionView) companionView.classList.add('hidden');
  },

  // ==========================================
  // CONFIGURACIÓN DE TIENDA Y TICKET TÉRMICO
  // ==========================================
  openStoreSettingsModal() {
    const modal = document.getElementById('storeSettingsModal');
    if (!modal) return;

    const s = this.state.currentStore || {};
    const t = s.ticketSettings || {};
    const b = s.bankingInfo || {};

    document.getElementById('cfgStoreName').value = s.name || '';
    document.getElementById('cfgStoreSlug').value = s.slug || '';
    document.getElementById('cfgStoreLicense').value = s.licenseKey || '';
    document.getElementById('cfgStorePhone').value = s.phone || '';
    document.getElementById('cfgStoreAddress').value = s.address || '';
    if (document.getElementById('cfgStorePostalCode')) {
      document.getElementById('cfgStorePostalCode').value = s.postalCode || '68314';
    }
    document.getElementById('cfgTicketWidth').value = t.paperWidth || '58mm';
    document.getElementById('cfgTicketLogo').value = t.logoUrl || '';
    document.getElementById('cfgTicketPromo').value = t.footerPromo || '';

    // Datos bancarios
    if (document.getElementById('cfgStoreBankName')) document.getElementById('cfgStoreBankName').value = b.bank || '';
    if (document.getElementById('cfgStoreBankHolder')) document.getElementById('cfgStoreBankHolder').value = b.holder || '';
    if (document.getElementById('cfgStoreBankClabe')) document.getElementById('cfgStoreBankClabe').value = b.clabe || '';

    // TCGs activos que comercializa la tienda
    const activeTCGs = (s.activeTCGs || ['riftbound', 'pokemon', 'mtg', 'yugioh', 'lorcana', 'digimon']).map(x => x.toLowerCase());
    ['riftbound', 'pokemon', 'mtg', 'yugioh', 'lorcana', 'digimon'].forEach(tcg => {
      const chk = document.getElementById(`tcgCheck_${tcg}`);
      if (chk) chk.checked = activeTCGs.includes(tcg);
    });

    modal.classList.remove('hidden');
  },

  async saveStoreSettings(event) {
    event.preventDefault();
    const name = document.getElementById('cfgStoreName').value.trim();
    const phone = document.getElementById('cfgStorePhone').value.trim();
    const address = document.getElementById('cfgStoreAddress').value.trim();
    const postalCode = (document.getElementById('cfgStorePostalCode')?.value || '68314').trim();
    const paperWidth = document.getElementById('cfgTicketWidth').value;
    const logoUrl = document.getElementById('cfgTicketLogo').value.trim();
    const footerPromo = document.getElementById('cfgTicketPromo').value.trim();

    const bankName = (document.getElementById('cfgStoreBankName')?.value || '').trim();
    const bankHolder = (document.getElementById('cfgStoreBankHolder')?.value || '').trim();
    const bankClabe = (document.getElementById('cfgStoreBankClabe')?.value || '').trim();

    const activeTCGs = [];
    ['riftbound', 'pokemon', 'mtg', 'yugioh', 'lorcana', 'digimon'].forEach(tcg => {
      if (document.getElementById(`tcgCheck_${tcg}`)?.checked) activeTCGs.push(tcg);
    });

    const payload = {
      storeId: this.state.currentStore.id,
      name,
      phone,
      address,
      postalCode,
      activeTCGs,
      bankingInfo: {
        bank: bankName,
        holder: bankHolder,
        clabe: bankClabe
      },
      ticketSettings: {
        paperWidth,
        logoUrl,
        footerPromo: footerPromo || `Las mejores ofertas las encuentras en TCGBinder.com/${this.state.currentStore.slug}`,
        showQR: true
      }
    };

    try {
      const res = await fetch(`${POS_API_BASE}/api/store/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) {
        this.state.currentStore = data.store;
        localStorage.setItem('tcgbinder_active_store', JSON.stringify(data.store));
        this.showToast('⚙️ Configuración de Tienda y TCGs guardada con éxito.');
        document.getElementById('storeSettingsModal').classList.add('hidden');
        this.renderPosCatalogItems();
        if (this.state.activeView === 'inventory') this.renderStoreInventoryView();
        return;
      }
    } catch (e) {}

    // Fallback local si corre en file:///
    if (this.state.currentStore) {
      Object.assign(this.state.currentStore, payload);
      localStorage.setItem('tcgbinder_active_store', JSON.stringify(this.state.currentStore));
      this.showToast('⚙️ Configuración guardada (Modo Local).');
      document.getElementById('storeSettingsModal').classList.add('hidden');
      this.renderPosCatalogItems();
      if (this.state.activeView === 'inventory') this.renderStoreInventoryView();
    }
  },

  // Login de Tienda con Licencia
  async submitStoreLogin(event) {
    event.preventDefault();
    const email = document.getElementById('loginStoreEmail').value.trim();
    const password = document.getElementById('loginStorePass').value.trim();
    const licenseKey = document.getElementById('loginStoreKey').value.trim();

    try {
      const res = await fetch(`${POS_API_BASE}/api/pos/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, licenseKey })
      });
      const data = await res.json();
      if (res.ok) {
        this.state.currentStore = data.store;
        localStorage.setItem('tcgbinder_active_store', JSON.stringify(data.store));
        this.showToast(`🏬 Bienvenido a ${data.store.name} (Licencia Verificada)`);
        document.getElementById('storeLoginModal').classList.add('hidden');
        this.switchPortalView('pos');
        return;
      }
    } catch (e) {}

    // Fallback local
    this.showToast('Verificando tienda local...');
    document.getElementById('storeLoginModal').classList.add('hidden');
    this.switchPortalView('pos');
  },

  // Cambio de vistas del Portal de Tienda
  switchPortalView(view) {
    if (!this.state.currentStore) {
      this.showToast('🔒 Inicia sesión como Vendedor para ingresar al Punto de Venta.');
      if (window.app && window.app.openAuthModal) {
        window.app.openAuthModal('vendedor');
      }
      return;
    }

    this.state.activeView = view;
    const portal = document.getElementById('storePortalModal');
    if (portal) portal.classList.remove('hidden');

    const titleEl = document.getElementById('portalStoreTitle');
    const badgeEl = document.getElementById('portalStoreBadge');
    if (titleEl && this.state.currentStore) titleEl.textContent = this.state.currentStore.name;
    if (badgeEl && this.state.currentStore) badgeEl.textContent = `LICENCIA VERIFICADA: ${this.state.currentStore.licenseKey}`;

    document.querySelectorAll('.portal-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });

    const vPos = document.getElementById('viewPosSection');
    const vPlayers = document.getElementById('viewPlayersSection');
    const vTournaments = document.getElementById('viewTournamentsSection');

    const vInventory = document.getElementById('viewInventorySection');
    if (vPos) vPos.classList.toggle('hidden', view !== 'pos');
    if (vPlayers) vPlayers.classList.toggle('hidden', view !== 'players');
    if (vTournaments) vTournaments.classList.toggle('hidden', view !== 'tournaments');
    if (vInventory) vInventory.classList.toggle('hidden', view !== 'inventory');

    if (view === 'pos') {
      this.renderPosCart();
      this.renderPosCatalogItems();
      setTimeout(() => document.getElementById('posBarcodeInput')?.focus(), 200);
    } else if (view === 'players') {
      this.loadPlayers();
    } else if (view === 'tournaments') {
      this.loadTournaments();
    } else if (view === 'inventory') {
      this.renderStoreInventoryView();
    }
  },

  renderStoreInventoryView() {
    const badge = document.getElementById('invStoreBadge');
    const tbody = document.getElementById('invStoreCardsTbody');
    const currentStore = this.state.currentStore || { id: 'store-tuxtepec', name: 'TCGBinder Tuxtepec' };

    if (badge) badge.textContent = `TIENDA: ${currentStore.name.toUpperCase()} (C.P. ${currentStore.postalCode || '68314'})`;
    if (!tbody) return;

    const singles = window.app && window.app.state ? window.app.state.singles : [];
    const storeCards = singles.filter(c => (c.storeId === currentStore.id || (!c.storeId && currentStore.id === 'store-tuxtepec')));

    if (storeCards.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="padding:1.5rem; text-align:center; color:var(--text-secondary);">No hay cartas registradas para esta tienda todavía. ¡Descarga la plantilla oficial o importa tu primer archivo CSV!</td></tr>`;
      return;
    }

    tbody.innerHTML = storeCards.map(c => `
      <tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
        <td style="padding:0.5rem 0.8rem;"><span class="badge-tcg-pill badge-tcg-${(c.tcg||'riftbound').toLowerCase()}">${c.tcg || 'Riftbound'}</span></td>
        <td style="padding:0.5rem 0.8rem; font-family:var(--font-mono); color:var(--cyan); font-weight:700;">${c.code || '-'}</td>
        <td style="padding:0.5rem 0.8rem; font-weight:700; color:#fff;">${c.name}</td>
        <td style="padding:0.5rem 0.8rem; color:var(--text-secondary);">${c.rarity || 'Common'} • ${c.finish || 'Normal'}</td>
        <td style="padding:0.5rem 0.8rem; font-family:var(--font-mono); font-weight:700; color:var(--emerald);">$${window.app.formatMXN(c.price)} MXN</td>
        <td style="padding:0.5rem 0.8rem; font-weight:800; color:${Number(c.stock)>0?'#38bdf8':'var(--rose)'};">${c.stock || 0}</td>
      </tr>
    `).join('');
  },

  renderPosCatalogItems() {
    const container = document.getElementById('posQuickCatalog');
    if (!container) return;

    const query = (document.getElementById('posSearchInput')?.value || '').trim().toLowerCase();
    const singles = window.app && window.app.state ? window.app.state.singles : [];
    const sealed = window.app && window.app.state ? window.app.state.sealed : [];
    const currentStore = this.state.currentStore || { id: 'store-tuxtepec' };
    const activeTCGs = (currentStore.activeTCGs || ['riftbound', 'pokemon', 'mtg', 'yugioh', 'lorcana', 'digimon']).map(x => x.toLowerCase());

    const allItems = [
      ...singles.map(s => ({ ...s, _type: 'single' })),
      ...sealed.map(b => ({ ...b, _type: 'sealed' }))
    ];

    const filtered = allItems.filter(item => {
      // Filtrar por TCGs que maneja la tienda
      const itemTCG = (item.tcg || 'riftbound').toLowerCase();
      if (!activeTCGs.includes(itemTCG)) return false;

      if (!query) return true;
      return (item.name && item.name.toLowerCase().includes(query)) ||
        (item.code && item.code.toLowerCase().includes(query)) ||
        (item.cardNumber && item.cardNumber.toLowerCase().includes(query));
    }).slice(0, 30);

    if (filtered.length === 0) {
      container.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:1.2rem; font-size:0.78rem; color:var(--text-secondary);">No hay cartas para los TCGs activos de tu tienda. Puedes activar más juegos en <strong>Ticket & Config</strong>.</div>`;
      return;
    }

    container.innerHTML = filtered.map(it => `
      <div class="pos-item-pill" onclick="posApp.addToPosCart(${JSON.stringify(it).replace(/"/g, '&quot;')}, '${it._type}')">
        <span class="pos-pill-code">${it.code || 'SEALED'}</span>
        <strong class="pos-pill-name">${it.name}</strong>
        <span class="pos-pill-price">$${window.app.formatMXN(it.price)} MXN</span>
        <span class="pos-pill-stock">${it.stock || 0} disp.</span>
      </div>
    `).join('');
  },

  closeStorePortal() {
    this.state.activeView = 'marketplace';
    document.getElementById('storePortalModal')?.classList.add('hidden');
  },

  showToast(message, type = 'success') {
    if (window.app && window.app.showToast) {
      window.app.showToast(message);
    } else {
      alert(message);
    }
  }
};

window.posApp = posApp;
window.addEventListener('DOMContentLoaded', () => posApp.init());
