// TCGBinder — Lógica de envíos compartida (navegador + servidor Node)
// Origen: Bodega TCGBinder en San Juan Bautista Tuxtepec, Oaxaca (C.P. 68314)
// NOTA: Tarifas ESTIMADAS por zona. Para tarifas oficiales en tiempo real se requiere
// contrato con Estafeta (API comercial) o un agregador (Envia.com / Skydropx).
(function (root) {
  const ORIGIN = {
    cp: '68314',
    city: 'San Juan Bautista Tuxtepec',
    state: 'Oaxaca',
    label: 'Tuxtepec, Oax. (C.P. 68314)'
  };

  const WHATSAPP_NUMBER = '522292105146'; // +52 1 229 210 5146

  // Prefijo de 2 dígitos del C.P. → Estado (SEPOMEX)
  const STATE_RANGES = [
    [1, 16, 'Ciudad de México'], [20, 20, 'Aguascalientes'], [21, 22, 'Baja California'],
    [23, 23, 'Baja California Sur'], [24, 24, 'Campeche'], [25, 27, 'Coahuila'],
    [28, 28, 'Colima'], [29, 30, 'Chiapas'], [31, 33, 'Chihuahua'], [34, 35, 'Durango'],
    [36, 38, 'Guanajuato'], [39, 41, 'Guerrero'], [42, 43, 'Hidalgo'], [44, 49, 'Jalisco'],
    [50, 57, 'Estado de México'], [58, 61, 'Michoacán'], [62, 62, 'Morelos'],
    [63, 63, 'Nayarit'], [64, 67, 'Nuevo León'], [68, 71, 'Oaxaca'], [72, 75, 'Puebla'],
    [76, 76, 'Querétaro'], [77, 77, 'Quintana Roo'], [78, 79, 'San Luis Potosí'],
    [80, 82, 'Sinaloa'], [83, 85, 'Sonora'], [86, 86, 'Tabasco'], [87, 89, 'Tamaulipas'],
    [90, 90, 'Tlaxcala'], [91, 96, 'Veracruz'], [97, 97, 'Yucatán'], [98, 99, 'Zacatecas']
  ];

  // Zonas calculadas desde Tuxtepec, Oaxaca
  const LOCAL = [68, 69, 70, 71, 91, 92, 93, 94, 95, 96];                      // Oaxaca y Veracruz
  const REGIONAL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
    50, 51, 52, 53, 54, 55, 56, 57, 72, 73, 74, 75, 90, 62, 86, 29, 30,
    42, 43, 39, 40, 41, 76, 24];                                               // Centro y Sureste
  const EXTENDED = [21, 22, 23, 31, 32, 33, 80, 81, 82, 83, 84, 85];           // Noroeste / zona extendida

  const ZONE_LABELS = {
    city: 'Misma ciudad (Tuxtepec)',
    local: 'Zona Local (Oaxaca / Veracruz)',
    regional: 'Zona Regional (Centro / Sureste)',
    national: 'Zona Nacional',
    extended: 'Zona Extendida (Norte / Noroeste)'
  };

  const DISPATCH_DAYS = 'Martes, Miércoles y Jueves';

  // Catálogo oficial de guías del proveedor
  const CARRIER_TARIFFS = {
    mexpost_sobre_1kg: {
      id: 'mexpost-sobre-1kg',
      carrier: 'Mexpost',
      service: 'Sobre de burbuja (máx. 1 kg)',
      deliveryDays: '3 a 7 días hábiles',
      price: 80,
      maxKg: 1,
      requiresDhlInfo: false
    },
    mexpost_caja_1kg: {
      id: 'mexpost-caja-1kg',
      carrier: 'Mexpost',
      service: 'Caja o sobre burbuja gigante (máx. 1 kg)',
      deliveryDays: '3 a 7 días hábiles',
      price: 95,
      maxKg: 1,
      requiresDhlInfo: false
    },
    mexpost_caja_2kg: {
      id: 'mexpost-caja-2kg',
      carrier: 'Mexpost',
      service: 'Caja o sobre burbuja gigante (máx. 2 kg)',
      deliveryDays: '3 a 7 días hábiles',
      price: 120,
      maxKg: 2,
      requiresDhlInfo: false
    },
    estafeta_dia_siguiente_1kg: {
      id: 'estafeta-dia-siguiente-1kg',
      carrier: 'Estafeta Día Siguiente',
      service: 'Entrega al día siguiente (máx. 1 kg)',
      deliveryDays: 'Día siguiente hábil',
      price: 280,
      maxKg: 1,
      requiresDhlInfo: false
    },
    estafeta_terrestre_5kg: {
      id: 'estafeta-terrestre-5kg',
      carrier: 'Estafeta Terrestre',
      service: 'Terrestre (máx. 5 kg)',
      deliveryDays: '2 a 5 días hábiles',
      price: 330,
      maxKg: 5,
      requiresDhlInfo: false
    },
    dhl_dia_siguiente_1kg: {
      id: 'dhl-dia-siguiente-1kg',
      carrier: 'DHL Día Siguiente',
      service: 'Express al día siguiente (máx. 1 kg)',
      deliveryDays: 'Día siguiente hábil',
      price: 250,
      maxKg: 1,
      requiresDhlInfo: true
    },
    dhl_terrestre_5kg: {
      id: 'dhl-terrestre-5kg',
      carrier: 'DHL Terrestre',
      service: 'Terrestre (máx. 5 kg)',
      deliveryDays: '2 a 5 días hábiles',
      price: 300,
      maxKg: 5,
      requiresDhlInfo: true
    }
  };

  function resolveCP(cpString, originCp = '68314') {
    const cp = String(cpString || '').trim();
    if (!/^\d{5}$/.test(cp)) return null;
    const prefix = parseInt(cp.slice(0, 2), 10);
    const range = STATE_RANGES.find(r => prefix >= r[0] && prefix <= r[1]);
    if (!range) return null;

    const orig = String(originCp || '68314').trim();
    const origPrefix = parseInt(orig.slice(0, 2), 10) || 68;

    let zone = 'national';
    if (cp === orig || (orig.length >= 3 && cp.slice(0, 3) === orig.slice(0, 3))) {
      zone = 'city';
    } else if (prefix === origPrefix || (LOCAL.includes(prefix) && LOCAL.includes(origPrefix))) {
      zone = 'local';
    } else if (REGIONAL.includes(prefix)) {
      zone = 'regional';
    } else if (EXTENDED.includes(prefix)) {
      zone = 'extended';
    }

    return { cp, state: range[2], zone, zoneLabel: ZONE_LABELS[zone] };
  }

  function resolveOrigin(originCp, storeName) {
    const cp = String(originCp || '68314').trim();
    const prefix = parseInt(cp.slice(0, 2), 10) || 68;
    const range = STATE_RANGES.find(r => prefix >= r[0] && prefix <= r[1]);
    const state = range ? range[2] : 'Oaxaca';
    const city = cp === '68314' ? 'San Juan Bautista Tuxtepec' : (cp === '06600' ? 'Ciudad de México' : state);
    return {
      cp,
      city,
      state,
      label: `${storeName ? storeName + ' — ' : ''}${city}, ${state} (C.P. ${cp})`
    };
  }

  function quote(cpString, totalCards = 1, originCp = '68314', storeName = 'TCGBinder Tuxtepec') {
    const origin = resolveOrigin(originCp, storeName);
    const info = resolveCP(cpString, origin.cp);
    if (!info) return null;
    const count = Math.max(1, parseInt(totalCards, 10) || 1);

    let quotes;
    if (count <= 90) {
      // <= 90 cartas: opciones 1, 4 y 5
      quotes = [
        { ...CARRIER_TARIFFS.mexpost_sobre_1kg },
        { ...CARRIER_TARIFFS.estafeta_dia_siguiente_1kg },
        { ...CARRIER_TARIFFS.estafeta_terrestre_5kg }
      ];
    } else if (count > 500) {
      // > 500 cartas (> 1 kg aprox.): opción 3 (2 kg), 5 y 7
      quotes = [
        { ...CARRIER_TARIFFS.mexpost_caja_2kg },
        { ...CARRIER_TARIFFS.estafeta_terrestre_5kg },
        { ...CARRIER_TARIFFS.dhl_terrestre_5kg }
      ];
    } else {
      // > 90 cartas: opciones 2, 5 y 7
      quotes = [
        { ...CARRIER_TARIFFS.mexpost_caja_1kg },
        { ...CARRIER_TARIFFS.estafeta_terrestre_5kg },
        { ...CARRIER_TARIFFS.dhl_terrestre_5kg }
      ];
    }

    return {
      ...info,
      origin,
      totalCards: count,
      dispatchDays: DISPATCH_DAYS,
      allTariffs: CARRIER_TARIFFS,
      quotes
    };
  }

  const api = { ORIGIN, WHATSAPP_NUMBER, DISPATCH_DAYS, CARRIER_TARIFFS, resolveCP, quote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TCGShipping = api;
})(typeof window !== 'undefined' ? window : globalThis);
