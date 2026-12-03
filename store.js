// Courtside data layer.
// One small set of functions (get, set, watch, list...) that works two ways:
//   cloud mode: Firebase Auth + Firestore, so every phone sees the same data live
//   demo mode:  this device only (localStorage), used until firebase-config.js is filled in
import { firebaseConfig } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';

export async function initStore() {
  if (firebaseConfig.apiKey) {
    try { return await cloudStore(); }
    catch (e) { console.warn('Firebase could not start, using demo mode', e); }
  }
  return demoStore();
}

async function cloudStore() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(SDK + 'firebase-app.js'),
    import(SDK + 'firebase-auth.js'),
    import(SDK + 'firebase-firestore.js')
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const ref = p => F.doc(db, p);
  const toUser = u => u ? { uid: u.uid, name: u.displayName || (u.email || '').split('@')[0] || 'Player', email: u.email || '' } : null;
  return {
    mode: 'cloud',
    onUser: cb => A.onAuthStateChanged(auth, u => cb(toUser(u))),
    async signInGoogle() {
      const p = new A.GoogleAuthProvider();
      try { await A.signInWithPopup(auth, p); }
      catch (e) { if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') await A.signInWithRedirect(auth, p); else throw e; }
    },
    signInEmail: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
    async signUpEmail(email, pw, name) {
      const c = await A.createUserWithEmailAndPassword(auth, email, pw);
      if (name) await A.updateProfile(c.user, { displayName: name });
      return toUser(c.user);
    },
    resetPassword: email => A.sendPasswordResetEmail(auth, email),
    signOut: () => A.signOut(auth),
    async get(p) { const s = await F.getDoc(ref(p)); return s.exists() ? s.data() : null; },
    set: (p, data, merge = false) => F.setDoc(ref(p), data, { merge }),
    del: p => F.deleteDoc(ref(p)),
    watch: (p, cb, err) => F.onSnapshot(ref(p), s => cb(s.exists() ? s.data() : null), e => err && err(e)),
    async list(col, o = {}) {
      const parts = [];
      if (o.order) parts.push(F.orderBy(o.order, 'desc'));
      if (o.limit) parts.push(F.limit(o.limit));
      const c = F.collection(db, col);
      const s = await F.getDocs(parts.length ? F.query(c, ...parts) : c);
      return s.docs.map(d => ({ id: d.id, ...d.data() }));
    }
  };
}

function demoStore() {
  const KEY = 'courtside-demo-db';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  let data = read();
  const watchers = new Map();
  const copy = v => v == null ? null : JSON.parse(JSON.stringify(v));
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { console.warn('Demo storage full', e); } };
  const notify = p => (watchers.get(p) || new Set()).forEach(cb => cb(copy(data[p])));
  // Another tab on this device changed the data: lets you test "live view" with two tabs.
  window.addEventListener('storage', e => {
    if (e.key !== KEY) return;
    const old = data; data = read();
    for (const p of watchers.keys()) if (JSON.stringify(old[p]) !== JSON.stringify(data[p])) notify(p);
  });
  const user = { uid: 'demo-user', name: 'Demo coach', email: '' };
  return {
    mode: 'demo',
    onUser: cb => { setTimeout(() => cb(user), 0); return () => {}; },
    signInGoogle: async () => {}, signInEmail: async () => {}, signUpEmail: async () => user,
    resetPassword: async () => {}, signOut: async () => {},
    get: async p => copy(data[p]),
    async set(p, d, merge = false) { data[p] = merge && data[p] ? { ...data[p], ...copy(d) } : copy(d); persist(); notify(p); },
    async del(p) { delete data[p]; persist(); notify(p); },
    watch(p, cb) {
      if (!watchers.has(p)) watchers.set(p, new Set());
      watchers.get(p).add(cb);
      setTimeout(() => cb(copy(data[p])), 0);
      return () => watchers.get(p).delete(cb);
    },
    async list(col, o = {}) {
      const depth = col.split('/').length + 1;
      let out = Object.keys(data).filter(k => k.startsWith(col + '/') && k.split('/').length === depth)
        .map(k => ({ id: k.split('/').pop(), ...copy(data[k]) }));
      if (o.order) out.sort((a, b) => (b[o.order] || 0) - (a[o.order] || 0));
      if (o.limit) out = out.slice(0, o.limit);
      return out;
    }
  };
}
