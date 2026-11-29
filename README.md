# 🎴 TCGBinder — Despliegue en Vercel (Producción)

Esta carpeta contiene **todo el proyecto listo y optimizado** para publicarse en **Vercel** de forma gratuita y en menos de 2 minutos.

---

## 📁 Estructura del Proyecto

```
Vercel/
├── api/
│   └── index.js           # Serverless Function que procesa todas las rutas /api/*
├── public/                # Frontend web servido en alta velocidad por el CDN de Vercel
│   ├── index.html         # Página principal con catálogo, filtros y modales
│   ├── styles.css         # Estilos visuales dark mode gamer
│   ├── app.js             # Lógica del cliente, carrito, checkout y Google Auth
│   ├── inventory_data.js  # Respaldo embebido de las 1,965 cartas
│   └── logo.png           # Logotipo oficial
├── data/                  # Base de datos JSON (cartas, subastas, settings)
│   ├── inventory.json     # Catálogo completo con stock y precios
│   ├── auctions.json      # Subastas activas
│   ├── settings.json      # Configuración de tienda, banco y Telegram
│   ├── orders.json        # Registro de pedidos
│   ├── quotes.json        # Registro de cotizaciones de barajas
│   └── telegram_logs.json # Historial de notificaciones
├── server.js              # Servidor Node.js universal (funciona en local y en Vercel)
├── vercel.json            # Configuración de enrutamiento y empaquetado para Vercel
├── package.json           # Configuración de dependencias nativas de Node.js
├── .gitignore             # Archivos excluidos del repositorio
└── README.md              # Esta guía paso a paso
```

---

## 🚀 Paso a Paso para Publicar en Vercel

Tienes dos formas muy sencillas de publicarlo:

### Opción 1: Mediante GitHub + Vercel (Recomendada y más cómoda)

1. **Crea un repositorio en GitHub:**
   - Entra a [github.com](https://github.com) e inicia sesión.
   - Haz clic en el botón verde **"New"** (Nuevo repositorio).
   - Nómbralo por ejemplo: `tcgbinder-store`.
   - Puedes dejarlo en **Público** o **Privado** y haz clic en **"Create repository"**.

2. **Sube los archivos de esta carpeta `Vercel`:**
   - **Desde la web de GitHub (Sin instalar nada):**
     - En la pantalla de tu repositorio nuevo, haz clic en **"uploading an existing file"**.
     - Selecciona o arrastra **todos los archivos y carpetas que están dentro de esta carpeta `Vercel`** (`api`, `public`, `data`, `server.js`, `vercel.json`, `package.json`, `.gitignore`).
     - Haz clic en el botón verde **"Commit changes"**.
   - *(O si tienes GitHub Desktop / Git por terminal, inicializa el repo dentro de la carpeta `Vercel` y haz commit & push).*

3. **Conecta con Vercel:**
   - Entra a [vercel.com](https://vercel.com) e inicia sesión (puedes entrar directamente con tu cuenta de GitHub con 1 clic).
   - En tu panel principal, haz clic en **"Add New..."** ➔ **"Project"**.
   - Verás tu repositorio `tcgbinder-store`. Haz clic en **"Import"**.
   - En la pantalla de configuración, no necesitas cambiar nada (deja todo por defecto).
   - Haz clic en el botón azul **"Deploy"**.

4. **¡Listo!**
   - En aproximadamente 45 segundos, Vercel te mostrará fuegos artificiales y te dará tu enlace oficial gratuito:
     `https://tu-proyecto.vercel.app`

---

### Opción 2: Desde la Terminal con Vercel CLI (Para usuarios avanzados)

Si prefieres la terminal:
1. Abre PowerShell o CMD dentro de esta carpeta `Vercel`.
2. Instala Vercel CLI (si no lo tienes):
   ```bash
   npm i -g vercel
   ```
3. Ejecuta el comando de despliegue:
   ```bash
   vercel --prod
   ```
4. Sigue las preguntas en pantalla (presiona Enter a las opciones por defecto) y te dará tu enlace al instante.

---

## ⚡ Paso Final: Conectar tu Bot de Telegram en 1 Clic

Una vez que tengas tu URL de Vercel (por ejemplo `https://tcgbinder-store.vercel.app`):

1. Abre tu navegador y visita:
   ```
   https://tu-proyecto.vercel.app/api/telegram/set-webhook
   ```
2. Verás en pantalla una respuesta en verde confirmando:
   `"Webhook was set"` y `"✅ Webhook de Telegram vinculado exitosamente a tu dominio Vercel."`
3. ¡A partir de ese instante, cada compra que tus amigos hagan en la web enviará la alerta a Telegram con botones interactivos para **Aprobar** o **Rechazar** el pedido!

---

## 🔄 ¿Cómo funciona el inventario con Google Sheets en Vercel?

- **Ventas en la web:** Cada vez que alguien compra una carta, el sistema contacta directamente el script de tu Google Sheet y **descuenta el stock en la nube al instante**.
- **Si agregas nuevas expansiones o cartas en tu Google Sheet:**
  1. En tu computadora ejecutas:
     ```bash
     python sync_google_sheet.py
     ```
  2. Esto actualiza `data/inventory.json` y `public/inventory_data.js`.
  3. Haces commit o subes esos dos archivos a tu repositorio de GitHub, y Vercel se actualizará automáticamente en 30 segundos.
