// ==============================================================================
// TCGBinder - Configuración Central de Firebase (Google Auth & Real-Time Sync)
// ==============================================================================

window.TCG_FIREBASE_CONFIG = {
  apiKey: "AIzaSyDWkIz93F0hFD4JzoW3Bl_EtS7SlEBp8iM",
  authDomain: "tcgbinderdb.firebaseapp.com",
  databaseURL: "https://tcgbinderdb-default-rtdb.firebaseio.com",
  projectId: "tcgbinderdb",
  storageBucket: "tcgbinderdb.firebasestorage.app",
  messagingSenderId: "434048640355",
  appId: "1:434048640355:web:f9338df4033942509c5f56",
  measurementId: "G-HXTSQTZF7K"
};

// Inicialización Automática de Servicios de Firebase
(function() {
  const cfg = window.TCG_FIREBASE_CONFIG;
  if (typeof firebase !== 'undefined' && cfg && cfg.apiKey) {
    try {
      if (!firebase.apps.length) {
        firebase.initializeApp(cfg);
      }
      
      // 1. Google Authentication
      if (typeof firebase.auth === 'function') {
        window.tcgAuth = firebase.auth();
      }
      
      // 2. Cloud Firestore (Base de datos flexible)
      if (typeof firebase.firestore === 'function') {
        window.tcgDb = firebase.firestore();
      }

      // 3. Realtime Database (Sincronización instantánea de stock y órdenes)
      if (typeof firebase.database === 'function') {
        window.tcgRtdb = firebase.database();
      }

      console.log("🔥 TCGBinder: Firebase inicializado con éxito (Auth, Firestore y Realtime DB).");
    } catch (err) {
      console.warn("⚠️ Advertencia al inicializar Firebase:", err);
    }
  }
})();
