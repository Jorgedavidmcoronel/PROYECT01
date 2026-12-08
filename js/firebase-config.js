export const firebaseConfig = {
  apiKey: "AIzaSyCVJpP3HfI3rIaOm-UO-3gws-0uomVqfww",
  authDomain: "proyect01-e3f88.firebaseapp.com",
  projectId: "proyect01-e3f88",
  storageBucket: "proyect01-e3f88.firebasestorage.app",
  messagingSenderId: "16491780486",
  appId: "1:16491780486:web:aa34388216588ac515f407",
};

export const FIREBASE_SDK = "https://www.gstatic.com/firebasejs/10.14.1";

const CLAVE_LOCAL = "p01:firebaseConfig";

export function configuracionValida(cfg) {
  return Boolean(
    cfg &&
      cfg.apiKey &&
      cfg.projectId &&
      cfg.appId &&
      !String(cfg.apiKey).startsWith("TU_") &&
      !String(cfg.appId).startsWith("TU_")
  );
}

export function obtenerConfigFirebase() {
  if (configuracionValida(firebaseConfig)) return firebaseConfig;
  try {
    const guardada = JSON.parse(localStorage.getItem(CLAVE_LOCAL) || "null");
    if (configuracionValida(guardada)) return guardada;
  } catch {
    localStorage.removeItem(CLAVE_LOCAL);
  }
  return null;
}

export function guardarConfigFirebase(texto) {
  const limpio = String(texto)
    .replace(/^[\s\S]*?firebaseConfig\s*=\s*/, "")
    .replace(/;?\s*$/, "")
    .trim();
  let cfg;
  try {
    cfg = JSON.parse(limpio);
  } catch {
    cfg = JSON.parse(limpio.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/g, "}"));
  }
  if (!configuracionValida(cfg)) throw new Error("La configuración no tiene apiKey, projectId y appId válidos.");
  localStorage.setItem(CLAVE_LOCAL, JSON.stringify(cfg));
  return cfg;
}

export function borrarConfigFirebase() {
  localStorage.removeItem(CLAVE_LOCAL);
}

export async function iniciarFirebase(cfg) {
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${FIREBASE_SDK}/firebase-app.js`),
    import(`${FIREBASE_SDK}/firebase-auth.js`),
    import(`${FIREBASE_SDK}/firebase-firestore.js`),
  ]);
  const app = appMod.initializeApp(cfg);
  const auth = authMod.getAuth(app);
  let firestore;
  try {
    firestore = fsMod.initializeFirestore(app, {
      localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
    });
  } catch {
    firestore = fsMod.getFirestore(app);
  }
  return { app, auth, firestore, authMod, fsMod };
}
