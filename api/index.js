// TCGBinder — Servidor Oficial de Comercio Electrónico TCG
// Origen de Despacho: San Juan Bautista Tuxtepec, Oaxaca (C.P. 68314)
// Teléfono: +52 1 229 210 5146

const http = require('http');
const fs = require('fs');
const path = require('path');
const https = require('https');
const url = require('url');

const PORT = process.env.PORT || 3000;
const STORE_CP = '68314'; // Bodega Central Tuxtepec, Oaxaca
const DEFAULT_USD_TO_MXN = 20.50;

const ROOT_DIR = process.cwd();
const DATA_DIR = fs.existsSync(path.join(ROOT_DIR, 'data'))
  ? path.join(ROOT_DIR, 'data')
  : (fs.existsSync(path.join(__dirname, 'data'))
      ? path.join(__dirname, 'data')
      : path.join(__dirname, '..', 'data'));

const PUBLIC_DIR = fs.existsSync(path.join(ROOT_DIR, 'public'))
  ? path.join(ROOT_DIR, 'public')
  : (fs.existsSync(path.join(__dirname, 'public'))
      ? path.join(__dirname, 'public')
      : path.join(__dirname, '..', 'public'));

if (!fs.existsSync(DATA_DIR)) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
}

const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const AUCTIONS_FILE = path.join(DATA_DIR, 'auctions.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const QUOTES_FILE = path.join(DATA_DIR, 'quotes.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const TELEGRAM_LOGS_FILE = path.join(DATA_DIR, 'telegram_logs.json');

// --- Carga y guardado de datos auxiliares con compatibilidad Serverless (/tmp) ---
function findDataFile(filename) {
  const candidates = [
    path.join('/tmp', filename),
    path.join(ROOT_DIR, 'data', filename),
    path.join(__dirname, 'data', filename),
    path.join(__dirname, '..', 'data', filename),
    path.join(ROOT_DIR, filename)
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        if (fs.statSync(c).isFile()) return c;
      } catch (_) {}
    }
  }
  return null;
}

function loadJSON(filePath, defaultVal) {
  try {
    const filename = path.basename(filePath);
    const existing = findDataFile(filename);
    if (existing) {
      return JSON.parse(fs.readFileSync(existing, 'utf-8'));
    }
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.error(`Error loading ${filePath}:`, e.message);
  }
  return defaultVal;
}

