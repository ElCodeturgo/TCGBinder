// TCGBinder — Frontend Application Logic
// Bodega Central: San Juan Bautista Tuxtepec, Oaxaca (C.P. 68314)
// Teléfono WhatsApp: +52 1 229 210 5146

function roundPriceCustom(val, isFoil = false) {
  val = Math.max(5.00, Number(val || 0));
  const intPart = Math.floor(val);
  const cents = Math.round((val - intPart) * 100) / 100;
  let rounded = intPart;
  if (cents === 0) {
    rounded = intPart;
  } else if (cents <= 0.50) {
    rounded = intPart + 0.50;
  } else {
    rounded = intPart + 1.00;
  }
  if (isFoil) {
    rounded += 5.00;
  }
  return Math.max(5.00, rounded);
}

const app = {
  state: {
    cards: [],
    filteredCards: [],
    auctions: [],
    selectedTCG: 'riftbound',
    activeView: 'catalog', // catalog | auctions
    currentPage: 1,
    pageSize: 24,
    currentUser: null, // null = Visitante / Guest
    cart: [],
    deliveryMethod: 'pickup', // pickup | shipping
    selectedCarrier: 'mexpost-sobre-1kg',
    shippingCost: 0,
    destinationCP: '',
    shippingQuotes: [],
    exchangeRate: 20.50,
    paymentMethod: 'transfer', // transfer | cash
    myOrders: [],
    myMessages: [],
    myQuotes: [],
    activeProfileTab: 'orders',
    orderToValidate: null,
    filterSet: 'ALL',
    filterDomain: 'ALL',
    inStockOnly: false,
    spotlightTopCards: [],
    spotlightIndex: 0,
    spotlightInterval: null,
    spotlightProgressTimer: null,
    spotlightPaused: false,
    spotlightProgressPct: 0,
    selectedZoomCard: null,
    bankInfo: {
      bank: 'BBVA México',
      beneficiary: 'TCGBinder Tuxtepec',
      clabe: '012180001234567890'
    }
  },

  saveUserSession(user) {
    if (!user || !user.email) return;
    try {
      const data = JSON.stringify(user);
      localStorage.setItem('tcgbinder_active_user', data);
      sessionStorage.setItem('tcgbinder_active_user', data);
    } catch (_) {}
  },

  loadUserSession() {
    try {
      const saved = localStorage.getItem('tcgbinder_active_user') || sessionStorage.getItem('tcgbinder_active_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.email) return parsed;
      }
    } catch (_) {}
    return null;
  },

  clearUserSession() {
    try {
      localStorage.removeItem('tcgbinder_active_user');
      sessionStorage.removeItem('tcgbinder_active_user');
    } catch (_) {}
  },

  async init() {
    // 1. Restaurar sesión activa guardada (Google o Admin) para que nunca se cierre al refrescar la página
    this.state.currentUser = this.loadUserSession();
    this.initFirebaseAuthPersistence();
    this.updateUserInterface();

    // 2. Cargar carrito guardado si existe
    try {
      const savedCart = localStorage.getItem('tcgbinder_cart');
      if (savedCart) this.state.cart = JSON.parse(savedCart);
    } catch (e) {}
    this.updateCartBadge();

    // Cargar órdenes y mensajes locales del cliente
    this.loadMyDataFromStorage();
    if (this.state.myOrders && this.state.myOrders.length > 0) {
      this.refreshMyOrders();
    }
    this.listenMyOrdersFirebase();

    // 3. Cargar catálogo desde la API y sincronizar en tiempo real con Firebase RTDB
    await this.loadCatalog();
    this.initFirebaseInventorySync();

    // 4. Iniciar temporizador de subastas
    setInterval(() => this.updateAuctionTimers(), 1000);

    // 5. Escuchar tecla Escape para cerrar modales
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeCardModal();
        this.closeAuthModal();
        this.closeAdminModal();
        this.closeDeckQuoterModal();
        this.closeSubmitQuoteModal();
        this.closePaymentInstructionsModal();
        this.closeUserProfile();
        this.closeSpeiValidationModal();
        this.closeCheckoutDataModal();
        this.closeUserMenu();
        this.toggleCart(false);
      }
    });

    // 6. Cerrar menú de usuario al hacer clic afuera
    window.addEventListener('click', (e) => {
      if (!e.target.closest('#userMenuWrap')) {
        this.closeUserMenu();
      }
    });
  },

  initFirebaseAuthPersistence() {
    if (!window.tcgAuth || typeof firebase === 'undefined') return;
    try {
      if (firebase.auth && firebase.auth.Auth && firebase.auth.Auth.Persistence) {
        window.tcgAuth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
      }
      window.tcgAuth.onAuthStateChanged((fbUser) => {
        if (fbUser && fbUser.email && !this.state.currentUser) {
          this.state.currentUser = {
            role: 'cliente',
            email: fbUser.email,
            name: fbUser.displayName || fbUser.email.split('@')[0],
            avatar: fbUser.photoURL || '',
            uid: fbUser.uid,
            authMethod: 'google_firebase'
          };
          this.updateUserInterface();
        }
      });
    } catch (e) {
      console.warn('Error configurando persistencia de Google Auth:', e);
    }
  },

  updateAuctionBadgeUI() {
    const count = (this.state.auctions || []).filter(a => a && a.status === 'active').length;
    ['navAuctionCount', 'tabAuctionCount'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = String(count);
        el.classList.toggle('hidden', count === 0);
      }
    });
  },

  renderAvailableTcgPills() {
    const bar = document.getElementById('tcgCatalogDynamicBar');
    if (!bar) return;

    // Contabilizar cartas de cada TCG (manteniendo fijos e interactivos Riftbound y Choque de Héroes)
    const cards = this.state.cards || [];
    const tcgStats = new Map();
    tcgStats.set('riftbound', { key: 'riftbound', label: 'Riftbound TCG', inStock: 0, total: 0 });
    tcgStats.set('heroes', { key: 'heroes', label: 'Choque de Héroes', inStock: 0, total: 0 });

    cards.forEach(c => {
      const rawTcg = (c.tcg || 'Riftbound').trim().toLowerCase();
      const key = rawTcg.includes('choque') ? 'heroes'
        : (rawTcg.includes('riftbound') ? 'riftbound' : rawTcg);
      const cur = tcgStats.get(key) || { key, label: rawTcg, inStock: 0, total: 0 };
      cur.total += 1;
      if ((parseInt(c.stock, 10) || 0) > 0 && !c.inAuction) {
        cur.inStock += 1;
      }
      tcgStats.set(key, cur);
    });

    const activeKey = this.state.selectedTCG || 'riftbound';
    const icons = { riftbound: '⚔️', heroes: '🛡️', pokemon: '🔴', 'pokémon': '🔴', 'yu-gi-oh!': '⚡', 'magic: the gathering': '🔮' };

    bar.innerHTML = Array.from(tcgStats.values()).map(info => {
      const isAct = info.key === activeKey;
      const icon = icons[info.key] || '🎴';
      const stockSub = info.inStock > 0 
        ? `${info.inStock} cartas disponibles en bodega` 
        : `${info.total || 723} cartas en catálogo`;
      return `
        <div class="tcg-active-pill ${isAct ? 'active' : ''}" onclick="app.selectTCG('${info.key}')" style="cursor:pointer; flex:1; min-width:250px; opacity:${isAct ? '1' : '0.85'}; ${isAct ? 'border-color:var(--cyan); box-shadow:0 0 15px rgba(56,189,248,0.25);' : 'border-color:rgba(148,163,184,0.3);'}">
          <span class="tcg-pill-glow"></span>
          <span class="tcg-pill-icon">${icon}</span>
          <div class="tcg-pill-text">
            <strong>${info.label}</strong>
            <small>${stockSub}</small>
          </div>
          <span class="tcg-status-badge ${isAct ? 'active-status' : ''}">${isAct ? 'Explorando Ahora' : 'Ver Catálogo'}</span>
        </div>
      `;
    }).join('');
  },

  // --- Carga del Catálogo desde Backend o Embebido Local ---
  processCatalogData(data) {
    this.state.cards = (data.singles || []).map(c => {
      const isChoque = (c.tcg || '').toLowerCase().includes('choque');
      return {
        ...c,
        priceMXN: isChoque ? Math.max(5, Number(c.priceMXN || 5)) : roundPriceCustom(c.priceMXN, false)
      };
    });
    this.state.auctions = (data.auctions || []).filter(a => a && a.status === 'active');
    if (data.store) {
      this.state.bankInfo = data.store.bankInfo || this.state.bankInfo;
      const clabeElem = document.getElementById('bankClabeDisplay');
      if (clabeElem) clabeElem.textContent = this.state.bankInfo.clabe;
    }

    this.updateAuctionBadgeUI();
    this.renderAvailableTcgPills();
    this.updateExpansionChipsForActiveTcg();
    this.updateStockToggleUI();
    this.initSpotlightBanner();
    this.applyFilters();
    this.renderAuctions();
    this.populateAdminCardSelect();
  },

  async loadCatalog() {
    // 1. Si se abre directamente con doble clic por file:/// usar el catálogo embebido (previene CORS en el navegador)
    if (window.location.protocol === 'file:' && window.TCG_EMBEDDED_CATALOG) {
      console.log('Cargando catálogo embebido local (Modo file://)');
      this.processCatalogData(window.TCG_EMBEDDED_CATALOG);
      return;
    }

    // 2. Si se abre por http://localhost:3000 o servidor web, consultar la API en vivo
    try {
      const res = await fetch('/api/catalog');
      if (res.ok) {
        const data = await res.json();
        this.processCatalogData(data);
        return;
      }
    } catch (err) {
      console.warn('Backend fetch no disponible, usando respaldo embebido:', err);
      if (window.TCG_EMBEDDED_CATALOG) {
        this.processCatalogData(window.TCG_EMBEDDED_CATALOG);
        return;
      }
    }

    const grid = document.getElementById('singlesGrid');
    if (grid) {
      grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:2rem; color:var(--text-secondary);">
        No se pudo conectar con el servidor local. Abre <a href="http://localhost:3000" style="color:var(--cyan); text-decoration:underline;">http://localhost:3000</a>.
      </div>`;
    }
  },

  // --- Sincronización de Inventario en Tiempo Real con Firebase RTDB (conectado al PDV CRMTux) ---
  initFirebaseInventorySync() {
    if (!window.tcgRtdb) return;
    try {
      window.tcgRtdb.ref('inventory').on('value', (snapshot) => {
        const fbData = snapshot.val();
        if (!fbData || typeof fbData !== 'object') return;
        const fbCards = Object.values(fbData);
        if (fbCards.length === 0) return;

        const fbMap = new Map();
        fbCards.forEach(c => {
          if (c && c.id) fbMap.set(c.id, c);
        });

        const existingIds = new Set();
        const isFullCatalog = fbCards.length > 500;
        this.state.cards = this.state.cards.reduce((acc, localCard) => {
          const remote = fbMap.get(localCard.id);
          if (!remote) {
            if (!isFullCatalog) {
              existingIds.add(localCard.id);
              acc.push(localCard);
            }
            return acc;
          }
          existingIds.add(localCard.id);
          const isChoque = (remote.tcg || localCard.tcg || '').toLowerCase().includes('choque');
          acc.push({
            ...localCard,
            ...remote,
            stock: parseInt(remote.stock, 10) || 0,
            priceMXN: isChoque ? Math.max(5, Number(remote.priceMXN || 5)) : roundPriceCustom(Number(remote.priceMXN || localCard.priceMXN || 0), false)
          });
          return acc;
        }, []);

        // Añadir cartas nuevas creadas desde el PDV CRMTux (y otros TCGs como Choque de Héroes) que no estaban en el catálogo base
        fbCards.forEach(remote => {
          if (remote && remote.id && !existingIds.has(remote.id)) {
            const isChoque = (remote.tcg || '').toLowerCase().includes('choque');
            const finalPrice = isChoque
              ? Math.max(5, Number(remote.priceMXN || 5))
              : roundPriceCustom(Number(remote.priceMXN || 10), false);
            this.state.cards.unshift({
              tcg: remote.tcg || 'Riftbound',
              set: remote.set || (remote.code || 'OGN').split('-')[0],
              domain: remote.domain || 'Neutral',
              cardType: remote.cardType || 'Unit',
              condition: remote.condition || 'Near Mint (NM)',
              ...remote,
              stock: parseInt(remote.stock, 10) || 0,
              priceMXN: finalPrice
            });
          }
        });

        this.renderAvailableTcgPills();
        this.updateExpansionChipsForActiveTcg();
        this.updateStockToggleUI();
        this.initSpotlightBanner();
        this.applyFilters();
        this.populateAdminCardSelect();
        console.log(`🔥 Tienda sincronizada en tiempo real con Firebase (${fbCards.length} cartas).`);
      }, (err) => {
        console.warn('Error escuchando inventario de Firebase RTDB:', err);
      });

      // Listener en tiempo real para Subastas en Vivo gestionadas desde CRMTux
      window.tcgRtdb.ref('auctions').on('value', (snapshot) => {
        const fbAuc = snapshot.val();
        const all = fbAuc && typeof fbAuc === 'object'
          ? Object.values(fbAuc).filter(a => a && a.id)
          : [];
        all.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        this.state.allAuctions = all;
        this.state.auctions = all.filter(a => a.status === 'active');

        this.updateAuctionBadgeUI();
        this.renderAuctions();
        this.syncWonAuctionsToCart();
      }, (err) => {
        console.warn('Error escuchando subastas de Firebase RTDB:', err);
      });
    } catch (e) {
      console.warn('Error iniciando sincronización de inventario Firebase:', e);
    }
  },

  safeEmailKey(email) {
    return String(email || '').toLowerCase().trim().replace(/[@.#$\[\]\/]/g, '_');
  },

  listenUserNotifications() {
    if (!window.tcgRtdb) return;
    const email = this.state.currentUser?.email;
    if (!email) {
      this.state.userNotifications = [];
      this.renderUserNotificationsBanner();
      return;
    }
    const key = this.safeEmailKey(email);
    if (this._notifListeningKey === key) return;
    if (this._notifRef) { try { this._notifRef.off(); } catch (_) {} }
    this._notifListeningKey = key;
    this._notifRef = window.tcgRtdb.ref(`userNotifications/${key}`);
    this._notifRef.on('value', (snap) => {
      const val = snap.val();
      const list = val && typeof val === 'object' ? Object.values(val) : [];
      list.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
      this.state.userNotifications = list;
      this.renderUserNotificationsBanner();
    });
  },

  async markUserNotificationRead(notifId) {
    const email = this.state.currentUser?.email;
    if (!email || !window.tcgRtdb || !notifId) return;
    const key = this.safeEmailKey(email);
    await window.tcgRtdb.ref(`userNotifications/${key}/${notifId}`).update({ read: true });
  },

  renderUserNotificationsBanner() {
    let container = document.getElementById('userProfileNotificationsBanner');
    if (!container) {
      const main = document.querySelector('main') || document.body;
      container = document.createElement('div');
      container.id = 'userProfileNotificationsBanner';
      container.style.cssText = 'max-width:1280px; margin:0.75rem auto 0; padding:0 1rem; display:flex; flex-direction:column; gap:0.5rem;';
      main.insertBefore(container, main.firstChild);
    }
    const unread = (this.state.userNotifications || []).filter(n => !n.read).slice(0, 3);
    if (unread.length === 0) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = unread.map(n => {
      const isWon = n.type === 'auction_won';
      const isSuccess = n.type === 'success';
      const borderCol = isWon ? 'rgba(251,191,36,0.7)' : (isSuccess ? 'rgba(16,185,129,0.75)' : 'rgba(244,63,94,0.65)');
      const bgCol = isWon ? 'rgba(251,191,36,0.12)' : (isSuccess ? 'rgba(16,185,129,0.14)' : 'rgba(244,63,94,0.12)');
      return `
        <div style="background:${bgCol}; border:1px solid ${borderCol}; border-radius:12px; padding:0.85rem 1rem; display:flex; justify-content:space-between; align-items:center; gap:1rem; flex-wrap:wrap;">
          <div style="flex:1; min-width:240px;">
            <div style="font-weight:800; color:#f8fafc; font-size:0.95rem;">${n.title}</div>
            <div style="color:#cbd5e1; font-size:0.84rem; margin-top:0.2rem;">${n.text}</div>
          </div>
          <div style="display:flex; gap:0.5rem; align-items:center;">
            ${isWon ? `<button type="button" class="btn-primary" style="padding:0.45rem 0.85rem; font-size:0.82rem;" onclick="app.toggleCart(true)">🛒 Ir al Carrito a Pagar</button>` : ''}
            <button type="button" class="btn-secondary" style="padding:0.4rem 0.7rem; font-size:0.78rem;" onclick="app.markUserNotificationRead('${n.id}')">✓ Entendido</button>
          </div>
        </div>
      `;
    }).join('');
  },

  syncWonAuctionsToCart() {
    const email = (this.state.currentUser?.email || '').toLowerCase().trim();
    const all = this.state.allAuctions || [];
    const now = Date.now();
    let changed = false;

    // 1. Retirar del carrito cualquier concepto de subasta que ya expiró (48h), fue cancelada, pagada o no pertenece a este usuario
    const validWonMap = new Map();
    if (email) {
      all.forEach(a => {
        if (
          a.status === 'awaiting_payment' &&
          (a.winnerEmail || '').toLowerCase().trim() === email &&
          (!a.paymentDeadline || new Date(a.paymentDeadline).getTime() > now)
        ) {
          validWonMap.set(a.id, a);
        }
      });
    }

    const beforeLen = this.state.cart.length;
    this.state.cart = this.state.cart.filter(item => {
      if (!item.isAuctionLot) return true;
      return validWonMap.has(item.auctionId);
    });
    if (this.state.cart.length !== beforeLen) changed = true;

    // 2. Agregar automáticamente como UN SOLO CONCEPTO cada subasta ganada pendiente de pago
    validWonMap.forEach((a, aucId) => {
      const exists = this.state.cart.find(item => item.isAuctionLot && item.auctionId === aucId);
      if (!exists) {
        const desc = (a.items || [])
          .map(it => `${it.quantity || 1}x ${it.name} (${it.code || ''} • ${it.finish || 'Normal'})`)
          .join(' | ');
        this.state.cart.unshift({
          id: `auction-lot-${aucId}`,
          isAuctionLot: true,
          auctionId: aucId,
          name: `🔨 Subasta Ganada: ${a.title || a.cardName}`,
          code: a.code || 'SUBASTA',
          finish: 'Lote Subasta',
          description: desc,
          auctionItems: a.items || [],
          paymentDeadline: a.paymentDeadline,
          priceMXN: Number(a.winningBid || a.currentBid || 0),
          quantity: 1,
          stock: 1
        });
        changed = true;
      }
    });

    if (changed) {
      this.saveCart();
      this.updateCartBadge();
      this.renderCart();
    }
  },

  syncStockDeductionToFirebase(items) {
    if (!window.tcgRtdb || !Array.isArray(items)) return;
    items.forEach(item => {
      if (item.isAuctionLot) return; // Las cartas de subasta ya fueron apartadas al crear la subasta en CRMTux
      const card = this.state.cards.find(x => x.id === item.id);
      if (!card) return;
      const safeKey = String(card.id).replace(/[\/\.\$#\[\]\s]/g, '_').toLowerCase();
      const newStock = Math.max(0, parseInt(card.stock, 10) || 0);
      window.tcgRtdb.ref(`inventory/${safeKey}`).update({
        stock: newStock,
        updatedAt: new Date().toISOString()
      }).catch(err => console.warn('Firebase stock deduction error:', err));
    });
  },

  // --- Filtros y Búsqueda ---
  handleFilterChange() {
    this.state.currentPage = 1;
    this.applyFilters();
  },

  setExpansionFilter(setVal) {
    this.state.filterSet = setVal || 'ALL';
    document.querySelectorAll('#expansionChipsBar .chip-filter').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-set') === this.state.filterSet);
    });
    this.state.currentPage = 1;
    this.applyFilters();
  },

  toggleInStockOnly() {
    this.state.inStockOnly = true;
    this.updateStockToggleUI();
    this.state.currentPage = 1;
    this.applyFilters();
  },

  isCardInActiveTcg(card) {
    const active = this.state.selectedTCG || 'riftbound';
    const rawTcg = (card?.tcg || 'Riftbound').trim().toLowerCase();
    const cardKey = rawTcg.includes('choque') ? 'heroes' : (rawTcg.includes('riftbound') ? 'riftbound' : rawTcg);
    return cardKey === active;
  },

  updateStockToggleUI() {
    const text = document.getElementById('stockToggleText');
    const badge = document.getElementById('stockCounterBadge');
    const inStockCount = (this.state.cards || []).filter(c => this.isCardInActiveTcg(c) && (c.stock || 0) > 0 && !c.inAuction).length;
    if (text) text.textContent = 'En Bodega Tuxtepec';
    if (badge) badge.textContent = `${inStockCount} en existencia`;
  },

  askCardOrder(name, code) {
    const text = encodeURIComponent(`Hola TCGBinder Tuxtepec, me interesa encargar / cotizar la carta "${name}" (${code}) de Riftbound TCG.`);
    window.open(`https://wa.me/5212292105146?text=${text}`, '_blank');
  },

  setColorFilter(domainVal) {
    this.state.filterDomain = domainVal || 'ALL';
    document.querySelectorAll('#colorChipsBar .color-chip').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-domain') === this.state.filterDomain);
    });
    this.state.currentPage = 1;
    this.applyFilters();
  },

  showUpcomingNotice(gameName) {
    this.showToast(`🔮 ¡El catálogo oficial de ${gameName} estará disponible próximamente en TCGBinder Tuxtepec!`, 'info');
  },

  applyFilters() {
    const search = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
    const setFilter = this.state.filterSet || 'ALL';
    const domainFilter = this.state.filterDomain || 'ALL';
    const finishFilter = document.getElementById('filterFinish')?.value || 'ALL';

    this.state.filteredCards = this.state.cards.filter(c => {
      // Filtrar estrictamente por el TCG seleccionado (Riftbound vs Choque de Héroes, sin mezclar)
      if (!this.isCardInActiveTcg(c)) return false;

      // Excluir cartas que estén actualmente en subasta
      if (c.inAuction) return false;

      // REGLA: Cartas que están en 0 en la DB (CRM / Firebase) no aparecen en la web (solo mostrar cartas en stock)
      if ((parseInt(c.stock, 10) || 0) <= 0) return false;

      // 1. Búsqueda por texto (nombre, código o tipo)
      if (search) {
        const matchName = (c.name || '').toLowerCase().includes(search);
        const matchCode = (c.code || '').toLowerCase().includes(search);
        const matchType = (c.cardType || '').toLowerCase().includes(search);
        const matchVar = (c.variant || '').toLowerCase().includes(search);
        if (!matchName && !matchCode && !matchType && !matchVar) return false;
      }

      // 2. Filtro por Expansión / Set (OGN, SFD, UNL, VEN, RAD)
      if (setFilter !== 'ALL' && c.set !== setFilter) return false;

      // 3. Filtro por Dominio / Color
      if (domainFilter !== 'ALL' && (c.domain || '').toLowerCase() !== domainFilter.toLowerCase()) return false;

      // 4. Filtro por Acabado o Arte Alternativo
      if (finishFilter === 'AltArt') {
        if (!c.isAlternateArt && !c.variant) return false;
      } else if (finishFilter !== 'ALL' && (c.finish || '').toLowerCase() !== finishFilter.toLowerCase()) {
        return false;
      }

      return true;
    });

    const countElem = document.getElementById('resultsCount');
    if (countElem) countElem.textContent = this.state.filteredCards.length;

    this.renderSingles();
    this.updatePagination();
  },

  quickFilterStock() {
    this.state.currentPage = 1;
    this.applyFilters();
    const catSection = document.getElementById('viewCatalog');
    if (catSection) catSection.scrollIntoView({ behavior: 'smooth' });
  },

  // --- Renderizado del Catálogo de Cartas ---
  renderSingles() {
    const grid = document.getElementById('singlesGrid');
    if (!grid) return;

    if (this.state.filteredCards.length === 0) {
      grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:3rem; color:var(--text-secondary);">
        📦 No hay cartas en existencia física para esta búsqueda o filtro en bodega Tuxtepec.<br><br>
        <span style="font-size:0.85rem; color:var(--text-muted);">
          Actualmente contamos con <strong>${(this.state.cards || []).filter(c => (c.stock || 0) > 0 && !c.inAuction).length} cartas con stock inmediato</strong>. En cuanto lleguen nuevas unidades de esta selección se publicarán automáticamente aquí.
        </span>
      </div>`;
      return;
    }

    const start = (this.state.currentPage - 1) * this.state.pageSize;
    const end = start + this.state.pageSize;
    const pageItems = this.state.filteredCards.slice(start, end);

    grid.innerHTML = pageItems.map(card => {
      const domainClass = `domain-${(card.domain || 'neutral').toLowerCase()}`;
      const isFoil = (card.finish || '').toLowerCase().includes('foil');
      const inStock = (card.stock || 0) > 0;
      // Regla: Si cuesta menos de 5 pesos su precio mínimo es de 5 pesos
      const priceMXN = Math.max(5.00, Number(card.priceMXN || 0));

      // Resolución de imagen por API oficial de TCGplayer
      const cardImgUrl = this.resolveCardImageUrl(card);

      return `
        <article class="tcg-card" onclick="app.openCardModal('${card.id}')" title="Haz clic para ver la carta en grande y leer su texto">
          <div class="tcg-card-header">
            <span class="badge-domain ${domainClass}">${card.domain || 'Neutral'}</span>
            ${card.variant ? `<span class="badge-variant">🎨 ${card.variant}</span>` : `<span class="badge-rarity">${card.rarity || 'Common'} • ${card.cardType || 'Unit'}</span>`}
          </div>

          <div class="tcg-card-art" style="background: ${this.getCardGradient(card.domain, card.rarity)}">
            ${cardImgUrl ? `<img src="${cardImgUrl}" class="card-img-scan" alt="${card.name}" loading="lazy" onerror="this.style.display='none'" />` : ''}
            <div class="card-art-overlay"></div>
            ${isFoil ? '<div class="holo-sheen"></div>' : ''}
            <div class="spotlight-zoom-hover">🔍 Clic para ampliar</div>

            <div class="tcg-card-art-top">
              <span class="pill-card-code">${card.code}</span>
              ${card.variant ? `<span class="pill-finish" style="background:rgba(236,72,153,0.3); border-color:#ec4899; color:#f472b6;">🎨 ${card.variant}</span>` : (isFoil ? '<span class="pill-finish">Holo Foil ✨</span>' : '')}
            </div>

            <div class="tcg-card-art-bottom">
              <div class="card-art-name-display">${card.name}</div>
              <div class="card-art-sub-display">${card.expansion || 'Riftbound'} • ${card.domain} ${card.variant ? `(${card.variant})` : ''}</div>
            </div>
          </div>

          <div class="tcg-card-body">
            <h3 class="card-title">${card.name}</h3>
            <div class="card-specs">
              <span><strong>Set:</strong> ${card.expansion || card.set}</span>
              <span><strong>Acabado:</strong> ${card.finish || 'Normal'} ${card.variant ? `(${card.variant})` : ''}</span>
            </div>
            <div class="stock-tag-row">
              ${inStock 
                ? `<span class="stock-in">📦 ${card.stock} disponibles en bodega</span>` 
                : `<span class="stock-tag-out">⏳ Agotado / Sobre Pedido</span>`}
            </div>
          </div>

          <div class="tcg-card-footer">
            <div class="price-box">
              <span class="price-sub">Precio</span>
              <div class="price-amount">$${priceMXN.toFixed(2)} <small>MXN</small></div>
            </div>
            ${inStock 
              ? `<button type="button" class="btn-add-cart" onclick="event.stopPropagation(); app.addToCart('${card.id}')">+ Al Binder</button>` 
              : `<button type="button" class="btn-ask-stock" onclick="event.stopPropagation(); app.askCardOrder('${card.name}', '${card.code}')">📲 Pedir / Cotizar</button>`}
          </div>
        </article>
      `;
    }).join('');
  },

  // --- API para Unificar Imágenes por Nombre y Código ---
  resolveCardImageUrl(card) {
    if (card.imageUrl && card.imageUrl.startsWith('http')) return card.imageUrl;

    // 1. TCGplayer Official Scan (CDN directa usando el Product ID del inventario)
    if (card.tcgplayerUrl && card.tcgplayerUrl.includes('/')) {
      const prodId = card.tcgplayerUrl.split('/').pop().trim();
      if (/^\d+$/.test(prodId)) {
        return `https://product-images.tcgplayer.com/fit-in/437x437/${prodId}.jpg`;
      }
    }

    const tcg = (card.tcg || '').toLowerCase();
    const name = card.name || '';
    const code = card.code || '';

    // 2. Magic: The Gathering -> Scryfall API (Formato imagen directo)
    if (tcg.includes('magic') || tcg === 'mtg') {
      return `https://api.scryfall.com/cards/named?exact=${encodeURIComponent(name)}&format=image&version=normal`;
    }

    // 3. Yu-Gi-Oh! -> YGOPRODeck API
    if (tcg.includes('yugioh') || tcg === 'ygo') {
      return `https://images.ygoprodeck.com/images/cards/${encodeURIComponent(code || name)}.jpg`;
    }

    // 4. Pokémon -> TCGdex
    if (tcg.includes('pokemon')) {
      return `https://assets.tcgdex.net/es/${encodeURIComponent(name)}/high.webp`;
    }

    return '';
  },

  getCardGradient(domain, rarity) {
    const d = (domain || '').toLowerCase();
    if (d.includes('fury')) return 'linear-gradient(135deg, #991b1b 0%, #450a0a 70%, #090d16 100%)';
    if (d.includes('calm')) return 'linear-gradient(135deg, #1d4ed8 0%, #172554 70%, #090d16 100%)';
    if (d.includes('mind')) return 'linear-gradient(135deg, #0e7490 0%, #083344 70%, #090d16 100%)';
    if (d.includes('body')) return 'linear-gradient(135deg, #15803d 0%, #052e16 70%, #090d16 100%)';
    if (d.includes('chaos')) return 'linear-gradient(135deg, #7e22ce 0%, #3b0764 70%, #090d16 100%)';
    if (d.includes('order')) return 'linear-gradient(135deg, #b45309 0%, #451a03 70%, #090d16 100%)';
    if (d.includes('multicolor')) return 'linear-gradient(135deg, #b91c1c 0%, #1d4ed8 50%, #7e22ce 100%)';
    return 'linear-gradient(135deg, #334155 0%, #0f172a 70%, #090d16 100%)';
  },

  // --- Paginación ---
  updatePagination() {
    const totalPages = Math.ceil(this.state.filteredCards.length / this.state.pageSize) || 1;
    const indicator = document.getElementById('pageIndicator');
    const btnPrev = document.getElementById('btnPrevPage');
    const btnNext = document.getElementById('btnNextPage');

    if (indicator) indicator.textContent = `Página ${this.state.currentPage} de ${totalPages}`;
    if (btnPrev) btnPrev.disabled = this.state.currentPage <= 1;
    if (btnNext) btnNext.disabled = this.state.currentPage >= totalPages;
  },

  prevPage() {
    if (this.state.currentPage > 1) {
      this.state.currentPage--;
      this.renderSingles();
      this.updatePagination();
      window.scrollTo({ top: 380, behavior: 'smooth' });
    }
  },

  nextPage() {
    const totalPages = Math.ceil(this.state.filteredCards.length / this.state.pageSize) || 1;
    if (this.state.currentPage < totalPages) {
      this.state.currentPage++;
      this.renderSingles();
      this.updatePagination();
      window.scrollTo({ top: 380, behavior: 'smooth' });
    }
  },

  // --- Vistas de Navegación ---
  switchView(viewName) {
    this.state.activeView = viewName;
    const catView = document.getElementById('viewCatalog');
    const aucView = document.getElementById('viewAuctions');
    const btnCat = document.getElementById('navBtnCatalog');
    const btnAuc = document.getElementById('navBtnAuctions');

    if (viewName === 'catalog') {
      if (catView) catView.classList.remove('hidden');
      if (aucView) aucView.classList.add('hidden');
      if (btnCat) btnCat.classList.add('active');
      if (btnAuc) btnAuc.classList.remove('active');
    } else if (viewName === 'auctions') {
      if (catView) catView.classList.add('hidden');
      if (aucView) aucView.classList.remove('hidden');
      if (btnCat) btnCat.classList.remove('active');
      if (btnAuc) btnAuc.classList.add('active');
      this.renderAuctions();
    }
  },

  selectTCG(tcgId) {
    this.state.selectedTCG = tcgId;
    this.state.filterSet = 'ALL';
    this.state.filterDomain = 'ALL';
    this.state.currentPage = 1;

    // Si se selecciona Choque de Héroes y aún no tiene stock físico asignado en bodega,
    // desactivar inStockOnly para que el usuario pueda explorar las 723 cartas del catálogo
    const countInStock = (this.state.cards || []).filter(c => this.isCardInActiveTcg(c) && (c.stock || 0) > 0).length;
    if (countInStock === 0) {
      this.state.inStockOnly = false;
    }

    // Mostrar u ocultar barra de dominios/colores exclusivos de Riftbound
    const colorRow = document.getElementById('colorChipsBar')?.closest('.filter-row-group') || document.getElementById('colorChipsBar');
    if (colorRow) colorRow.style.display = tcgId === 'riftbound' ? '' : 'none';

    this.renderAvailableTcgPills();
    this.updateExpansionChipsForActiveTcg();
    this.updateStockToggleUI();
    this.initSpotlightBanner();
    this.applyFilters();
    this.switchView('catalog');
  },

  updateExpansionChipsForActiveTcg() {
    const bar = document.getElementById('expansionChipsBar');
    if (!bar) return;
    const active = this.state.selectedTCG || 'riftbound';

    if (active === 'heroes') {
      const expMap = new Map();
      (this.state.cards || []).filter(c => this.isCardInActiveTcg(c)).forEach(c => {
        if (c.set && c.expansion) expMap.set(c.set, c.expansion);
      });
      const chips = Array.from(expMap.entries())
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([setCode, expName]) => `<button type="button" class="chip-filter ${this.state.filterSet === setCode ? 'active' : ''}" data-set="${setCode}" onclick="app.setExpansionFilter('${setCode}')">${expName}</button>`)
        .join('');
      bar.innerHTML = `<button type="button" class="chip-filter ${this.state.filterSet === 'ALL' ? 'active' : ''}" data-set="ALL" onclick="app.setExpansionFilter('ALL')">Todas las Expansiones</button>${chips}`;
    } else {
      const riftSets = [
        ['ALL', 'Todas'],
        ['OGN', 'Origins (OGN)'],
        ['SFD', 'Spiritforged (SFD)'],
        ['UNL', 'Unleashed (UNL)'],
        ['VEN', 'Vendetta (VEN)'],
        ['RAD', 'Radiance (RAD)']
      ];
      bar.innerHTML = riftSets.map(([code, label]) =>
        `<button type="button" class="chip-filter ${this.state.filterSet === code ? 'active' : ''}" data-set="${code}" onclick="app.setExpansionFilter('${code}')">${label}</button>`
      ).join('');
    }
  },

  // --- Subastas (Auctions) ---
  renderAuctions() {
    const grid = document.getElementById('auctionsGrid');
    if (!grid) return;

    if (this.state.auctions.length === 0) {
      grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:3rem; color:var(--text-secondary);">
        🔨 No hay subastas activas en este momento. Las nuevas subastas en vivo se publicarán aquí desde nuestra bodega.
      </div>`;
      return;
    }

    const isLoggedIn = Boolean(this.state.currentUser && this.state.currentUser.email);

    grid.innerHTML = this.state.auctions.map(auc => {
      const bidCount = Number(auc.bidCount || 0);
      const currBid = Number(auc.currentBid || auc.startingBid || 0);
      const minInc = Number(auc.minIncrement || 5);
      const minNext = bidCount === 0 ? Number(auc.startingBid || currBid) : (currBid + minInc);
      const rawItems = Array.isArray(auc.items) && auc.items.length > 0
        ? auc.items
        : [{ name: auc.cardName, code: auc.code, finish: auc.finish || 'Normal', rarity: auc.rarity || '', imageUrl: auc.imageUrl || '', quantity: 1, marketPriceMXN: 0 }];

      // Ordenar de la más cara/importante a la más económica; mostrar máximo 3 en el splash
      const sortedItems = [...rawItems].sort((a, b) => Number(b.marketPriceMXN || b.priceMXN || 0) - Number(a.marketPriceMXN || a.priceMXN || 0));
      const topCards = sortedItems.slice(0, 3);
      const extraRows = sortedItems.length - topCards.length;
      const totalCardsCount = auc.totalCards || rawItems.reduce((s, it) => s + (Number(it.quantity) || 1), 0);

      const splashThumbsHtml = topCards.map((it, idx) => {
        const rot = topCards.length === 1 ? 0 : (topCards.length === 2 ? (idx === 0 ? -5 : 5) : (idx === 0 ? -7 : (idx === 1 ? 0 : 7)));
        const z = idx === 1 ? 3 : (idx === 0 ? 2 : 1);
        const imgSrc = it.imageUrl || auc.imageUrl || '';
        return `
          <div style="position:relative; z-index:${z}; width:${topCards.length === 1 ? '92px' : '72px'}; height:${topCards.length === 1 ? '128px' : '102px'}; border-radius:8px; overflow:hidden; border:1.5px solid rgba(251,191,36,0.65); box-shadow:0 8px 18px rgba(0,0,0,0.6); transform:rotate(${rot}deg); background:linear-gradient(145deg,#1e293b,#0f172a); flex-shrink:0;">
            ${imgSrc ? `<img src="${imgSrc}" alt="${it.name}" style="width:100%; height:100%; object-fit:cover; display:block;" />` : `<div style="padding:0.35rem; font-size:0.65rem; color:#f8fafc; font-weight:700; display:flex; align-items:center; justify-content:center; height:100%; text-align:center;">${it.name}</div>`}
            <span style="position:absolute; bottom:3px; right:3px; background:rgba(2,6,23,0.85); color:#fbbf24; font-size:0.62rem; font-weight:800; padding:1px 4px; border-radius:4px;">${it.quantity || 1}x</span>
          </div>
        `;
      }).join('');

      const itemsListHtml = topCards.map(it => `
        <div style="font-size:0.78rem; color:#e2e8f0; display:flex; justify-content:space-between; gap:0.4rem; padding:0.22rem 0; border-bottom:1px dashed rgba(148,163,184,0.15);">
          <span><strong>${it.quantity || 1}x</strong> ${it.name}</span>
          <span style="color:#94a3b8; white-space:nowrap;">${it.code || ''} • ${it.finish || 'Normal'}</span>
        </div>
      `).join('');

      return `
        <article class="auction-card">
          <div class="auction-timer-bar">
            <span>⏳ Tiempo Restante:</span>
            <span class="auction-timer-val" data-endtime="${auc.endTime}">Calculando...</span>
          </div>

          <div class="tcg-card-art" onclick="app.openAuctionDetailModal('${auc.id}')" title="Clic para ver todas las cartas de esta subasta" style="height:195px; margin:1rem 1rem 0; cursor:pointer; background:${this.getCardGradient(auc.domain, auc.rarity)}; position:relative; overflow:hidden;">
            <div class="holo-sheen"></div>
            <div class="tcg-card-art-top" style="position:relative; z-index:4;">
              <span class="pill-card-code">${auc.code || 'SUBASTA'}</span>
              <span class="pill-finish">${totalCardsCount > 1 ? `Lote (${totalCardsCount} cartas) ✨` : `Subasta Especial ✨`}</span>
            </div>
            <div style="position:relative; z-index:4; display:flex; align-items:center; justify-content:center; gap:0.35rem; margin-top:0.35rem;">
              ${splashThumbsHtml}
            </div>
            <div class="tcg-card-art-bottom" style="position:relative; z-index:4; margin-top:auto;">
              <div class="card-art-name-display" style="font-size:0.95rem;">${auc.title || auc.cardName}</div>
              <div class="card-art-sub-display" style="color:#fde047;">
                ${extraRows > 0 ? `⭐ Top 3 cartas destacadas (+${extraRows} más) • Clic para ver lista` : `🔍 Clic para ver detalle del lote`}
              </div>
            </div>
          </div>

          <div class="auction-card-body">
            <div onclick="app.openAuctionDetailModal('${auc.id}')" style="cursor:pointer; background:rgba(2,6,23,0.45); border:1px solid rgba(148,163,184,0.18); border-radius:8px; padding:0.5rem 0.65rem; margin-bottom:0.75rem;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.25rem;">
                <span style="font-size:0.7rem; text-transform:uppercase; color:#fbbf24; font-weight:700;">
                  ${extraRows > 0 ? '⭐ Cartas más importantes del lote:' : 'Cartas incluidas en este lote:'}
                </span>
                <span style="font-size:0.7rem; color:#38bdf8; font-weight:700;">Ver todas (${totalCardsCount}) ↗</span>
              </div>
              ${itemsListHtml}
              ${extraRows > 0 ? `<div style="font-size:0.74rem; color:#38bdf8; font-weight:600; text-align:center; padding-top:0.35rem;">+ ${extraRows} carta(s) adicional(es) — Clic para ver lista completa</div>` : ''}
            </div>

            <div class="auction-bid-stats">
              <div>
                <span class="bid-stat-label">Puja Actual:</span>
                <div class="bid-stat-value">$${currBid.toFixed(2)} MXN</div>
                <span class="bid-stat-sub">Por: <strong>${auc.highestBidder || 'Sin pujas'}</strong></span>
              </div>
              <div>
                <span class="bid-stat-label">Puja Mínima Siguiente:</span>
                <div class="bid-stat-value" style="color:var(--cyan);">$${minNext.toFixed(2)} MXN</div>
                <span class="bid-stat-sub">${bidCount} oferta${bidCount === 1 ? '' : 's'} • +$${minInc.toFixed(0)}</span>
              </div>
            </div>

            <div class="bid-input-row">
              <input type="number" id="bidInput_${auc.id}" min="${minNext}" step="${minInc}" value="${minNext}" />
              <button type="button" class="btn-bid" onclick="app.submitBid('${auc.id}')">
                ${isLoggedIn ? '🔨 Pujar Ahora' : '🔐 Inicia sesión con Google para Pujar'}
              </button>
            </div>
            <div style="font-size:0.72rem; color:#94a3b8; margin-top:0.45rem;">
              ⏱️ Si ganas, el lote se añadirá a tu carrito como un solo concepto y tendrás <strong>48 horas</strong> para realizar tu pago.
            </div>
          </div>
        </article>
      `;
    }).join('');

    this.updateAuctionTimers();
  },

  openAuctionDetailModal(auctionId) {
    const auc = (this.state.auctions || []).find(a => a.id === auctionId)
      || (this.state.allAuctions || []).find(a => a.id === auctionId);
    if (!auc) return;

    let modal = document.getElementById('auctionDetailModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'auctionDetailModal';
      modal.className = 'modal-overlay';
      modal.style.cssText = 'position:fixed; inset:0; z-index:9999; background:rgba(2,6,23,0.82); backdrop-filter:blur(6px); display:flex; align-items:center; justify-content:center; padding:1rem;';
      modal.addEventListener('click', (e) => { if (e.target === modal) this.closeAuctionDetailModal(); });
      document.body.appendChild(modal);
    }

    const rawItems = Array.isArray(auc.items) && auc.items.length > 0
      ? auc.items
      : [{ name: auc.cardName, code: auc.code, finish: auc.finish || 'Normal', rarity: auc.rarity || '', expansion: auc.tcg || 'Riftbound', imageUrl: auc.imageUrl || '', quantity: 1 }];
    const sortedItems = [...rawItems].sort((a, b) => Number(b.marketPriceMXN || b.priceMXN || 0) - Number(a.marketPriceMXN || a.priceMXN || 0));
    const totalCards = auc.totalCards || rawItems.reduce((s, it) => s + (Number(it.quantity) || 1), 0);
    const bidCount = Number(auc.bidCount || 0);
    const currBid = Number(auc.currentBid || auc.startingBid || 0);
    const minInc = Number(auc.minIncrement || 5);
    const minNext = bidCount === 0 ? Number(auc.startingBid || currBid) : (currBid + minInc);
    const isLoggedIn = Boolean(this.state.currentUser && this.state.currentUser.email);

    const rowsHtml = sortedItems.map((it, idx) => `
      <div style="display:flex; align-items:center; gap:0.75rem; padding:0.6rem 0.75rem; background:rgba(30,41,59,0.65); border:1px solid ${idx < 3 ? 'rgba(251,191,36,0.35)' : 'rgba(148,163,184,0.16)'}; border-radius:10px;">
        <div style="width:44px; height:62px; border-radius:6px; overflow:hidden; background:#0f172a; border:1px solid rgba(148,163,184,0.25); flex-shrink:0; display:flex; align-items:center; justify-content:center;">
          ${it.imageUrl ? `<img src="${it.imageUrl}" alt="${it.name}" style="width:100%; height:100%; object-fit:cover;" />` : `<span style="font-size:1.1rem;">🃏</span>`}
        </div>
        <div style="flex:1; min-width:0;">
          <div style="font-weight:700; color:#f8fafc; font-size:0.9rem;">
            <span style="color:#fbbf24;">${it.quantity || 1}x</span> ${it.name}
            ${idx < 3 && sortedItems.length > 3 ? `<span style="margin-left:0.35rem; font-size:0.66rem; background:rgba(251,191,36,0.2); color:#fbbf24; padding:1px 6px; border-radius:999px;">⭐ Destacada</span>` : ''}
          </div>
          <div style="font-size:0.78rem; color:#94a3b8; margin-top:0.15rem;">
            Código: <strong style="color:#cbd5e1;">${it.code || 'N/A'}</strong> • Acabado: <strong style="color:#38bdf8;">${it.finish || 'Normal'}</strong> • Rareza: ${it.rarity || 'N/A'}${it.expansion ? ` • ${it.expansion}` : ''}
          </div>
        </div>
      </div>
    `).join('');

    modal.innerHTML = `
      <div style="width:100%; max-width:640px; max-height:88vh; display:flex; flex-direction:column; background:linear-gradient(155deg,#0f172a,#1e293b); border:1px solid rgba(251,191,36,0.45); border-radius:16px; overflow:hidden; box-shadow:0 24px 60px rgba(0,0,0,0.75);">
        <div style="padding:1rem 1.25rem; border-bottom:1px solid rgba(148,163,184,0.18); display:flex; justify-content:space-between; align-items:center; gap:0.75rem;">
          <div>
            <div style="font-size:0.72rem; font-weight:800; color:#fbbf24; text-transform:uppercase;">🔨 Detalle Completo de Subasta (${totalCards} carta${totalCards === 1 ? '' : 's'})</div>
            <h3 style="margin:0.15rem 0 0; font-size:1.1rem; color:#f8fafc;">${auc.title || auc.cardName}</h3>
          </div>
          <button type="button" onclick="app.closeAuctionDetailModal()" style="background:rgba(148,163,184,0.15); border:none; color:#f8fafc; width:32px; height:32px; border-radius:8px; cursor:pointer; font-size:1rem;">✕</button>
        </div>

        <div style="padding:0.85rem 1.25rem; background:rgba(2,6,23,0.45); border-bottom:1px solid rgba(148,163,184,0.15); display:grid; grid-template-columns:repeat(3,1fr); gap:0.65rem; font-size:0.8rem;">
          <div>
            <div style="color:#94a3b8;">Puja Actual</div>
            <div style="font-size:1.05rem; font-weight:800; color:#fbbf24;">$${currBid.toFixed(2)} MXN</div>
            <div style="color:#cbd5e1; font-size:0.74rem;">Líder: ${auc.highestBidder || 'Sin pujas'}</div>
          </div>
          <div>
            <div style="color:#94a3b8;">Siguiente Mínima</div>
            <div style="font-size:1.05rem; font-weight:800; color:#38bdf8;">$${minNext.toFixed(2)} MXN</div>
            <div style="color:#cbd5e1; font-size:0.74rem;">${bidCount} oferta(s) • +$${minInc.toFixed(0)}</div>
          </div>
          <div>
            <div style="color:#94a3b8;">Cierre</div>
            <div class="auction-timer-val" data-endtime="${auc.endTime}" style="font-size:0.95rem; font-weight:800; color:#34d399;">Calculando...</div>
            <div style="color:#cbd5e1; font-size:0.72rem;">Plazo pago: 48h</div>
          </div>
        </div>

        <div style="padding:1rem 1.25rem; overflow-y:auto; flex:1; display:flex; flex-direction:column; gap:0.55rem;">
          <div style="font-size:0.78rem; color:#cbd5e1; font-weight:700;">📋 Lista de todas las cartas participantes en este lote:</div>
          ${rowsHtml}
        </div>

        <div style="padding:0.9rem 1.25rem; border-top:1px solid rgba(148,163,184,0.18); background:rgba(2,6,23,0.55); display:flex; gap:0.6rem; align-items:center; flex-wrap:wrap;">
          <input type="number" id="modalBidInput_${auc.id}" min="${minNext}" step="${minInc}" value="${minNext}" style="flex:1; min-width:120px; padding:0.6rem 0.8rem; border-radius:8px; border:1px solid rgba(148,163,184,0.3); background:#0f172a; color:#f8fafc; font-weight:700;" />
          <button type="button" class="btn-bid" style="padding:0.65rem 1.1rem;" onclick="app.submitBidFromModal('${auc.id}')">
            ${isLoggedIn ? '🔨 Pujar por este Lote' : '🔐 Inicia sesión con Google para Pujar'}
          </button>
        </div>
      </div>
    `;
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
    this.updateAuctionTimers();
  },

  closeAuctionDetailModal() {
    const modal = document.getElementById('auctionDetailModal');
    if (modal) modal.style.display = 'none';
  },

  async submitBidFromModal(auctionId) {
    const modalInput = document.getElementById(`modalBidInput_${auctionId}`);
    const cardInput = document.getElementById(`bidInput_${auctionId}`);
    if (modalInput && cardInput) cardInput.value = modalInput.value;
    await this.submitBid(auctionId);
    this.closeAuctionDetailModal();
  },

  updateAuctionTimers() {
    document.querySelectorAll('.auction-timer-val').forEach(elem => {
      const end = new Date(elem.dataset.endtime).getTime();
      const now = Date.now();
      const diff = end - now;

      if (diff <= 0) {
        elem.textContent = 'FINALIZADA';
        elem.style.color = '#f87171';
        return;
      }

      const hours = Math.floor(diff / (1000 * 60 * 60));
      const mins = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const secs = Math.floor((diff % (1000 * 60)) / 1000);

      elem.textContent = `${hours}h ${mins}m ${secs}s`;
    });
  },

  async submitBid(auctionId) {
    // Requisito obligatorio: Iniciar sesión con cuenta de Google
    if (!this.state.currentUser || !this.state.currentUser.email) {
      this.showToast('🔐 Debes iniciar sesión con tu cuenta de Google para participar en subastas.', 'error');
      this.openAuthModal('client');
      return;
    }

    const input = document.getElementById(`bidInput_${auctionId}`);
    if (!input) return;

    const amount = parseFloat(input.value);
    const bidderName = this.state.currentUser.name || this.state.currentUser.email.split('@')[0];
    const bidderEmail = this.state.currentUser.email;

    try {
      if (window.location.protocol !== 'file:') {
        const res = await fetch('/api/auctions/bid', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ auctionId, amount, bidderName, bidderEmail })
        });
        const data = await res.json();
        if (res.ok) {
          this.showToast(`🎉 ¡Tu puja de $${amount.toFixed(2)} MXN fue colocada con éxito!`);
          return;
        } else {
          this.showToast(data.error || 'No se pudo colocar la puja', 'error');
          return;
        }
      }
    } catch (_) {}

    // Fallback directo a Firebase RTDB si el servidor local no respondió
    if (window.tcgRtdb) {
      const auc = this.state.auctions.find(a => a.id === auctionId);
      if (!auc) return;
      const minNext = (auc.bidCount || 0) === 0 ? Number(auc.startingBid) : (Number(auc.currentBid) + Number(auc.minIncrement || 5));
      if (isNaN(amount) || amount < minNext) {
        this.showToast(`La puja mínima es de $${minNext.toFixed(2)} MXN.`, 'error');
        return;
      }
      const history = Array.isArray(auc.history) ? [...auc.history] : [];
      history.unshift({ user: bidderName, email: bidderEmail, amount, time: new Date().toISOString() });
      await window.tcgRtdb.ref(`auctions/${auctionId}`).update({
        currentBid: amount,
        bidCount: (auc.bidCount || 0) + 1,
        highestBidder: bidderName,
        highestBidderEmail: bidderEmail,
        history
      });
      this.showToast(`🎉 ¡Tu puja de $${amount.toFixed(2)} MXN fue colocada con éxito!`);
    }
  },

  // --- Carrito de Compras & Cotizador Mexpost / Estafeta ---
  toggleCart(open) {
    const backdrop = document.getElementById('cartDrawerBackdrop');
    if (backdrop) backdrop.classList.toggle('hidden', !open);
    if (open) this.renderCart();
  },

  addToCart(cardId, qty = 1) {
    const card = this.state.cards.find(c => c.id === cardId);
    if (!card) return;

    if (card.inAuction) {
      this.showToast(`Esta carta está en subasta y no se puede vender suelta.`, 'error');
      return;
    }

    const qtyToAdd = Math.max(1, parseInt(qty, 10) || 1);
    const existing = this.state.cart.find(i => i.id === cardId);
    if (existing) {
      if (existing.quantity >= card.stock) {
        this.showToast(`Solo hay ${card.stock} piezas disponibles de esta carta.`, 'info');
        return;
      }
      const newQty = Math.min(card.stock, existing.quantity + qtyToAdd);
      const diff = newQty - existing.quantity;
      existing.quantity = newQty;
      this.showToast(`Agregaste ${diff > 1 ? diff + 'x ' : ''}"${card.name}" a tu Binder.`);
    } else {
      const addedQty = Math.min(qtyToAdd, card.stock);
      this.state.cart.push({
        id: card.id,
        code: card.code,
        name: card.name,
        finish: card.finish,
        rarity: card.rarity,
        priceMXN: Math.max(5.00, Number(card.priceMXN || 0)),
        quantity: addedQty,
        maxStock: card.stock
      });
      this.showToast(`Agregaste ${addedQty > 1 ? addedQty + 'x ' : ''}"${card.name}" a tu Binder.`);
    }

    this.saveCart();
    this.updateCartBadge();
  },

  updateQuantity(index, delta) {
    const item = this.state.cart[index];
    if (!item) return;

    const newQty = item.quantity + delta;
    if (newQty <= 0) {
      this.state.cart.splice(index, 1);
    } else if (newQty > item.maxStock) {
      this.showToast(`Existencia máxima en bodega: ${item.maxStock}`, 'info');
      return;
    } else {
      item.quantity = newQty;
    }

    this.saveCart();
    this.updateCartBadge();
    this.renderCart();
  },

  saveCart() {
    localStorage.setItem('tcgbinder_cart', JSON.stringify(this.state.cart));
  },

  updateCartBadge() {
    const badge = document.getElementById('cartBadgeCount');
    const totalItems = this.state.cart.reduce((sum, i) => sum + i.quantity, 0);
    if (badge) badge.textContent = totalItems;
  },

  renderCart() {
    const list = document.getElementById('cartItemsList');
    if (!list) return;

    if (this.state.cart.length === 0) {
      list.innerHTML = `<div style="text-align:center; padding:2rem 1rem; color:var(--text-secondary);">
        Tu carrito está vacío. ¡Explora el catálogo y agrega tus cartas de Riftbound!
      </div>`;
    } else {
      list.innerHTML = this.state.cart.map((item, idx) => {
        if (item.isAuctionLot) {
          const deadlineText = item.paymentDeadline
            ? `⏳ Pagar antes de: ${new Date(item.paymentDeadline).toLocaleString('es-MX')}`
            : '⏳ Plazo de pago: 48 horas';
          return `
            <div class="cart-item-row" style="border:1px solid rgba(251,191,36,0.45); background:rgba(251,191,36,0.08); border-radius:10px; padding:0.7rem;">
              <div style="flex:1;">
                <div class="cart-item-title" style="color:#fbbf24;">${item.name}</div>
                <div class="cart-item-sub" style="color:#e2e8f0; margin-top:0.2rem; line-height:1.35;">${item.description || 'Lote de subasta ganada'}</div>
                <div style="font-size:0.72rem; color:#fde047; margin-top:0.25rem;">${deadlineText}</div>
              </div>
              <div style="font-size:0.78rem; color:#94a3b8; padding:0 0.5rem;">1 Lote</div>
              <div class="cart-item-price" style="color:#fbbf24;">
                $${Number(item.priceMXN || 0).toFixed(2)}
              </div>
            </div>
          `;
        }
        return `
        <div class="cart-item-row">
          <div>
            <div class="cart-item-title">${item.name}</div>
            <div class="cart-item-sub">${item.code} • ${item.finish}</div>
          </div>
          <div class="qty-counter">
            <button type="button" class="qty-btn" onclick="app.updateQuantity(${idx}, -1)">−</button>
            <span class="qty-val">${item.quantity}</span>
            <button type="button" class="qty-btn" onclick="app.updateQuantity(${idx}, 1)">+</button>
          </div>
          <div class="cart-item-price">
            $${(item.priceMXN * item.quantity).toFixed(2)}
          </div>
        </div>
      `;
      }).join('');
    }

    this.updateTotals();
    this.updateUserInterface();
  },

  handleDeliveryMethodChange() {
    const isPickup = document.querySelector('input[name="deliveryMethod"]:checked')?.value === 'pickup';
    this.state.deliveryMethod = isPickup ? 'pickup' : 'shipping';

    const shippingPanel = document.getElementById('shippingQuotePanel');
    const pickupNotice = document.getElementById('pickupPaymentNotice');
    const speiNotice = document.getElementById('speiPaymentNotice');
    const addrGroup = document.getElementById('groupCustAddress');

    if (isPickup) {
      if (shippingPanel) shippingPanel.classList.add('hidden');
      if (pickupNotice) pickupNotice.classList.remove('hidden');
      if (speiNotice) speiNotice.classList.add('hidden');
      if (addrGroup) addrGroup.classList.add('hidden');
      this.state.shippingCost = 0;
    } else {
      if (shippingPanel) shippingPanel.classList.remove('hidden');
      if (pickupNotice) pickupNotice.classList.add('hidden');
      if (speiNotice) speiNotice.classList.remove('hidden');
      if (addrGroup) addrGroup.classList.remove('hidden');
      if (this.state.destinationCP.length === 5) {
        this.calculateShippingQuote();
      }
    }

    this.updateDhlFieldsVisibility();
    this.updateTotals();
    this.updateUserInterface();
  },

  handleCPInput(val) {
    this.state.destinationCP = val.trim();
    if (this.state.destinationCP.length === 5) {
      this.calculateShippingQuote();
    }
  },

  getTotalCartCards() {
    return (this.state.cart || []).reduce((sum, item) => {
      if (item && item.isAuctionLot && Array.isArray(item.auctionItems)) {
        return sum + item.auctionItems.reduce((s, a) => s + (parseInt(a.quantity, 10) || 1), 0);
      }
      return sum + (parseInt(item?.quantity, 10) || 1);
    }, 0);
  },

  isDhlSelected() {
    if (this.state.deliveryMethod !== 'shipping') return false;
    const chosen = (this.state.shippingQuotes || []).find(q => q.id === this.state.selectedCarrier);
    if (chosen && chosen.requiresDhlInfo) return true;
    return String(this.state.selectedCarrier || '').toLowerCase().includes('dhl') ||
      String(chosen?.carrier || '').toLowerCase().includes('dhl');
  },

  updateDhlFieldsVisibility() {
    const group = document.getElementById('groupDhlExtra');
    if (!group) return;
    const showDhl = this.isDhlSelected();
    group.classList.toggle('hidden', !showDhl);
    if (showDhl) {
      const dhlEmailEl = document.getElementById('custDhlEmail');
      const mainEmail = document.getElementById('custEmail')?.value.trim() || this.state.currentUser?.email || '';
      if (dhlEmailEl && !dhlEmailEl.value.trim() && mainEmail) {
        dhlEmailEl.value = mainEmail;
      }
    }
  },

  getShippingQuotesLocal(destCP, totalCards = null) {
    const count = Math.max(1, parseInt(totalCards ?? this.getTotalCartCards(), 10) || 1);
    const tariffs = {
      mex1: {
        id: 'mexpost-sobre-1kg',
        carrier: 'Mexpost',
        service: 'Sobre de burbuja (máx. 1 kg)',
        deliveryDays: '3 a 7 días hábiles',
        price: 80.00,
        requiresDhlInfo: false
      },
      mex2: {
        id: 'mexpost-caja-1kg',
        carrier: 'Mexpost',
        service: 'Caja o sobre burbuja gigante (máx. 1 kg)',
        deliveryDays: '3 a 7 días hábiles',
        price: 95.00,
        requiresDhlInfo: false
      },
      mex3: {
        id: 'mexpost-caja-2kg',
        carrier: 'Mexpost',
        service: 'Caja o sobre burbuja gigante (máx. 2 kg)',
        deliveryDays: '3 a 7 días hábiles',
        price: 120.00,
        requiresDhlInfo: false
      },
      estNext: {
        id: 'estafeta-dia-siguiente-1kg',
        carrier: 'Estafeta Día Siguiente',
        service: 'Día siguiente (máx. 1 kg)',
        deliveryDays: 'Día siguiente hábil',
        price: 280.00,
        requiresDhlInfo: false
      },
      estTerr: {
        id: 'estafeta-terrestre-5kg',
        carrier: 'Estafeta Terrestre',
        service: 'Terrestre (máx. 5 kg)',
        deliveryDays: '2 a 5 días hábiles',
        price: 330.00,
        requiresDhlInfo: false
      },
      dhlTerr: {
        id: 'dhl-terrestre-5kg',
        carrier: 'DHL Terrestre',
        service: 'Terrestre (máx. 5 kg)',
        deliveryDays: '2 a 5 días hábiles',
        price: 300.00,
        requiresDhlInfo: true
      }
    };

    if (count <= 90) {
      return [tariffs.mex1, tariffs.estNext, tariffs.estTerr];
    }
    if (count > 500) {
      return [tariffs.mex3, tariffs.estTerr, tariffs.dhlTerr];
    }
    return [tariffs.mex2, tariffs.estTerr, tariffs.dhlTerr];
  },

  async calculateShippingQuote() {
    const cp = this.state.destinationCP;
    if (!/^\d{5}$/.test(cp)) {
      this.showToast('Ingresa un C.P. de 5 dígitos para cotizar', 'info');
      return;
    }

    const totalCards = this.getTotalCartCards();
    const container = document.getElementById('shippingQuotesList');
    if (container) container.innerHTML = '<span style="font-size:0.8rem; color:var(--text-secondary);">Cotizando con Mexpost, Estafeta y DHL...</span>';

    // Manejo local si se abrió por file:///
    if (window.location.protocol === 'file:') {
      this.state.shippingQuotes = this.getShippingQuotesLocal(cp, totalCards);
      this.renderShippingQuotes();
      return;
    }

    try {
      const res = await fetch('/api/shipping/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destinationCP: cp, totalCards })
      });
      const data = await res.json();
      if (res.ok && data.quotes) {
        this.state.shippingQuotes = data.quotes;
        this.renderShippingQuotes();
      } else {
        if (container) container.innerHTML = `<span style="color:var(--rose); font-size:0.75rem;">${data.error || 'Error al cotizar'}</span>`;
      }
    } catch (e) {
      this.state.shippingQuotes = this.getShippingQuotesLocal(cp, totalCards);
      this.renderShippingQuotes();
    }
  },

  renderShippingQuotes() {
    const container = document.getElementById('shippingQuotesList');
    if (!container) return;

    const quotes = this.state.shippingQuotes || [];
    if (quotes.length > 0 && (!this.state.selectedCarrier || !quotes.some(q => q.id === this.state.selectedCarrier))) {
      this.state.selectedCarrier = quotes[0].id;
    }

    const totalCards = this.getTotalCartCards();
    const tierNote = totalCards <= 90
      ? `📦 <strong>${totalCards} carta${totalCards === 1 ? '' : 's'}</strong> (≤90 cartas) • Envíos: <strong>Martes, Miércoles y Jueves</strong>`
      : `📦 <strong>${totalCards} cartas</strong> (>90 cartas: empaque caja o sobre gigante) • Envíos: <strong>Martes, Miércoles y Jueves</strong>`;

    container.innerHTML = `<div style="font-size:0.76rem; color:var(--text-secondary); margin-bottom:0.45rem;">${tierNote}</div>` + quotes.map(q => {
      const isSel = q.id === this.state.selectedCarrier;
      if (isSel) this.state.shippingCost = q.price;

      return `
        <div class="carrier-quote-option ${isSel ? 'selected' : ''}" onclick="app.selectCarrier('${q.id}', ${q.price})">
          <div>
            <div class="carrier-name">${q.carrier}${q.requiresDhlInfo ? ' <span style="font-size:0.7rem; background:rgba(245,158,11,0.2); color:#fbbf24; padding:1px 6px; border-radius:999px; margin-left:4px;">Requiere correo y referencia</span>' : ''}</div>
            <div class="carrier-days">⏱️ ${q.deliveryDays} • ${q.service}</div>
          </div>
          <div class="carrier-price">$${Number(q.price).toFixed(2)} MXN</div>
        </div>
      `;
    }).join('');

    this.updateDhlFieldsVisibility();
    this.updateTotals();
    this.updateUserInterface();
  },

  selectCarrier(carrierId, price) {
    this.state.selectedCarrier = carrierId;
    this.state.shippingCost = price;
    this.renderShippingQuotes();
  },

  updateTotals() {
    const subtotal = this.state.cart.reduce((sum, i) => sum + (i.priceMXN * i.quantity), 0);
    const shipping = this.state.deliveryMethod === 'pickup' ? 0 : this.state.shippingCost;
    const total = subtotal + shipping;

    const drawerSubElem = document.getElementById('cartDrawerSubtotal');
    const subElem = document.getElementById('cartSubtotal');
    const shipElem = document.getElementById('cartShippingCost');
    const totElem = document.getElementById('cartTotal');

    if (drawerSubElem) drawerSubElem.textContent = `$${subtotal.toFixed(2)} MXN`;
    if (subElem) subElem.textContent = `$${subtotal.toFixed(2)} MXN`;
    if (shipElem) shipElem.textContent = `$${shipping.toFixed(2)} MXN`;
    if (totElem) totElem.textContent = `$${total.toFixed(2)} MXN`;
  },

  openCheckoutDataModal() {
    if (this.state.cart.length === 0) {
      this.showToast('Tu carrito está vacío. Agrega cartas antes de continuar.', 'info');
      return;
    }
    if (!this.state.currentUser) {
      this.showToast('🔒 Inicia sesión con tu cuenta de Google para continuar con el pago.', 'info');
      this.openAuthModal('client');
      return;
    }
    this.toggleCart(false);
    if (this.state.deliveryMethod === 'shipping' && this.state.destinationCP.length === 5) {
      this.calculateShippingQuote();
    } else {
      this.updateDhlFieldsVisibility();
    }
    this.updateTotals();
    this.updateUserInterface();
    const modal = document.getElementById('checkoutDataModal');
    if (modal) modal.classList.remove('hidden');
  },

  closeCheckoutDataModal() {
    const modal = document.getElementById('checkoutDataModal');
    if (modal) modal.classList.add('hidden');
  },

  backToCartFromCheckout() {
    this.closeCheckoutDataModal();
    this.toggleCart(true);
  },

  copyClabe() {
    const clabe = this.state.bankInfo.clabe;
    navigator.clipboard.writeText(clabe);
    this.showToast('CLABE copiada al portapapeles: ' + clabe);
  },

  // --- Verificador SPEI Banxico CEP ---
  async verifySPEI() {
    const code = document.getElementById('inputSpeiTracking')?.value.trim();
    const feedback = document.getElementById('speiVerifyFeedback');
    if (!feedback) return;

    if (!code || code.length < 8) {
      feedback.className = 'spei-feedback invalid';
      feedback.textContent = '❌ Ingresa una clave de rastreo SPEI válida (8 a 30 caracteres).';
      feedback.classList.remove('hidden');
      return;
    }

    feedback.className = 'spei-feedback';
    feedback.textContent = '🔍 Consultando estado en Banxico CEP...';
    feedback.classList.remove('hidden');

    // Manejo local si se abrió por file:///
    if (window.location.protocol === 'file:') {
      const isMockValid = code.length >= 10 && !code.toLowerCase().includes('fail');
      if (isMockValid) {
        feedback.className = 'spei-feedback valid';
        feedback.innerHTML = `✅ <strong>Transferencia Validada en Banxico CEP:</strong> Estado LIQUIDADA. Monto y cuenta confirmados.`;
      } else {
        feedback.className = 'spei-feedback invalid';
        feedback.textContent = `⚠️ Estado Banxico: No localizada o en proceso de compensación bancaria.`;
      }
      return;
    }

    try {
      const res = await fetch('/api/spei/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingCode: code, bank: 'BBVA México' })
      });
      const data = await res.json();

      if (res.ok && data.verified) {
        feedback.className = 'spei-feedback valid';
        feedback.innerHTML = `✅ <strong>Transferencia Validada en Banxico CEP:</strong> Estado ${data.estadoBanxico}. Monto y cuenta confirmados.`;
      } else {
        feedback.className = 'spei-feedback invalid';
        feedback.textContent = `⚠️ Estado Banxico: ${data.message || 'No localizada o en proceso de compensación bancaria'}.`;
      }
    } catch (e) {
      feedback.className = 'spei-feedback invalid';
      feedback.textContent = 'Error al conectar con la verificación de Banxico.';
    }
  },

  // --- Selección de Forma de Pago en Carrito ---
  selectPaymentMethod(method) {
    this.state.paymentMethod = method;
    const lblTransfer = document.getElementById('lblPayTransfer');
    const lblCash = document.getElementById('lblPayCash');
    const radioTransfer = document.getElementById('radioPayTransfer');
    const radioCash = document.getElementById('radioPayCash');
    const hint = document.getElementById('checkoutHintText');

    if (method === 'transfer') {
      if (lblTransfer) lblTransfer.classList.add('active');
      if (lblCash) lblCash.classList.remove('active');
      if (radioTransfer) radioTransfer.checked = true;
      if (hint) {
        hint.textContent = 'Al presionar "Realizar Pago", tus cartas se descuentan en tiempo real del inventario para apartarlas y se mostrarán los datos bancarios para transferir.';
      }
    } else {
      if (lblCash) lblCash.classList.add('active');
      if (lblTransfer) lblTransfer.classList.remove('active');
      if (radioCash) radioCash.checked = true;
      if (hint) {
        hint.textContent = 'Al presionar "Realizar Pago", tus cartas se descuentan en tiempo real y podrás pasar a recogerlas y pagarlas en efectivo en nuestra bodega física Tuxtepec C.P. 68314.';
      }
    }
  },

  // --- Envío del Pedido y Disparo de Telegram Bot ---
  async submitOrder() {
    if (this.state.cart.length === 0) {
      this.showToast('Tu carrito está vacío.', 'error');
      return;
    }

    // 🔒 Verificación de inicio de sesión obligatorio para comprar
    if (!this.state.currentUser) {
      this.showToast('⚠️ Debes iniciar sesión con tu cuenta de Google para completar la compra.', 'info');
      this.openAuthModal();
      return;
    }

    const name = document.getElementById('custName')?.value.trim();
    const phone = document.getElementById('custPhone')?.value.trim();
    const email = document.getElementById('custEmail')?.value.trim() || this.state.currentUser.email || '';
    const address = document.getElementById('custAddress')?.value.trim();
    const dhlRecipientEmail = document.getElementById('custDhlEmail')?.value.trim() || '';
    const dhlAddressReference = document.getElementById('custDhlReference')?.value.trim() || '';

    if (!name || !phone) {
      this.showToast('Por favor ingresa tu Nombre y Teléfono de contacto.', 'error');
      return;
    }

    if (this.state.deliveryMethod === 'shipping' && !address) {
      this.showToast('Por favor ingresa tu Dirección de Envío completa.', 'error');
      return;
    }

    if (this.state.deliveryMethod === 'shipping' && this.isDhlSelected()) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dhlRecipientEmail)) {
        this.showToast('Para envío por DHL ingresa un correo válido de quien recibe.', 'error');
        document.getElementById('custDhlEmail')?.focus();
        return;
      }
      if (!dhlAddressReference) {
        this.showToast('Para envío por DHL ingresa una referencia del domicilio (color de casa, local, etc.).', 'error');
        document.getElementById('custDhlReference')?.focus();
        return;
      }
    }

    const chosenQuote = this.state.shippingQuotes.find(q => q.id === this.state.selectedCarrier);
    const carrierName = chosenQuote ? `${chosenQuote.carrier} (${chosenQuote.service})` : 'Mexpost';
    const methodOfPayment = this.state.paymentMethod || 'transfer';

    const orderPayload = {
      items: this.state.cart,
      customer: { name, phone, email },
      deliveryMethod: this.state.deliveryMethod,
      paymentMethod: methodOfPayment,
      carrier: carrierName,
      shippingCost: this.state.shippingCost,
      destinationCP: this.state.destinationCP || '68314',
      shippingAddress: address,
      dhlRecipientEmail: this.isDhlSelected() ? dhlRecipientEmail : '',
      dhlAddressReference: this.isDhlSelected() ? dhlAddressReference : ''
    };

    // Manejo local si se abrió por file:///
    if (window.location.protocol === 'file:') {
      this.state.cart.forEach(item => {
        const c = this.state.cards.find(x => x.id === item.id);
        if (c) c.stock = Math.max(0, c.stock - item.quantity);
      });
      const localFolio = `TCG-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const paymentConcept = 'TCG-' + Math.random().toString(36).substring(2, 6).toUpperCase();
      const order = {
        folio: localFolio,
        paymentConcept: paymentConcept,
        createdAt: new Date().toISOString(),
        status: methodOfPayment === 'cash' ? 'PENDIENTE_ENTREGA' : 'PENDIENTE_PAGO_TRANSFERENCIA',
        paymentMethod: methodOfPayment,
        customerName: name,
        customerPhone: phone,
        customerEmail: email,
        deliveryMethod: this.state.deliveryMethod,
        carrier: carrierName,
        destinationCP: this.state.destinationCP || '68314',
        shippingAddress: address,
        shippingCost: this.state.shippingCost,
        total: this.state.cart.reduce((sum, i) => sum + (i.priceMXN * i.quantity), 0) + (this.state.deliveryMethod === 'pickup' ? 0 : this.state.shippingCost),
        items: [...this.state.cart],
        messages: [
          {
            id: `msg-${Date.now()}`,
            timestamp: new Date().toISOString(),
            title: methodOfPayment === 'cash' ? '🏬 Pedido Registrado en Bodega' : '⏳ Pedido Registrado (Esperando Transferencia)',
            text: methodOfPayment === 'cash'
              ? `Tu pedido #${localFolio} está registrado para entrega en bodega Tuxtepec C.P. 68314.`
              : `Tu pedido #${localFolio} está registrado. Transfiere a BBVA México (CLABE: ${this.state.bankInfo.clabe}) y valida tu pago en "Mis Pedidos".`,
            type: 'info'
          }
        ]
      };

      this.saveOrderLocally(order);
      // Sincronización en tiempo real con Firebase (RTDB + Firestore) y descuento de stock
      this.syncStockDeductionToFirebase(order.items);
      if (window.tcgRtdb) {
        try {
          window.tcgRtdb.ref('orders/' + order.folio).set({
            ...order,
            syncedAt: new Date().toISOString()
          });
        } catch (_) {}
      }
      if (window.tcgDb) {
        try {
          window.tcgDb.collection('orders').doc(order.folio).set({
            ...order,
            syncedAt: new Date().toISOString()
          }).catch(e => console.warn('Firebase order sync error:', e));
        } catch (_) {}
      }
      this.state.cart = [];
      this.saveCart();
      this.updateCartBadge();
      this.toggleCart(false);
      this.applyFilters();
      this.updateStockToggleUI();
      this.initSpotlightBanner();

      if (methodOfPayment === 'transfer') {
        this.openPaymentInstructionsModal(order);
      } else {
        this.showOrderSuccessModal(order);
      }
      this.showToast('✅ ¡Pedido procesado en tiempo real!');
      return;
    }

    const btnSubmit = document.getElementById('btnSubmitOrder');
    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.innerHTML = '<span>⏳ Apartando cartas y procesando pago...</span>';
    }

    try {
      const res = await fetch('/api/orders/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(orderPayload)
      });
      const data = await res.json();

      if (res.ok && data.success) {
        // 1. Descontar stock localmente en tiempo real para que las cartas agotadas desaparezcan de inmediato
        (data.order.items || []).forEach(item => {
          if (item.isAuctionLot) return;
          const c = this.state.cards.find(x => x.id === item.id);
          if (c) c.stock = Math.max(0, (c.stock || 0) - item.quantity);
        });
        this.renderAvailableTcgPills();
        this.applyFilters();
        this.updateStockToggleUI();
        this.initSpotlightBanner();

        // 2. Guardar pedido en Mis Pedidos y Mensajes (el backend ya descontó stock y vendorCopies en Firebase)
        this.saveOrderLocally(data.order);
        if (window.tcgRtdb) {
          try {
            window.tcgRtdb.ref('orders/' + data.order.folio).set({
              ...data.order,
              syncedAt: new Date().toISOString()
            });
          } catch (_) {}
        }
        if (window.tcgDb) {
          try {
            window.tcgDb.collection('orders').doc(data.order.folio).set({
              ...data.order,
              syncedAt: new Date().toISOString()
            }).catch(e => console.warn('Firebase order sync error:', e));
          } catch (_) {}
        }
        if (data.bankInfo) {
          this.state.bankInfo = { ...this.state.bankInfo, ...data.bankInfo };
        }

        // 3. Limpiar carrito y cerrar modal emergente de datos
        this.state.cart = [];
        this.saveCart();
        this.updateCartBadge();
        this.closeCheckoutDataModal();
        this.toggleCart(false);

        // 4. Mostrar modal correspondiente según el método de pago elegido
        if (methodOfPayment === 'transfer') {
          this.openPaymentInstructionsModal(data.order);
          this.showToast('🏦 ¡Cartas apartadas! Revisa los datos de transferencia.');
        } else {
          this.showOrderSuccessModal(data.order);
          this.showToast('🏬 ¡Pedido registrado para entrega y pago en tienda!');
        }
      } else {
        // Si el backend falló por caché vieja pero Firebase RTDB tiene stock real, procesar directo contra Firebase
        const errText = data.error || '';
        if (window.tcgRtdb && (errText.includes('Stock disponible') || errText.includes('no fue encontrada'))) {
          const fbFallbackOk = await this.completeCheckoutViaFirebase(orderPayload);
          if (fbFallbackOk) return;
        }
        this.showToast(errText || 'Error al procesar el pedido.', 'error');
      }
    } catch (e) {
      if (window.tcgRtdb) {
        const fbFallbackOk = await this.completeCheckoutViaFirebase(orderPayload);
        if (fbFallbackOk) return;
      }
      this.showToast('Error de conexión al enviar el pedido.', 'error');
    } finally {
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.innerHTML = '<span>💳 Realizar Pago</span>';
      }
    }
  },

  async completeCheckoutViaFirebase(orderPayload) {
    if (!window.tcgRtdb) return false;
    try {
      const validatedItems = [];
      let subtotal = 0;
      const pendingUpdates = [];
      const paidAuctionIds = [];

      for (const item of (orderPayload.items || [])) {
        if (item.isAuctionLot && item.auctionId) {
          const aucSnap = await window.tcgRtdb.ref(`auctions/${item.auctionId}`).once('value');
          const auc = aucSnap.val();
          if (!auc || auc.status !== 'awaiting_payment') {
            this.showToast(`La subasta "${item.name}" ya no está disponible para pago.`, 'error');
            return true;
          }
          const lotPrice = Number(auc.winningBid || auc.currentBid || item.priceMXN || 0);
          subtotal += lotPrice;
          paidAuctionIds.push(auc.id);
          validatedItems.push({
            id: `auction-lot-${auc.id}`,
            isAuctionLot: true,
            auctionId: auc.id,
            code: auc.code || 'SUBASTA',
            name: `Subasta Ganada: ${auc.title || auc.cardName}`,
            finish: 'Lote Subasta',
            rarity: 'Subasta',
            quantity: 1,
            unitPriceMXN: lotPrice,
            itemTotalMXN: lotPrice,
            auctionItems: auc.items || []
          });
          continue;
        }

        let safeKey = String(item.id || item.code || '').replace(/[\/\.\$#\[\]\s]/g, '_').toLowerCase();
        let snap = await window.tcgRtdb.ref(`inventory/${safeKey}`).once('value');
        let fbCard = snap.val();
        if (!fbCard && safeKey.includes('-')) {
          const alt = safeKey.replace(/-/g, '_');
          const s2 = await window.tcgRtdb.ref(`inventory/${alt}`).once('value');
          if (s2.val()) { fbCard = s2.val(); safeKey = alt; }
        } else if (!fbCard && safeKey.includes('_')) {
          const alt = safeKey.replace(/_/g, '-');
          const s2 = await window.tcgRtdb.ref(`inventory/${alt}`).once('value');
          if (s2.val()) { fbCard = s2.val(); safeKey = alt; }
        }
        if (!fbCard) return false;

        const qty = parseInt(item.quantity || 1, 10);
        const liveStock = Array.isArray(fbCard.vendorCopies) && fbCard.vendorCopies.length > 0
          ? fbCard.vendorCopies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0)
          : (parseInt(fbCard.stock, 10) || 0);

        if (liveStock < qty) {
          this.showToast(`No hay suficiente existencia de ${fbCard.name}. Stock disponible: ${liveStock}`, 'error');
          return true;
        }

        const copies = Array.isArray(fbCard.vendorCopies) && fbCard.vendorCopies.length > 0
          ? fbCard.vendorCopies.map(cp => ({ ...cp }))
          : [{ vendor: fbCard.vendedor || 'Cesar', quantity: liveStock, dateAdded: new Date().toISOString() }];
        let needed = qty;
        let vIdx = 0;
        let guard = 0;
        while (needed > 0 && guard < 1000) {
          guard++;
          const cp = copies[vIdx % copies.length];
          if ((parseInt(cp.quantity, 10) || 0) > 0) { cp.quantity -= 1; needed -= 1; }
          vIdx++;
          if (copies.every(x => (parseInt(x.quantity, 10) || 0) <= 0)) break;
        }
        const newStock = copies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0);
        pendingUpdates.push({ safeKey, newStock, copies, cardId: fbCard.id || item.id });

        const isChoque = (fbCard.tcg || item.tcg || '').toLowerCase().includes('choque');
        const unitPrice = isChoque ? Math.max(5.00, Number(fbCard.priceMXN || item.priceMXN || 5)) : roundPriceCustom(fbCard.priceMXN || item.priceMXN || 5, false);
        subtotal += unitPrice * qty;
        validatedItems.push({
          id: fbCard.id || item.id,
          tcg: fbCard.tcg || item.tcg || 'Riftbound',
          code: fbCard.code || item.code || '',
          name: fbCard.name,
          finish: fbCard.finish || 'Normal',
          rarity: fbCard.rarity || 'Common',
          quantity: qty,
          unitPriceMXN: unitPrice,
          itemTotalMXN: unitPrice * qty
        });
      }

      for (const up of pendingUpdates) {
        await window.tcgRtdb.ref(`inventory/${up.safeKey}`).update({
          stock: up.newStock,
          vendorCopies: up.copies,
          updatedAt: new Date().toISOString()
        });
        const localC = this.state.cards.find(x => x.id === up.cardId);
        if (localC) localC.stock = up.newStock;
      }

      const folio = `TCG-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let randStr = '';
      for (let i = 0; i < 4; i++) randStr += chars.charAt(Math.floor(Math.random() * chars.length));
      const paymentConcept = `TCG-${randStr}`;
      const sCost = orderPayload.deliveryMethod === 'pickup' ? 0 : Number(orderPayload.shippingCost || 0);
      const total = subtotal + sCost;
      const methodOfPayment = orderPayload.paymentMethod || 'transfer';

      const newOrder = {
        folio,
        paymentConcept,
        createdAt: new Date().toISOString(),
        status: methodOfPayment === 'cash' ? 'PENDIENTE_ENTREGA' : 'PENDIENTE_PAGO_TRANSFERENCIA',
        paymentMethod: methodOfPayment,
        customerName: orderPayload.customer.name,
        customerPhone: orderPayload.customer.phone,
        customerEmail: orderPayload.customer.email || '',
        deliveryMethod: orderPayload.deliveryMethod || 'pickup',
        carrier: orderPayload.carrier || 'Mexpost',
        destinationCP: orderPayload.destinationCP || '68314',
        shippingAddress: orderPayload.shippingAddress || '',
        dhlRecipientEmail: orderPayload.dhlRecipientEmail || '',
        dhlAddressReference: orderPayload.dhlAddressReference || '',
        shippingCost: sCost,
        subtotal: Math.round(subtotal * 100) / 100,
        total: Math.round(total * 100) / 100,
        items: validatedItems,
        messages: [{
          id: `msg-${Date.now()}`,
          timestamp: new Date().toISOString(),
          title: methodOfPayment === 'cash' ? '🏬 Pedido Registrado (Entrega en Tienda)' : '⏳ Pedido Registrado (Esperando Transferencia)',
          text: `Tu pedido #${folio} por $${total.toFixed(2)} MXN ha sido registrado y tus cartas ya están apartadas.`,
          type: 'info'
        }]
      };

      await window.tcgRtdb.ref(`orders/${folio}`).set(newOrder);
      for (const aucId of paidAuctionIds) {
        await window.tcgRtdb.ref(`auctions/${aucId}`).update({
          status: 'paid_ordered',
          orderFolio: folio,
          paidOrderedAt: new Date().toISOString()
        });
      }

      try {
        const cfgSnap = await window.tcgRtdb.ref('config/settings').once('value');
        const cfg = cfgSnap.val() || {};
        if (cfg.bankInfo) this.state.bankInfo = { ...this.state.bankInfo, ...cfg.bankInfo, paymentConcept, total, folio };
        const botToken = cfg.telegram?.botToken || '9159740611:AAHd7Ue710lF7qWuSUVGQ_cU6iBCLlXS5jc';
        const chatId = cfg.telegram?.chatId || '-5397611658';
        const itemsText = validatedItems.map(i => {
          if (i.isAuctionLot && Array.isArray(i.auctionItems)) {
            const sub = i.auctionItems.map(s => `   └ ${s.quantity || 1}x ${s.name} (${s.code} • ${s.finish})`).join('\n');
            return `• 🔨 <b>${i.name}</b> — $${Number(i.itemTotalMXN).toFixed(2)} MXN\n${sub}`;
          }
          return `• <b>${i.quantity}x</b> ${i.name} (<i>${i.code}</i>) - ${i.finish} — $${Number(i.itemTotalMXN).toFixed(2)} MXN`;
        }).join('\n');
        const dhlInfoText = (newOrder.dhlRecipientEmail || newOrder.dhlAddressReference)
          ? `${newOrder.dhlRecipientEmail ? `\n✉️ <b>Correo destinatario (DHL):</b> ${newOrder.dhlRecipientEmail}` : ''}${newOrder.dhlAddressReference ? `\n🧭 <b>Referencia domicilio:</b> ${newOrder.dhlAddressReference}` : ''}`
          : '';
        const htmlMsg = `⚡ <b>¡NUEVO PEDIDO REGISTRADO EN TCGBINDER!</b> ⚡\n━━━━━━━━━━━━━━━━━━━━━━\n📋 <b>Folio:</b> <code>#${folio}</code>\n👤 <b>Cliente:</b> ${newOrder.customerName}\n📱 <b>Tel:</b> ${newOrder.customerPhone}\n✉️ <b>Correo:</b> ${newOrder.customerEmail}\n🚚 <b>Entrega:</b> ${newOrder.deliveryMethod === 'pickup' ? 'En Tienda Tuxtepec' : `${newOrder.carrier} (CP ${newOrder.destinationCP}) - ${newOrder.shippingAddress}${dhlInfoText}`}\n💳 <b>Pago:</b> ${methodOfPayment === 'transfer' ? `Transferencia SPEI (Concepto: <code>${paymentConcept}</code>)` : 'Efectivo en Tienda'}\n\n🃏 <b>CARTAS APARTADAS:</b>\n${itemsText}\n\n💰 <b>TOTAL: $${total.toFixed(2)} MXN</b>`;
        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: htmlMsg,
            parse_mode: 'HTML',
            reply_markup: {
              inline_keyboard: [[
                { text: '✅ Pedido Autorizado (Mandar a PDV)', callback_data: `auth_order_${folio}` },
                { text: '❌ Rechazar', callback_data: `reject_order_${folio}` }
              ]]
            }
          })
        });
      } catch (_) {}

      this.saveOrderLocally(newOrder);
      this.state.cart = [];
      this.saveCart();
      this.updateCartBadge();
      this.closeCheckoutDataModal();
      this.toggleCart(false);
      this.renderAvailableTcgPills();
      this.applyFilters();
      this.updateStockToggleUI();
      this.initSpotlightBanner();

      if (methodOfPayment === 'transfer') {
        this.openPaymentInstructionsModal(newOrder);
      } else {
        this.showOrderSuccessModal(newOrder);
      }
      this.showToast('✅ ¡Pedido registrado con éxito!');
      return true;
    } catch (err) {
      console.error('Error en fallback directo Firebase checkout:', err);
      return false;
    }
  },

  showOrderSuccessModal(order) {
    const modal = document.getElementById('orderSuccessModal');
    const folioElem = document.getElementById('succFolio');
    const detailsElem = document.getElementById('succDetails');

    if (folioElem) folioElem.textContent = `#${order.folio}`;
    if (detailsElem) {
      const deliveryText = order.deliveryMethod === 'pickup'
        ? '🏬 <strong>Entrega en Tienda:</strong> Bodega Central Tuxtepec, Oaxaca C.P. 68314 (Pago en Efectivo)'
        : `🚚 <strong>Envío a Domicilio:</strong> ${order.carrier} hacia C.P. ${order.destinationCP} (Pago SPEI)`;

      detailsElem.innerHTML = `
        <div style="background:var(--bg-input); padding:1rem; border-radius:8px; font-size:0.85rem; line-height:1.6; text-align:left;">
          <div>👤 <strong>Cliente:</strong> ${order.customerName} (${order.customerPhone})</div>
          <div>${deliveryText}</div>
          <div>💰 <strong>Total a Pagar:</strong> $${order.total.toFixed(2)} MXN</div>
          ${order.speiTracking ? `<div>🔑 <strong>Rastreo SPEI:</strong> <code>${order.speiTracking}</code></div>` : ''}
        </div>
      `;
    }
    if (modal) modal.classList.remove('hidden');
  },

  closeOrderSuccessModal() {
    const modal = document.getElementById('orderSuccessModal');
    if (modal) modal.classList.add('hidden');
  },

  // --- Modal de Autenticación (Google Auth / Admin) ---
  openAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.remove('hidden');
    this.switchAuthTab('cliente');
  },

  closeAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.add('hidden');
  },

  switchAuthTab(role) {
    const tabClient = document.getElementById('tabRoleClient');
    const tabAdmin = document.getElementById('tabRoleAdmin');
    const contClient = document.getElementById('contentRoleClient');
    const contAdmin = document.getElementById('contentRoleAdmin');

    if (role === 'cliente') {
      if (tabClient) tabClient.classList.add('active');
      if (tabAdmin) tabAdmin.classList.remove('active');
      if (contClient) contClient.classList.remove('hidden');
      if (contAdmin) contAdmin.classList.add('hidden');
    } else {
      if (tabClient) tabClient.classList.remove('active');
      if (tabAdmin) tabAdmin.classList.add('active');
      if (contClient) contClient.classList.add('hidden');
      if (contAdmin) contAdmin.classList.remove('hidden');
    }
  },

  async loginWithGoogle() {
    // Si Firebase Auth está inicializado con credenciales reales:
    if (window.tcgAuth) {
      try {
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        const result = await window.tcgAuth.signInWithPopup(provider);
        const fbUser = result.user;
        const payload = {
          role: 'cliente',
          email: fbUser.email,
          name: fbUser.displayName || fbUser.email.split('@')[0],
          avatar: fbUser.photoURL || '',
          uid: fbUser.uid,
          authMethod: 'google_firebase'
        };

        // Guardar de inmediato en estado y almacenamiento persistente (localStorage y sessionStorage)
        this.state.currentUser = payload;
        this.saveUserSession(payload);
        this.closeAuthModal();
        this.updateUserInterface();
        this.showToast(`Bienvenido con Google, ${payload.name}.`);

        if (window.location.protocol !== 'file:') {
          try {
            const res = await fetch('/api/auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (res.ok && data && data.user) {
              this.state.currentUser = { ...payload, ...data.user };
              this.saveUserSession(this.state.currentUser);
              this.updateUserInterface();
            }
          } catch (_) {}
        }
        return;
      } catch (err) {
        console.error("Error en Firebase Google Sign-In:", err);
        if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
          return;
        }
        if (err.code === 'auth/unauthorized-domain') {
          alert('⚠️ Dominio no autorizado en Firebase.\n\nPor favor ve a Firebase Console -> Authentication -> Settings -> Dominios autorizados y añade:\n' + window.location.hostname);
          return;
        }
        this.showToast('Error en Google Sign-In: ' + (err.message || 'Verifica la consola'));
      }
    }

    // Modo directo / de desarrollo si aún no se han pegado las credenciales de Firebase
    const testEmail = prompt('🔥 [Google Sign-In]: Ingresa tu correo de Google para identificarte:', 'ejemplo@gmail.com');
    if (!testEmail) return;

    if (window.location.protocol === 'file:') {
      const cleanName = testEmail.split('@')[0].replace(/[._]/g, ' ').toUpperCase();
      this.state.currentUser = { name: cleanName, email: testEmail, role: 'cliente' };
      this.closeAuthModal();
      this.updateUserInterface();
      this.showToast(`Bienvenido, ${cleanName}.`);
      return;
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'cliente', email: testEmail })
      });
      const data = await res.json();
      if (res.ok) {
        this.state.currentUser = data.user;
        this.closeAuthModal();
        this.updateUserInterface();
        this.showToast(`Bienvenido, ${data.user.name}.`);
      }
    } catch (e) {
      const cleanName = testEmail.split('@')[0].replace(/[._]/g, ' ').toUpperCase();
      this.state.currentUser = { name: cleanName, email: testEmail, role: 'cliente' };
      this.closeAuthModal();
      this.updateUserInterface();
      this.showToast(`Bienvenido, ${cleanName}.`);
    }
  },

  async loginClientDirect() {
    const email = document.getElementById('testClientEmail')?.value.trim() || 'cliente@gmail.com';
    const cleanName = email.split('@')[0].replace(/[._]/g, ' ').toUpperCase();

    if (window.location.protocol === 'file:') {
      this.state.currentUser = { name: cleanName, email, role: 'cliente' };
      this.closeAuthModal();
      this.updateUserInterface();
      this.showToast(`Ingresaste como ${cleanName}.`);
      return;
    }

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'cliente', email })
      });
      const data = await res.json();
      if (res.ok) {
        this.state.currentUser = data.user;
        this.closeAuthModal();
        this.updateUserInterface();
        this.showToast(`Ingresaste como ${data.user.name}.`);
      }
    } catch (e) {
      this.state.currentUser = { name: cleanName, email, role: 'cliente' };
      this.closeAuthModal();
      this.updateUserInterface();
      this.showToast(`Ingresaste como ${cleanName}.`);
    }
  },

  async submitAdminLogin(event) {
    event.preventDefault();
    const email = document.getElementById('adminEmail')?.value.trim();
    const password = document.getElementById('adminPass')?.value.trim();
    const cleanEmail = (email || '').toLowerCase().trim();
    const safeAdminKey = cleanEmail.replace(/[@.]/g, '_');

    const verifyViaFirebase = async () => {
      try {
        const fbRes = await fetch(`https://tcgbinderdb-default-rtdb.firebaseio.com/config/adminUsers/${safeAdminKey}.json`);
        if (!fbRes.ok) return null;
        const adminData = await fbRes.json();
        if (!adminData || !adminData.email) return { denied: true };
        if (adminData.password !== password) return { wrongPass: true };
        return {
          ok: true,
          mustChangePassword: Boolean(adminData.mustChangePassword || adminData.password === 'tcgbinder01'),
          user: {
            name: adminData.name || 'Administrador',
            email: adminData.email,
            role: 'admin'
          }
        };
      } catch (_) {
        return null;
      }
    };

    try {
      if (window.location.protocol !== 'file:') {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'admin', email: cleanEmail, password })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.mustChangePassword) {
            this.closeAuthModal();
            this.openChangePasswordModal(cleanEmail, password);
            return;
          }
          this.state.currentUser = { ...data.user, role: 'admin' };
          this.closeAuthModal();
          this.updateUserInterface();
          this.showToast(`👑 Bienvenido al Panel de Administrador, ${data.user.name}.`);
          this.openAdminModal();
          return;
        }
        // Si el backend rechazó, verificamos contra Firebase RTDB por si las credenciales ya se actualizaron en la nube
        const fbCheck = await verifyViaFirebase();
        if (fbCheck && fbCheck.ok) {
          if (fbCheck.mustChangePassword) {
            this.closeAuthModal();
            this.openChangePasswordModal(cleanEmail, password);
            return;
          }
          this.state.currentUser = fbCheck.user;
          this.closeAuthModal();
          this.updateUserInterface();
          this.showToast(`👑 Bienvenido al Panel de Administrador, ${fbCheck.user.name}.`);
          this.openAdminModal();
          return;
        }
        let errMsg = 'Credenciales de administrador incorrectas.';
        try { const errData = await res.json(); errMsg = errData.error || errMsg; } catch (_) {}
        if (fbCheck && fbCheck.denied) errMsg = 'Acceso denegado: este correo no tiene permisos de administrador en TCGBinder.';
        this.showToast(errMsg, 'error');
        return;
      }
    } catch (_) {}

    // Fallback directo a Firebase RTDB (funciona incluso sin backend o en modo file://)
    const fbCheck = await verifyViaFirebase();
    if (fbCheck && fbCheck.ok) {
      if (fbCheck.mustChangePassword) {
        this.closeAuthModal();
        this.openChangePasswordModal(cleanEmail, password);
        return;
      }
      this.state.currentUser = fbCheck.user;
      this.closeAuthModal();
      this.updateUserInterface();
      this.showToast(`👑 Bienvenido al Panel de Administrador, ${fbCheck.user.name}.`);
      this.openAdminModal();
      return;
    }
    if (fbCheck && fbCheck.denied) {
      this.showToast('Acceso denegado: este correo no tiene permisos de administrador en TCGBinder.', 'error');
    } else if (fbCheck && fbCheck.wrongPass) {
      this.showToast('Contraseña de administrador incorrecta.', 'error');
    } else {
      this.showToast('Error al conectar con el servidor de autenticación.', 'error');
    }
  },

  openChangePasswordModal(email, currentPass) {
    const modal = document.getElementById('changePasswordModal');
    const emailInput = document.getElementById('changePassEmail');
    const currentPassInput = document.getElementById('changePassCurrent');
    const errorBox = document.getElementById('changePassError');
    if (emailInput) emailInput.value = email || '';
    if (currentPassInput) currentPassInput.value = currentPass || 'tcgbinder01';
    if (errorBox) {
      errorBox.classList.add('hidden');
      errorBox.textContent = '';
    }
    if (modal) modal.classList.remove('hidden');
  },

  closeChangePasswordModal() {
    const modal = document.getElementById('changePasswordModal');
    if (modal) modal.classList.add('hidden');
  },

  async submitChangePassword(event) {
    event.preventDefault();
    const email = document.getElementById('changePassEmail')?.value.trim();
    const currentPassword = document.getElementById('changePassCurrent')?.value.trim();
    const newPassword = document.getElementById('changePassNew')?.value.trim();
    const confirmPassword = document.getElementById('changePassConfirm')?.value.trim();
    const errorBox = document.getElementById('changePassError');

    const showError = (msg) => {
      if (errorBox) {
        errorBox.textContent = msg;
        errorBox.classList.remove('hidden');
      } else {
        this.showToast(msg, 'error');
      }
    };

    if (!newPassword || newPassword.length < 6) {
      showError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (newPassword !== confirmPassword) {
      showError('Las contraseñas no coinciden. Por favor verifícalas.');
      return;
    }

    if (newPassword === 'tcgbinder01') {
      showError('Por seguridad, la nueva contraseña no puede ser la clave temporal por defecto.');
      return;
    }

    if (window.location.protocol === 'file:') {
      const adminName = (email || '').toLowerCase().includes('cesar') ? 'César Vallejo' : 'Francisco Cid';
      this.state.currentUser = { name: adminName, email, role: 'admin' };
      this.closeChangePasswordModal();
      this.updateUserInterface();
      this.showToast('¡Contraseña actualizada exitosamente! Bienvenido, ' + adminName + '.', 'success');
      this.openAdminModal();
      return;
    }

    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, currentPassword, newPassword })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        this.closeChangePasswordModal();
        this.state.currentUser = { ...data.user, role: 'admin' };
        this.updateUserInterface();
        this.showToast(`🔐 ¡Contraseña actualizada exitosamente! Bienvenido, ${data.user.name}.`, 'success');
        this.openAdminModal();
      } else {
        showError(data.error || 'No se pudo actualizar la contraseña.');
      }
    } catch (e) {
      showError('Error de red al actualizar la contraseña.');
    }
  },

  logout() {
    this.state.currentUser = null;
    this.clearUserSession();
    if (window.tcgAuth) {
      try { window.tcgAuth.signOut().catch(() => {}); } catch (_) {}
    }
    this.updateUserInterface();
    this.showToast('Sesión cerrada. Regresaste a modo Visitante / Guest.');
  },

  updateUserInterface() {
    if (this.state.currentUser && this.state.currentUser.email) {
      this.saveUserSession(this.state.currentUser);
    }
    if (!this._inSyncWon) {
      this._inSyncWon = true;
      try {
        this.listenUserNotifications();
        this.syncWonAuctionsToCart();
      } finally {
        this._inSyncWon = false;
      }
    }
    const modeText = document.getElementById('topBarModeText');
    const authSlot = document.getElementById('topBarAuthSlot');
    const adminNav = document.querySelectorAll('.admin-only');

    const isLocalFile = window.location.protocol === 'file:';

    // Elementos del checkout drawer
    const checkoutAuthBadge = document.getElementById('checkoutAuthStatusBadge');
    const checkoutLoginPrompt = document.getElementById('checkoutLoginPrompt');
    const custName = document.getElementById('custName');
    const custEmail = document.getElementById('custEmail');

    if (!this.state.currentUser) {
      // Modo Visitante / Guest
      if (modeText) {
        modeText.innerHTML = isLocalFile
          ? `🛍️ <strong>Visitante (Modo Archivo Local)</strong> • ⚠️ Para sincronizar pedidos en vivo abre <a href="http://localhost:3000" style="color:var(--cyan); text-decoration:underline; font-weight:700;">http://localhost:3000</a>`
          : `🛍️ <strong>Visitante (Cliente Guest)</strong> • Despacho desde Bodega Tuxtepec (C.P. 68314)`;
      }
      if (authSlot) {
        authSlot.innerHTML = `
          <button type="button" class="btn-top-auth" onclick="app.openAuthModal()">
            <span>👤 Iniciar Sesión (Cliente / Admin)</span>
          </button>
        `;
      }
      adminNav.forEach(el => el.classList.add('hidden'));

      // En el checkout, mostrar advertencia de login requerido
      if (checkoutAuthBadge) {
        checkoutAuthBadge.innerHTML = `<span class="badge-auth-guest">⚠️ Sin Iniciar Sesión</span>`;
      }
      if (checkoutLoginPrompt) checkoutLoginPrompt.classList.remove('hidden');

    } else if (this.state.currentUser.role === 'admin') {
      // Modo Administrador
      if (modeText) modeText.innerHTML = `👑 <strong>Administrador: ${this.state.currentUser.name}</strong> • Bodega Tuxtepec C.P. 68314`;
      if (authSlot) {
        authSlot.innerHTML = `
          <button type="button" class="btn-top-auth" style="border-color:var(--gold); color:var(--gold);" onclick="app.openAdminModal()">
            <span>⚙️ Panel Admin</span>
          </button>
          <button type="button" class="btn-top-auth" style="margin-left:6px; color:var(--rose);" onclick="app.logout()">
            <span>🚪 Salir</span>
          </button>
        `;
      }
      adminNav.forEach(el => el.classList.remove('hidden'));

      if (checkoutAuthBadge) {
        checkoutAuthBadge.innerHTML = `<span class="badge-auth-user">👑 Administrador</span>`;
      }
      if (checkoutLoginPrompt) checkoutLoginPrompt.classList.add('hidden');
      if (custName && !custName.value) custName.value = this.state.currentUser.name || '';
      if (custEmail && !custEmail.value) custEmail.value = this.state.currentUser.email || '';

    } else {
      // Modo Cliente Autenticado
      if (modeText) modeText.innerHTML = `👤 <strong>Hola, ${this.state.currentUser.name}</strong> • Cliente Verificado`;
      if (authSlot) {
        authSlot.innerHTML = `
          <span style="font-size:0.75rem; color:var(--cyan); margin-right:6px;">${this.state.currentUser.email}</span>
          <button type="button" class="btn-top-auth" style="color:var(--rose);" onclick="app.logout()">
            <span>🚪 Salir</span>
          </button>
        `;
      }
      adminNav.forEach(el => el.classList.add('hidden'));

      if (checkoutAuthBadge) {
        checkoutAuthBadge.innerHTML = `<span class="badge-auth-user">✅ Sesión Iniciada</span>`;
      }
      if (checkoutLoginPrompt) checkoutLoginPrompt.classList.add('hidden');
      if (custName && !custName.value) custName.value = this.state.currentUser.name || '';
      if (custEmail && !custEmail.value) custEmail.value = this.state.currentUser.email || '';
    }
  },

  // --- Panel de Administrador ---
  openAdminModal(subtab = 'auctions') {
    const modal = document.getElementById('adminModal');
    if (modal) modal.classList.remove('hidden');
    this.switchAdminSubtab(subtab);
  },

  closeAdminModal() {
    const modal = document.getElementById('adminModal');
    if (modal) modal.classList.add('hidden');
  },

  switchAdminSubtab(subtab) {
    const tabs = ['auctions', 'bank', 'telegram', 'orders', 'spei'];
    tabs.forEach(t => {
      const btn = document.getElementById(`btnAdminTab${t.charAt(0).toUpperCase() + t.slice(1)}`);
      const pane = document.getElementById(`paneAdmin${t.charAt(0).toUpperCase() + t.slice(1)}`);
      if (btn) btn.classList.toggle('active', t === subtab);
      if (pane) pane.classList.toggle('hidden', t !== subtab);
    });

    if (subtab === 'bank') this.loadAdminBankInfo();
    if (subtab === 'telegram') this.loadAdminTelegramConfig();
    if (subtab === 'orders') this.loadAdminOrders();
  },

  async loadAdminTelegramConfig() {
    const tokenInput = document.getElementById('tgBotToken');
    const chatInput = document.getElementById('tgChatId');
    try {
      let tg = null;
      if (window.location.protocol !== 'file:') {
        const res = await fetch('/api/telegram/config');
        if (res.ok) {
          const data = await res.json();
          tg = data.telegram || null;
        }
      }
      if (!tg) {
        const fbRes = await fetch('https://tcgbinderdb-default-rtdb.firebaseio.com/config/settings/telegram.json');
        if (fbRes.ok) tg = await fbRes.json();
      }
      if (tg) {
        if (tokenInput && tg.botToken) tokenInput.value = tg.botToken;
        if (chatInput && tg.chatId) chatInput.value = tg.chatId;
      }
    } catch (e) {
      console.warn('Error al cargar config Telegram desde Firebase:', e);
    }
  },

  async loadAdminBankInfo() {
    try {
      const res = await fetch('/api/admin/bank-info');
      const data = await res.json();
      if (res.ok && data.bankInfo) {
        const b = data.bankInfo;
        const bName = document.getElementById('adminBankName');
        const bBen = document.getElementById('adminBankBeneficiary');
        const bClabe = document.getElementById('adminBankClabe');
        const bCard = document.getElementById('adminBankCard');
        const bHook = document.getElementById('adminGoogleSheetWebhook');
        if (bName) bName.value = b.bank || '';
        if (bBen) bBen.value = b.beneficiary || '';
        if (bClabe) bClabe.value = b.clabe || '';
        if (bCard) bCard.value = b.debitCard || '';
        if (bHook) bHook.value = data.googleSheetWebhookUrl || '';
      }
    } catch (e) {
      console.warn('Error al cargar datos bancarios admin:', e);
    }
  },

  async saveAdminBankInfo() {
    const bank = document.getElementById('adminBankName')?.value.trim();
    const beneficiary = document.getElementById('adminBankBeneficiary')?.value.trim();
    const clabe = document.getElementById('adminBankClabe')?.value.trim();
    const debitCard = document.getElementById('adminBankCard')?.value.trim() || '';
    const googleSheetWebhookUrl = document.getElementById('adminGoogleSheetWebhook')?.value.trim() || '';

    if (!bank || !beneficiary || !clabe) {
      this.showToast('Por favor completa Banco, Beneficiario y CLABE', 'error');
      return;
    }

    if (clabe.length !== 18 || !/^\d{18}$/.test(clabe)) {
      this.showToast('La CLABE debe tener exactamente 18 dígitos numéricos', 'error');
      return;
    }

    const saveBtn = document.getElementById('btnSaveBankInfo');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Guardando...';
    }

    try {
      const res = await fetch('/api/admin/bank-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank, beneficiary, clabe, debitCard, googleSheetWebhookUrl })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        this.showToast('🎉 ¡Datos e integraciones actualizados correctamente!', 'success');
        if (this.state.store && this.state.store.bankInfo) {
          this.state.store.bankInfo = data.bankInfo;
        }
      } else {
        this.showToast(data.error || 'Error al guardar datos bancarios', 'error');
      }
    } catch (e) {
      this.showToast('Error de conexión con el servidor', 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Guardar Datos Bancarios e Integraciones';
      }
    }
  },

  async syncGoogleSheetFromAdmin() {
    const btn = document.getElementById('btnAdminTabSync');
    const originalText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Descargando...';
    }
    this.showToast('Descargando y sincronizando con Google Sheets...', 'info');

    try {
      const res = await fetch('/api/admin/sync-sheet', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        this.showToast(`🎉 ¡Sincronizado con Google Sheets! ${data.inStockCount} cartas en existencia en bodega.`, 'success');
        await this.loadCatalog();
      } else {
        this.showToast(data.error || 'Error al sincronizar con Google Sheets', 'error');
      }
    } catch (e) {
      this.showToast('Error de conexión con el servidor', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = originalText;
      }
    }
  },

  populateAdminCardSelect() {
    const sel = document.getElementById('aucSelectCard');
    if (!sel) return;

    const available = this.state.cards.filter(c => c.stock > 0 && !c.inAuction);
    sel.innerHTML = available.map(c => `
      <option value="${c.id}">
        ${c.name} (${c.code}) - ${c.finish} • ${c.domain} • Stock: ${c.stock} • Ref: $${c.priceMXN} MXN
      </option>
    `).join('');
  },

  async submitCreateAuction(event) {
    event.preventDefault();
    const cardId = document.getElementById('aucSelectCard')?.value;
    const startingBid = document.getElementById('aucStartBid')?.value;
    const minIncrement = document.getElementById('aucMinInc')?.value;
    const durationHours = document.getElementById('aucDurationHours')?.value;

    if (window.location.protocol === 'file:') {
      const card = this.state.cards.find(c => c.id === cardId);
      if (card) {
        card.stock -= 1;
        card.inAuction = true;
        const newAuc = {
          id: `auc-${Date.now()}`,
          cardId: card.id,
          cardName: card.name,
          code: card.code,
          tcg: card.tcg,
          rarity: card.rarity,
          finish: card.finish,
          domain: card.domain,
          condition: card.condition,
          imageUrl: card.imageUrl,
          startingBid: parseFloat(startingBid) || 50,
          currentBid: parseFloat(startingBid) || 50,
          minIncrement: parseFloat(minIncrement) || 10,
          bidCount: 0,
          status: 'active',
          endTime: new Date(Date.now() + (parseInt(durationHours, 10) || 24) * 3600 * 1000).toISOString(),
          highestBidder: 'Nadie aún',
          history: []
        };
        this.state.auctions.unshift(newAuc);
        this.applyFilters();
        this.renderAuctions();
        this.populateAdminCardSelect();
        this.showToast(`Carta "${card.name}" sacada del inventario y colocada en subasta exitosamente.`);
        this.switchView('auctions');
        this.closeAdminModal();
      }
      return;
    }

    try {
      const res = await fetch('/api/auctions/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId, startingBid, minIncrement, durationHours })
      });
      const data = await res.json();
      if (res.ok) {
        this.showToast(data.message || 'Subasta creada con éxito.');
        await this.loadCatalog();
        this.switchView('auctions');
        this.closeAdminModal();
      } else {
        this.showToast(data.error || 'No se pudo crear la subasta.', 'error');
      }
    } catch (e) {
      this.showToast('Error de conexión al crear la subasta.', 'error');
    }
  },

  async submitTelegramConfig(event) {
    event.preventDefault();
    const botToken = document.getElementById('tgBotToken')?.value.trim();
    const chatId = document.getElementById('tgChatId')?.value.trim();

    if (window.location.protocol === 'file:') {
      this.showToast('Configuración guardada en memoria local. Abre http://localhost:3000 para guardarla en el servidor.', 'info');
      return;
    }

    try {
      const res = await fetch('/api/telegram/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ botToken, chatId })
      });
      const data = await res.json();
      if (res.ok) {
        this.showToast('Configuración del Bot de Telegram guardada.');
      }
    } catch (e) {
      this.showToast('Error al guardar configuración.', 'error');
    }
  },

  async testTelegramBot() {
    const resultBox = document.getElementById('tgTestResult');
    if (resultBox) {
      resultBox.classList.remove('hidden');
      resultBox.textContent = 'Enviando alerta de prueba a Telegram...';
    }

    if (window.location.protocol === 'file:') {
      if (resultBox) {
        resultBox.innerHTML = `⚠️ <strong>Estás en Modo Archivo Local (file:///).</strong><br/>Para que el Bot de Telegram despache alertas en vivo a tu grupo, abre en tu navegador: <a href="http://localhost:3000" target="_blank" style="color:var(--cyan); text-decoration:underline;">http://localhost:3000</a>`;
      }
      return;
    }

    try {
      const res = await fetch('/api/telegram/test', { method: 'POST' });
      const data = await res.json();
      if (resultBox) {
        resultBox.textContent = JSON.stringify(data, null, 2);
      }
      if (data.success) {
        this.showToast('¡Mensaje de prueba enviado al grupo de Telegram!');
      } else {
        this.showToast('El bot registró el mensaje (revisa si el Token o Chat ID están activos)', 'info');
      }
    } catch (e) {
      if (resultBox) resultBox.textContent = 'Error al enviar prueba: ' + e.message;
    }
  },

  async loadAdminOrders() {
    const list = document.getElementById('adminOrdersList');
    if (!list) return;

    if (window.location.protocol === 'file:') {
      list.innerHTML = `<p style="color:var(--text-secondary); text-align:center;">
        Estás en modo local (file:///). Abre <a href="http://localhost:3000" style="color:var(--cyan);">http://localhost:3000</a> para ver los pedidos guardados en el servidor.
      </p>`;
      return;
    }

    try {
      const res = await fetch('/api/admin/orders');
      const data = await res.json();

      if (!data.orders || data.orders.length === 0) {
        list.innerHTML = '<p style="color:var(--text-secondary); text-align:center;">No hay pedidos registrados aún.</p>';
        return;
      }

      list.innerHTML = data.orders.map(o => `
        <div style="background:var(--bg-input); border:1px solid var(--border-subtle); border-radius:8px; padding:0.85rem; margin-bottom:0.75rem; font-size:0.82rem;">
          <div style="display:flex; justify-content:space-between; margin-bottom:0.35rem;">
            <strong style="color:var(--cyan); font-family:var(--font-mono);">#${o.folio}</strong>
            <span style="color:var(--text-muted);">${new Date(o.createdAt).toLocaleString('es-MX')}</span>
          </div>
          <div>👤 <strong>${o.customerName}</strong> (${o.customerPhone})</div>
          <div>📦 ${o.deliveryMethod === 'pickup' ? '🏬 Entrega en Tienda' : `🚚 Envío ${o.carrier} (C.P. ${o.destinationCP})`}</div>
          <div>💰 <strong>Total:</strong> $${o.total.toFixed(2)} MXN (${o.speiTracking ? `SPEI: ${o.speiTracking}` : 'Efectivo en tienda'})</div>
        </div>
      `).join('');
    } catch (e) {
      list.innerHTML = '<p style="color:var(--rose);">Error al cargar pedidos.</p>';
    }
  },

  async verifyAdminSPEI() {
    const code = document.getElementById('adminSpeiCode')?.value.trim();
    const resultBox = document.getElementById('adminSpeiResult');
    if (!resultBox) return;

    resultBox.classList.remove('hidden');
    resultBox.textContent = 'Consultando sistema Banxico CEP...';

    if (window.location.protocol === 'file:') {
      const isMockValid = (code || '').length >= 10 && !(code || '').toLowerCase().includes('fail');
      resultBox.textContent = JSON.stringify({
        verified: isMockValid,
        trackingCode: code || 'NO_PROPORCIONADO',
        estadoBanxico: isMockValid ? 'LIQUIDADA' : 'NO_LOCALIZADA_O_CANCELADA',
        bancoReceptor: 'BBVA México (012)',
        cuentaBeneficiaria: '012180001234567890',
        enlaceOficialCEP: `https://cep.banxico.org.mx/consultaCEP.do?clave=${encodeURIComponent(code || '')}`
      }, null, 2);
      return;
    }

    try {
      const res = await fetch('/api/spei/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackingCode: code })
      });
      const data = await res.json();
      resultBox.textContent = JSON.stringify(data, null, 2);
    } catch (e) {
      resultBox.textContent = 'Error al consultar CEP: ' + e.message;
    }
  },

  // --- Toast Notification ---
  showToast(msg, type = 'success') {
    const t = document.getElementById('toastMessage');
    if (!t) return;
    t.textContent = msg;
    t.style.borderColor = type === 'error' ? 'var(--rose)' : (type === 'info' ? 'var(--gold)' : 'var(--cyan)');
    t.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      t.classList.add('hidden');
    }, 3500);
  },

  // ========================================================
  // BANNER ROTATIVO: TOP 5 CARTAS MÁS VALIOSAS EN EXISTENCIA (SEPARADO POR TCG)
  // ========================================================
  initSpotlightBanner() {
    // 1. Filtrar cartas del TCG seleccionado actualmente (priorizar cartas con stock, si no hay, mostrar joyas del catálogo)
    let candidateCards = (this.state.cards || []).filter(c => this.isCardInActiveTcg(c) && (c.stock || 0) > 0 && !c.inAuction);
    if (candidateCards.length === 0) {
      candidateCards = (this.state.cards || []).filter(c => this.isCardInActiveTcg(c) && !c.inAuction);
    }
    // Ordenar de mayor a menor precio en MXN (desempate por stock)
    candidateCards.sort((a, b) => (Number(b.priceMXN || 0) - Number(a.priceMXN || 0)) || ((b.stock || 0) - (a.stock || 0)));

    this.state.spotlightTopCards = candidateCards.slice(0, 5);
    this.state.spotlightIndex = 0;
    this.state.spotlightProgressPct = 0;

    const bannerSection = document.getElementById('spotlightBannerSection');
    const titleEl = bannerSection?.querySelector('.spotlight-kicker, .spotlight-badge, h2, .spotlight-title');
    if (titleEl && titleEl.textContent) {
      const tcgLabel = (this.state.selectedTCG === 'heroes') ? 'Choque de Héroes' : 'Riftbound TCG';
      if (!titleEl.dataset.baseText) titleEl.dataset.baseText = titleEl.textContent.trim();
      titleEl.textContent = `💎 Joyas Destacadas — ${tcgLabel}`;
    }

    if (!this.state.spotlightTopCards || this.state.spotlightTopCards.length === 0) {
      if (bannerSection) bannerSection.style.display = 'none';
      if (this.state.spotlightTimer) clearInterval(this.state.spotlightTimer);
      return;
    }
    if (bannerSection) bannerSection.style.display = 'block';

    this.renderSpotlightDots();
    this.renderSpotlight();
    this.startSpotlightTimer();
  },

  renderSpotlightDots() {
    const dotsWrap = document.getElementById('spotlightDots');
    if (!dotsWrap) return;
    dotsWrap.innerHTML = this.state.spotlightTopCards.map((_, i) => `
      <div class="spotlight-dot ${i === this.state.spotlightIndex ? 'active' : ''}" 
           onclick="app.goToSpotlight(${i})" 
           title="Joya #${i + 1}"></div>
    `).join('');
  },

  renderSpotlight() {
    const body = document.getElementById('spotlightBody');
    if (!body || !this.state.spotlightTopCards.length) return;

    const card = this.state.spotlightTopCards[this.state.spotlightIndex];
    if (!card) return;

    const priceMXN = Math.max(5.00, Number(card.priceMXN || 0));
    const cardImgUrl = this.resolveCardImageUrl(card);
    const domainClass = `domain-${(card.domain || 'neutral').toLowerCase()}`;
    const isFoil = (card.finish || '').toLowerCase().includes('foil');
    const rank = this.state.spotlightIndex + 1;

    body.innerHTML = `
      <div class="spotlight-art-card" onclick="app.openCardModal('${card.id}')" title="Haz clic para ver la carta en grande y leer sus textos">
        ${cardImgUrl ? `<img src="${cardImgUrl}" class="spotlight-art-img" alt="${card.name}" onerror="this.src='https://product-images.tcgplayer.com/fit-in/437x437/722921.jpg'" />` : ''}
        <div class="spotlight-rank-badge">🏆 Joya #${rank} en Bodega</div>
        ${isFoil ? '<div class="holo-sheen"></div>' : ''}
        <div class="spotlight-zoom-hover">🔍 Clic para ver en grande</div>
      </div>

      <div class="spotlight-info-col">
        <div class="spotlight-tags-row">
          <span class="badge-domain ${domainClass}">${card.domain || 'Neutral'}</span>
          <span class="badge-rarity">${card.rarity || 'Rare'} • ${card.cardType || 'Unit'}</span>
          <span class="pill-finish">${card.finish || 'Normal'} (${card.condition || 'NM'})</span>
          <span class="pill-mono">${card.code}</span>
        </div>

        <h2 class="spotlight-card-name" onclick="app.openCardModal('${card.id}')" style="cursor:pointer;" title="Clic para ampliar">${card.name}</h2>

        <div class="spotlight-meta-line">
          <span><strong>Set:</strong> ${card.expansion || card.set}</span>
          <span><strong>Juego:</strong> ${card.tcg || 'Riftbound'} TCG</span>
        </div>

        <div class="spotlight-stock-line">
          📦 ${card.stock} piezas disponibles para despacho inmediato desde bodega Tuxtepec (C.P. 68314)
        </div>

        <div class="spotlight-price-row">
          <div class="spotlight-price">$${priceMXN.toFixed(2)} <small>MXN</small></div>
        </div>

        <div class="spotlight-actions-row">
          <button type="button" class="btn-spotlight-zoom" onclick="app.openCardModal('${card.id}')">
            🔍 Ver Carta en Grande (Zoom)
          </button>
          <button type="button" class="btn-spotlight-add" onclick="app.addToCart('${card.id}')">
            🛒 + Agregar al Binder
          </button>
        </div>
      </div>
    `;

    document.querySelectorAll('#spotlightDots .spotlight-dot').forEach((d, i) => {
      d.classList.toggle('active', i === this.state.spotlightIndex);
    });
  },

  startSpotlightTimer() {
    if (this.state.spotlightProgressTimer) clearInterval(this.state.spotlightProgressTimer);
    this.state.spotlightProgressPct = 0;

    // Actualizar cada 100ms: 100 pasos * 100ms = 10,000ms = 10 segundos
    this.state.spotlightProgressTimer = setInterval(() => {
      if (this.state.spotlightPaused) return;

      this.state.spotlightProgressPct += 1;
      const bar = document.getElementById('spotlightProgressBar');
      if (bar) bar.style.width = `${this.state.spotlightProgressPct}%`;

      if (this.state.spotlightProgressPct >= 100) {
        this.nextSpotlight();
      }
    }, 100);
  },

  nextSpotlight() {
    if (!this.state.spotlightTopCards.length) return;
    this.state.spotlightIndex = (this.state.spotlightIndex + 1) % this.state.spotlightTopCards.length;
    this.state.spotlightProgressPct = 0;
    const bar = document.getElementById('spotlightProgressBar');
    if (bar) bar.style.width = '0%';
    this.renderSpotlight();
  },

  prevSpotlight() {
    if (!this.state.spotlightTopCards.length) return;
    this.state.spotlightIndex = (this.state.spotlightIndex - 1 + this.state.spotlightTopCards.length) % this.state.spotlightTopCards.length;
    this.state.spotlightProgressPct = 0;
    const bar = document.getElementById('spotlightProgressBar');
    if (bar) bar.style.width = '0%';
    this.renderSpotlight();
  },

  goToSpotlight(idx) {
    if (idx < 0 || idx >= this.state.spotlightTopCards.length) return;
    this.state.spotlightIndex = idx;
    this.state.spotlightProgressPct = 0;
    const bar = document.getElementById('spotlightProgressBar');
    if (bar) bar.style.width = '0%';
    this.renderSpotlight();
  },

  pauseSpotlight() {
    this.state.spotlightPaused = true;
  },

  resumeSpotlight() {
    this.state.spotlightPaused = false;
  },

  // ========================================================
  // MODAL DE ZOOM / ALTA RESOLUCIÓN PARA LEER TEXTO
  // ========================================================
  openCardModal(cardId) {
    const card = this.state.cards.find(c => c.id === cardId);
    if (!card) return;

    this.state.selectedZoomCard = card;
    const priceMXN = Math.max(5.00, Number(card.priceMXN || 0));
    const cardImgUrl = this.resolveCardImageUrl(card);
    const domainClass = `domain-${(card.domain || 'neutral').toLowerCase()}`;
    const isFoil = (card.finish || '').toLowerCase().includes('foil');

    const modal = document.getElementById('cardZoomModal');
    const imgElem = document.getElementById('zoomCardImage');
    const foilElem = document.getElementById('zoomCardFoil');
    const nameElem = document.getElementById('zoomCardName');
    const codeElem = document.getElementById('zoomCardCode');
    const domainElem = document.getElementById('zoomCardDomain');
    const rarityElem = document.getElementById('zoomCardRarity');
    const finishElem = document.getElementById('zoomCardFinish');
    const tcgElem = document.getElementById('zoomCardTCG');
    const expElem = document.getElementById('zoomCardExpansion');
    const colorElem = document.getElementById('zoomCardColor');
    const condElem = document.getElementById('zoomCardCondition');
    const stockElem = document.getElementById('zoomCardStock');
    const priceElem = document.getElementById('zoomCardPrice');
    const qtyInput = document.getElementById('zoomCardQty');

    if (imgElem) {
      imgElem.src = cardImgUrl || '';
      imgElem.alt = card.name;
    }
    if (foilElem) foilElem.classList.toggle('hidden', !isFoil);
    if (nameElem) nameElem.textContent = card.name;
    if (codeElem) codeElem.textContent = `${card.code} • ${card.expansion || card.set}`;
    const variantElem = document.getElementById('zoomCardVariant');
    if (variantElem) {
      if (card.variant) {
        variantElem.textContent = `🎨 ${card.variant}`;
        variantElem.classList.remove('hidden');
      } else {
        variantElem.classList.add('hidden');
      }
    }
    if (domainElem) {
      domainElem.textContent = card.domain || 'Neutral';
      domainElem.className = `badge-domain ${domainClass}`;
    }
    if (rarityElem) rarityElem.textContent = `${card.rarity || 'Common'} • ${card.cardType || 'Unit'}`;
    if (finishElem) finishElem.textContent = card.finish || 'Normal';
    if (tcgElem) tcgElem.textContent = card.tcg || 'Riftbound TCG';
    if (expElem) expElem.textContent = `${card.expansion || card.set} (${card.set})`;
    if (colorElem) colorElem.textContent = `${card.domain || 'Neutral'}`;
    if (condElem) condElem.textContent = card.condition || 'Near Mint (NM)';
    if (stockElem) {
      if ((card.stock || 0) > 0) {
        stockElem.innerHTML = `<span class="text-emerald">📦 ${card.stock} piezas disponibles en bodega Tuxtepec</span>`;
      } else {
        stockElem.innerHTML = `<span style="color:#f59e0b;">⏳ Agotado en bodega • Disponible bajo encargo</span>`;
      }
    }
    const btnZoomAdd = document.getElementById('btnZoomAddToCart');
    if (btnZoomAdd) {
      if ((card.stock || 0) > 0) {
        btnZoomAdd.innerHTML = '🛒 Agregar al Binder';
        btnZoomAdd.style.background = 'linear-gradient(135deg, var(--cyan), #0284c7)';
        btnZoomAdd.onclick = () => this.addZoomCardToCart();
      } else {
        btnZoomAdd.innerHTML = '📲 Consultar / Pedir por WhatsApp';
        btnZoomAdd.style.background = 'linear-gradient(135deg, #25d366, #128c7e)';
        btnZoomAdd.onclick = () => this.askCardOrder(card.name, card.code);
      }
    }
    if (priceElem) priceElem.innerHTML = `$${priceMXN.toFixed(2)} <small>MXN</small>`;
    if (qtyInput) {
      qtyInput.value = 1;
      qtyInput.max = Math.max(1, card.stock || 1);
    }

    if (modal) modal.classList.remove('hidden');
  },

  closeCardModal() {
    const modal = document.getElementById('cardZoomModal');
    if (modal) modal.classList.add('hidden');
    this.state.selectedZoomCard = null;
  },

  stepZoomQty(delta) {
    const qtyInput = document.getElementById('zoomCardQty');
    if (!qtyInput || !this.state.selectedZoomCard) return;
    const current = parseInt(qtyInput.value, 10) || 1;
    const maxStock = Math.max(1, this.state.selectedZoomCard.stock || 1);
    const nextVal = Math.min(maxStock, Math.max(1, current + delta));
    qtyInput.value = nextVal;
  },

  addZoomCardToCart() {
    if (!this.state.selectedZoomCard) return;
    const qtyInput = document.getElementById('zoomCardQty');
    const qty = parseInt(qtyInput ? qtyInput.value : '1', 10) || 1;
    this.addToCart(this.state.selectedZoomCard.id, qty);
    this.closeCardModal();
  },

  // ========================================================
  // COTIZADOR DE BARAJA (RIFT ATLAS / EXPORT DECK)
  // ========================================================
  openDeckQuoterModal() {
    const modal = document.getElementById('deckQuoterModal');
    if (modal) modal.classList.remove('hidden');
    const input = document.getElementById('decklistInput');
    if (input) input.focus();
  },

  closeDeckQuoterModal() {
    const modal = document.getElementById('deckQuoterModal');
    if (modal) modal.classList.add('hidden');
  },

  clearDeckInput() {
    const input = document.getElementById('decklistInput');
    if (input) input.value = '';
    const results = document.getElementById('deckResultsContainer');
    if (results) results.classList.add('hidden');
    this.state.quotedDeckItems = [];
  },

  pasteDeckExample() {
    const sample = `Legend:
1 Azir, Emperor of the Sands

Champion:
1 Azir, Sovereign

MainDeck:
3 B.F. Sword
2 Back Off
3 Brutalizer
3 Deathgrip
3 Defy
3 Discipline
3 Doran's Shield
3 En Garde
3 Eye of the Herald
3 Guards!
3 Hidden Blade
1 Scuttle Crab
3 Soul Sword
1 Unsung Hero
2 Vi, Peacekeeper

Battlefields:
1 Hall of Legends
1 Seat of Power
1 Trifarian War Camp

Runes:
7 Calm Rune
5 Order Rune

Sideboard:
1 Ashe, Focused
2 Charm
1 Disarming Rake
2 Salvage
1 Unsung Hero
1 Vi, Peacekeeper`;

    const input = document.getElementById('decklistInput');
    if (input) {
      input.value = sample;
      this.showToast('📋 Baraja de ejemplo de Rift Atlas cargada.', 'info');
    }
  },

  normalizeCardName(s) {
    return (s || '')
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]/g, "");
  },

  findBestCardMatch(queryName) {
    const normQ = this.normalizeCardName(queryName);
    if (!normQ) return null;

    // 1. Coincidencia exacta normalizada
    const exactMatches = this.state.cards.filter(c => this.normalizeCardName(c.name) === normQ);
    if (exactMatches.length > 0) {
      exactMatches.sort((a, b) => {
        const stockA = (a.stock || 0) > 0 ? 1 : 0;
        const stockB = (b.stock || 0) > 0 ? 1 : 0;
        if (stockA !== stockB) return stockB - stockA; // En stock primero
        return (Number(a.priceMXN) || 0) - (Number(b.priceMXN) || 0); // Menor precio primero
      });
      return { card: exactMatches[0], score: 1.0, isExact: true };
    }

    // 2. Coincidencia por tokens / palabras
    const qWords = (queryName.toLowerCase().match(/[a-z0-9]+/g) || []);
    if (qWords.length === 0) return null;
    const qWordSet = new Set(qWords);

    let bestCard = null;
    let bestScore = 0;

    for (const c of this.state.cards) {
      const cNorm = this.normalizeCardName(c.name);
      const cWords = (c.name.toLowerCase().match(/[a-z0-9]+/g) || []);
      if (cWords.length === 0) continue;

      const cWordSet = new Set(cWords);
      let inter = 0;
      for (const w of qWords) {
        if (cWordSet.has(w)) inter++;
      }
      const union = new Set([...qWords, ...cWords]).size;
      let score = inter / union;

      if (cNorm.startsWith(normQ) || normQ.startsWith(cNorm)) {
        score += 0.35;
      } else if (cNorm.includes(normQ) || normQ.includes(cNorm)) {
        score += 0.25;
      }

      if ((c.stock || 0) > 0) score += 0.05;

      if (score > bestScore) {
        bestScore = score;
        bestCard = c;
      }
    }

    if (bestScore >= 0.45 && bestCard) {
      return { card: bestCard, score: bestScore, isExact: false };
    }

    return null;
  },

  processDeckQuotation() {
    const rawText = (document.getElementById('decklistInput')?.value || '').trim();
    if (!rawText) {
      this.showToast('Por favor pega la lista de cartas de tu baraja.', 'error');
      return;
    }

    const lines = rawText.split('\n');
    let currentSection = 'General';
    const parsedRows = [];

    for (let line of lines) {
      line = line.trim();
      if (!line) continue;

      if (line.endsWith(':')) {
        currentSection = line.slice(0, -1).trim();
        continue;
      }

      const match = line.match(/^(\d+)\s+(.+)$/);
      let qty = 1;
      let cardName = line;

      if (match) {
        qty = parseInt(match[1], 10) || 1;
        cardName = match[2].trim();
      }

      const matchResult = this.findBestCardMatch(cardName);
      const card = matchResult ? matchResult.card : null;
      const stock = card ? (card.stock || 0) : 0;
      const isInStock = stock > 0;
      const unitPrice = card ? Math.max(5.00, Number(card.priceMXN || 0)) : 0;
      // Regla: al final solo contabilizar para el ticket las cartas con existencias
      const countForTicket = isInStock ? Math.min(qty, stock) : 0;
      const subtotal = countForTicket * unitPrice;

      // Buscar si existen versiones alternas o foil en existencia de la misma carta
      const alternatives = this.state.cards.filter(c => {
        if (!c || c.id === (card?.id)) return false;
        if ((parseInt(c.stock, 10) || 0) <= 0) return false;
        return this.normalizeCardName(c.name) === this.normalizeCardName(cardName);
      }).map(alt => ({
        id: alt.id,
        name: alt.name,
        code: alt.code,
        expansion: alt.expansion || alt.set,
        finish: alt.finish || 'Normal',
        variant: alt.variant || '',
        priceMXN: Math.max(5.00, Number(alt.priceMXN || 0)),
        stock: alt.stock || 0,
        card: alt
      }));

      parsedRows.push({
        section: currentSection,
        requestedQty: qty,
        inputName: cardName,
        card: card,
        matchedName: card ? card.name : cardName,
        matchedCode: card ? card.code : 'N/A',
        finish: card ? card.finish : 'Normal',
        stock: stock,
        isInStock: isInStock,
        unitPrice: unitPrice,
        countForTicket: countForTicket,
        subtotal: subtotal,
        alternatives: alternatives
      });
    }

    if (parsedRows.length === 0) {
      this.showToast('No se detectaron cartas válidas en el texto proporcionado.', 'error');
      return;
    }

    this.state.quotedDeckItems = parsedRows;
    this.renderDeckQuoteResults();

    // Guardar cotización en el historial de Mi Cuenta con sus faltantes exactos (totales y parciales)
    const missingItems = parsedRows
      .map(r => ({
        requestedQty: Math.max(0, r.requestedQty - (r.isInStock ? r.countForTicket : 0)),
        matchedName: r.matchedName,
        section: r.section
      }))
      .filter(m => m.requestedQty > 0);

    const quoteSummary = {
      id: `quote-${Date.now()}`,
      timestamp: new Date().toISOString(),
      name: parsedRows.find(r => r.section === 'Legend' || r.section === 'Champion')?.matchedName || 'Baraja Rift Atlas',
      totalCards: parsedRows.reduce((sum, r) => sum + r.requestedQty, 0),
      inStockCount: parsedRows.filter(r => r.isInStock).reduce((s, r) => s + r.countForTicket, 0),
      outStockCount: missingItems.reduce((s, m) => s + m.requestedQty, 0),
      totalTicket: parsedRows.filter(r => r.isInStock).reduce((s, r) => s + r.subtotal, 0),
      missingItems: missingItems
    };
    this.state.myQuotes.unshift(quoteSummary);
    if (this.state.myQuotes.length > 20) this.state.myQuotes.pop();
    localStorage.setItem('tcgbinder_my_quotes', JSON.stringify(this.state.myQuotes));

    const container = document.getElementById('deckResultsContainer');
    if (container) {
      container.classList.remove('hidden');
      container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  },

  renderDeckQuoteResults() {
    const parsedRows = this.state.quotedDeckItems || [];
    let totalTicket = 0;
    let totalInStockCount = 0;
    let totalOutStockCount = 0;

    for (const row of parsedRows) {
      if (row.isInStock) {
        totalInStockCount += row.countForTicket;
        totalTicket += row.subtotal;
      } else {
        totalOutStockCount += row.requestedQty;
      }
    }

    // Actualizar KPIs
    const kpiIn = document.getElementById('kpiInStockCards');
    const kpiOut = document.getElementById('kpiOutStockCards');
    const kpiTotal = document.getElementById('kpiTicketTotal');
    const addCount = document.getElementById('deckAddCartCount');

    if (kpiIn) kpiIn.textContent = `${totalInStockCount} copias`;
    if (kpiOut) kpiOut.textContent = `${totalOutStockCount} copias`;
    if (kpiTotal) kpiTotal.textContent = `$${totalTicket.toFixed(2)} MXN`;
    if (addCount) addCount.textContent = totalInStockCount;

    // Renderizar Filas de la Tabla
    const tbody = document.getElementById('deckQuoteTbody');
    if (tbody) {
      tbody.innerHTML = parsedRows.map((r, idx) => {
        const thumbUrl = r.card ? this.resolveCardImageUrl(r.card) : '';
        const fallbackGradient = r.card ? this.getCardGradient(r.card.domain, r.card.rarity) : 'linear-gradient(135deg, #334155, #0f172a)';

        const statusClass = r.isInStock ? 'deck-text-green' : 'deck-text-red';
        const statusBadge = r.isInStock
          ? `<span class="deck-badge-green">✅ En Existencia (${r.stock} disp.)</span>`
          : `<span class="deck-badge-orange" style="background:rgba(245,158,11,0.15); color:var(--gold); border:1px solid rgba(245,158,11,0.35); border-radius:999px; padding:2px 8px; font-size:0.75rem; font-weight:600;">⏳ Recibimos Sobre Pedido</span>`;

        const priceText = r.card
          ? `$${r.unitPrice.toFixed(2)} MXN`
          : '<span style="color:var(--text-muted);">Sin precio</span>';

        const subtotalHtml = r.isInStock
          ? `<strong class="deck-subtotal-green">$${r.subtotal.toFixed(2)} MXN</strong>`
          : `<span class="deck-subtotal-orange" style="color:var(--gold); font-size:0.78rem;">📲 Sobre Pedido</span>`;

        const altSectionHtml = (r.alternatives && r.alternatives.length > 0) ? `
          <div class="deck-alt-options" style="margin-top:6px; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.3); border-radius:6px; padding:4px 8px;">
            <span style="color:var(--cyan); font-size:0.73rem; font-weight:700;">✨ Versiones en existencia para elegir:</span>
            <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
              ${r.alternatives.map(alt => `
                <button type="button" class="btn-swap-alt" onclick="app.swapQuotedCard(${idx}, '${alt.id}')" style="background:#0f172a; border:1px solid rgba(56,189,248,0.4); color:#38bdf8; border-radius:4px; padding:2px 7px; font-size:0.72rem; cursor:pointer; font-weight:600; display:inline-flex; align-items:center; gap:4px;" title="Seleccionar versión ${alt.finish} ${alt.variant}">
                  <span>🔄 ${alt.finish}${alt.variant ? ` (${alt.variant})` : ''} • $${alt.priceMXN.toFixed(2)} (${alt.stock} disp.)</span>
                </button>
              `).join('')}
            </div>
          </div>
        ` : '';

        return `
          <tr class="${r.isInStock ? 'row-in-stock' : 'row-out-stock'}">
            <td style="text-align:center;">
              <div class="deck-table-thumb" style="background:${fallbackGradient};">
                ${thumbUrl ? `<img src="${thumbUrl}" alt="${r.matchedName}" loading="lazy" onerror="this.style.display='none'" />` : '<span style="font-size:0.75rem;">🃏</span>'}
              </div>
            </td>
            <td>
              <div class="deck-card-name-col">
                <span class="deck-card-main-name ${statusClass}">${r.matchedName}</span>
                ${r.card ? `<span class="deck-card-code-sub">${r.card.code} • ${r.card.expansion || r.card.set} • ${r.finish}${r.card.variant ? ` (${r.card.variant})` : ''}</span>` : `<span class="deck-card-code-sub text-rose">No localizada</span>`}
                ${altSectionHtml}
              </div>
            </td>
            <td><span class="pill-deck-sec">${r.section}</span></td>
            <td style="text-align:center;"><strong>${r.requestedQty}</strong></td>
            <td style="text-align:center;"><span class="${statusClass}">${r.stock}</span></td>
            <td>${statusBadge}</td>
            <td style="text-align:right;" class="${statusClass}">${priceText}</td>
            <td style="text-align:right;">${subtotalHtml}</td>
          </tr>
        `;
      }).join('');
    }
  },

  swapQuotedCard(rowIndex, newCardId) {
    const row = (this.state.quotedDeckItems || [])[rowIndex];
    if (!row) return;

    const newCard = this.state.cards.find(c => c.id === newCardId);
    if (!newCard) return;

    row.card = newCard;
    row.matchedName = newCard.name;
    row.matchedCode = newCard.code;
    row.finish = newCard.finish || 'Normal';
    row.stock = newCard.stock || 0;
    row.isInStock = (newCard.stock || 0) > 0;
    row.unitPrice = Math.max(5.00, Number(newCard.priceMXN || 0));
    row.countForTicket = row.isInStock ? Math.min(row.requestedQty, row.stock) : 0;
    row.subtotal = row.countForTicket * row.unitPrice;

    // Recalcular alternativas excluyendo la nueva seleccionada
    row.alternatives = this.state.cards.filter(c => {
      if (!c || c.id === newCard.id) return false;
      if ((parseInt(c.stock, 10) || 0) <= 0) return false;
      return this.normalizeCardName(c.name) === this.normalizeCardName(row.inputName);
    }).map(alt => ({
      id: alt.id,
      name: alt.name,
      code: alt.code,
      expansion: alt.expansion || alt.set,
      finish: alt.finish || 'Normal',
      variant: alt.variant || '',
      priceMXN: Math.max(5.00, Number(alt.priceMXN || 0)),
      stock: alt.stock || 0,
      card: alt
    }));

    this.renderDeckQuoteResults();
    this.showToast(`✨ Cambiado a versión ${newCard.finish || 'Alterna'} de ${newCard.name}.`, 'success');
  },

  addQuotedCardsToCart() {
    const inStockItems = (this.state.quotedDeckItems || []).filter(i => i.isInStock && i.card);
    if (inStockItems.length === 0) {
      this.showToast('No hay cartas en existencia en esta baraja para agregar al carrito.', 'info');
      return;
    }

    let addedCount = 0;
    for (const item of inStockItems) {
      const qtyToAdd = item.countForTicket || 1;
      this.addToCart(item.card.id, qtyToAdd);
      addedCount += qtyToAdd;
    }

    this.showToast(`🎉 ¡${addedCount} cartas disponibles agregadas a tu Binder!`, 'success');
    this.closeDeckQuoterModal();
    this.toggleCart(true);
  },

  buildMissingDeckWhatsAppUrl(deckName, missingItems) {
    let msg = `Hola TCGBinder Tuxtepec, coticé la baraja "${deckName || 'Rift Atlas'}" en la web y me gustaría cotizar / encargar las cartas faltantes:\n\n`;
    for (const m of missingItems) {
      msg += `• ${m.requestedQty}x ${m.matchedName}${m.section ? ` (${m.section})` : ''}\n`;
    }
    msg += `\n¿Podrían cotizármelas y darme fecha estimada de llegada? ¡Gracias!`;
    return `https://wa.me/5212292105146?text=${encodeURIComponent(msg)}`;
  },

  askDeckMissingWhatsApp() {
    const items = this.state.quotedDeckItems || [];
    const missing = items
      .map(i => ({
        requestedQty: Math.max(0, i.requestedQty - (i.isInStock ? i.countForTicket : 0)),
        matchedName: i.matchedName,
        section: i.section
      }))
      .filter(m => m.requestedQty > 0);

    if (missing.length === 0) {
      this.showToast('¡Todas las cartas de esta baraja están disponibles en bodega!', 'success');
      return;
    }

    const deckName = items.find(r => r.section === 'Legend' || r.section === 'Champion')?.matchedName || 'Baraja Rift Atlas';
    window.open(this.buildMissingDeckWhatsAppUrl(deckName, missing), '_blank');
  },

  openQuoteMissingWhatsApp(quoteId) {
    const q = (this.state.myQuotes || []).find(x => x.id === quoteId);
    if (!q) return;
    if (Array.isArray(q.missingItems) && q.missingItems.length > 0) {
      window.open(this.buildMissingDeckWhatsAppUrl(q.name, q.missingItems), '_blank');
      return;
    }
    const msg = `Hola TCGBinder Tuxtepec, coticé la baraja "${q.name || 'Baraja Rift Atlas'}" (${q.outStockCount || 0} cartas faltantes) y me gustaría encargarlas sobre pedido. ¡Gracias!`;
    window.open(`https://wa.me/5212292105146?text=${encodeURIComponent(msg)}`, '_blank');
  },

  openSubmitQuoteModal() {
    const modal = document.getElementById('submitQuoteModal');
    if (!modal) return;
    const items = this.state.quotedDeckItems || [];
    if (items.length === 0) {
      this.showToast('Primero pega y cotiza tu baraja en el analizador.', 'info');
      return;
    }

    const inStock = items.filter(i => i.isInStock);
    const missing = items.filter(i => !i.isInStock);
    const deckName = items.find(r => r.section === 'Legend' || r.section === 'Champion')?.matchedName || 'Baraja Rift Atlas';
    const totalTicket = inStock.reduce((sum, i) => sum + (i.unitPriceMXN * i.countForTicket), 0);
    const inStockCount = inStock.reduce((s, i) => s + i.countForTicket, 0);
    const missingCount = missing.reduce((s, i) => s + i.requestedQty, 0);

    const miniCard = document.getElementById('quoteMiniCard');
    if (miniCard) {
      miniCard.innerHTML = `
        <div style="font-weight:700; color:var(--text-primary); margin-bottom:0.5rem; display:flex; justify-content:space-between; align-items:center;">
          <span>🃏 ${deckName}</span>
          <span style="font-size:0.8rem; color:var(--cyan); font-family:var(--font-mono);">${items.reduce((s, i) => s + i.requestedQty, 0)} cartas en total</span>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:0.6rem; font-size:0.83rem;">
          <div style="background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.3); border-radius:8px; padding:0.5rem 0.75rem;">
            <div style="color:var(--emerald); font-weight:700;">🟢 ${inStockCount} en bodega</div>
            <div style="color:var(--text-secondary); font-size:0.78rem; margin-top:2px;">Subtotal: <strong>$${totalTicket.toFixed(2)} MXN</strong></div>
          </div>
          <div style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.3); border-radius:8px; padding:0.5rem 0.75rem;">
            <div style="color:var(--rose); font-weight:700;">🔴 ${missingCount} por conseguir</div>
            <div style="color:var(--text-secondary); font-size:0.78rem; margin-top:2px;">Se cotizarán por WhatsApp</div>
          </div>
        </div>
      `;
    }

    // Prefill from customer state if available
    const nameInput = document.getElementById('quoteCustomerName');
    const phoneInput = document.getElementById('quoteCustomerPhone');
    const emailInput = document.getElementById('quoteCustomerEmail');
    if (nameInput && this.state.customer.name) nameInput.value = this.state.customer.name;
    if (phoneInput && this.state.customer.phone) phoneInput.value = this.state.customer.phone;
    if (emailInput && this.state.customer.email) emailInput.value = this.state.customer.email;

    modal.classList.remove('hidden');
  },

  closeSubmitQuoteModal() {
    const modal = document.getElementById('submitQuoteModal');
    if (modal) modal.classList.add('hidden');
  },

  async sendQuoteToStore() {
    const name = document.getElementById('quoteCustomerName')?.value.trim();
    const phone = document.getElementById('quoteCustomerPhone')?.value.trim();
    const email = document.getElementById('quoteCustomerEmail')?.value.trim() || '';
    const notes = document.getElementById('quoteNotes')?.value.trim() || '';

    if (!name || !phone) {
      this.showToast('Por favor completa tu nombre y número de WhatsApp', 'error');
      return;
    }

    // Guardar en state del cliente
    this.state.customer.name = name;
    this.state.customer.phone = phone;
    if (email) this.state.customer.email = email;
    this.saveCustomer();

    const items = this.state.quotedDeckItems || [];
    const inStock = items.filter(i => i.isInStock);
    const missing = items.filter(i => !i.isInStock);
    const deckName = items.find(r => r.section === 'Legend' || r.section === 'Champion')?.matchedName || 'Baraja Rift Atlas';
    const totalTicket = inStock.reduce((sum, i) => sum + (i.unitPriceMXN * i.countForTicket), 0);

    const payload = {
      customer: { name, phone, email },
      deckName,
      notes,
      summary: {
        totalCards: items.reduce((s, i) => s + i.requestedQty, 0),
        inStockCount: inStock.reduce((s, i) => s + i.countForTicket, 0),
        outStockCount: missing.reduce((s, i) => s + i.requestedQty, 0),
        totalTicket: Math.round(totalTicket * 100) / 100
      },
      inStockCards: inStock.map(i => ({
        name: i.matchedName,
        code: i.card?.code || '',
        section: i.section,
        quantity: i.countForTicket,
        unitPriceMXN: i.unitPriceMXN,
        itemTotalMXN: i.unitPriceMXN * i.countForTicket
      })),
      missingCards: missing.map(i => ({
        name: i.matchedName,
        section: i.section,
        quantity: i.requestedQty
      }))
    };

    const sendBtn = document.getElementById('btnSubmitQuoteSend');
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = 'Transmitiendo a Bodega...';
    }

    try {
      const res = await fetch('/api/quotes/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (res.ok && data.success) {
        const quote = data.quote;
        this.showToast(`🎉 ¡Cotización #${quote.folio} transmitida a Bodega Tuxtepec!`, 'success');
        this.closeSubmitQuoteModal();

        // Guardar en myQuotes
        this.state.myQuotes = this.state.myQuotes || [];
        this.state.myQuotes.unshift({
          id: quote.folio,
          folio: quote.folio,
          timestamp: quote.createdAt,
          name: quote.deckName,
          totalCards: quote.summary.totalCards,
          inStockCount: quote.summary.inStockCount,
          outStockCount: quote.summary.outStockCount,
          totalTicket: quote.summary.totalTicket,
          status: 'ENVIADA_A_TIENDA'
        });
        localStorage.setItem('tcgbinder_my_quotes', JSON.stringify(this.state.myQuotes));

        // Registrar mensaje para el cliente en su perfil
        this.state.myMessages = this.state.myMessages || [];
        this.state.myMessages.unshift({
          id: `msg-${Date.now()}`,
          timestamp: new Date().toISOString(),
          title: `📑 Cotización #${quote.folio} Recibida en Tienda`,
          text: `Recibimos tu solicitud para la baraja "${quote.deckName}". El equipo de TCGBinder Tuxtepec revisará las ${quote.summary.outStockCount} cartas faltantes y te escribirá por WhatsApp al ${phone}.`,
          type: 'info'
        });
        localStorage.setItem('tcgbinder_my_messages', JSON.stringify(this.state.myMessages));

      } else {
        this.showToast(data.error || 'Error al enviar la cotización.', 'error');
      }
    } catch (e) {
      this.showToast('No se pudo conectar al servidor. Verifica tu conexión.', 'error');
    } finally {
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = '🚀 Transmitir Cotización a Bodega';
      }
    }
  },

  // ========================================================
  // GESTIÓN DE PERFIL, MIS PEDIDOS, MENSAJES Y PAGOS SPEI
  // ========================================================
  copyText(text, successMsg = 'Copiado al portapapeles') {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        this.showToast(successMsg);
      }).catch(() => {
        this.fallbackCopyText(text, successMsg);
      });
    } else {
      this.fallbackCopyText(text, successMsg);
    }
  },

  fallbackCopyText(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      this.showToast(successMsg);
    } catch (e) {
      prompt('Copia manualmente este valor:', text);
    }
    document.body.removeChild(ta);
  },

  loadMyDataFromStorage() {
    try {
      const savedOrders = localStorage.getItem('tcgbinder_my_orders');
      if (savedOrders) this.state.myOrders = JSON.parse(savedOrders);

      const savedMsgs = localStorage.getItem('tcgbinder_my_messages');
      if (savedMsgs) this.state.myMessages = JSON.parse(savedMsgs);

      const savedQuotes = localStorage.getItem('tcgbinder_my_quotes');
      if (savedQuotes) this.state.myQuotes = JSON.parse(savedQuotes);
    } catch (e) {}

    this.updateUserProfileBadges();
  },

  saveOrderLocally(order) {
    if (!order) return;
    const exists = this.state.myOrders.find(o => o.folio === order.folio);
    if (exists) {
      Object.assign(exists, order);
    } else {
      this.state.myOrders.unshift(order);
    }
    localStorage.setItem('tcgbinder_my_orders', JSON.stringify(this.state.myOrders));

    if (order.messages && Array.isArray(order.messages)) {
      order.messages.forEach(m => this.addMessageLocally(m));
    }
    this.updateUserProfileBadges();
    this.listenMyOrdersFirebase();
  },

  listenMyOrdersFirebase() {
    if (!window.tcgRtdb) return;
    const orders = this.state.myOrders || [];
    this._orderListeners = this._orderListeners || new Set();

    orders.forEach(ord => {
      if (!ord || !ord.folio) return;
      const cleanFolio = ord.folio.replace(/^#/, '').trim();
      if (this._orderListeners.has(cleanFolio)) return;
      this._orderListeners.add(cleanFolio);

      const ref = window.tcgRtdb.ref(`orders/${cleanFolio}`);
      ref.on('value', snap => {
        const live = snap.val();
        if (!live) return;

        const local = (this.state.myOrders || []).find(o => o.folio.replace(/^#/, '').trim() === cleanFolio);
        if (local) {
          const oldStatus = local.status;
          Object.assign(local, live);
          if (Array.isArray(live.messages)) {
            live.messages.forEach(m => this.addMessageLocally(m));
          }
          if (oldStatus !== live.status && (live.status === 'CANCELADO' || live.status === 'PAGO_RECHAZADO')) {
            this.showToast(`⚠️ Tu pedido #${cleanFolio} ha sido cancelado.`, 'error');
            this.listenUserNotifications();
          } else if (oldStatus !== live.status && (live.status === 'ENTREGADO' || live.status === 'ENVIADO')) {
            const msgTxt = live.status === 'ENVIADO'
              ? `🚚 Tu pedido #${cleanFolio} ha sido enviado. ¡Gracias por tu confianza!`
              : `✅ Tu pedido #${cleanFolio} ha sido entregado. ¡Gracias por tu confianza!`;
            this.showToast(msgTxt, 'success');
            this.listenUserNotifications();
          }
          localStorage.setItem('tcgbinder_my_orders', JSON.stringify(this.state.myOrders));
          this.updateUserProfileBadges();
          if (this.state.activeProfileTab === 'orders') this.renderMyOrders();
          if (this.state.activeProfileTab === 'messages') this.renderMyMessages();
        }
      });
    });
  },

  addMessageLocally(msg) {
    if (!msg) return;
    const exists = this.state.myMessages.find(m => m.id === msg.id);
    if (!exists) {
      this.state.myMessages.unshift(msg);
      localStorage.setItem('tcgbinder_my_messages', JSON.stringify(this.state.myMessages));
    }
    this.updateUserProfileBadges();
  },

  updateUserProfileBadges() {
    const bOrders = document.getElementById('badgeDropdownOrders');
    const bMsgs = document.getElementById('badgeDropdownMessages');
    const bNav = document.getElementById('userMenuNotifBadge');
    const tOrders = document.getElementById('profileTabOrdersCount');
    const tMsgs = document.getElementById('profileTabMessagesCount');

    const ordersCount = (this.state.myOrders || []).length;
    const msgsCount = (this.state.myMessages || []).length;

    if (bOrders) bOrders.textContent = ordersCount;
    if (tOrders) tOrders.textContent = ordersCount;
    if (bMsgs) bMsgs.textContent = msgsCount;
    if (tMsgs) tMsgs.textContent = msgsCount;

    if (bNav) {
      const total = ordersCount + msgsCount;
      if (total > 0) {
        bNav.textContent = total;
        bNav.classList.remove('hidden');
      } else {
        bNav.classList.add('hidden');
      }
    }
  },

  toggleUserMenu() {
    const menu = document.getElementById('userDropdownMenu');
    if (menu) menu.classList.toggle('hidden');
  },

  closeUserMenu() {
    const menu = document.getElementById('userDropdownMenu');
    if (menu) menu.classList.add('hidden');
  },

  openUserProfile(tab = 'orders') {
    this.closeUserMenu();
    this.closePaymentInstructionsModal();
    const modal = document.getElementById('userProfileModal');
    if (modal) modal.classList.remove('hidden');
    this.switchProfileTab(tab);
    if (tab === 'orders') {
      this.refreshMyOrders();
    }
  },

  closeUserProfile() {
    const modal = document.getElementById('userProfileModal');
    if (modal) modal.classList.add('hidden');
  },

  switchProfileTab(tab) {
    this.state.activeProfileTab = tab;
    document.querySelectorAll('.profile-tab').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-tab') === tab);
    });

    const panes = {
      orders: document.getElementById('paneProfileOrders'),
      messages: document.getElementById('paneProfileMessages'),
      quotes: document.getElementById('paneProfileQuotes'),
      history: document.getElementById('paneProfileHistory')
    };

    Object.keys(panes).forEach(k => {
      if (panes[k]) panes[k].classList.toggle('hidden', k !== tab);
    });

    if (tab === 'orders') this.renderMyOrders();
    else if (tab === 'messages') this.renderMyMessages();
    else if (tab === 'quotes') this.renderMyQuotes();
    else if (tab === 'history') this.renderMyHistory();
  },

  async refreshMyOrders() {
    if (!this.state.myOrders || this.state.myOrders.length === 0) {
      this.renderMyOrders();
      this.updateUserProfileBadges();
      return;
    }
    const folios = this.state.myOrders.map(o => o.folio);

    if (window.location.protocol === 'file:') {
      this.renderMyOrders();
      return;
    }

    try {
      const res = await fetch('/api/orders/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folios })
      });
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.orders)) {
        // Descartar órdenes locales que ya no existen en el servidor
        const serverFolios = new Set(data.orders.map(o => (o.folio || '').toUpperCase().replace(/^#/, '').trim()));
        this.state.myOrders = this.state.myOrders.filter(local => {
          const lFolio = (local.folio || '').toUpperCase().replace(/^#/, '').trim();
          return serverFolios.has(lFolio);
        });

        // Actualizar datos de las órdenes vigentes
        data.orders.forEach(srvOrder => {
          const local = this.state.myOrders.find(o => (o.folio || '').toUpperCase().replace(/^#/, '').trim() === (srvOrder.folio || '').toUpperCase().replace(/^#/, '').trim());
          if (local) {
            Object.assign(local, srvOrder);
          } else {
            this.state.myOrders.push(srvOrder);
          }
          if (srvOrder.messages && Array.isArray(srvOrder.messages)) {
            srvOrder.messages.forEach(m => this.addMessageLocally(m));
          }
        });

        if (this.state.myOrders.length === 0) {
          localStorage.removeItem('tcgbinder_my_orders');
        } else {
          localStorage.setItem('tcgbinder_my_orders', JSON.stringify(this.state.myOrders));
        }

        this.renderMyOrders();
        this.updateUserProfileBadges();
      }
    } catch (e) {
      this.renderMyOrders();
    }
  },

  deleteMyOrder(folio) {
    const cleanF = (folio || '').toUpperCase().replace(/^#/, '').trim();
    this.state.myOrders = (this.state.myOrders || []).filter(o => {
      const oF = (o.folio || '').toUpperCase().replace(/^#/, '').trim();
      return oF !== cleanF;
    });
    if (this.state.myOrders.length === 0) {
      localStorage.removeItem('tcgbinder_my_orders');
    } else {
      localStorage.setItem('tcgbinder_my_orders', JSON.stringify(this.state.myOrders));
    }
    this.renderMyOrders();
    this.updateUserProfileBadges();
    this.showToast(`Pedido #${cleanF} descartado.`, 'info');
  },

  renderMyOrders() {
    const container = document.getElementById('myOrdersListContainer');
    if (!container) return;

    if (this.state.myOrders.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card">
          <div style="font-size:2.5rem; margin-bottom:0.5rem;">📦</div>
          <h4>No tienes pedidos registrados aún</h4>
          <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:0.25rem;">
            Cuando agregues cartas a tu Binder y presiones <strong>"Realizar Pago"</strong>, tus pedidos aparecerán aquí para seguimiento y validación de pago.
          </p>
          <button type="button" class="btn-primary-sm" style="margin-top:1rem;" onclick="app.closeUserProfile(); app.switchView('catalog');">
            Explorar Catálogo de Cartas
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = this.state.myOrders.map(order => {
      const isTransfer = order.paymentMethod === 'transfer' || order.status.includes('SPEI') || order.status.includes('TRANSFERENCIA');
      const needsValidation = isTransfer && (order.status === 'PENDIENTE_PAGO_TRANSFERENCIA' || order.status === 'PENDIENTE_SPEI');

      let statusBadgeHtml = '';
      if (order.status === 'PENDIENTE_ENTREGA') {
        statusBadgeHtml = `<span class="badge-status-pickup">🏬 Listo para Entrega en Tienda (Efectivo)</span>`;
      } else if (order.status === 'PENDIENTE_PAGO_TRANSFERENCIA' || order.status === 'PENDIENTE_SPEI') {
        statusBadgeHtml = `<span class="badge-status-pending">🟡 Esperando Transferencia SPEI</span>`;
      } else if (order.status === 'PAGO_EN_VALIDACION' || order.status === 'PAGADO_SPEI_VERIFICADO') {
        statusBadgeHtml = `<span class="badge-status-validating">🔵 Comprobante en Revisión Bancaria</span>`;
      } else if (order.status === 'AUTORIZADA') {
        statusBadgeHtml = `<span class="badge-status-prepared">✅ Pedido Autorizado — Enviado a Bodega</span>`;
      } else if (order.status === 'EN_PREPARACION') {
        statusBadgeHtml = `<span class="badge-status-prepared">🟢 ¡Pago Validado! En Preparación en Bodega</span>`;
      } else if (order.status === 'PAGO_RECHAZADO') {
        statusBadgeHtml = `<span class="badge-status-rejected">🔴 Pago Rechazado / No Acreditado</span>`;
      } else if (order.status === 'ENTREGADO' || order.status === 'ENVIADO') {
        statusBadgeHtml = `<span class="badge-status-delivered">✅ ${order.status === 'ENTREGADO' ? 'Entregado en Tienda' : 'Enviado con Guía'}</span>`;
      } else {
        statusBadgeHtml = `<span class="badge-status-pending">${order.status}</span>`;
      }

      const itemsListHtml = (order.items || []).map(i => `
        <span class="order-chip-item">
          <strong>${i.quantity || 1}x</strong> ${i.name} (${i.finish || 'Normal'})
        </span>
      `).join('');

      return `
        <div class="user-order-card">
          <div class="order-card-top-bar">
            <div>
              <span class="order-folio-tag">#${order.folio}</span>
              <span class="order-date-text">${new Date(order.createdAt).toLocaleString('es-MX')}</span>
            </div>
            <div>${statusBadgeHtml}</div>
          </div>

          <div class="order-card-body-row">
            <div class="order-info-column">
              <div>👤 <strong>Cliente:</strong> ${order.customerName} (${order.customerPhone})</div>
              <div>
                ${order.deliveryMethod === 'pickup' 
                  ? '🏬 <strong>Entrega:</strong> Personal en Bodega Tuxtepec C.P. 68314' 
                  : `🚚 <strong>Envío a Domicilio:</strong> ${order.carrier} (C.P. ${order.destinationCP})`}
              </div>
              ${order.paymentConcept ? `
                <div>🏷️ <strong>Concepto a Transferir:</strong> <code style="color:var(--gold); font-weight:bold; letter-spacing:1px; background:rgba(234,179,8,0.1); padding:0.15rem 0.4rem; border-radius:4px;">${order.paymentConcept}</code></div>
              ` : ''}
              <div class="order-items-wrap">
                <span style="font-size:0.75rem; color:var(--text-muted); display:block; margin-bottom:0.2rem;">Cartas apartadas:</span>
                ${itemsListHtml || '<span>1x Carta TCG</span>'}
              </div>
            </div>

            <div class="order-total-column">
              <span class="order-total-label">Total del Pedido</span>
              <div class="order-total-amount">$${Number(order.total).toFixed(2)} <small>MXN</small></div>
              <span class="order-payment-type">${isTransfer ? '🏦 Transferencia SPEI' : '💵 Efectivo en Tienda'}</span>
            </div>
          </div>

          <div class="order-card-actions-bar">
            ${needsValidation ? `
              <button type="button" class="btn-validate-spei-action" onclick="app.openSpeiValidationModal('${order.folio}')">
                📤 Registrar Comprobante de Pago
              </button>
              <button type="button" class="btn-view-bank-details" onclick="app.openPaymentInstructionsModal({ folio: '${order.folio}', total: ${order.total}, paymentConcept: '${order.paymentConcept || ''}' })">
                🏦 Ver Datos Bancarios
              </button>
            ` : ''}

            ${order.status === 'PAGO_EN_VALIDACION' ? `
              <span class="order-action-note">⏳ Comprobante registrado. Nuestro equipo en bodega Tuxtepec está corroborando el depósito con concepto <b>${order.paymentConcept || order.folio}</b>.</span>
            ` : ''}

            ${order.status === 'EN_PREPARACION' ? `
              <span class="order-action-success">✨ ¡Tu pago está confirmado! Nuestro equipo en bodega Tuxtepec está empacando tu pedido.</span>
            ` : ''}

            ${order.status === 'PAGO_RECHAZADO' ? `
              <button type="button" class="btn-contact-ws-help" onclick="window.open('https://wa.me/5212292105146?text=Hola%20TCGBinder%20tengo%20duda%20con%20mi%20pedido%20%23${order.folio}', '_blank')">
                📲 Resolver por WhatsApp
              </button>
            ` : ''}

            <button type="button" class="btn-delete-order-sm" onclick="app.deleteMyOrder('${order.folio}')" style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.3); color:#fca5a5; border-radius:6px; padding:0.4rem 0.75rem; font-size:0.75rem; cursor:pointer; margin-left:auto; display:inline-flex; align-items:center; gap:0.3rem;" title="Quitar este pedido de tu vista local">
              🗑️ Quitar de la vista
            </button>
          </div>
        </div>
      `;
    }).join('');
  },

  renderMyMessages() {
    const container = document.getElementById('myMessagesContainer');
    if (!container) return;

    if (this.state.myMessages.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card">
          <div style="font-size:2.5rem; margin-bottom:0.5rem;">💬</div>
          <h4>No tienes mensajes o notificaciones</h4>
          <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:0.25rem;">
            Aquí recibirás las alertas de confirmación de tu pago, estado de preparación y novedades de tus compras.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = this.state.myMessages.map(m => `
      <div class="user-message-card msg-type-${m.type || 'info'}">
        <div class="msg-header">
          <strong>${m.title}</strong>
          <span class="msg-time">${new Date(m.timestamp).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} • ${new Date(m.timestamp).toLocaleDateString('es-MX')}</span>
        </div>
        <div class="msg-body">${m.text}</div>
      </div>
    `).join('');
  },

  renderMyQuotes() {
    const container = document.getElementById('myQuotesContainer');
    if (!container) return;

    if (this.state.myQuotes.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card">
          <div style="font-size:2.5rem; margin-bottom:0.5rem;">📑</div>
          <h4>No has cotizado barajas aún</h4>
          <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:0.25rem;">
            Pega tu baraja exportada desde <strong>Rift Atlas</strong> en el Cotizador y guárdala aquí para comparar precios y disponibilidad.
          </p>
          <button type="button" class="btn-primary-sm" style="margin-top:1rem;" onclick="app.closeUserProfile(); app.openDeckQuoterModal();">
            🃏 Abrir Cotizador de Baraja
          </button>
        </div>
      `;
      return;
    }

    container.innerHTML = this.state.myQuotes.map(q => `
      <div class="user-quote-card">
        <div class="quote-header" style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <strong>Baraja: ${q.name || 'Deck Rift Atlas'}</strong>
            ${q.folio ? `<span style="font-family:var(--font-mono); color:var(--cyan); margin-left:0.5rem; font-size:0.8rem;">#${q.folio}</span>` : ''}
          </div>
          <div style="display:flex; align-items:center; gap:0.5rem;">
            ${q.status === 'ENVIADA_A_TIENDA' ? '<span class="badge-status-validating" style="font-size:0.7rem; padding:0.2rem 0.5rem;">En Revisión Tienda</span>' : ''}
            <span class="quote-date">${new Date(q.timestamp).toLocaleDateString('es-MX')}</span>
          </div>
        </div>
        <div class="quote-stats-grid" style="margin-top:0.6rem;">
          <div>Cartas pedidas: <strong>${q.totalCards || 0}</strong></div>
          <div class="text-emerald">En existencia: <strong>${q.inStockCount || 0}</strong></div>
          <div class="text-rose">Faltantes a conseguir: <strong>${q.outStockCount || 0}</strong></div>
          <div class="text-cyan">Ticket Bodega: <strong>$${Number(q.totalTicket || 0).toFixed(2)} MXN</strong></div>
        </div>
        ${(q.outStockCount > 0 || (q.missingItems && q.missingItems.length > 0)) ? `
          <div style="margin-top:0.65rem; display:flex; justify-content:flex-end;">
            <button type="button" class="btn-deck-whatsapp" style="padding:0.45rem 0.85rem; font-size:0.8rem;" onclick="app.openQuoteMissingWhatsApp('${q.id}')">
              📲 Cotizar Faltantes por WhatsApp
            </button>
          </div>
        ` : `
          <div style="margin-top:0.5rem; font-size:0.78rem; color:var(--emerald);">
            ✅ Baraja completa disponible en bodega.
          </div>
        `}
      </div>
    `).join('');
  },

  renderMyHistory() {
    const container = document.getElementById('myHistoryContainer');
    if (!container) return;

    const completed = (this.state.myOrders || []).filter(o => o.status === 'ENTREGADO' || o.status === 'ENVIADO');
    if (completed.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card">
          <div style="font-size:2.5rem; margin-bottom:0.5rem;">📜</div>
          <h4>Sin compras completadas todavía</h4>
          <p style="color:var(--text-secondary); font-size:0.85rem; margin-top:0.25rem;">
            Tus pedidos pagados y entregados con éxito se archivarán en este historial para tu control personal.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = completed.map(o => `
      <div class="user-order-card history-card">
        <div class="order-card-top-bar">
          <span class="order-folio-tag">#${o.folio}</span>
          <span class="badge-status-delivered">✅ Finalizado</span>
        </div>
        <div>Total: <strong>$${Number(o.total).toFixed(2)} MXN</strong> • ${new Date(o.createdAt).toLocaleDateString('es-MX')}</div>
      </div>
    `).join('');
  },

  clearClientHistory() {
    if (!confirm('¿Deseas limpiar tu historial local de pedidos, mensajes y cotizaciones en este navegador? (Esto solo limpia tu vista; no afecta pedidos entregados ni el inventario de la tienda.)')) {
      return;
    }
    localStorage.removeItem('tcgbinder_my_orders');
    localStorage.removeItem('tcgbinder_my_messages');
    localStorage.removeItem('tcgbinder_my_quotes');
    this.state.myOrders = [];
    this.state.myMessages = [];
    this.state.myQuotes = [];

    this.renderMyOrders();
    this.renderMyMessages();
    this.renderMyQuotes();
    this.renderMyHistory();
    this.updateUserProfileBadges();
    this.showToast('✨ Historial local limpiado.', 'success');
  },

  // --- Modal de Instrucciones de Pago ---
  openPaymentInstructionsModal(order) {
    const modal = document.getElementById('paymentInstructionsModal');
    const folioElem = document.getElementById('payModalFolio');
    const totalElem = document.getElementById('payModalTotal');
    const clabeElem = document.getElementById('payModalClabe');
    const cardElem = document.getElementById('payModalCard');
    const benElem = document.getElementById('payModalBeneficiary');
    const conceptElem = document.getElementById('payModalConcept');

    const concept = order.paymentConcept || (order.folio ? `TCG-${order.folio.split('-').pop()}` : 'TCG-PAGO');

    if (folioElem) folioElem.textContent = `#${order.folio}`;
    if (totalElem) totalElem.innerHTML = `$${Number(order.total).toFixed(2)} <small>MXN</small>`;
    if (clabeElem) clabeElem.textContent = this.state.bankInfo.clabe || '012180001234567890';
    if (cardElem) cardElem.textContent = this.state.bankInfo.debitCard || '4152 3138 1234 5678';
    if (benElem) benElem.textContent = this.state.bankInfo.beneficiary || 'TCGBinder Tuxtepec';
    if (conceptElem) conceptElem.textContent = concept;

    if (modal) modal.classList.remove('hidden');
  },

  closePaymentInstructionsModal() {
    const modal = document.getElementById('paymentInstructionsModal');
    if (modal) modal.classList.add('hidden');
  },

  // --- Modal de Registro de Comprobante SPEI ---
  openSpeiValidationModal(orderFolio) {
    const order = this.state.myOrders.find(o => o.folio === orderFolio);
    if (!order) return;

    this.state.orderToValidate = order;
    const modal = document.getElementById('speiValidationModal');
    const folioBadge = document.getElementById('speiModalFolioBadge');
    const amountInput = document.getElementById('valSpeiAmount');
    const trackingInput = document.getElementById('valSpeiTracking');
    const feedbackBox = document.getElementById('speiLiveFeedbackBox');
    const expConcept = document.getElementById('valSpeiExpectedConcept');
    const expTotal = document.getElementById('valSpeiExpectedTotal');

    const concept = order.paymentConcept || (order.folio ? `TCG-${order.folio.split('-').pop()}` : 'TCG-PAGO');

    if (folioBadge) folioBadge.textContent = `#${order.folio}`;
    if (amountInput) amountInput.value = `$${Number(order.total).toFixed(2)} MXN`;
    if (expConcept) expConcept.textContent = concept;
    if (expTotal) expTotal.textContent = `$${Number(order.total).toFixed(2)} MXN`;

    if (trackingInput) {
      trackingInput.value = order.speiTracking || '';
      trackingInput.focus();
    }
    if (feedbackBox) feedbackBox.classList.add('hidden');

    if (modal) modal.classList.remove('hidden');
  },

  closeSpeiValidationModal() {
    const modal = document.getElementById('speiValidationModal');
    if (modal) modal.classList.add('hidden');
    this.state.orderToValidate = null;
  },

  async submitSpeiValidation() {
    if (!this.state.orderToValidate) return;
    const order = this.state.orderToValidate;
    const tracking = (document.getElementById('valSpeiTracking')?.value || '').trim();
    const bank = (document.getElementById('valSpeiBank')?.value || 'BBVA México').trim();
    const feedback = document.getElementById('speiLiveFeedbackBox');
    const btnSubmit = document.getElementById('btnCertifySpei');

    if (!tracking || tracking.length < 5) {
      this.showToast('Ingresa una clave de rastreo SPEI o número de referencia válido', 'error');
      return;
    }

    if (feedback) {
      feedback.className = 'spei-live-feedback';
      feedback.textContent = 'Enviando comprobante a administración...';
      feedback.classList.remove('hidden');
    }

    if (btnSubmit) {
      btnSubmit.disabled = true;
      btnSubmit.textContent = '⏳ Registrando comprobante...';
    }

    // Modo local si se abrió con file:///
    if (window.location.protocol === 'file:') {
      order.speiTracking = tracking;
      order.speiBank = bank;
      order.speiVerified = false;
      order.status = 'PAGO_EN_VALIDACION';
      this.saveOrderLocally(order);
      this.addMessageLocally({
        id: `msg-${Date.now()}`,
        timestamp: new Date().toISOString(),
        title: '📥 Comprobante Registrado',
        text: `Comprobante ${tracking} registrado para el pedido #${order.folio}. Esperando verificación en la cuenta bancaria.`,
        type: 'info'
      });

      if (feedback) {
        feedback.className = 'spei-live-feedback valid';
        feedback.innerHTML = `
          <div>✅ <strong>¡Comprobante Registrado con Éxito!</strong></div>
          <div style="font-size:0.82rem; margin-top:0.35rem;">
            Concepto a verificar: <strong style="color:var(--gold);">${order.paymentConcept || order.folio}</strong> • Monto: <strong>$${Number(order.total).toFixed(2)} MXN</strong>
          </div>
          <div style="font-size:0.8rem; margin-top:0.3rem; color:var(--text-secondary);">
            📱 <em>Se transmitió la alerta a administración. En cuanto se corrobore el ingreso en la cuenta bancaria, tu pedido comenzará la fase de empaque.</em>
          </div>
        `;
      }
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.textContent = '📨 Enviar Comprobante a Revisión';
      }
      this.renderMyOrders();
      this.showToast('📥 Comprobante recibido. En proceso de verificación bancaria.', 'info');
      return;
    }

    try {
      const res = await fetch('/api/orders/validate-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderFolio: order.folio,
          trackingCode: tracking,
          bank: bank
        })
      });
      const data = await res.json();

      if (res.ok && data.success) {
        Object.assign(order, data.order);
        this.saveOrderLocally(order);
        this.renderMyOrders();

        if (feedback) {
          feedback.className = 'spei-live-feedback valid';
          feedback.innerHTML = `
            <div>✅ <strong>¡Comprobante Registrado con Éxito!</strong></div>
            <div style="font-size:0.82rem; margin-top:0.35rem;">
              Concepto a verificar: <strong style="color:var(--gold);">${order.paymentConcept || order.folio}</strong> • Monto: <strong>$${Number(order.total).toFixed(2)} MXN</strong>
            </div>
            <div style="font-size:0.8rem; margin-top:0.3rem; color:var(--text-secondary);">
              📦 <em>Notificación enviada a administración. En cuanto se corrobore el ingreso en la cuenta bancaria, tu pedido comenzará la fase de empaque.</em>
            </div>
          `;
        }
        this.showToast('📥 Comprobante recibido. En proceso de verificación bancaria.', 'info');
      } else {
        if (feedback) {
          feedback.className = 'spei-live-feedback invalid';
          feedback.textContent = `❌ ${data.error || 'No se pudo registrar el comprobante.'}`;
        }
        this.showToast(data.error || 'Error al registrar comprobante', 'error');
      }
    } catch (e) {
      if (feedback) {
        feedback.className = 'spei-live-feedback invalid';
        feedback.textContent = 'Error de conexión con el servidor.';
      }
    } finally {
      if (btnSubmit) {
        btnSubmit.disabled = false;
        btnSubmit.textContent = '📨 Enviar Comprobante a Revisión';
      }
    }
  },

  handleDropdownAuth() {
    this.closeUserMenu();
    this.openAuthModal();
  }
};

// Arrancar aplicación al cargar el DOM
document.addEventListener('DOMContentLoaded', () => {
  app.init();
});
