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

  // Tarifas base MXN por zona: [Mexpost Registrado, Mexpost EMS, Estafeta Terrestre, Estafeta Día Sig.]
  const RATES = {
    city:     [45, 90, 120, 170],
    local:    [60, 105, 140, 195],
    regional: [70, 120, 160, 220],
    national: [80, 135, 180, 250],
    extended: [95, 155, 220, 290]
  };

  const ETAS = {
    city:     ['2 a 3 días hábiles', '1 a 2 días hábiles', '1 a 2 días hábiles', '1 día hábil'],
    local:    ['3 a 5 días hábiles', '2 a 3 días hábiles', '2 a 3 días hábiles', '1 día hábil'],
    regional: ['5 a 7 días hábiles', '2 a 4 días hábiles', '2 a 4 días hábiles', '1 a 2 días hábiles'],
    national: ['6 a 9 días hábiles', '3 a 5 días hábiles', '3 a 5 días hábiles', '2 días hábiles'],
    extended: ['8 a 12 días hábiles', '4 a 6 días hábiles', '4 a 7 días hábiles', '2 a 3 días hábiles']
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

  function quote(cpString, hasSealed, originCp = '68314', storeName = 'TCGBinder Tuxtepec') {
    const origin = resolveOrigin(originCp, storeName);
    const info = resolveCP(cpString, origin.cp);
    if (!info) return null;
    const r = RATES[info.zone];
    const e = ETAS[info.zone];
    const mexSur = hasSealed ? 25 : 0; // Paquete con caja sellada (mayor peso volumétrico)
    const estSur = hasSealed ? 45 : 0;

    const quotes = [];
    if (info.zone === 'city') {
      quotes.push({
        id: 'pickup_store',
        carrier: `Recoger en Mostrador (${origin.city})`,
        service: `Entrega personal en tienda ${storeName} (Sin costo de paquetería)`,
        eta: 'Mismo día / Inmediato en sucursal',
        price: 0
      });
    }
    quotes.push(
      { id: 'mexpost_registrado', carrier: 'Correos de México (Mexpost)', service: 'Correo Registrado con Guía de Rastreo', eta: e[0], price: r[0] + mexSur },
      { id: 'mexpost_ems', carrier: 'Mexpost EMS Express', service: 'Servicio Acelerado Nacional', eta: e[1], price: r[1] + mexSur },
      { id: 'estafeta_terrestre', carrier: 'Estafeta Mexicana', service: 'Estafeta Terrestre (Guía Asegurada)', eta: e[2], price: r[2] + estSur },
      { id: 'estafeta_dia_siguiente', carrier: 'Estafeta Express', service: 'Día Siguiente / 2 Días', eta: e[3], price: r[3] + estSur }
    );

    return { ...info, origin, quotes };
  }

  const api = { ORIGIN, WHATSAPP_NUMBER, resolveCP, quote };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TCGShipping = api;
})(typeof window !== 'undefined' ? window : globalThis);