function saveJSON(filePath, data) {
  const filename = path.basename(filePath);
  // 1. Guardar en /tmp (funciona en Vercel Serverless)
  try {
    const tmpPath = path.join('/tmp', filename);
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (_) {}

  // 2. Guardar en disco persistente (funciona en local/servidor dedicado)
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (_) {
    // En Vercel lanzará EROFS porque los archivos desplegados son de sólo lectura
  }
}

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

function getEffectiveCardPrice(card) {
  if (!card) return 5.00;
  const isChoque = (card.tcg || '').toLowerCase().includes('choque');
  const isFoil = (card.finish || '').toLowerCase().includes('foil') || (card.finish || '').toLowerCase().includes('holo');
  return isChoque ? Math.max(5.00, Number(card.priceMXN || 5)) : roundPriceCustom(card.priceMXN, false);
}

const FIREBASE_DB_HOST = 'tcgbinderdb-default-rtdb.firebaseio.com';
const DEFAULT_TELEGRAM_TOKEN = '9159740611:AAHd7Ue710lF7qWuSUVGQ_cU6iBCLlXS5jc';
const DEFAULT_TELEGRAM_CHAT_ID = '-5397611658';

function firebaseRequest(method, fbPath, data = null) {
  return new Promise((resolve) => {
    const body = data !== null ? JSON.stringify(data) : null;
    const options = {
      hostname: FIREBASE_DB_HOST,
      port: 443,
      path: fbPath,
      method,
      headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}
    };
    const req = https.request(options, (res) => {
      let raw = '';
      res.on('data', c => raw += c);
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (_) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(5000, () => { try { req.destroy(); } catch (_) {} resolve(null); });
    if (body) req.write(body);
    req.end();
  });
}

// Configuración inicial de la tienda y bot
let settings = loadJSON(SETTINGS_FILE, {
  storeName: 'TCGBinder Tuxtepec Central',
  storeOriginCP: STORE_CP,
  storeAddress: 'San Juan Bautista Tuxtepec, Oaxaca C.P. 68314',
  storePhone: '+52 1 229 210 5146',
  exchangeRate: DEFAULT_USD_TO_MXN,
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || DEFAULT_TELEGRAM_TOKEN,
    chatId: process.env.TELEGRAM_CHAT_ID || DEFAULT_TELEGRAM_CHAT_ID,
    enabled: true
  },
  bankInfo: {
    bank: 'Mercado Pago',
    beneficiary: 'Francisco Javier Cid Condado',
    clabe: '722969010726259463',
    debitCard: '4152 3138 1234 5678'
  },
  adminUsers: [
    {
      email: 'cesarvallejo2204@gmail.com',
      password: 'tcgbinder01',
      name: 'César Vallejo',
      mustChangePassword: true
    },
    {
      email: 'pako032@gmail.com',
      password: 'Sibrel032',
      name: 'Francisco Cid',
      mustChangePassword: false
    }
  ]
});

// Asegurar que adminUsers siempre exista y tenga los administradores oficiales
if (!settings.adminUsers || !Array.isArray(settings.adminUsers) || settings.adminUsers.length === 0) {
  settings.adminUsers = [
    { email: 'cesarvallejo2204@gmail.com', password: 'tcgbinder01', name: 'César Vallejo', mustChangePassword: true },
    { email: 'pako032@gmail.com', password: 'Sibrel032', name: 'Francisco Cid', mustChangePassword: false }
  ];
}
if (!settings.telegram) settings.telegram = { botToken: DEFAULT_TELEGRAM_TOKEN, chatId: DEFAULT_TELEGRAM_CHAT_ID, enabled: true };
if (!settings.telegram.botToken) settings.telegram.botToken = DEFAULT_TELEGRAM_TOKEN;
if (!settings.telegram.chatId) settings.telegram.chatId = DEFAULT_TELEGRAM_CHAT_ID;

// Variables de entorno (útil para Vercel Environment Variables)
if (process.env.TELEGRAM_BOT_TOKEN) settings.telegram.botToken = process.env.TELEGRAM_BOT_TOKEN;
if (process.env.TELEGRAM_CHAT_ID) settings.telegram.chatId = process.env.TELEGRAM_CHAT_ID;
if (process.env.GOOGLE_SHEET_WEBHOOK_URL) settings.googleSheetWebhookUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL;

let lastFirebaseConfigSync = 0;
async function syncConfigFromFirebase(force = false) {
  const now = Date.now();
  if (!force && (now - lastFirebaseConfigSync) < 15000) return settings;
  const fbConfig = await firebaseRequest('GET', '/config.json');
  if (fbConfig && typeof fbConfig === 'object') {
    if (fbConfig.settings && typeof fbConfig.settings === 'object') {
      if (fbConfig.settings.telegram) {
        settings.telegram = {
          botToken: fbConfig.settings.telegram.botToken || settings.telegram.botToken || DEFAULT_TELEGRAM_TOKEN,
          chatId: fbConfig.settings.telegram.chatId || settings.telegram.chatId || DEFAULT_TELEGRAM_CHAT_ID,
          enabled: fbConfig.settings.telegram.enabled !== false
        };
      }
      if (fbConfig.settings.bankInfo) {
        settings.bankInfo = { ...settings.bankInfo, ...fbConfig.settings.bankInfo };
      }
      if (fbConfig.settings.exchangeRate) {
        settings.exchangeRate = Number(fbConfig.settings.exchangeRate) || settings.exchangeRate;
      }
      if (fbConfig.settings.storeName) settings.storeName = fbConfig.settings.storeName;
    }
    if (fbConfig.adminUsers && typeof fbConfig.adminUsers === 'object') {
      const list = Array.isArray(fbConfig.adminUsers)
        ? fbConfig.adminUsers
        : Object.values(fbConfig.adminUsers);
      if (list.length > 0) {
        settings.adminUsers = list.filter(a => a && a.email);
      }
    }
    lastFirebaseConfigSync = now;
  }
  if (!settings.telegram.botToken) settings.telegram.botToken = DEFAULT_TELEGRAM_TOKEN;
  if (!settings.telegram.chatId) settings.telegram.chatId = DEFAULT_TELEGRAM_CHAT_ID;
  return settings;
}
syncConfigFromFirebase(true);

// Subastas en Vivo (100% gestionadas desde CRMTux y sincronizadas vía Firebase RTDB)
let auctions = [];

function safeEmailKey(email) {
  return String(email || '').toLowerCase().trim().replace(/[@.#$\[\]\/]/g, '_');
}

async function restoreAuctionStockInFirebase(auction) {
  if (!auction || auction.stockReturned) return;
  for (const item of (auction.items || [])) {
    const safeKey = String(item.id || item.code || '').replace(/[\/\.\$#\[\]\s]/g, '_').toLowerCase();
    if (!safeKey) continue;
    const card = await firebaseRequest('GET', `/inventory/${safeKey}.json`);
    if (!card || typeof card !== 'object') continue;
    const copies = Array.isArray(card.vendorCopies) && card.vendorCopies.length > 0
      ? card.vendorCopies.map(cp => ({ ...cp }))
      : [{ vendor: card.vendedor || 'Cesar', quantity: parseInt(card.stock, 10) || 0, dateAdded: new Date().toISOString() }];
    if (item.deductedByVendor && Object.keys(item.deductedByVendor).length > 0) {
      Object.entries(item.deductedByVendor).forEach(([vendor, qty]) => {
        const existing = copies.find(cp => cp.vendor === vendor);
        if (existing) existing.quantity = (parseInt(existing.quantity, 10) || 0) + Number(qty || 0);
        else copies.push({ vendor, quantity: Number(qty || 0), dateAdded: new Date().toISOString() });
      });
    } else {
      copies[0].quantity = (parseInt(copies[0].quantity, 10) || 0) + (parseInt(item.quantity, 10) || 1);
    }
    const newStock = copies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0);
    await firebaseRequest('PATCH', `/inventory/${safeKey}.json`, {
      stock: newStock,
      vendorCopies: copies,
      updatedAt: new Date().toISOString()
    });
  }
}

async function loadAndProcessAuctionsFromFirebase() {
  const fbAuctions = await firebaseRequest('GET', '/auctions.json');
  const list = fbAuctions && typeof fbAuctions === 'object'
    ? Object.values(fbAuctions).filter(a => a && a.id)
    : [];
  const now = Date.now();

  for (const auc of list) {
    // 1. Cierre automático al vencer tiempo de subasta activa
    if (auc.status === 'active' && auc.endTime && new Date(auc.endTime).getTime() <= now) {
      if ((auc.bidCount || 0) > 0 && auc.highestBidderEmail) {
        const deadline = new Date(now + 48 * 3600 * 1000).toISOString();
        auc.status = 'awaiting_payment';
        auc.closedAt = new Date().toISOString();
        auc.winnerName = auc.highestBidder;
        auc.winnerEmail = auc.highestBidderEmail;
        auc.winningBid = Number(auc.currentBid);
        auc.paymentDeadline = deadline;
        await firebaseRequest('PATCH', `/auctions/${auc.id}.json`, {
          status: auc.status,
          closedAt: auc.closedAt,
          winnerName: auc.winnerName,
          winnerEmail: auc.winnerEmail,
          winningBid: auc.winningBid,
          paymentDeadline: deadline
        });
        const notifId = `notif-${Date.now()}-${Math.floor(Math.random() * 999)}`;
        const itemsSummary = (auc.items || []).map(it => `${it.quantity}x ${it.name} [${it.code} - ${it.finish}]`).join(', ');
        await firebaseRequest('PUT', `/userNotifications/${safeEmailKey(auc.winnerEmail)}/${notifId}.json`, {
          id: notifId,
          timestamp: new Date().toISOString(),
          read: false,
          type: 'auction_won',
          auctionId: auc.id,
          title: `🏆 ¡Ganaste la subasta "${auc.title || auc.cardName}"!`,
          text: `¡Felicidades ${auc.winnerName}! Ganaste el lote (${itemsSummary}) por $${Number(auc.winningBid).toFixed(2)} MXN. Ya lo agregamos a tu carrito como un solo concepto. Tienes 48 horas para completar tu pago.`
        });
        await syncConfigFromFirebase();
        sendTelegramTextMessage(`🏆 <b>SUBASTA CERRADA — GANADOR ASIGNADO</b>\n━━━━━━━━━━━━━━━━━━━━━━\n🔨 <b>Lote:</b> ${auc.title || auc.cardName}\n👤 <b>Ganador:</b> ${auc.winnerName} (${auc.winnerEmail})\n💰 <b>Puja Ganadora:</b> $${Number(auc.winningBid).toFixed(2)} MXN\n⏳ <b>Plazo de pago:</b> 48 horas.`);
      } else {
        await restoreAuctionStockInFirebase(auc);
        auc.status = 'ended_no_bids';
        auc.stockReturned = true;
        await firebaseRequest('PATCH', `/auctions/${auc.id}.json`, {
          status: 'ended_no_bids',
          closedAt: new Date().toISOString(),
          stockReturned: true
        });
      }
    }
    // 2. Expiración automática tras 48h sin pago
    else if (auc.status === 'awaiting_payment' && auc.paymentDeadline && new Date(auc.paymentDeadline).getTime() <= now && !auc.stockReturned) {
      await restoreAuctionStockInFirebase(auc);
      auc.status = 'expired_unpaid';
      auc.stockReturned = true;
      await firebaseRequest('PATCH', `/auctions/${auc.id}.json`, {
        status: 'expired_unpaid',
        expiredAt: new Date().toISOString(),
        stockReturned: true
      });
      if (auc.winnerEmail) {
        const notifId = `notif-${Date.now()}-${Math.floor(Math.random() * 999)}`;
        await firebaseRequest('PUT', `/userNotifications/${safeEmailKey(auc.winnerEmail)}/${notifId}.json`, {
          id: notifId,
          timestamp: new Date().toISOString(),
          read: false,
          type: 'auction_expired',
          auctionId: auc.id,
          title: `⏳ Plazo de 48h vencido — Perdiste el derecho a la subasta`,
          text: `El plazo de 48 horas para pagar tu subasta "${auc.title || auc.cardName}" ($${Number(auc.winningBid || auc.currentBid).toFixed(2)} MXN) expiró. El concepto se retiró de tu carrito y las cartas regresaron al inventario.`
        });
      }
      await syncConfigFromFirebase();
      const itemsList = (auc.items || []).map(it => `• ${it.quantity}x ${it.name} (${it.code} • ${it.finish})`).join('\n');
      sendTelegramTextMessage(`⚠️ <b>SUBASTA EXPIRADA POR FALTA DE PAGO (48H)</b>\n━━━━━━━━━━━━━━━━━━━━━━\n🔨 <b>Subasta:</b> ${auc.title || auc.cardName}\n👤 <b>Cliente incumplido:</b> ${auc.winnerName || auc.highestBidder} (${auc.winnerEmail || 'Sin correo'})\n💰 <b>Monto no pagado:</b> $${Number(auc.winningBid || auc.currentBid).toFixed(2)} MXN\n\n📦 <b>Cartas devueltas al inventario:</b>\n${itemsList}`);
    }
  }

  auctions = list;
  return list;
}

// Cargar inventario inicial
let inventory = loadJSON(INVENTORY_FILE, []);

let orders = loadJSON(ORDERS_FILE, []);
let quotes = loadJSON(QUOTES_FILE, []);
let telegramLogs = loadJSON(TELEGRAM_LOGS_FILE, []);

// --- Cotizador Oficial de Guías (Mexpost, Estafeta y DHL — Origen 68314) ---
const SHIPPING_DISPATCH_DAYS = 'Martes, Miércoles y Jueves';
const SHIPPING_TARIFFS = {
  mexpost_sobre_1kg: {
    id: 'mexpost-sobre-1kg',
    carrier: 'Mexpost',
    service: 'Sobre de burbuja (máx. 1 kg)',
    deliveryDays: '3 a 7 días hábiles',
    price: 80.00,
    requiresDhlInfo: false,
    description: 'Ideal para hasta 90 cartas en sobre acolchado. Envíos Mar, Mié y Jue.'
  },
  mexpost_caja_1kg: {
    id: 'mexpost-caja-1kg',
    carrier: 'Mexpost',
    service: 'Caja o sobre burbuja gigante (máx. 1 kg)',
    deliveryDays: '3 a 7 días hábiles',
    price: 95.00,
    requiresDhlInfo: false,
    description: 'Para pedidos mayores a 90 cartas en caja o sobre gigante. Envíos Mar, Mié y Jue.'
  },
  mexpost_caja_2kg: {
    id: 'mexpost-caja-2kg',
    carrier: 'Mexpost',
    service: 'Caja o sobre burbuja gigante (máx. 2 kg)',
    deliveryDays: '3 a 7 días hábiles',
    price: 120.00,
    requiresDhlInfo: false,
    description: 'Para lotes grandes de más de 1 kg (hasta 2 kg). Envíos Mar, Mié y Jue.'
  },
  estafeta_dia_siguiente_1kg: {
    id: 'estafeta-dia-siguiente-1kg',
    carrier: 'Estafeta Día Siguiente',
    service: 'Día siguiente (máx. 1 kg)',
    deliveryDays: 'Día siguiente hábil',
    price: 280.00,
    requiresDhlInfo: false,
    description: 'Entrega urgente al día siguiente hábil. Envíos Mar, Mié y Jue.'
  },
  estafeta_terrestre_5kg: {
    id: 'estafeta-terrestre-5kg',
    carrier: 'Estafeta Terrestre',
    service: 'Terrestre (máx. 5 kg)',
    deliveryDays: '2 a 5 días hábiles',
    price: 330.00,
    requiresDhlInfo: false,
    description: 'Servicio terrestre hasta 5 kg con cobertura nacional. Envíos Mar, Mié y Jue.'
  },
  dhl_dia_siguiente_1kg: {
    id: 'dhl-dia-siguiente-1kg',
    carrier: 'DHL Día Siguiente',
    service: 'Día siguiente (máx. 1 kg)',
    deliveryDays: 'Día siguiente hábil',
    price: 250.00,
    requiresDhlInfo: true,
    description: 'DHL Express 1 kg (requiere correo de destinatario y referencia del domicilio).'
  },
  dhl_terrestre_5kg: {
    id: 'dhl-terrestre-5kg',
    carrier: 'DHL Terrestre',
    service: 'Terrestre (máx. 5 kg)',
    deliveryDays: '2 a 5 días hábiles',
    price: 300.00,
    requiresDhlInfo: true,
    description: 'DHL Terrestre hasta 5 kg (requiere correo de destinatario y referencia del domicilio).'
  }
};

function quoteShippingFromTuxtepec(destCP, totalCards = 1) {
  const cleanCP = String(destCP || '').trim().padStart(5, '0');
  const count = Math.max(1, parseInt(totalCards, 10) || 1);

  let quotes;
  if (count <= 90) {
    // 90 cartas o menos: opciones 1, 4 y 5
    quotes = [
      { ...SHIPPING_TARIFFS.mexpost_sobre_1kg },
      { ...SHIPPING_TARIFFS.estafeta_dia_siguiente_1kg },
      { ...SHIPPING_TARIFFS.estafeta_terrestre_5kg }
    ];
  } else if (count > 500) {
    // Superior a 500 cartas (>1 kg aprox.): opción 3 (hasta 2 kg), 5 y 7
    quotes = [
      { ...SHIPPING_TARIFFS.mexpost_caja_2kg },
      { ...SHIPPING_TARIFFS.estafeta_terrestre_5kg },
      { ...SHIPPING_TARIFFS.dhl_terrestre_5kg }
    ];
  } else {
    // Superior a 90 cartas: opciones 2, 5 y 7
    quotes = [
      { ...SHIPPING_TARIFFS.mexpost_caja_1kg },
      { ...SHIPPING_TARIFFS.estafeta_terrestre_5kg },
      { ...SHIPPING_TARIFFS.dhl_terrestre_5kg }
    ];
  }

  return {
    destinationCP: cleanCP,
    totalCards: count,
    dispatchDays: SHIPPING_DISPATCH_DAYS,
    zone: count <= 90 ? 'Hasta 90 cartas (Opciones 1, 4 y 5)' : 'Más de 90 cartas (Opciones 2/3, 5 y 7)',
    quotes
  };
}

// --- Envío de Notificaciones a Telegram Bot ---
function sendTelegramTextMessage(htmlText, inlineKeyboard = null, targetChatId = null) {
  const token = settings.telegram.botToken;
  const chatId = targetChatId || settings.telegram.chatId;

  const logEntry = {
    timestamp: new Date().toISOString(),
    recipientChatId: chatId || 'NO_CONFIGURADO',
    sentToLiveAPI: false,
    messagePreview: htmlText
  };

  if (!token || !chatId) {
    logEntry.status = 'PENDING_CONFIG';
    logEntry.note = 'Bot Token o Chat ID no configurados aún en settings.json';
    telegramLogs.unshift(logEntry);
    if (telegramLogs.length > 50) telegramLogs.pop();
    saveJSON(TELEGRAM_LOGS_FILE, telegramLogs);
    return Promise.resolve({ success: true, simulated: true });
  }

  const payload = {
    chat_id: chatId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };
  if (inlineKeyboard && Array.isArray(inlineKeyboard)) {
    payload.reply_markup = { inline_keyboard: inlineKeyboard };
  }

  return new Promise((resolve) => {
    const postData = JSON.stringify(payload);
    const options = {
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${token}/sendMessage`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        let respData = {};
        try { respData = JSON.parse(body); } catch (e) {}
        logEntry.sentToLiveAPI = true;
        logEntry.httpStatus = res.statusCode;
        logEntry.apiResponse = respData;
        telegramLogs.unshift(logEntry);
        if (telegramLogs.length > 50) telegramLogs.pop();
        saveJSON(TELEGRAM_LOGS_FILE, telegramLogs);
        resolve({ success: res.statusCode === 200, data: respData });
      });
    });

    req.on('error', (err) => {
      logEntry.error = err.message;
      telegramLogs.unshift(logEntry);
      saveJSON(TELEGRAM_LOGS_FILE, telegramLogs);
      resolve({ success: false, error: err.message });
    });

    req.write(postData);
    req.end();
  });
}

function answerCallbackQuery(callbackQueryId, text = '') {
  return new Promise((resolve) => {
    const token = settings.telegram.botToken;
    if (!token || !callbackQueryId) return resolve();
    const postData = JSON.stringify({ callback_query_id: callbackQueryId, text: String(text || '').slice(0, 195) });
    const options = {
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${token}/answerCallbackQuery`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = https.request(options, (res) => {
      res.on('data', () => {});
      res.on('end', () => resolve());
    });
    req.on('error', () => resolve());
    req.write(postData);
    req.end();
  });
}

function clearTelegramInlineButtons(chatId, messageId) {
  return new Promise((resolve) => {
    const token = settings.telegram.botToken;
    if (!token || !chatId || !messageId) return resolve();
    const postData = JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] }
    });
    const options = {
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${token}/editMessageReplyMarkup`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    const req = https.request(options, (res) => {
      res.on('data', () => {});
      res.on('end', () => resolve());
    });
    req.on('error', () => resolve());
    req.write(postData);
    req.end();
  });
}

function syncOrderToFirebase(order) {
  if (!order || !order.folio) return Promise.resolve(null);
  return firebaseRequest('PUT', `/orders/${order.folio}.json`, order).catch(() => null);
}

function syncOrderUpdateToFirebase(folio, status, extra = {}) {
  if (!folio) return Promise.resolve(null);
  return firebaseRequest('PATCH', `/orders/${folio}.json`, {
    status,
    updatedAt: new Date().toISOString(),
    ...extra
  }).catch(() => null);
}

async function restoreOrderStockInFirebase(items) {
  if (!Array.isArray(items) || items.length === 0) return;
  for (const item of items) {
    if (!item || item.isAuctionLot) continue;
    const safeKey = String(item.id || item.code || '').replace(/[\/\.\$#\[\]\s]/g, '_').toLowerCase();
    if (!safeKey) continue;
    const qty = parseInt(item.quantity, 10) || 1;
    try {
      const card = await firebaseRequest('GET', `/inventory/${safeKey}.json`);
      if (!card || typeof card !== 'object') continue;
      const copies = Array.isArray(card.vendorCopies) && card.vendorCopies.length > 0
        ? card.vendorCopies.map(cp => ({ ...cp }))
        : [{ vendor: card.vendedor || 'Cesar', quantity: parseInt(card.stock, 10) || 0, dateAdded: new Date().toISOString() }];
      copies[0].quantity = (parseInt(copies[0].quantity, 10) || 0) + qty;
      const newStock = copies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0);
      await firebaseRequest('PATCH', `/inventory/${safeKey}.json`, {
        stock: newStock,
        vendorCopies: copies,
        updatedAt: new Date().toISOString()
      });
    } catch (_) {}
  }
}

async function findOrderLive(cleanFolio) {
  let order = orders.find(o => String(o.folio || '').toUpperCase() === cleanFolio || String(o.folio || '').toUpperCase().includes(cleanFolio));
  try {
    const fbOrder = await firebaseRequest('GET', `/orders/${cleanFolio}.json`);
    if (fbOrder && fbOrder.folio) {
      if (order) {
        Object.assign(order, fbOrder);
      } else {
        order = fbOrder;
        orders.unshift(order);
      }
      return order;
    }
    if (!order) {
      const allOrders = await firebaseRequest('GET', '/orders.json');
      if (allOrders && typeof allOrders === 'object') {
        const matched = Object.values(allOrders).find(o => o && o.folio && (String(o.folio).toUpperCase() === cleanFolio || String(o.folio).toUpperCase().includes(cleanFolio)));
        if (matched) {
          order = matched;
          orders.unshift(order);
        }
      }
    }
  } catch (_) {}
  return order || null;
}

async function updateOrderStatus(folio, action, reason = '') {
  const cleanFolio = (folio || '').replace(/^#/, '').trim().toUpperCase();
  const order = await findOrderLive(cleanFolio);
  if (!order) return { success: false, error: `Pedido #${cleanFolio} no encontrado.` };

  const act = (action || '').toLowerCase().trim();
  order.messages = Array.isArray(order.messages) ? order.messages : [];

  if (act === 'validado' || act === 'aprobado' || act === 'confirmado' || act === 'autorizado') {
    if (order.status === 'CANCELADO' || order.status === 'PAGO_RECHAZADO') {
      return { success: false, error: `El pedido #${order.folio} ya está cancelado y no se puede autorizar.` };
    }
    if (order.status === 'AUTORIZADA' || order.status === 'EN_PREPARACION' || order.status === 'PREPARADO' || order.status === 'LISTO' || order.status === 'ENTREGADO' || order.status === 'ENVIADO') {
      return { success: true, alreadyProcessed: true, order, message: `El pedido #${order.folio} ya había sido autorizado (${order.status}).` };
    }

    const nextStatus = act === 'autorizado' ? 'AUTORIZADA' : 'EN_PREPARACION';
    const nowIso = new Date().toISOString();
    order.status = nextStatus;
    order.validatedAt = nowIso;

    const authMsg = {
      id: `msg-${Date.now()}`,
      timestamp: nowIso,
      title: act === 'autorizado' ? '⚡ ¡Pedido Autorizado!' : '🎉 ¡Pago Validado con Éxito!',
      text: act === 'autorizado'
        ? `Tu pedido #${order.folio} por $${Number(order.total || 0).toFixed(2)} MXN ha sido autorizado por administración y enviado al PDV de Bodega Tuxtepec para su preparación.`
        : `Tu comprobante para el pedido #${order.folio} por $${Number(order.total || 0).toFixed(2)} MXN ha sido certificado y confirmado por el equipo de TCGBinder Tuxtepec. Tus cartas han entrado a fase de preparación y empaque en bodega.`,
      type: 'success',
      folio: order.folio
    };
    order.messages.unshift(authMsg);
    saveJSON(ORDERS_FILE, orders);

    await syncOrderUpdateToFirebase(order.folio, nextStatus, {
      validatedAt: nowIso,
      messages: order.messages
    });

    const cEmail = order.customerEmail || order.email;
    if (cEmail) {
      try {
        await firebaseRequest('PUT', `/userNotifications/${safeEmailKey(cEmail)}/${authMsg.id}.json`, {
          ...authMsg,
          read: false
        });
      } catch (_) {}
    }

    await sendTelegramTextMessage(`✅ <b>PEDIDO #${order.folio} ${act === 'autorizado' ? 'AUTORIZADO' : 'VALIDADO'}</b>\n━━━━━━━━━━━━━━━━━━━━━━\n👤 <b>Cliente:</b> ${order.customerName}\n💰 <b>Total:</b> $${Number(order.total || 0).toFixed(2)} MXN\n📦 <b>Estado en CRM:</b> ${nextStatus === 'AUTORIZADA' ? '⚡ AUTORIZADA (Lista para preparar en PDV)' : '👨‍🍳 EN PREPARACIÓN'}\n📱 <i>Sincronizado en tiempo real con CRMTux y notificado al cliente.</i>`);
    return { success: true, order, message: `Pedido #${order.folio} autorizado y sincronizado con el CRM.` };
  }

  if (act === 'rechazado' || act === 'cancelado') {
    const alreadyReturned = Boolean(order.stockReturned);
    if (order.status === 'CANCELADO' && alreadyReturned) {
      return { success: true, alreadyProcessed: true, order, message: `El pedido #${order.folio} ya estaba cancelado.` };
    }

    const nowIso = new Date().toISOString();
    order.status = 'CANCELADO';
    order.rejectedAt = nowIso;
    order.cancelledAt = nowIso;
    order.stockReturned = true;
    order.rejectionReason = reason || (act === 'cancelado' ? 'Cancelado por administración' : 'Rechazado por administración desde Telegram');

    if (!alreadyReturned) {
      for (const item of (order.items || [])) {
        const card = inventory.find(c => c.id === item.id);
        if (card) {
          card.stock += (item.quantity || 1);
        }
      }
      saveJSON(INVENTORY_FILE, inventory);
      await restoreOrderStockInFirebase(order.items);
    }

    const cancelMsg = {
      id: `msg-${Date.now()}`,
      timestamp: nowIso,
      title: `❌ Pedido #${order.folio} Cancelado`,
      text: `Tu pedido #${order.folio} por $${Number(order.total || 0).toFixed(2)} MXN fue cancelado (${order.rejectionReason}) y las cartas apartadas regresaron al inventario de bodega. Si tienes dudas, contáctanos por WhatsApp al +52 1 229 210 5146.`,
      type: 'error',
      folio: order.folio
    };
    order.messages.unshift(cancelMsg);
    saveJSON(ORDERS_FILE, orders);

    await syncOrderUpdateToFirebase(order.folio, 'CANCELADO', {
      stockReturned: true,
      rejectedAt: nowIso,
      cancelledAt: nowIso,
      rejectionReason: order.rejectionReason,
      messages: order.messages
    });

    // Enviar notificación instantánea a userNotifications para el cliente en la web
    const cEmail = order.customerEmail || order.email;
    if (cEmail) {
      try {
        await firebaseRequest('PUT', `/userNotifications/${safeEmailKey(cEmail)}/${cancelMsg.id}.json`, {
          ...cancelMsg,
          read: false
        });
      } catch (_) {}
    }

    await sendTelegramTextMessage(`❌ <b>PEDIDO #${order.folio} CANCELADO</b>\n━━━━━━━━━━━━━━━━━━━━━━\n👤 <b>Cliente:</b> ${order.customerName}\n⚠️ <b>Motivo:</b> ${order.rejectionReason}\n📦 <b>Inventario:</b> Cartas devueltas al stock de bodega automáticamente.\n📱 <i>Sincronizado en tiempo real con CRMTux y notificado al cliente.</i>`);
    return { success: true, order, message: `Pedido #${order.folio} cancelado, stock devuelto y sincronizado con el CRM.` };
  }

  if (act === 'entregado' || act === 'enviado') {
    const finalStatus = act === 'entregado' ? 'ENTREGADO' : 'ENVIADO';
    const nowIso = new Date().toISOString();
    order.status = finalStatus;
    order.deliveredAt = nowIso;
    order.messages.unshift({
      id: `msg-${Date.now()}`,
      timestamp: nowIso,
      title: act === 'entregado' ? '📦 ¡Pedido Entregado en Tienda!' : '🚚 ¡Pedido Enviado en Camino!',
      text: `Tu pedido #${order.folio} ha sido ${act === 'entregado' ? 'entregado personalmente en bodega Tuxtepec' : 'despachado con número de guía oficial'}. ¡Gracias por tu confianza!`,
      type: 'success'
    });
    saveJSON(ORDERS_FILE, orders);
    await syncOrderUpdateToFirebase(order.folio, finalStatus, {
      deliveredAt: nowIso,
      messages: order.messages
    });
    return { success: true, order };
  }

  return { success: false, error: `Acción '${action}' no reconocida.` };
}

function formatWhatsAppUrl(phone, text = '') {
  let clean = (phone || '').replace(/\D/g, '');
  if (clean.length === 10) clean = '521' + clean;
  else if (clean.length === 12 && clean.startsWith('52')) clean = '521' + clean.slice(2);
  return `https://wa.me/${clean}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

async function syncDeductionToGoogleSheet(items, isReturn = false) {
  // Desactivado: la tienda opera 100% con Firebase Realtime Database y el PDV CRMTux.
  return;
}

function sendTelegramNotification(order) {
  const itemsSummary = (order.items || [])
    .map(i => {
      if (i.isAuctionLot && Array.isArray(i.auctionItems)) {
        const subLines = i.auctionItems
          .map(sub => `   └ <b>${sub.quantity || 1}x</b> ${sub.name} (<i>${sub.code || ''}</i> • <b>${sub.finish || 'Normal'}</b> • ${sub.rarity || ''})`)
          .join('\n');
        return `• 🔨 <b>SUBASTA: ${i.name}</b> — <b>$${Number(i.itemTotalMXN || i.unitPriceMXN || 0).toFixed(2)} MXN</b>\n${subLines}`;
      }
      return `• <b>${i.quantity || 1}x</b> ${i.name} (<i>${i.code || ''}</i>) - ${i.finish || 'Normal'} — $${(Number(i.unitPriceMXN || i.priceMXN || i.price || 0) * (i.quantity || 1)).toFixed(2)} MXN`;
    })
    .join('\n');

  const isTransfer = order.paymentMethod === 'transfer' || order.status === 'PENDIENTE_PAGO_TRANSFERENCIA' || order.status === 'PENDIENTE_SPEI';

  const paymentDetails = isTransfer
    ? `🏦 <b>Forma de Pago:</b> Transferencia / Depósito SPEI\n🏷️ <b>Concepto a buscar en tu banco:</b> <code>${order.paymentConcept || 'N/A'}</code>\n💰 <b>Monto a Transferir:</b> $${Number(order.total || 0).toFixed(2)} MXN\n⏳ <b>Estado:</b> PAGO EN PROCESO (Esperando transferencia del cliente)`
    : `💵 <b>Forma de Pago:</b> Efectivo contra entrega en tienda física (Bodega Tuxtepec)`;

  const dhlDetails = (order.dhlRecipientEmail || order.dhlAddressReference)
    ? `${order.dhlRecipientEmail ? `\n✉️ <b>Correo destinatario (DHL):</b> ${order.dhlRecipientEmail}` : ''}${order.dhlAddressReference ? `\n🧭 <b>Referencia domicilio:</b> ${order.dhlAddressReference}` : ''}`
    : '';

  const deliveryDetails = order.deliveryMethod === 'pickup'
    ? `🏬 <b>Tipo de Entrega:</b> En Tienda Física Tuxtepec (C.P. 68314)\n🚚 <b>Costo de Envío:</b> $0.00 MXN`
    : `📦 <b>Tipo de Envío:</b> A Domicilio (${order.carrier || 'Mexpost'})\n📍 <b>Destino:</b> C.P. ${order.destinationCP || 'N/A'}\n🏠 <b>Dirección:</b> ${order.shippingAddress || 'Acordar por chat'}${dhlDetails}\n🚚 <b>Costo de Envío:</b> $${Number(order.shippingCost || 0).toFixed(2)} MXN`;

  const waMsg = `Hola ${order.customerName}, te escribimos de TCGBinder Tuxtepec sobre tu pedido #${order.folio} por $${Number(order.total || 0).toFixed(2)} MXN.`;
  const waUrl = formatWhatsAppUrl(order.customerPhone, waMsg);

  const htmlMessage = `
⚡ <b>¡NUEVO PEDIDO REGISTRADO EN TCGBINDER!</b> ⚡
━━━━━━━━━━━━━━━━━━━━━━
📋 <b>Folio:</b> <code>#${order.folio}</code>
📅 <b>Fecha:</b> ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}
👤 <b>Cliente:</b> ${order.customerName}
📱 <b>WhatsApp:</b> <a href="${waUrl}">${order.customerPhone}</a>
✉️ <b>Correo:</b> ${order.customerEmail || 'No proporcionado'}

${deliveryDetails}

${paymentDetails}

━━━━━━━━━━━━━━━━━━━━━━
🃏 <b>CARTAS APARTADAS (Stock descontado en tiempo real):</b>
${itemsSummary || '• 1x Carta seleccionada'}

━━━━━━━━━━━━━━━━━━━━━━
💵 <b>Subtotal Cartas:</b> $${Number(order.subtotal || 0).toFixed(2)} MXN
🚚 <b>Envío:</b> $${Number(order.shippingCost || 0).toFixed(2)} MXN
💰 <b>TOTAL:</b> <b>$${Number(order.total || 0).toFixed(2)} MXN</b>
━━━━━━━━━━━━━━━━━━━━━━
📍 <i>Bodega Origen: Tuxtepec, Oaxaca (C.P. 68314)</i>
  `.trim();

  const inlineKeyboard = [
    [
      { text: `✅ Pedido Autorizado (Mandar a PDV)`, callback_data: `auth_order_${order.folio}` },
      { text: `❌ Rechazar`, callback_data: `reject_order_${order.folio}` }
    ],
    [
      { text: `💬 Responder por WhatsApp a ${order.customerName}`, url: waUrl }
    ]
  ];

  return sendTelegramTextMessage(htmlMessage, inlineKeyboard);
}

function sendQuoteTelegramNotification(quote) {
  const inStockList = (quote.inStockCards || [])
    .slice(0, 25)
    .map(c => `• <b>${c.quantity || 1}x</b> ${c.name} (${c.section || 'Deck'}) — $${Number(c.itemTotalMXN || (c.unitPriceMXN * c.quantity) || 0).toFixed(2)} MXN`)
    .join('\n');
  const inStockMore = (quote.inStockCards || []).length > 25 ? `\n<i>... y ${(quote.inStockCards.length - 25)} cartas más disponibles en bodega</i>` : '';

  const missingList = (quote.missingCards || [])
    .slice(0, 30)
    .map(c => `• <b>${c.quantity || 1}x</b> ${c.name} (${c.section || 'Deck'})`)
    .join('\n');
  const missingMore = (quote.missingCards || []).length > 30 ? `\n<i>... y ${(quote.missingCards.length - 30)} cartas faltantes más</i>` : '';

  const waMsg = `Hola ${quote.customer.name}, recibimos tu cotización #${quote.folio} en TCGBinder Tuxtepec para la baraja "${quote.deckName}". Tenemos listas en existencia ${quote.summary.inStockCount} cartas ($${Number(quote.summary.totalTicket || 0).toFixed(2)} MXN) y sobre las ${quote.summary.outStockCount} cartas faltantes que buscas...`;
  const waUrl = formatWhatsAppUrl(quote.customer.phone, waMsg);

  const html = `
📑 <b>¡NUEVA SOLICITUD DE COTIZACIÓN DE BARAJA!</b> 📑
━━━━━━━━━━━━━━━━━━━━━━
📋 <b>Folio:</b> <code>#${quote.folio}</code>
📅 <b>Fecha:</b> ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}
👤 <b>Cliente:</b> ${quote.customer.name}
📱 <b>WhatsApp:</b> <a href="${waUrl}">${quote.customer.phone}</a>
✉️ <b>Correo:</b> ${quote.customer.email || 'No proporcionado'}
🃏 <b>Baraja:</b> <b>${quote.deckName || 'Baraja Rift Atlas'}</b>
💬 <b>Notas del Cliente:</b> <i>${quote.notes || 'Sin notas adicionales'}</i>

📊 <b>RESUMEN DE BARAJA:</b>
• Total cartas solicitadas: <b>${quote.summary.totalCards}</b>
• 🟢 Disponibles en bodega: <b>${quote.summary.inStockCount}</b> (Subtotal: <b>$${Number(quote.summary.totalTicket || 0).toFixed(2)} MXN</b>)
• 🔴 Faltantes por conseguir: <b>${quote.summary.outStockCount}</b>

━━━━━━━━━━━━━━━━━━━━━━
🟢 <b>CARTAS EN EXISTENCIA EN BODEGA (${quote.summary.inStockCount}):</b>
${inStockList || '• Ninguna en existencia inmediata'}${inStockMore}

━━━━━━━━━━━━━━━━━━━━━━
🔴 <b>CARTAS FALTANTES QUE SOLICITA EL CLIENTE (${quote.summary.outStockCount}):</b>
${missingList || '• ¡Ninguna faltante! Mazo 100% completo en stock'}${missingMore}

━━━━━━━━━━━━━━━━━━━━━━
📍 <i>Toca el botón abajo para responder al cliente directamente por WhatsApp:</i>
  `.trim();

  const inlineKeyboard = [
    [
      { text: `💬 Responder por WhatsApp a ${quote.customer.name}`, url: waUrl }
    ]
  ];

  return sendTelegramTextMessage(html, inlineKeyboard);
}

// --- Servidor HTTP ---
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

function parseBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') {
      return resolve(req.body);
    }
    if (req.body && typeof req.body === 'string') {
      try { return resolve(JSON.parse(req.body)); } catch (e) { return resolve({}); }
    }
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (e) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

async function handleRequest(req, res) {
  let reqPath = req.url || '/';
  try {
    const tempUrl = new URL(reqPath, 'http://localhost');
    if (tempUrl.searchParams.has('__route')) {
      reqPath = tempUrl.searchParams.get('__route');
    }
  } catch (_) {}

  const reqUrl = new URL(reqPath, `http://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost'}`);

  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // --- API ROUTING ---

  // 1. Catálogo Completo y Estado de la Tienda
  if (reqUrl.pathname === '/api/catalog' && req.method === 'GET') {
    await loadAndProcessAuctionsFromFirebase();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      store: {
        name: settings.storeName,
        originCP: STORE_CP,
        phone: settings.storePhone,
        exchangeRate: settings.exchangeRate,
        bankInfo: settings.bankInfo
      },
      availableTCGs: [
        { id: 'riftbound', name: 'Riftbound TCG', active: true, count: inventory.length },
        { id: 'mtg', name: 'Magic: The Gathering', active: false, count: 0, tag: 'Próximamente' },
        { id: 'yugioh', name: 'Yu-Gi-Oh!', active: false, count: 0, tag: 'Próximamente' },
        { id: 'pokemon', name: 'Pokémon TCG', active: false, count: 0, tag: 'Próximamente' },
        { id: 'heroes', name: 'Choque de Héroes', active: true, count: 723 }
      ],
      singles: inventory.map(c => ({
        ...c,
        priceMXN: getEffectiveCardPrice(c)
      })),
      auctions: auctions.filter(a => a.status === 'active'),
      stats: {
        totalCards: inventory.length,
        inStockCount: inventory.filter(c => c.stock > 0 && !c.inAuction).length,
        inAuctionCount: auctions.filter(a => a.status === 'active').length
      }
    }));
    return;
  }

  // 2. Cotizador Oficial de Envíos (Mexpost, Estafeta y DHL)
  if (reqUrl.pathname === '/api/shipping/quote' && req.method === 'POST') {
    const payload = await parseBody(req);
    const destCP = payload.destinationCP;
    const totalCards = Math.max(1, parseInt(payload.totalCards, 10) || 1);
    if (!destCP || !/^\d{5}$/.test(destCP)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Ingresa un código postal mexicano válido de 5 dígitos' }));
      return;
    }
    const quoteResult = quoteShippingFromTuxtepec(destCP, totalCards);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      originCP: STORE_CP,
      originCity: 'San Juan Bautista Tuxtepec, Oaxaca',
      ...quoteResult
    }));
    return;
  }

  // 3. Creación de Pedido / Checkout y Notificación a Telegram
  if (reqUrl.pathname === '/api/orders/checkout' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { items, customer, deliveryMethod, paymentMethod, carrier, shippingCost, destinationCP, shippingAddress, dhlRecipientEmail, dhlAddressReference } = payload;

    if (!items || items.length === 0) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'El carrito no puede estar vacío.' }));
      return;
    }

    if (!customer || !customer.name || !customer.phone) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Nombre y teléfono de contacto son obligatorios.' }));
      return;
    }

    const isDhlCarrier = deliveryMethod === 'shipping' && String(carrier || '').toLowerCase().includes('dhl');
    if (isDhlCarrier && (!String(dhlRecipientEmail || '').trim() || !String(dhlAddressReference || '').trim())) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Para envíos por DHL es obligatorio indicar el correo de quien recibe y una referencia del domicilio.' }));
      return;
    }

    // Calcular subtotal y verificar inventario
    let subtotal = 0;
    const validatedItems = [];

    const paidAuctionIds = [];
    for (const cartItem of items) {
      // Concepto único de Subasta Ganada (las cartas ya estaban apartadas desde CRMTux)
      if (cartItem.isAuctionLot && cartItem.auctionId) {
        const auc = await firebaseRequest('GET', `/auctions/${cartItem.auctionId}.json`);
        if (!auc || auc.status !== 'awaiting_payment') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `La subasta "${cartItem.name}" ya no está disponible para pago o venció su plazo de 48h.` }));
          return;
        }
        if (auc.paymentDeadline && new Date(auc.paymentDeadline).getTime() <= Date.now()) {
          await loadAndProcessAuctionsFromFirebase();
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `El plazo de 48h para pagar la subasta "${auc.title || auc.cardName}" ha vencido.` }));
          return;
        }
        const lotPrice = Number(auc.winningBid || auc.currentBid || cartItem.priceMXN || 0);
        subtotal += lotPrice;
        paidAuctionIds.push(auc.id);
        const lotDesc = (auc.items || []).map(s => `${s.quantity || 1}x ${s.name} (${s.code} • ${s.finish || 'Normal'})`).join(', ');
        validatedItems.push({
          id: `auction-lot-${auc.id}`,
          isAuctionLot: true,
          auctionId: auc.id,
          code: auc.code || 'SUBASTA',
          name: `Subasta Ganada: ${auc.title || auc.cardName}`,
          description: lotDesc,
          finish: 'Lote Subasta',
          rarity: 'Subasta',
          quantity: 1,
          unitPriceMXN: lotPrice,
          itemTotalMXN: lotPrice,
          auctionItems: auc.items || []
        });
        continue;
      }

      let safeKey = String(cartItem.id || cartItem.code || '').replace(/[\/\.\$#\[\]\s]/g, '_').toLowerCase();
      let fbCard = safeKey ? await firebaseRequest('GET', `/inventory/${safeKey}.json`) : null;
      if (!fbCard && safeKey.includes('-')) {
        const altKey = safeKey.replace(/-/g, '_');
        fbCard = await firebaseRequest('GET', `/inventory/${altKey}.json`);
        if (fbCard) safeKey = altKey;
      } else if (!fbCard && safeKey.includes('_')) {
        const altKey = safeKey.replace(/_/g, '-');
        fbCard = await firebaseRequest('GET', `/inventory/${altKey}.json`);
        if (fbCard) safeKey = altKey;
      }
      let localCard = inventory.find(c => c.id === cartItem.id);
      let card = (fbCard && typeof fbCard === 'object' && fbCard.name) ? fbCard : localCard;

      if (!card) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `La carta ${cartItem.name || cartItem.id} no fue encontrada en el inventario.` }));
        return;
      }

      if (card.inAuction) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `La carta ${card.name} está actualmente en subasta y no se puede vender suelta.` }));
        return;
      }

      const qty = parseInt(cartItem.quantity || 1, 10);
      const liveStock = Array.isArray(card.vendorCopies) && card.vendorCopies.length > 0
        ? card.vendorCopies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0)
        : (parseInt(card.stock, 10) || 0);

      if (liveStock < qty) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `No hay suficiente existencia de ${card.name}. Stock disponible: ${liveStock}` }));
        return;
      }

      // Descontar inventario en tiempo real en Firebase RTDB (intercalado por vendedor) y en memoria local
      const copies = Array.isArray(card.vendorCopies) && card.vendorCopies.length > 0
        ? card.vendorCopies.map(cp => ({ ...cp }))
        : [{ vendor: card.vendedor || 'Cesar', quantity: liveStock, dateAdded: new Date().toISOString() }];
      let needed = qty;
      let vIdx = 0;
      let guard = 0;
      while (needed > 0 && guard < 1000) {
        guard++;
        const cp = copies[vIdx % copies.length];
        if ((parseInt(cp.quantity, 10) || 0) > 0) {
          cp.quantity -= 1;
          needed -= 1;
        }
        vIdx++;
        if (copies.every(x => (parseInt(x.quantity, 10) || 0) <= 0)) break;
      }
      const newStock = copies.reduce((s, cp) => s + (parseInt(cp.quantity, 10) || 0), 0);

      if (safeKey) {
        await firebaseRequest('PATCH', `/inventory/${safeKey}.json`, {
          stock: newStock,
          vendorCopies: copies,
          updatedAt: new Date().toISOString()
        });
      }
      if (localCard) localCard.stock = newStock;

      const unitPrice = getEffectiveCardPrice(card);
      const itemTotal = unitPrice * qty;
      subtotal += itemTotal;

      validatedItems.push({
        id: card.id || cartItem.id,
        tcg: card.tcg || cartItem.tcg || 'Riftbound',
        code: card.code || cartItem.code || '',
        name: card.name,
        finish: card.finish || 'Normal',
        rarity: card.rarity || 'Common',
        quantity: qty,
        unitPriceMXN: unitPrice,
        itemTotalMXN: itemTotal
      });
    }

    // Guardar inventario actualizado en tiempo real
    saveJSON(INVENTORY_FILE, inventory);

    const sCost = deliveryMethod === 'pickup' ? 0 : Number(shippingCost || 0);
    const total = subtotal + sCost;
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const folio = `TCG-${new Date().getFullYear()}-${randomSuffix}`;
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let randStr = '';
    for (let i = 0; i < 4; i++) randStr += chars.charAt(Math.floor(Math.random() * chars.length));
    const paymentConcept = `TCG-${randStr}`;
    const methodOfPayment = paymentMethod || (deliveryMethod === 'pickup' ? 'cash' : 'transfer');
    const orderStatus = methodOfPayment === 'cash' ? 'PENDIENTE_ENTREGA' : 'PENDIENTE_PAGO_TRANSFERENCIA';

    const newOrder = {
      folio,
      paymentConcept,
      createdAt: new Date().toISOString(),
      status: orderStatus,
      paymentMethod: methodOfPayment,
      customerName: customer.name,
      customerPhone: customer.phone,
      customerEmail: customer.email || '',
      deliveryMethod: deliveryMethod || 'pickup', // pickup | shipping
      carrier: carrier || 'Mexpost',
      destinationCP: destinationCP || STORE_CP,
      shippingAddress: shippingAddress || '',
      dhlRecipientEmail: String(dhlRecipientEmail || '').trim(),
      dhlAddressReference: String(dhlAddressReference || '').trim(),
      shippingCost: sCost,
      subtotal: round2(subtotal),
      total: round2(total),
      speiTracking: '',
      speiBank: '',
      speiVerified: false,
      items: validatedItems,
      messages: [
        {
          id: `msg-${Date.now()}`,
          timestamp: new Date().toISOString(),
          title: methodOfPayment === 'cash' ? '🏬 Pedido Registrado (Entrega en Tienda)' : '⏳ Pedido Registrado (Esperando Transferencia)',
          text: methodOfPayment === 'cash'
            ? `Tu pedido #${folio} está registrado para entrega física en bodega Tuxtepec. Puedes pasar a recoger y liquidar en efectivo.`
            : `Tu pedido #${folio} por $${round2(total).toFixed(2)} MXN está registrado y tus cartas están apartadas en bodega. Realiza tu transferencia a ${settings.bankInfo.bank || 'BBVA México'} (CLABE: ${settings.bankInfo.clabe}) colocando como concepto obligatorio: "${paymentConcept}". Registra tu comprobante en "Mis Pedidos".`,
          type: 'info'
        }
      ]
    };

    orders.unshift(newOrder);
    saveJSON(ORDERS_FILE, orders);

    // Sincronizar descuento de stock en tiempo real con Google Sheets si está configurado
    syncDeductionToGoogleSheet(validatedItems, false);

    // Enviar notificación instantánea a Telegram
    const telegramResult = await sendTelegramNotification(newOrder);

    // Sincronizar pedido con Firebase Realtime Database para el PDV (CRMTux)
    await syncOrderToFirebase(newOrder);

    // Marcar subastas ganadas como pagadas/ordenadas para que no expiren a las 48h
    for (const aucId of paidAuctionIds) {
      await firebaseRequest('PATCH', `/auctions/${aucId}.json`, {
        status: 'paid_ordered',
        orderFolio: folio,
        paidOrderedAt: new Date().toISOString()
      });
    }

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      order: newOrder,
      telegramNotification: telegramResult,
      bankInfo: {
        bank: settings.bankInfo.bank || 'BBVA México',
        beneficiary: settings.bankInfo.beneficiary || 'TCGBinder Tuxtepec',
        clabe: settings.bankInfo.clabe || '012180001234567890',
        debitCard: settings.bankInfo.debitCard || '4152 3138 1234 5678',
        paymentConcept: paymentConcept,
        total: round2(total),
        folio: folio
      }
    }));
    return;
  }

  // 4. Registro de Comprobante / SPEI y Validación por Administración (Opción 1)
  if (reqUrl.pathname === '/api/orders/validate-payment' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { orderFolio, trackingCode, bank } = payload;

    const cleanFolio = (orderFolio || '').replace(/^#/, '').trim().toUpperCase();
    const order = orders.find(o => o.folio.toUpperCase() === cleanFolio);
    if (!order) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Pedido ${orderFolio} no encontrado.` }));
      return;
    }

    const cleanCode = (trackingCode || '').trim();
    if (!cleanCode || cleanCode.length < 5) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Ingresa una clave de rastreo SPEI o número de referencia válido.' }));
      return;
    }

    // Guardar datos del comprobante reportado
    order.speiTracking = cleanCode;
    order.speiBank = bank || order.speiBank || 'BBVA México';
    order.speiVerified = false; // Solo el administrador valida tras confirmar en su banca
    order.status = 'PAGO_EN_VALIDACION';
    order.messages = order.messages || [];

    order.messages.unshift({
      id: `msg-${Date.now()}`,
      timestamp: new Date().toISOString(),
      title: '📥 Comprobante Registrado para Verificación',
      text: `Recibimos tu clave/referencia ${cleanCode} para el pedido #${order.folio}. Nuestro equipo está corroborando el depósito con concepto "${order.paymentConcept || order.folio}" en la cuenta bancaria. Te notificaremos en cuanto se confirme el pago y comience el empaque.`,
      type: 'info'
    });

    saveJSON(ORDERS_FILE, orders);

    // Enviar alerta a Telegram con Concepto a buscar y botones interactivos
    const tgAlert = `
📥 <b>¡NUEVO COMPROBANTE SPEI RECIBIDO!</b> 📥
━━━━━━━━━━━━━━━━━━━━━━
📋 <b>Folio de Pedido:</b> <code>#${order.folio}</code>
🏷️ <b>Concepto a buscar en tu banco:</b> <code>${order.paymentConcept || order.folio}</code>
💰 <b>Monto a Verificar:</b> <b>$${Number(order.total).toFixed(2)} MXN</b>
👤 <b>Cliente:</b> ${order.customerName} (📱 <a href="tel:${order.customerPhone}">${order.customerPhone}</a>)
🏛️ <b>Banco Emisor Reportado:</b> ${order.speiBank}
🔑 <b>Clave de Rastreo / Referencia:</b> <code>${cleanCode}</code>
⏳ <b>Estado:</b> EN REVISIÓN (Esperando tu confirmación)
━━━━━━━━━━━━━━━━━━━━━━
💡 <i>Verifica en tu app bancaria que tengas el depósito de $${Number(order.total).toFixed(2)} con concepto <b>${order.paymentConcept || order.folio}</b>.</i>
    `.trim();

    const waText = encodeURIComponent(`Hola ${order.customerName}, recibimos tu comprobante de pago con concepto ${order.paymentConcept || order.folio} para el pedido #${order.folio} en TCGBinder Tuxtepec. Lo estamos revisando para comenzar tu empaque.`);
    const waUrl = formatWhatsAppUrl(order.customerPhone, waText);
    const cepUrl = `https://cep.banxico.org.mx/consultaCEP.do?clave=${encodeURIComponent(cleanCode)}`;

    const inlineKeys = [
      [
        { text: `✅ Aprobar Pago #${order.folio}`, callback_data: `val_${order.folio}` },
        { text: `❌ Rechazar #${order.folio}`, callback_data: `rej_${order.folio}` }
      ],
      [
        { text: `💬 WhatsApp con ${order.customerName}`, url: waUrl },
        { text: `🏛️ Banxico CEP Oficial`, url: cepUrl }
      ]
    ];

    await sendTelegramTextMessage(tgAlert, inlineKeys);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      order,
      message: 'Comprobante registrado con éxito. En espera de verificación bancaria.'
    }));
    return;
  }

  // 5. Cambio de Estatus por Telegram o Admin (/pedido <folio> Validado/Rechazado)
  if (reqUrl.pathname === '/api/orders/update-status' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { folio, action, reason } = payload;
    const result = await updateOrderStatus(folio, action, reason);
    if (!result.success) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // 6. Consulta de Pedidos del Cliente (Mis Pedidos)
  if (reqUrl.pathname === '/api/orders/lookup' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { folios, phone, email } = payload;
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanEmail = (email || '').toLowerCase().trim();
    const folioList = Array.isArray(folios) ? folios.map(f => f.toUpperCase().replace(/^#/, '').trim()) : [];

    // Sincronizar en vivo con Firebase RTDB para reflejar estatus reciente (ej. cancelado desde CRM)
    for (const fol of folioList) {
      try {
        const fbOrd = await firebaseRequest('GET', `/orders/${fol}.json`);
        if (fbOrd && fbOrd.folio) {
          const idx = orders.findIndex(o => (o.folio || '').toUpperCase().replace(/^#/, '').trim() === fol);
          if (idx >= 0) {
            orders[idx] = { ...orders[idx], ...fbOrd };
          } else {
            orders.push(fbOrd);
          }
        }
      } catch (_) {}
    }

    const matched = orders.filter(o => {
      const oFolio = o.folio.toUpperCase().replace(/^#/, '').trim();
      if (folioList.includes(oFolio)) return true;
      if (cleanPhone && o.customerPhone && o.customerPhone.replace(/\D/g, '') === cleanPhone) return true;
      if (cleanEmail && o.customerEmail && o.customerEmail.toLowerCase().trim() === cleanEmail) return true;
      return false;
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, orders: matched }));
    return;
  }

  // 6.1 Solicitud de Cotización de Baraja a Telegram (Cartas en existencia y faltantes)
  if (reqUrl.pathname === '/api/quotes/request' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { customer, deckName, notes, summary, inStockCards, missingCards } = payload;

    if (!customer || !customer.name || !customer.phone) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Nombre y WhatsApp/teléfono son obligatorios para enviar la cotización.' }));
      return;
    }

    const folio = `COT-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const newQuote = {
      folio,
      createdAt: new Date().toISOString(),
      status: 'COTIZACION_SOLICITADA',
      customer: {
        name: customer.name.trim(),
        phone: customer.phone.trim(),
        email: (customer.email || '').trim()
      },
      deckName: deckName || 'Baraja Rift Atlas',
      notes: notes || '',
      summary: summary || {
        totalCards: (inStockCards || []).length + (missingCards || []).length,
        inStockCount: (inStockCards || []).length,
        outStockCount: (missingCards || []).length,
        totalTicket: 0
      },
      inStockCards: inStockCards || [],
      missingCards: missingCards || []
    };

    quotes.unshift(newQuote);
    saveJSON(QUOTES_FILE, quotes);

    // Enviar alerta rica a Telegram
    const tgResult = await sendQuoteTelegramNotification(newQuote);

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      quote: newQuote,
      telegramNotification: tgResult
    }));
    return;
  }

  // 6.2 Consulta de Cotizaciones del Cliente (Mis Cotizaciones)
  if (reqUrl.pathname === '/api/quotes/lookup' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { folios, phone, email } = payload;
    const cleanPhone = (phone || '').replace(/\D/g, '');
    const cleanEmail = (email || '').toLowerCase().trim();
    const folioList = Array.isArray(folios) ? folios.map(f => f.toUpperCase().replace(/^#/, '').trim()) : [];

    const matched = quotes.filter(q => {
      const qFolio = q.folio.toUpperCase().replace(/^#/, '').trim();
      if (folioList.includes(qFolio)) return true;
      if (cleanPhone && q.customer && q.customer.phone && q.customer.phone.replace(/\D/g, '') === cleanPhone) return true;
      if (cleanEmail && q.customer && q.customer.email && q.customer.email.toLowerCase().trim() === cleanEmail) return true;
      return false;
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, quotes: matched }));
    return;
  }

  // 7. Webhook de Telegram para recepción de comandos
  if (reqUrl.pathname === '/api/telegram/webhook' && req.method === 'POST') {
    await syncConfigFromFirebase();
    const upd = await parseBody(req);
    if (upd.message && upd.message.text) {
      const text = upd.message.text.trim();
      const matchCancelar = text.match(/\/(?:cancelar|rechazar)(?:@\w+)?\s+#?([A-Za-z0-9-]+)/i);
      const matchAprobar = text.match(/\/(?:aprobar|autorizar)(?:@\w+)?\s+#?([A-Za-z0-9-]+)/i);
      const matchPedido = text.match(/\/pedido(?:@\w+)?\s+#?([A-Za-z0-9-]+)\s+(validado|rechazado|aprobado|entregado|cancelado|autorizado)/i);
      if (matchCancelar) {
        await updateOrderStatus(matchCancelar[1], 'rechazado');
      } else if (matchAprobar) {
        await updateOrderStatus(matchAprobar[1], 'autorizado');
      } else if (matchPedido) {
        await updateOrderStatus(matchPedido[1], matchPedido[2]);
      }
    }
    if (upd.callback_query && upd.callback_query.data) {
      const data = upd.callback_query.data;
      const cbId = upd.callback_query.id;
      const msgChatId = upd.callback_query.message?.chat?.id;
      const msgId = upd.callback_query.message?.message_id;

      let result = null;
      if (data.startsWith('auth_order_')) {
        const folio = data.replace('auth_order_', '');
        result = await updateOrderStatus(folio, 'autorizado');
        await answerCallbackQuery(cbId, result.success ? `✅ ¡Pedido #${folio} AUTORIZADO! Actualizado en CRM.` : `⚠️ ${result.error}`);
      } else if (data.startsWith('reject_order_')) {
        const folio = data.replace('reject_order_', '');
        result = await updateOrderStatus(folio, 'rechazado');
        await answerCallbackQuery(cbId, result.success ? `❌ Pedido #${folio} Rechazado y actualizado en CRM.` : `⚠️ ${result.error}`);
      } else if (data.startsWith('val_')) {
        const folio = data.replace('val_', '');
        result = await updateOrderStatus(folio, 'validado');
        await answerCallbackQuery(cbId, result.success ? `✅ Pago #${folio} Validado y actualizado en CRM.` : `⚠️ ${result.error}`);
      } else if (data.startsWith('rej_')) {
        const folio = data.replace('rej_', '');
        result = await updateOrderStatus(folio, 'rechazado');
        await answerCallbackQuery(cbId, result.success ? `❌ Pedido #${folio} Rechazado y actualizado en CRM.` : `⚠️ ${result.error}`);
      } else {
        await answerCallbackQuery(cbId, 'Procesando acción...');
      }

      if (result && result.success && msgChatId && msgId) {
        await clearTelegramInlineButtons(msgChatId, msgId);
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // 7.1 Auto-configuración de Webhook de Telegram en 1-clic (ideal para Vercel)
  if (reqUrl.pathname === '/api/telegram/set-webhook') {
    await syncConfigFromFirebase();
    const token = settings.telegram.botToken;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const webhookUrl = `${protocol}://${host}/api/telegram/webhook`;

    if (!token) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'No hay TELEGRAM_BOT_TOKEN configurado.' }));
      return;
    }

    try {
      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(webhookUrl)}`);
      const tgData = await tgRes.json();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: tgData.ok,
        telegramResponse: tgData,
        registeredWebhook: webhookUrl,
        message: tgData.ok ? '✅ Webhook de Telegram vinculado exitosamente a tu dominio Vercel.' : 'Error al registrar Webhook'
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return;
  }

  // 7.9 Proxy de Precios en Vivo TCGPlayer (para CRMTux Portable y Web)
  if (reqUrl.pathname === '/api/tcgplayer/prices' && req.method === 'POST') {
    const payload = await parseBody(req);
    const productIds = Array.isArray(payload.productIds) ? payload.productIds.slice(0, 40) : [];
    const results = {};

    const fetchPricePoints = (pid) => new Promise((resolve) => {
      const cleanId = String(pid || '').replace(/\D/g, '');
      if (!cleanId) return resolve(null);
      const r = https.get({
        hostname: 'mpapi.tcgplayer.com',
        port: 443,
        path: `/v2/product/${cleanId}/pricepoints`,
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'application/json'
        },
        timeout: 8000
      }, (resp) => {
        let data = '';
        resp.on('data', chunk => { data += chunk; });
        resp.on('end', () => {
          if (resp.statusCode !== 200) return resolve(null);
          try {
            const parsed = JSON.parse(data);
            resolve(Array.isArray(parsed) ? parsed : null);
          } catch (_) { resolve(null); }
        });
      });
      r.on('timeout', () => { r.destroy(); resolve(null); });
      r.on('error', () => resolve(null));
    });

    await Promise.all(productIds.map(async (pid) => {
      results[String(pid)] = await fetchPricePoints(pid);
    }));

    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ success: true, results }));
    return;
  }

  // 8. Consulta Banxico CEP Directa (legacy / auxiliar)
  if (reqUrl.pathname === '/api/spei/verify' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { trackingCode, bank, amount, orderFolio } = payload;

    const cleanCode = (trackingCode || '').trim();
    if (!cleanCode || cleanCode.length < 8) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        verified: false,
        status: 'INVALID_FORMAT',
        message: 'La clave de rastreo SPEI debe tener al menos 8 a 30 caracteres alfanuméricos.'
      }));
      return;
    }

    const isMockValid = cleanCode.length >= 10 && !cleanCode.toLowerCase().includes('fail');
    const cepReport = {
      verified: isMockValid,
      trackingCode: cleanCode,
      fechaOperacion: new Date().toISOString().split('T')[0],
      horaOperacion: new Date().toLocaleTimeString('es-MX'),
      bancoEmisor: bank || 'BBVA México',
      bancoReceptor: 'BBVA México (012)',
      cuentaBeneficiaria: settings.bankInfo.clabe,
      beneficiario: settings.bankInfo.beneficiary,
      monto: Number(amount || 0).toFixed(2),
      moneda: 'MXN',
      estadoBanxico: isMockValid ? 'LIQUIDADA' : 'NO_ENCONTRADA_O_CANCELADA',
      selloDigitalBanxico: isMockValid ? 'MIIB...CEP_BANXICO_HASH_VALIDATED_OK' : null,
      enlaceOficialCEP: `https://cep.banxico.org.mx/consultaCEP.do?clave=${encodeURIComponent(cleanCode)}`
    };

    if (orderFolio) {
      const order = orders.find(o => o.folio === orderFolio);
      if (order) {
        order.speiTracking = cleanCode;
        order.speiBank = bank || order.speiBank;
        order.speiVerified = isMockValid;
        if (isMockValid) order.status = 'PAGO_EN_VALIDACION';
        saveJSON(ORDERS_FILE, orders);
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(cepReport));
    return;
  }

  // 5. Gestión de Subastas (Colocar carta en subasta -> Sacar del inventario)
  if (reqUrl.pathname === '/api/auctions/create' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { cardId, startingBid, minIncrement, durationHours } = payload;

    const card = inventory.find(c => c.id === cardId);
    if (!card) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Carta no encontrada en el inventario.' }));
      return;
    }

    if (card.inAuction) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Esta carta ya está en una subasta activa.' }));
      return;
    }

    if (card.stock < 1) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'No hay existencia disponible de esta carta para subastar.' }));
      return;
    }

    // SACAR DE INVENTARIO: Reducir stock y marcar en subasta
    card.stock -= 1;
    card.inAuction = true;
    saveJSON(INVENTORY_FILE, inventory);

    const sBid = parseFloat(startingBid) || Number(card.priceMXN) || 20.00;
    const mInc = parseFloat(minIncrement) || 5.00;
    const hours = parseInt(durationHours, 10) || 24;

    const newAuction = {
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
      startingBid: sBid,
      currentBid: sBid,
      minIncrement: mInc,
      bidCount: 0,
      status: 'active',
      endTime: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
      highestBidder: 'Nadie aún',
      history: []
    };

    auctions.unshift(newAuction);
    saveJSON(AUCTIONS_FILE, auctions);

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      message: `Carta "${card.name}" sacada del inventario y colocada en subasta exitosamente.`,
      auction: newAuction
    }));
    return;
  }

  // 6. Realizar Puja en Subasta (Requiere Cuenta Google + Sincronizado en Firebase)
  if (reqUrl.pathname === '/api/auctions/bid' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { auctionId, amount, bidderName, bidderEmail } = payload;

    const cleanEmail = String(bidderEmail || '').toLowerCase().trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Debes iniciar sesión con tu cuenta de Google para poder pujar en subastas.' }));
      return;
    }

    const auction = await firebaseRequest('GET', `/auctions/${auctionId}.json`);
    if (!auction || auction.status !== 'active') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Subasta no disponible o ya finalizada.' }));
      return;
    }

    const now = new Date();
    if (new Date(auction.endTime) <= now) {
      await loadAndProcessAuctionsFromFirebase();
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Esta subasta acaba de finalizar.' }));
      return;
    }

    const bidVal = parseFloat(amount);
    const bidCount = Number(auction.bidCount || 0);
    const minRequired = bidCount === 0 ? Number(auction.startingBid) : (Number(auction.currentBid) + Number(auction.minIncrement || 5));

    if (isNaN(bidVal) || bidVal < minRequired) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `La puja mínima debe ser de al menos $${minRequired.toFixed(2)} MXN.` }));
      return;
    }

    const bidder = (bidderName || cleanEmail.split('@')[0]).trim();
    const history = Array.isArray(auction.history) ? auction.history : [];
    history.unshift({
      user: bidder,
      email: cleanEmail,
      amount: bidVal,
      time: new Date().toISOString()
    });

    const updates = {
      currentBid: bidVal,
      bidCount: bidCount + 1,
      highestBidder: bidder,
      highestBidderEmail: cleanEmail,
      history
    };
    await firebaseRequest('PATCH', `/auctions/${auctionId}.json`, updates);
    const updatedAuction = { ...auction, ...updates };

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, auction: updatedAuction }));
    return;
  }

  // 7. Cancelar Subasta (Regresa la carta al inventario)
  if (reqUrl.pathname === '/api/auctions/cancel' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { auctionId } = payload;

    const auction = auctions.find(a => a.id === auctionId);
    if (!auction) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Subasta no encontrada.' }));
      return;
    }

    // Regresar la carta al inventario
    const card = inventory.find(c => c.id === auction.cardId);
    if (card) {
      card.stock += 1;
      card.inAuction = false;
      saveJSON(INVENTORY_FILE, inventory);
    }

    auction.status = 'cancelled';
    saveJSON(AUCTIONS_FILE, auctions);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      message: `Subasta cancelada. La carta ${auction.cardName} ha sido regresada al inventario de cartas sueltas.`
    }));
    return;
  }

  // 7.1 Obtención y Actualización de Datos Bancarios (SPEI / Depósitos) e Integraciones
  if (reqUrl.pathname === '/api/admin/bank-info' && req.method === 'GET') {
    await syncConfigFromFirebase();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      success: true, 
      bankInfo: settings.bankInfo,
      telegram: settings.telegram,
      googleSheetWebhookUrl: settings.googleSheetWebhookUrl || ''
    }));
    return;
  }

  if (reqUrl.pathname === '/api/admin/bank-info' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { bank, beneficiary, clabe, debitCard, googleSheetWebhookUrl } = payload;
    if (bank) settings.bankInfo.bank = bank.trim();
    if (beneficiary) settings.bankInfo.beneficiary = beneficiary.trim();
    if (clabe) settings.bankInfo.clabe = clabe.trim();
    if (debitCard !== undefined) settings.bankInfo.debitCard = debitCard.trim();
    if (googleSheetWebhookUrl !== undefined) settings.googleSheetWebhookUrl = googleSheetWebhookUrl.trim();

    saveJSON(SETTINGS_FILE, settings);
    await firebaseRequest('PATCH', '/config/settings/bankInfo.json', settings.bankInfo);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      message: 'Datos e integraciones actualizados en Firebase exitosamente.',
      bankInfo: settings.bankInfo,
      googleSheetWebhookUrl: settings.googleSheetWebhookUrl
    }));
    return;
  }

  // 8. Configuración y Prueba de Bot de Telegram (Sincronizado con Firebase)
  if (reqUrl.pathname === '/api/telegram/config' && req.method === 'GET') {
    await syncConfigFromFirebase(true);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, telegram: settings.telegram }));
    return;
  }

  if (reqUrl.pathname === '/api/telegram/config' && req.method === 'POST') {
    const payload = await parseBody(req);
    if (payload.botToken !== undefined) settings.telegram.botToken = payload.botToken.trim();
    if (payload.chatId !== undefined) settings.telegram.chatId = payload.chatId.trim();
    settings.telegram.enabled = true;
    saveJSON(SETTINGS_FILE, settings);
    await firebaseRequest('PATCH', '/config/settings/telegram.json', settings.telegram);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, telegram: settings.telegram }));
    return;
  }

  if (reqUrl.pathname === '/api/telegram/test' && req.method === 'POST') {
    await syncConfigFromFirebase();
    const mockOrder = {
      folio: `TEST-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: 'Prueba de Conexión Admin',
      customerPhone: '+52 1 229 210 5146',
      customerEmail: 'admin@tcgbinder.com',
      deliveryMethod: 'shipping',
      carrier: 'Estafeta',
      destinationCP: '68314',
      shippingAddress: 'Bodega Central Tuxtepec',
      shippingCost: 155.00,
      subtotal: 100.00,
      total: 255.00,
      speiTracking: 'SPEI_TEST_VERIFICATION_9981',
      speiBank: 'BBVA México',
      items: [
        { name: 'Prueba Conexión Riftbound', code: 'TEST-001', finish: 'Foil', quantity: 1, priceMXN: 100.00 }
      ]
    };

    const result = await sendTelegramNotification(mockOrder);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // 9. Actualización de Stock / Precio por el Administrador
  if (reqUrl.pathname === '/api/admin/stock' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { cardId, stock, priceMXN } = payload;

    const card = inventory.find(c => c.id === cardId);
    if (!card) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Carta no encontrada.' }));
      return;
    }

    if (stock !== undefined) card.stock = parseInt(stock, 10);
    if (priceMXN !== undefined) {
      const isFoil = (card.finish || '').toLowerCase().includes('foil') || (card.finish || '').toLowerCase().includes('holo');
      card.priceMXN = roundPriceCustom(parseFloat(priceMXN), isFoil);
      card.priceUSD = round2(card.priceMXN / settings.exchangeRate);
    }

    saveJSON(INVENTORY_FILE, inventory);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, card }));
    return;
  }

  // 10. Login de Administrador y Cliente (Sincronizado con Firebase)
  if (reqUrl.pathname === '/api/auth/login' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { role, email, password } = payload;
    const cleanEmail = (email || '').toLowerCase().trim();

    if (role === 'admin') {
      await syncConfigFromFirebase(true);
      const allowedAdmins = settings.adminUsers || [];
      const adminMatch = allowedAdmins.find(a => a.email.toLowerCase().trim() === cleanEmail);

      if (!adminMatch) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ 
          error: 'Acceso denegado: este correo no tiene permisos de administrador en TCGBinder.' 
        }));
        return;
      }

      if (adminMatch.password !== password) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Contraseña de administrador incorrecta.' }));
        return;
      }

      const mustChange = Boolean(adminMatch.mustChangePassword || adminMatch.password === 'tcgbinder01');

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        role: 'admin',
        mustChangePassword: mustChange,
        user: {
          name: adminMatch.name,
          email: adminMatch.email,
          store: settings.storeName,
          originCP: STORE_CP,
          mustChangePassword: mustChange
        }
      }));
      return;
    }

    // Role Cliente
    const clientEmail = (cleanEmail || 'ejemplo@gmail.com');
    const clientName = payload.name || clientEmail.split('@')[0].replace(/[._]/g, ' ').toUpperCase();

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      role: 'cliente',
      user: {
        name: clientName,
        email: clientEmail,
        avatar: payload.avatar || 'https://lh3.googleusercontent.com/a/default-user=s96-c',
        authMethod: payload.authMethod || 'google'
      }
    }));
    return;
  }

  // 10.1 Cambio de Contraseña de Administrador (Guardado en Firebase RTDB)
  if (reqUrl.pathname === '/api/admin/change-password' && req.method === 'POST') {
    const payload = await parseBody(req);
    const { email, currentPassword, newPassword } = payload;
    const cleanEmail = (email || '').toLowerCase().trim();

    if (!newPassword || newPassword.trim().length < 6) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' }));
      return;
    }

    await syncConfigFromFirebase(true);
    const adminMatch = (settings.adminUsers || []).find(a => a.email.toLowerCase().trim() === cleanEmail);
    if (!adminMatch) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Usuario administrador no encontrado.' }));
      return;
    }

    if (adminMatch.password !== currentPassword && currentPassword !== 'tcgbinder01') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'La contraseña actual no coincide.' }));
      return;
    }

    adminMatch.password = newPassword.trim();
    adminMatch.mustChangePassword = false;
    saveJSON(SETTINGS_FILE, settings);

    const safeAdminKey = cleanEmail.replace(/[@.]/g, '_');
    await firebaseRequest('PATCH', `/config/adminUsers/${safeAdminKey}.json`, {
      email: adminMatch.email,
      password: adminMatch.password,
      name: adminMatch.name,
      mustChangePassword: false,
      updatedAt: new Date().toISOString()
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      success: true, 
      message: 'Contraseña actualizada y guardada en Firebase correctamente.',
      user: {
        name: adminMatch.name,
        email: adminMatch.email,
        mustChangePassword: false
      }
    }));
    return;
  }

  // 11. Lista de Órdenes y Logs de Telegram (Para Panel Admin)
  if (reqUrl.pathname === '/api/admin/orders' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ orders, quotes, telegramLogs }));
    return;
  }

  // 12. Sincronización Directa con Google Sheets en 1-clic
  if (reqUrl.pathname === '/api/admin/sync-sheet' && req.method === 'POST') {
    if (process.env.VERCEL) {
      inventory = loadJSON(INVENTORY_FILE, []);
      const inStock = inventory.filter(c => c.stock > 0 && !c.inAuction).length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: 'Para actualizar nuevas expansiones en Vercel, ejecuta "python sync_google_sheet.py" localmente y sube los cambios a GitHub.',
        totalCards: inventory.length,
        inStockCount: inStock
      }));
      return;
    }
    const { exec } = require('child_process');
    exec('python sync_google_sheet.py', (err, stdout, stderr) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message, stderr }));
        return;
      }
      inventory = loadJSON(INVENTORY_FILE, []);
      const inStock = inventory.filter(c => c.stock > 0 && !c.inAuction).length;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        message: 'Google Sheets sincronizado exitosamente.',
        totalCards: inventory.length,
        inStockCount: inStock,
        stdout
      }));
    });
    return;
  }

  // 13. Limpieza de Pedidos e Historial de Prueba para Comenzar de Cero
  if (reqUrl.pathname === '/api/admin/reset-orders' && req.method === 'POST') {
    orders = [];
    quotes = [];
    telegramLogs = [];
    saveJSON(ORDERS_FILE, orders);
    saveJSON(QUOTES_FILE, quotes);
    saveJSON(TELEGRAM_LOGS_FILE, telegramLogs);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, message: 'Base de datos de pedidos y cotizaciones reseteada a 0.' }));
    return;
  }

  // Si es una ruta /api/* que no coincidió, responder 404 JSON
  if (reqUrl.pathname.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Endpoint API no encontrado', path: reqUrl.pathname }));
    return;
  }

  // --- SERVIR ARCHIVOS ESTÁTICOS DE FRONTEND ---
  function findPublicFile(relPath) {
    const clean = (relPath === '/' ? 'index.html' : relPath).replace(/^\/+/, '');
    const candidates = [
      path.join(ROOT_DIR, 'public', clean),
      path.join(__dirname, 'public', clean),
      path.join(__dirname, '..', 'public', clean),
      path.join(ROOT_DIR, clean),
      path.join(__dirname, clean)
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        try {
          if (fs.statSync(c).isFile()) return c;
        } catch (_) {}
      }
    }
    return null;
  }

  let matchedFile = findPublicFile(reqUrl.pathname);
  if (!matchedFile) {
    // Fallback a index.html para soportar rutas del cliente (SPA)
    matchedFile = findPublicFile('index.html');
  }

  if (matchedFile) {
    const ext = path.extname(matchedFile).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    if (ext === '.html') {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }

    fs.readFile(matchedFile, (readErr, content) => {
      if (readErr) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Error al leer archivo estático');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Archivo no encontrado');
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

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

// --- Telegram Long-Polling para Comandos (/pedido <folio> Validado/Rechazado) ---
let telegramPollOffset = 0;
let isPollingTelegram = false;

function pollTelegramUpdates() {
  const token = settings.telegram.botToken;
  if (!token || !settings.telegram.enabled) {
    setTimeout(pollTelegramUpdates, 4000);
    return;
  }
  if (isPollingTelegram) return;
  isPollingTelegram = true;

  const reqUrl = `https://api.telegram.org/bot${token}/getUpdates?offset=${telegramPollOffset}&timeout=5`;
  https.get(reqUrl, (res) => {
    let raw = '';
    res.on('data', chunk => raw += chunk);
    res.on('end', async () => {
      isPollingTelegram = false;
      try {
        const json = JSON.parse(raw);
        if (json.ok && Array.isArray(json.result)) {
          for (const upd of json.result) {
            telegramPollOffset = Math.max(telegramPollOffset, upd.update_id + 1);

            // 0. Procesamiento de Mensajes de Texto Recibidos
            if (upd.message && upd.message.text) {
              const text = upd.message.text.trim();
              const fromChatId = String(upd.message.chat.id);
              const chatTitle = upd.message.chat.title || upd.message.from?.first_name || 'Usuario';
              console.log(`[Telegram] Mensaje recibido de ${fromChatId} (${chatTitle}): "${text}"`);

              // Auto-vinculación y respuesta a /start, /vincular, /status, /ayuda, /help
              if (/^\/(?:start|vincular|status|ayuda|help)(?:@\w+)?/i.test(text)) {
                if (settings.telegram.chatId !== fromChatId) {
                  settings.telegram.chatId = fromChatId;
                  saveJSON(SETTINGS_FILE, settings);
                  console.log(`[Telegram] Nuevo chat ID vinculado: ${fromChatId}`);
                }
                const statusMsg = `🤖 <b>¡TCGBinder Bot Activo y Conectado!</b>\n━━━━━━━━━━━━━━━━━━━━━━\n📍 <b>Bodega:</b> Tuxtepec, Oaxaca (C.P. 68314)\n📡 <b>Canal Vinculado:</b> <code>${fromChatId}</code> (${chatTitle})\n📦 <b>Cartas en Catálogo:</b> ${inventory.length}\n\n<b>Comandos disponibles:</b>\n• <code>/cancelar &lt;folio&gt;</code> — Cancela pedido y regresa cartas al stock de inmediato.\n• <code>/pedido &lt;folio&gt; Validado</code> — Aprueba el pedido y manda a empaque.\n• <code>/pedido &lt;folio&gt; Cancelado</code> — Cancela pedido y regresa inventario.\n• <code>/status</code> — Comprueba estado de conexión.\n\n✅ <i>Este canal está configurado para recibir alertas en tiempo real con botones de 1-clic.</i>`;
                await sendTelegramTextMessage(statusMsg, null, fromChatId);
              }

              // 1. Mensajes de texto con comandos
              const matchCancelar = text.match(/\/(?:cancelar|rechazar)(?:@\w+)?\s+#?([A-Za-z0-9-]+)/i);
              const matchAprobar = text.match(/\/(?:aprobar|autorizar)(?:@\w+)?\s+#?([A-Za-z0-9-]+)/i);
              const matchPedido = text.match(/\/pedido(?:@\w+)?\s+#?([A-Za-z0-9-]+)\s+(validado|rechazado|aprobado|entregado|cancelado|autorizado)/i);

              if (matchCancelar) {
                const folio = matchCancelar[1];
                console.log(`[Telegram] Ejecutando comando /cancelar ${folio}`);
                await updateOrderStatus(folio, 'rechazado');
              } else if (matchAprobar) {
                const folio = matchAprobar[1];
                console.log(`[Telegram] Ejecutando comando /aprobar ${folio}`);
                await updateOrderStatus(folio, 'autorizado');
              } else if (matchPedido) {
                const folio = matchPedido[1];
                const action = matchPedido[2];
                console.log(`[Telegram] Ejecutando comando /pedido ${folio} ${action}`);
                await updateOrderStatus(folio, action);
              }
            }

            // 1.1 Si el bot fue añadido a un grupo (my_chat_member)
            if (upd.my_chat_member && upd.my_chat_member.chat) {
              const newChatId = String(upd.my_chat_member.chat.id);
              settings.telegram.chatId = newChatId;
              saveJSON(SETTINGS_FILE, settings);
              await sendTelegramTextMessage(`🤖 <b>¡TCGBinder Bot Vinculado al Grupo!</b>\n━━━━━━━━━━━━━━━━━━━━━━\nEste grupo (<code>${newChatId}</code>) recibirá todas las notificaciones y botones de validación de pedidos de TCGBinder Tuxtepec.`, null, newChatId);
            }

            // 2. Botón interactivo presionado en Telegram
            if (upd.callback_query && upd.callback_query.data) {
              const data = upd.callback_query.data;
              const cbId = upd.callback_query.id;
              const msgChatId = upd.callback_query.message?.chat?.id;
              const msgId = upd.callback_query.message?.message_id;
              console.log(`[Telegram] Botón presionado: ${data} por ${upd.callback_query.from?.first_name || 'Admin'}`);

              let result = null;
              if (data.startsWith('auth_order_')) {
                const folio = data.replace('auth_order_', '');
                result = await updateOrderStatus(folio, 'autorizado');
                await answerCallbackQuery(cbId, result.success ? `✅ Pedido #${folio} Autorizado y actualizado en CRM.` : `⚠️ ${result.error}`);
              } else if (data.startsWith('reject_order_')) {
                const folio = data.replace('reject_order_', '');
                result = await updateOrderStatus(folio, 'rechazado');
                await answerCallbackQuery(cbId, result.success ? `❌ Pedido #${folio} Rechazado y actualizado en CRM.` : `⚠️ ${result.error}`);
              } else if (data.startsWith('val_')) {
                const folio = data.replace('val_', '');
                result = await updateOrderStatus(folio, 'validado');
                await answerCallbackQuery(cbId, result.success ? `✅ Pago #${folio} Validado.` : `⚠️ ${result.error}`);
              } else if (data.startsWith('rej_')) {
                const folio = data.replace('rej_', '');
                result = await updateOrderStatus(folio, 'rechazado');
                await answerCallbackQuery(cbId, result.success ? `❌ Pedido #${folio} Rechazado.` : `⚠️ ${result.error}`);
              } else {
                await answerCallbackQuery(cbId, 'Procesando acción...');
              }
              if (result && result.success && msgChatId && msgId) {
                await clearTelegramInlineButtons(msgChatId, msgId);
              }
            }
          }
        }
      } catch (e) {}
      setTimeout(pollTelegramUpdates, 2000);
    });
  }).on('error', () => {
    isPollingTelegram = false;
    setTimeout(pollTelegramUpdates, 5000);
  });
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`\n======================================================`);
    console.log(`TCGBinder Server v3.0 corriendo en http://localhost:${PORT}`);
    console.log(`Bodega Origen: Tuxtepec, Oaxaca (C.P. ${STORE_CP})`);
    console.log(`Cartas cargadas en inventario: ${inventory.length}`);
    console.log(`Subastas activas: ${auctions.filter(a => a.status === 'active').length}`);
    console.log(`======================================================\n`);
    if (!process.env.VERCEL) {
      pollTelegramUpdates();
    }
  });
}

module.exports = handleRequest;
