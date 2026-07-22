"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { initializeApp, getApps } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { getDatabase, onValue, push, ref, set, update } from "firebase/database";
import { getDownloadURL, getStorage, ref as storageRef, uploadBytes } from "firebase/storage";

const firebaseConfig = {
  apiKey: "AIzaSyB3BHHh94t_WmyUHFvzIlmfRUW3tHq2XC0",
  authDomain: "project-2be81f90-7132-4b3f-ac0.firebaseapp.com",
  databaseURL: "https://project-2be81f90-7132-4b3f-ac0-default-rtdb.firebaseio.com",
  projectId: "project-2be81f90-7132-4b3f-ac0",
  storageBucket: "project-2be81f90-7132-4b3f-ac0.firebasestorage.app",
  messagingSenderId: "602477706615",
  appId: "1:602477706615:web:2247a85babee7a3f2e7572",
  measurementId: "G-6DVFNCLNTR",
};

const app = getApps()[0] ?? initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const storage = getStorage(app);
const ADMIN_EMAIL = "aitormascapo@gmail.com";

const statuses = ["Recibido", "Diagnosticando", "Esperando aprobación", "En reparación", "Listo para retirar", "Entregado"] as const;
type Status = (typeof statuses)[number];
type View = "inicio" | "ordenes" | "nueva" | "detalle" | "ajustes" | "admin";

type HistoryEvent = { label: string; at: number };

type Order = {
  id: string;
  code: string;
  customerName: string;
  phone: string;
  brand: string;
  model: string;
  issue: string;
  notes: string;
  status: Status;
  estimate: number;
  createdAt: number;
  updatedAt: number;
  photoUrls?: string[];
  diagnosis?: string;
  finalEstimate?: number;
  deposit?: number;
  approvalStatus?: "pending" | "approved" | "rejected";
  approvalAt?: number;
  archived?: boolean;
  history?: HistoryEvent[];
};

type PublicOrder = Pick<Order, "code" | "customerName" | "brand" | "model" | "status" | "updatedAt" | "createdAt" | "diagnosis" | "finalEstimate" | "approvalStatus" | "approvalAt"> & { ownerUid: string };

type WorkshopProfile = {
  name: string;
  whatsapp: string;
  address: string;
  logoUrl?: string;
  ownerEmail: string;
  plan: "trial" | "active" | "paused";
  createdAt: number;
  trialEndsAt: number;
  currency?: "ARS" | "USD";
  warrantyText?: string;
  receiptFooter?: string;
  updatedAt?: number;
};

type AdminWorkshop = { uid: string; profile: WorkshopProfile; orderCount: number; lastActivity: number };

const demoOrders: Order[] = [
  { id: "demo-1", code: "TL-4821", customerName: "Martín Acosta", phone: "11 5555 0182", brand: "Samsung", model: "Galaxy A54", issue: "No enciende después de una caída", notes: "Tiene marca previa en esquina inferior.", status: "Diagnosticando", estimate: 0, createdAt: Date.now() - 7200000, updatedAt: Date.now() - 1800000 },
  { id: "demo-2", code: "TL-4818", customerName: "Lucía Molina", phone: "11 5555 7731", brand: "Apple", model: "iPhone 12", issue: "Cambio de batería", notes: "Salud de batería al 71%.", status: "Esperando aprobación", estimate: 68000, createdAt: Date.now() - 86400000, updatedAt: Date.now() - 3600000 },
  { id: "demo-3", code: "TL-4815", customerName: "Diego Núñez", phone: "11 5555 3406", brand: "Motorola", model: "Moto G52", issue: "Módulo de pantalla roto", notes: "Equipo funcional, táctil sin respuesta.", status: "Listo para retirar", estimate: 92000, createdAt: Date.now() - 172800000, updatedAt: Date.now() - 7200000 },
];

function makeCode() {
  return `TL-${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

function money(value: number, currency: "ARS" | "USD" = "ARS") {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
}

function relativeDate(timestamp: number) {
  const hours = Math.max(1, Math.round((Date.now() - timestamp) / 3600000));
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [orders, setOrders] = useState<Order[]>(demoOrders);
  const [view, setView] = useState<View>("inicio");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [query, setQuery] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authError, setAuthError] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [publicOrder, setPublicOrder] = useState<PublicOrder | null | undefined>(undefined);
  const [trackingCode, setTrackingCode] = useState("");
  const [locationReady, setLocationReady] = useState(false);
  const [showLanding, setShowLanding] = useState(false);
  const [profile, setProfile] = useState<WorkshopProfile | null | undefined>(undefined);
  const [adminWorkshops, setAdminWorkshops] = useState<AdminWorkshop[]>([]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = (message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3200);
  };

  useEffect(() => onAuthStateChanged(auth, (nextUser) => {
    setUser(nextUser);
    setAuthReady(true);
  }), []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("seguimiento");
    if (params.get("registro") === "1") setAuthMode("register");
    setShowLanding(!code && !params.has("app"));
    setLocationReady(true);
    if (!code) return;
    setTrackingCode(code.toUpperCase());
    const publicRef = ref(db, `publicOrders/${code.toUpperCase()}`);
    return onValue(publicRef, (snapshot) => setPublicOrder(snapshot.exists() ? snapshot.val() : null), () => setPublicOrder(null));
  }, []);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      return;
    }
    return onValue(ref(db, `workshops/${user.uid}/profile`), (snapshot) => {
      setProfile(snapshot.exists() ? snapshot.val() : null);
    });
  }, [user]);

  useEffect(() => {
    if (user?.email?.toLowerCase() !== ADMIN_EMAIL) {
      setAdminWorkshops([]);
      return;
    }
    return onValue(ref(db, "workshops"), (snapshot) => {
      const data = snapshot.val() as Record<string, { profile?: WorkshopProfile; orders?: Record<string, Omit<Order, "id">> }> | null;
      const next = data ? Object.entries(data).flatMap(([uid, workshop]) => {
        if (!workshop.profile) return [];
        const orderValues = Object.values(workshop.orders || {});
        return [{ uid, profile: workshop.profile, orderCount: orderValues.length, lastActivity: Math.max(workshop.profile.updatedAt || workshop.profile.createdAt, ...orderValues.map((order) => order.updatedAt || order.createdAt)) }];
      }).sort((a, b) => b.lastActivity - a.lastActivity) : [];
      setAdminWorkshops(next);
    });
  }, [user]);

  useEffect(() => {
    if (!user) {
      setOrders(demoOrders);
      return;
    }
    return onValue(ref(db, `workshops/${user.uid}/orders`), (snapshot) => {
      const data = snapshot.val() as Record<string, Omit<Order, "id">> | null;
      const next = data ? Object.entries(data).map(([id, value]) => ({ ...value, id })).filter((order) => !order.archived).sort((a, b) => b.createdAt - a.createdAt) : [];
      setOrders(next);
    });
  }, [user]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return orders;
    return orders.filter((order) => `${order.customerName} ${order.brand} ${order.model} ${order.code}`.toLowerCase().includes(needle));
  }, [orders, query]);

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "");
    const password = String(form.get("password") || "");
    setBusy(true);
    setAuthError("");
    try {
      if (authMode === "register") await createUserWithEmailAndPassword(auth, email, password);
      else await signInWithEmailAndPassword(auth, email, password);
      notify(authMode === "register" ? "Tu taller ya está listo" : "Sesión iniciada");
    } catch (error) {
      const message = error instanceof Error ? error.message : "No pudimos ingresar";
      setAuthError(message.includes("auth/invalid-credential") ? "Correo o contraseña incorrectos." : message.includes("auth/email-already-in-use") ? "Ese correo ya está registrado." : message.includes("auth/weak-password") ? "Usá una contraseña de al menos 6 caracteres." : "No pudimos completar el ingreso. Revisá que Email/Password esté habilitado en Firebase.");
    } finally {
      setBusy(false);
    }
  }

  async function createOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) {
      notify("Creá una cuenta para guardar órdenes reales");
      setView("inicio");
      return;
    }
    setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const code = makeCode();
    const orderRef = push(ref(db, `workshops/${user.uid}/orders`));
    const id = orderRef.key!;
    const files = form.getAll("photos").filter((item): item is File => item instanceof File && item.size > 0).slice(0, 4);
    try {
      const photoUrls = await Promise.all(files.map(async (file, index) => {
        const fileRef = storageRef(storage, `workshops/${user.uid}/orders/${id}/${Date.now()}-${index}-${file.name}`);
        await uploadBytes(fileRef, file);
        return getDownloadURL(fileRef);
      }));
      const now = Date.now();
      const order: Omit<Order, "id"> = {
        code,
        customerName: String(form.get("customerName")),
        phone: String(form.get("phone")),
        brand: String(form.get("brand")),
        model: String(form.get("model")),
        issue: String(form.get("issue")),
        notes: String(form.get("notes")),
        estimate: Number(form.get("estimate")) || 0,
        status: "Recibido",
        createdAt: now,
        updatedAt: now,
        photoUrls,
        diagnosis: "",
        finalEstimate: Number(form.get("estimate")) || 0,
        deposit: 0,
        approvalStatus: "pending",
        history: [{ label: "Equipo recibido", at: now }],
      };
      const publicData: PublicOrder = { code, customerName: order.customerName.split(" ")[0], brand: order.brand, model: order.model, status: order.status, createdAt: now, updatedAt: now, ownerUid: user.uid, diagnosis: "", finalEstimate: order.finalEstimate, approvalStatus: "pending" };
      await Promise.all([set(orderRef, order), set(ref(db, `publicOrders/${code}`), publicData)]);
      formElement.reset();
      setView("ordenes");
      notify(`Orden ${code} creada`);
    } catch {
      notify("No pudimos guardar. Revisá las reglas de Firebase.");
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(order: Order, status: Status) {
    if (!user || order.id.startsWith("demo")) {
      notify("Ingresá para modificar órdenes reales");
      return;
    }
    const updatedAt = Date.now();
    const history = [...(order.history || []), { label: `Estado: ${status}`, at: updatedAt }];
    await Promise.all([
      update(ref(db, `workshops/${user.uid}/orders/${order.id}`), { status, updatedAt, history }),
      update(ref(db, `publicOrders/${order.code}`), { status, updatedAt }),
    ]);
    notify(`${order.code}: ${status}`);
  }

  function openOrder(order: Order) {
    setSelectedOrderId(order.id);
    setView("detalle");
  }

  async function saveOrderDetails(event: FormEvent<HTMLFormElement>, order: Order) {
    event.preventDefault();
    if (!user || order.id.startsWith("demo")) {
      notify("Ingresá para editar una orden real");
      return;
    }
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const newFiles = form.getAll("extraPhotos").filter((item): item is File => item instanceof File && item.size > 0).slice(0, 6);
      const uploaded = await Promise.all(newFiles.map(async (file, index) => {
        const fileRef = storageRef(storage, `workshops/${user.uid}/orders/${order.id}/${Date.now()}-extra-${index}-${file.name}`);
        await uploadBytes(fileRef, file);
        return getDownloadURL(fileRef);
      }));
      const now = Date.now();
      const diagnosis = String(form.get("diagnosis"));
      const finalEstimate = Number(form.get("finalEstimate")) || 0;
      const next = {
        customerName: String(form.get("customerName")), phone: String(form.get("phone")), brand: String(form.get("brand")), model: String(form.get("model")), issue: String(form.get("issue")), notes: String(form.get("notes")), diagnosis, finalEstimate, deposit: Number(form.get("deposit")) || 0,
        photoUrls: [...(order.photoUrls || []), ...uploaded], updatedAt: now,
        history: [...(order.history || []), { label: "Ficha actualizada", at: now }],
      };
      await Promise.all([
        update(ref(db, `workshops/${user.uid}/orders/${order.id}`), next),
        update(ref(db, `publicOrders/${order.code}`), { customerName: next.customerName.split(" ")[0], brand: next.brand, model: next.model, diagnosis, finalEstimate, updatedAt: now }),
      ]);
      notify("Cambios guardados");
    } catch {
      notify("No pudimos guardar los cambios");
    } finally {
      setBusy(false);
    }
  }

  async function archiveOrder(order: Order) {
    if (!user || order.id.startsWith("demo")) return notify("Ingresá para archivar órdenes reales");
    await update(ref(db, `workshops/${user.uid}/orders/${order.id}`), { archived: true, updatedAt: Date.now() });
    setView("ordenes");
    notify(`${order.code} archivada`);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const logo = form.get("logo");
      let logoUrl = "";
      if (logo instanceof File && logo.size > 0) {
        const logoRef = storageRef(storage, `workshops/${user.uid}/profile/logo-${Date.now()}-${logo.name}`);
        await uploadBytes(logoRef, logo);
        logoUrl = await getDownloadURL(logoRef);
      }
      const now = Date.now();
      const nextProfile: WorkshopProfile = {
        name: String(form.get("name")),
        whatsapp: String(form.get("whatsapp")),
        address: String(form.get("address")),
        logoUrl,
        ownerEmail: user.email || "",
        plan: "trial",
        createdAt: now,
        trialEndsAt: now + 14 * 24 * 60 * 60 * 1000,
        currency: "ARS",
        warrantyText: "Garantía de 30 días únicamente sobre la reparación realizada.",
        receiptFooter: "Gracias por confiar en nuestro taller.",
      };
      await set(ref(db, `workshops/${user.uid}/profile`), nextProfile);
      notify("Tu taller quedó configurado");
    } catch {
      notify("No pudimos guardar el perfil. Revisá Storage e intentá de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  async function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !profile) return;
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const logo = form.get("logo");
      let logoUrl = profile.logoUrl || "";
      if (logo instanceof File && logo.size > 0) {
        const logoRef = storageRef(storage, `workshops/${user.uid}/profile/logo-${Date.now()}-${logo.name}`);
        await uploadBytes(logoRef, logo);
        logoUrl = await getDownloadURL(logoRef);
      }
      await update(ref(db, `workshops/${user.uid}/profile`), {
        name: String(form.get("name")), whatsapp: String(form.get("whatsapp")), address: String(form.get("address")), logoUrl,
        currency: String(form.get("currency")) as "ARS" | "USD", warrantyText: String(form.get("warrantyText")), receiptFooter: String(form.get("receiptFooter")), updatedAt: Date.now(),
      });
      notify("Configuración guardada");
    } catch {
      notify("No pudimos guardar la configuración");
    } finally {
      setBusy(false);
    }
  }

  async function adminUpdatePlan(workshop: AdminWorkshop, action: "activate" | "extend" | "pause") {
    if (user?.email?.toLowerCase() !== ADMIN_EMAIL) return;
    const now = Date.now();
    const values = action === "activate" ? { plan: "active", updatedAt: now } : action === "pause" ? { plan: "paused", updatedAt: now } : { plan: "trial", trialEndsAt: Math.max(now, workshop.profile.trialEndsAt || now) + 14 * 86400000, updatedAt: now };
    try {
      await update(ref(db, `workshops/${workshop.uid}/profile`), values);
      notify(action === "activate" ? `${workshop.profile.name}: plan activado` : action === "pause" ? `${workshop.profile.name}: cuenta pausada` : `${workshop.profile.name}: prueba extendida`);
    } catch {
      notify("Firebase rechazó el cambio. Publicá las nuevas reglas de administrador.");
    }
  }

  function shareOrder(order: Order) {
    const url = `${window.location.origin}/?seguimiento=${order.code}`;
    const message = `Hola ${order.customerName.split(" ")[0]}, podés seguir la reparación de tu ${order.brand} ${order.model} acá: ${url}`;
    window.open(`https://wa.me/${order.phone.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`, "_blank");
  }

  if (trackingCode) return <TrackingPage code={trackingCode} order={publicOrder} />;

  if (!authReady || !locationReady) return <div className="loading-screen"><span className="brand-mark">TL</span><p>Preparando tu taller…</p></div>;

  if (showLanding) return <LandingPage />;

  if (user && profile === undefined) return <div className="loading-screen"><span className="brand-mark">TL</span><p>Cargando tu taller…</p></div>;

  if (user && profile === null) return <Onboarding user={user} busy={busy} onSubmit={saveProfile} />;

  const trialDays = profile ? Math.max(0, Math.ceil((profile.trialEndsAt - Date.now()) / 86400000)) : 14;
  const isAdmin = user?.email?.toLowerCase() === ADMIN_EMAIL;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand" onClick={() => setView("inicio")} aria-label="Ir al inicio"><span className="brand-mark">TL</span><span><strong>TallerListo</strong><small>Gestión de reparaciones</small></span></button>
        <nav aria-label="Navegación principal">
          <button className={view === "inicio" ? "active" : ""} onClick={() => setView("inicio")}><span>⌂</span>Resumen</button>
          <button className={view === "ordenes" ? "active" : ""} onClick={() => setView("ordenes")}><span>▤</span>Órdenes <b>{orders.length}</b></button>
          <button className={view === "nueva" ? "active" : ""} onClick={() => setView("nueva")}><span>＋</span>Nueva orden</button>
          {user && <button className={view === "ajustes" ? "active" : ""} onClick={() => setView("ajustes")}><span>⚙</span>Configuración</button>}
          {isAdmin && <button className={view === "admin" ? "active admin-link" : "admin-link"} onClick={() => setView("admin")}><span>◆</span>Administración</button>}
        </nav>
        <div className="side-bottom">
          <div className={`plan-card ${trialDays === 0 ? "expired" : ""}`}><span>{profile?.plan === "active" ? "ACTIVO" : "PRUEBA"}</span><strong>Plan Profesional</strong><p>{profile?.plan === "active" ? "Suscripción activa." : trialDays > 0 ? `${trialDays} días restantes de prueba.` : "La prueba ha finalizado."}</p><div><i style={{ width: `${Math.min(100, Math.max(4, trialDays / 14 * 100))}%` }} /></div></div>
          {user ? <button className="account" onClick={() => signOut(auth)}><span>{profile?.logoUrl ? <img src={profile.logoUrl} alt=""/> : profile?.name.slice(0, 1).toUpperCase()}</span><span><strong>{profile?.name || user.email?.split("@")[0]}</strong><small>Cerrar sesión</small></span></button> : <button className="account" onClick={() => setView("inicio")}><span>?</span><span><strong>Modo demostración</strong><small>Ingresar al taller</small></span></button>}
        </div>
      </aside>

      <main>
        <header className="topbar"><button className="mobile-brand" onClick={() => setView("inicio")}><span className="brand-mark">TL</span>TallerListo</button><div className="top-actions"><span className="live-dot">●</span><span>{user ? "Sincronizado" : "Datos de ejemplo"}</span><button onClick={() => setView("nueva")}>＋ Nueva orden</button></div></header>

        {view === "inicio" && <Dashboard orders={orders} user={user} onNew={() => setView("nueva")} onOrders={() => setView("ordenes")} onStatus={changeStatus} onShare={shareOrder} onOpen={openOrder} authMode={authMode} setAuthMode={setAuthMode} handleAuth={handleAuth} authError={authError} busy={busy} />}
        {view === "ordenes" && <Orders orders={filtered} query={query} setQuery={setQuery} onStatus={changeStatus} onShare={shareOrder} onOpen={openOrder} onNew={() => setView("nueva")} />}
        {view === "nueva" && <NewOrder onSubmit={createOrder} busy={busy} onCancel={() => setView("ordenes")} />}
        {view === "detalle" && selectedOrderId && <OrderDetail order={orders.find((order) => order.id === selectedOrderId)} profile={profile || undefined} busy={busy} onBack={() => setView("ordenes")} onSave={saveOrderDetails} onStatus={changeStatus} onShare={shareOrder} onArchive={archiveOrder} />}
        {view === "ajustes" && user && profile && <Settings profile={profile} user={user} trialDays={trialDays} busy={busy} onSubmit={updateProfile} />}
        {view === "admin" && isAdmin && <AdminPanel workshops={adminWorkshops} onPlan={adminUpdatePlan} />}
      </main>

      <nav className="mobile-nav" aria-label="Navegación móvil"><button className={view === "inicio" ? "active" : ""} onClick={() => setView("inicio")}><span>⌂</span>Inicio</button><button className={view === "ordenes" ? "active" : ""} onClick={() => setView("ordenes")}><span>▤</span>Órdenes</button><button className="mobile-new" onClick={() => setView("nueva")}><span>＋</span>Nueva</button></nav>
      {toast && <div className="toast" role="status">✓ {toast}</div>}
    </div>
  );
}

function LandingPage() {
  return <div className="landing">
    <header className="landing-nav"><a className="landing-brand" href="/"><span className="brand-mark">TL</span><span>TallerListo</span></a><nav><a href="#como-funciona">Cómo funciona</a><a href="#beneficios">Beneficios</a><a href="#precio">Precio</a></nav><div><a className="nav-login" href="/?app=1">Ingresar</a><a className="nav-cta" href="/?app=1&registro=1">Probar gratis</a></div></header>

    <main>
      <section className="landing-hero"><div className="hero-copy"><span className="landing-kicker"><i/> HECHO PARA TALLERES DE CELULARES</span><h1>Menos mensajes.<br/><em>Más reparaciones.</em></h1><p>Recibí equipos con fotos, ordená cada trabajo y mantené informado al cliente sin responder cien veces “¿ya está?”.</p><div className="hero-actions"><a className="landing-primary" href="/?app=1&registro=1">Probar gratis 14 días <span>→</span></a><a className="landing-secondary" href="/?app=1">Ver demostración</a></div><small>Sin tarjeta · Configuración en 2 minutos</small></div>
        <div className="product-scene" aria-label="Vista previa del sistema"><div className="scene-glow"/><div className="scene-window"><div className="scene-top"><span/><span/><span/><b>TallerListo</b></div><div className="scene-body"><aside><strong>TL</strong><i/><i/><i/></aside><div className="scene-content"><small>HOY EN EL TALLER</small><h3>Todo bajo control.</h3><div className="scene-stats"><div><span>ACTIVOS</span><b>12</b></div><div><span>LISTOS</span><b>4</b></div><div><span>APROBACIÓN</span><b>2</b></div></div><div className="scene-table"><p><i>S</i><span><b>Samsung Galaxy A54</b><small>Martín · TL-4821</small></span><em>Diagnosticando</em></p><p><i>A</i><span><b>iPhone 12</b><small>Lucía · TL-4818</small></span><em>Esperando aprobación</em></p><p><i>M</i><span><b>Moto G52</b><small>Diego · TL-4815</small></span><em>Listo para retirar</em></p></div></div></div></div><div className="scene-float"><span>✓</span><div><small>CLIENTE INFORMADO</small><strong>Seguimiento enviado</strong></div></div></div>
      </section>

      <section className="proof-strip"><p>Un ingreso claro evita discusiones después</p><div><span>◉ Fotos de recepción</span><span>✓ Estados claros</span><span>↗ Seguimiento por WhatsApp</span><span>▣ Historial ordenado</span></div></section>

      <section className="steps" id="como-funciona"><div className="section-intro"><span className="landing-kicker">ASÍ DE SIMPLE</span><h2>Del mostrador al cliente<br/>en menos de un minuto.</h2></div><div className="step-grid"><article><span>01</span><div className="step-icon">◎</div><h3>Recibí y documentá</h3><p>Cargá cliente, equipo, problema y fotos del estado en que ingresó.</p></article><article><span>02</span><div className="step-icon">▤</div><h3>Actualizá el trabajo</h3><p>Mové la reparación por estados y sabé qué necesita atención.</p></article><article><span>03</span><div className="step-icon">↗</div><h3>Informá sin esfuerzo</h3><p>El cliente consulta su enlace y recibe novedades por WhatsApp.</p></article></div></section>

      <section className="benefits" id="beneficios"><div className="benefit-card dark"><span className="landing-kicker">PARA EL TALLER</span><h2>Tu trabajo se ve tan profesional como realmente es.</h2><ul><li><span>✓</span> Menos interrupciones por WhatsApp</li><li><span>✓</span> Evidencia ante reclamos por daños</li><li><span>✓</span> Presupuestos y estados en un lugar</li><li><span>✓</span> Una experiencia que genera confianza</li></ul></div><div className="benefit-card client-card"><div className="phone-card"><span>ORDEN TL-4821</span><h3>Hola, Martín.</h3><p>Tu Samsung Galaxy A54 está en buenas manos.</p><div><i>✓</i><span><small>ESTADO ACTUAL</small><strong>En reparación</strong></span></div></div><span className="landing-kicker">PARA TU CLIENTE</span><h3>Claridad sin instalar nada.</h3><p>Abre un enlace privado desde el teléfono y sabe exactamente en qué etapa está su reparación.</p></div></section>

      <section className="pricing" id="precio"><div><span className="landing-kicker">PRECIO SIMPLE</span><h2>Probalo en tu taller.<br/>Decidí después.</h2><p>Catorce días para usar todas las funciones con trabajos reales.</p></div><article><span className="price-label">PLAN PROFESIONAL</span><div className="price"><b>USD 9</b><small>/ mes</small></div><ul><li>✓ Órdenes ilimitadas</li><li>✓ Fotos e historial</li><li>✓ Seguimiento para clientes</li><li>✓ Envío por WhatsApp</li></ul><a href="/?app=1&registro=1">Empezar prueba gratis →</a><small>Sin tarjeta. Cancelás cuando quieras.</small></article></section>

      <section className="final-cta"><span className="landing-kicker">TU TALLER, MÁS CLARO</span><h2>La próxima reparación puede empezar ordenada.</h2><p>Creá tu cuenta y recibí tu primer equipo en menos de dos minutos.</p><a href="/?app=1&registro=1">Probar TallerListo gratis →</a></section>
    </main>
    <footer className="landing-footer"><a className="landing-brand" href="/"><span className="brand-mark">TL</span><span>TallerListo</span></a><p>Gestión simple para talleres de reparación.</p><span>© {new Date().getFullYear()} TallerListo</span></footer>
  </div>;
}

function Onboarding({ user, busy, onSubmit }: { user: User; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [logoName, setLogoName] = useState("");
  return <main className="onboarding"><header><a className="landing-brand" href="/"><span className="brand-mark">TL</span><span>TallerListo</span></a><button onClick={() => signOut(auth)}>Salir</button></header><div className="onboarding-layout"><section className="onboarding-copy"><span className="landing-kicker"><i/> ÚLTIMO PASO</span><h1>Hagamos que se sienta como <em>tu taller.</em></h1><p>Estos datos identifican tus órdenes y preparan la experiencia que verán tus clientes.</p><div className="trial-note"><span>14</span><p><strong>días de prueba incluidos</strong><br/>Todas las funciones, sin tarjeta.</p></div></section><form className="onboarding-form" onSubmit={onSubmit}><div className="form-progress"><span>PASO 1 DE 1</span><i/></div><h2>Configurá tu taller</h2><p>Podrás cambiar estos datos más adelante.</p><label><span>Nombre del taller *</span><input name="name" required autoFocus placeholder="Ej. Central Phone"/></label><label><span>WhatsApp del taller *</span><input name="whatsapp" required inputMode="tel" placeholder="Ej. 11 2345 6789"/></label><label><span>Dirección</span><input name="address" placeholder="Ej. Av. Rivadavia 1234, CABA"/></label><label className="logo-field"><span>Logo <small>opcional</small></span><input name="logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogoName(e.target.files?.[0]?.name || "")}/><div><b>{logoName ? "✓" : "+"}</b><span><strong>{logoName || "Subí el logo del taller"}</strong><small>PNG, JPG o WEBP</small></span></div></label><div className="account-email"><span>Cuenta propietaria</span><strong>{user.email}</strong></div><button className="landing-primary" disabled={busy}>{busy ? "Preparando tu taller…" : "Entrar a mi taller →"}</button><small className="legal-note">Al continuar aceptás usar TallerListo para la gestión legítima de tu negocio.</small></form></div></main>;
}

function Settings({ profile, user, trialDays, busy, onSubmit }: { profile: WorkshopProfile; user: User; trialDays: number; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [logoName, setLogoName] = useState("");
  return <div className="content settings-content"><section className="page-heading compact"><div><span className="eyebrow">TU CUENTA</span><h1>Configuración del taller</h1><p>Datos visibles en órdenes, seguimientos y comprobantes.</p></div></section><div className="settings-layout"><form className="settings-form" onSubmit={onSubmit}><section className="detail-card"><div className="detail-card-title"><span>01</span><div><h2>Identidad del taller</h2><p>Cómo te reconocen tus clientes.</p></div></div><div className="settings-identity"><label className="settings-logo"><input name="logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setLogoName(e.target.files?.[0]?.name || "")}/>{profile.logoUrl ? <img src={profile.logoUrl} alt="Logo actual"/> : <span>{profile.name.slice(0, 1).toUpperCase()}</span>}<small>{logoName || "Cambiar logo"}</small></label><div className="form-grid"><label><span>Nombre del taller</span><input name="name" defaultValue={profile.name} required/></label><label><span>WhatsApp</span><input name="whatsapp" defaultValue={profile.whatsapp} required/></label><label className="full"><span>Dirección</span><input name="address" defaultValue={profile.address}/></label></div></div></section><section className="detail-card"><div className="detail-card-title"><span>02</span><div><h2>Documentos y moneda</h2><p>Textos que acompañarán tus comprobantes.</p></div></div><div className="form-grid"><label><span>Moneda principal</span><select name="currency" defaultValue={profile.currency || "ARS"}><option value="ARS">Pesos argentinos (ARS)</option><option value="USD">Dólares estadounidenses (USD)</option></select></label><label className="full"><span>Texto de garantía</span><textarea name="warrantyText" defaultValue={profile.warrantyText || "Garantía de 30 días únicamente sobre la reparación realizada."}/></label><label className="full"><span>Pie del comprobante</span><textarea name="receiptFooter" defaultValue={profile.receiptFooter || "Gracias por confiar en nuestro taller."}/></label></div></section><div className="settings-save"><span>Los cambios se aplicarán a las próximas comunicaciones.</span><button className="primary large" disabled={busy}>{busy ? "Guardando…" : "Guardar configuración"}</button></div></form><aside className="settings-aside"><section className="subscription-card"><span className="eyebrow">PLAN PROFESIONAL</span><strong>{profile.plan === "active" ? "Suscripción activa" : trialDays > 0 ? `${trialDays} días de prueba` : "Prueba finalizada"}</strong><p>{profile.plan === "active" ? "Tu cuenta tiene todas las funciones habilitadas." : trialDays > 0 ? "Podés usar todas las funciones durante este período." : "Todavía no bloqueamos tu cuenta piloto."}</p><div><i style={{ width: `${Math.min(100, Math.max(4, trialDays / 14 * 100))}%` }}/></div></section><section className="account-card"><span>CUENTA PROPIETARIA</span><strong>{user.email}</strong><p>Creada el {new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric" }).format(profile.createdAt)}</p><button onClick={() => signOut(auth)}>Cerrar sesión</button></section><section className="settings-note"><span>i</span><p>Por ahora el vencimiento es informativo. Activaremos el bloqueo cuando exista el panel administrativo y un método de cobro.</p></section></aside></div></div>;
}

function AdminPanel({ workshops, onPlan }: { workshops: AdminWorkshop[]; onPlan: (workshop: AdminWorkshop, action: "activate" | "extend" | "pause") => void }) {
  const [filter, setFilter] = useState("");
  const now = Date.now();
  const visible = workshops.filter((workshop) => `${workshop.profile.name} ${workshop.profile.ownerEmail}`.toLowerCase().includes(filter.toLowerCase()));
  const active = workshops.filter((workshop) => workshop.profile.plan === "active").length;
  const trials = workshops.filter((workshop) => workshop.profile.plan === "trial" && workshop.profile.trialEndsAt > now).length;
  const expired = workshops.filter((workshop) => workshop.profile.plan !== "active" && workshop.profile.trialEndsAt <= now).length;
  const totalOrders = workshops.reduce((sum, workshop) => sum + workshop.orderCount, 0);
  return <div className="content admin-content"><section className="admin-heading"><div><span className="eyebrow">CONTROL CENTRAL</span><h1>Administración</h1><p>Estado comercial y actividad de todos los talleres.</p></div><span className="admin-identity">◆ {ADMIN_EMAIL}</span></section><section className="admin-metrics"><article><span>TALLERES</span><strong>{workshops.length}</strong><p>{active} con plan activo</p></article><article><span>PRUEBAS ACTIVAS</span><strong>{trials}</strong><p>{expired} vencidas</p></article><article><span>ÓRDENES TOTALES</span><strong>{totalOrders}</strong><p>En toda la plataforma</p></article><article><span>ACTIVOS 7 DÍAS</span><strong>{workshops.filter((workshop) => now - workshop.lastActivity < 7 * 86400000).length}</strong><p>Con actividad reciente</p></article></section><section className="admin-table-card"><div className="admin-toolbar"><div><h2>Talleres registrados</h2><p>Gestioná pruebas y planes manualmente.</p></div><label className="search">⌕<input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Buscar taller o correo…"/></label></div><div className="admin-table"><div className="admin-row admin-table-head"><span>TALLER</span><span>ACTIVIDAD</span><span>ÓRDENES</span><span>PLAN</span><span>ACCIONES</span></div>{visible.map((workshop) => {
    const days = Math.max(0, Math.ceil((workshop.profile.trialEndsAt - now) / 86400000));
    return <article className="admin-row" key={workshop.uid}><div className="admin-workshop"><span>{workshop.profile.logoUrl ? <img src={workshop.profile.logoUrl} alt=""/> : workshop.profile.name.slice(0, 1).toUpperCase()}</span><div><strong>{workshop.profile.name}</strong><small>{workshop.profile.ownerEmail}</small></div></div><div className="admin-activity"><strong>{relativeDate(workshop.lastActivity)}</strong><small>Último movimiento</small></div><strong className="admin-orders">{workshop.orderCount}</strong><div><span className={`plan-badge plan-${workshop.profile.plan}`}>{workshop.profile.plan === "active" ? "Activo" : workshop.profile.plan === "paused" ? "Pausado" : days > 0 ? `Prueba · ${days}d` : "Vencido"}</span></div><div className="admin-actions"><button onClick={() => onPlan(workshop, "extend")}>+14 días</button>{workshop.profile.plan === "active" ? <button className="danger" onClick={() => onPlan(workshop, "pause")}>Pausar</button> : <button className="activate" onClick={() => onPlan(workshop, "activate")}>Activar</button>}</div></article>;
  })}{!visible.length && <div className="empty"><span>⌕</span><h3>No hay talleres para mostrar</h3><p>Los nuevos registros aparecerán automáticamente.</p></div>}</div></section><section className="admin-safety"><span>⌾</span><p><strong>Acceso protegido por Firebase.</strong> Ocultar el botón no es la medida de seguridad: las reglas validan este correo antes de permitir leer o modificar otros talleres.</p></section></div>;
}

function Dashboard({ orders, user, onNew, onOrders, onStatus, onShare, onOpen, authMode, setAuthMode, handleAuth, authError, busy }: { orders: Order[]; user: User | null; onNew: () => void; onOrders: () => void; onStatus: (o: Order, s: Status) => void; onShare: (o: Order) => void; onOpen: (o: Order) => void; authMode: "login" | "register"; setAuthMode: (m: "login" | "register") => void; handleAuth: (e: FormEvent<HTMLFormElement>) => void; authError: string; busy: boolean }) {
  const active = orders.filter((o) => !["Entregado", "Listo para retirar"].includes(o.status)).length;
  const ready = orders.filter((o) => o.status === "Listo para retirar").length;
  const pending = orders.filter((o) => o.status === "Esperando aprobación").length;
  return <div className="content">
    {!user && <section className="welcome-card"><div><span className="eyebrow">MODO DEMOSTRACIÓN</span><h1>Probá el flujo. Después hacelo tuyo.</h1><p>Estás viendo datos de ejemplo. Creá tu cuenta para registrar reparaciones reales y compartir seguimientos.</p></div><form onSubmit={handleAuth}><div className="auth-tabs"><button type="button" className={authMode === "login" ? "selected" : ""} onClick={() => setAuthMode("login")}>Ingresar</button><button type="button" className={authMode === "register" ? "selected" : ""} onClick={() => setAuthMode("register")}>Crear cuenta</button></div><input name="email" type="email" placeholder="tu@taller.com" required aria-label="Correo"/><input name="password" type="password" placeholder="Contraseña" minLength={6} required aria-label="Contraseña"/><button className="primary" disabled={busy}>{busy ? "Un momento…" : authMode === "login" ? "Entrar al taller" : "Crear mi taller"}</button>{authError && <p className="form-error">{authError}</p>}</form></section>}
    <section className="page-heading"><div><span className="eyebrow">HOY EN EL TALLER</span><h1>{user ? "Buen día. Esto requiere tu atención." : "Así se ve un taller ordenado."}</h1><p>{new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long" }).format(new Date())}</p></div><button className="primary large" onClick={onNew}>＋ Recibir un equipo</button></section>
    <section className="metrics"><article><span className="metric-icon amber">⌁</span><div><small>TRABAJOS ACTIVOS</small><strong>{active}</strong><p><b>+2</b> desde ayer</p></div></article><article><span className="metric-icon green">✓</span><div><small>LISTOS PARA RETIRAR</small><strong>{ready}</strong><p>Para avisar al cliente</p></div></article><article><span className="metric-icon blue">$</span><div><small>ESPERANDO APROBACIÓN</small><strong>{pending}</strong><p>{money(orders.filter((o) => o.status === "Esperando aprobación").reduce((sum, o) => sum + o.estimate, 0))}</p></div></article></section>
    <section className="panel"><div className="panel-heading"><div><h2>Últimos movimientos</h2><p>Reparaciones que cambiaron recientemente</p></div><button className="text-button" onClick={onOrders}>Ver todas →</button></div><div className="order-list">{orders.slice(0, 4).map((order) => <OrderRow key={order.id} order={order} onStatus={onStatus} onShare={onShare} onOpen={onOpen}/>)}</div></section>
  </div>;
}

function Orders({ orders, query, setQuery, onStatus, onShare, onOpen, onNew }: { orders: Order[]; query: string; setQuery: (v: string) => void; onStatus: (o: Order, s: Status) => void; onShare: (o: Order) => void; onOpen: (o: Order) => void; onNew: () => void }) {
  return <div className="content"><section className="page-heading compact"><div><span className="eyebrow">GESTIÓN DIARIA</span><h1>Órdenes de reparación</h1><p>Todo lo que ingresó al taller, en un solo lugar.</p></div><button className="primary large" onClick={onNew}>＋ Nueva orden</button></section><section className="panel"><div className="toolbar"><label className="search">⌕<input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar cliente, equipo o código…"/></label><span>{orders.length} resultados</span></div><div className="order-list">{orders.length ? orders.map((order) => <OrderRow key={order.id} order={order} onStatus={onStatus} onShare={onShare} onOpen={onOpen}/>) : <div className="empty"><span>⌕</span><h3>No encontramos órdenes</h3><p>Probá con otro cliente, equipo o código.</p></div>}</div></section></div>;
}

function OrderRow({ order, onStatus, onShare, onOpen }: { order: Order; onStatus: (o: Order, s: Status) => void; onShare: (o: Order) => void; onOpen: (o: Order) => void }) {
  return <article className="order-row"><button className="device-thumb" onClick={() => onOpen(order)}>{order.photoUrls?.[0] ? <img src={order.photoUrls[0]} alt="Equipo recibido"/> : <span>{order.brand.slice(0, 1)}</span>}</button><button className="order-main order-open" onClick={() => onOpen(order)}><div className="order-title"><strong>{order.brand} {order.model}</strong><span>{order.code}</span></div><p>{order.customerName} · {order.issue}</p></button><div className="order-time"><small>ACTUALIZADO</small><span>{relativeDate(order.updatedAt)}</span></div><select value={order.status} onChange={(e) => onStatus(order, e.target.value as Status)} className={`status status-${statuses.indexOf(order.status)}`} aria-label={`Estado de ${order.code}`}>{statuses.map((status) => <option key={status}>{status}</option>)}</select><button className="share" onClick={() => onShare(order)} title="Enviar seguimiento por WhatsApp">↗</button></article>;
}

function OrderDetail({ order, profile, busy, onBack, onSave, onStatus, onShare, onArchive }: { order?: Order; profile?: WorkshopProfile; busy: boolean; onBack: () => void; onSave: (event: FormEvent<HTMLFormElement>, order: Order) => void; onStatus: (order: Order, status: Status) => void; onShare: (order: Order) => void; onArchive: (order: Order) => void }) {
  const [publicState, setPublicState] = useState<PublicOrder | null>(null);
  const [photoCount, setPhotoCount] = useState(0);
  const [showReceipt, setShowReceipt] = useState(false);
  useEffect(() => {
    if (!order || order.id.startsWith("demo")) return;
    return onValue(ref(db, `publicOrders/${order.code}`), (snapshot) => {
      const value = snapshot.val() as PublicOrder | null;
      setPublicState(value);
      if (value && !value.approvalStatus) update(ref(db, `publicOrders/${order.code}`), { approvalStatus: "pending" });
    });
  }, [order?.code, order?.id]);
  if (!order) return <div className="content"><div className="empty"><h3>Esta orden ya no está disponible</h3><button className="secondary" onClick={onBack}>Volver</button></div></div>;
  const approval = publicState?.approvalStatus || order.approvalStatus || "pending";
  const estimate = order.finalEstimate || order.estimate || 0;
  const balance = Math.max(0, estimate - (order.deposit || 0));
  return <><div className="content detail-content"><div className="detail-nav"><button onClick={onBack}>← Volver a órdenes</button><div><button className="secondary receipt-button" onClick={() => setShowReceipt(true)}>▣ Comprobante</button><button className="secondary" onClick={() => onShare(order)}>↗ Enviar seguimiento</button><button className="archive-button" onClick={() => onArchive(order)}>Archivar</button></div></div><section className="detail-heading"><div><span className="eyebrow">ORDEN {order.code}</span><h1>{order.brand} {order.model}</h1><p>{order.customerName} · Ingresó {new Intl.DateTimeFormat("es-AR", { day: "numeric", month: "long", year: "numeric" }).format(order.createdAt)}</p></div><select value={order.status} onChange={(e) => onStatus(order, e.target.value as Status)} className={`status detail-status status-${statuses.indexOf(order.status)}`}>{statuses.map((status) => <option key={status}>{status}</option>)}</select></section>
    <div className="detail-layout"><form className="detail-form" onSubmit={(event) => onSave(event, order)}><section className="detail-card"><div className="detail-card-title"><span>01</span><div><h2>Equipo y cliente</h2><p>Datos de contacto y recepción.</p></div></div><div className="form-grid"><label><span>Cliente</span><input name="customerName" defaultValue={order.customerName} required/></label><label><span>WhatsApp</span><input name="phone" defaultValue={order.phone} required/></label><label><span>Marca</span><input name="brand" defaultValue={order.brand} required/></label><label><span>Modelo</span><input name="model" defaultValue={order.model} required/></label><label className="full"><span>Problema informado</span><textarea name="issue" defaultValue={order.issue} required/></label><label className="full"><span>Notas internas</span><textarea name="notes" defaultValue={order.notes}/></label></div></section>
      <section className="detail-card"><div className="detail-card-title"><span>02</span><div><h2>Diagnóstico y presupuesto</h2><p>La información que necesita el cliente para decidir.</p></div></div><div className="form-grid"><label className="full"><span>Diagnóstico técnico</span><textarea name="diagnosis" defaultValue={order.diagnosis} placeholder="Ej. Es necesario reemplazar el módulo de pantalla completo…"/></label><label><span>Presupuesto final</span><input name="finalEstimate" type="number" min="0" defaultValue={estimate}/></label><label><span>Anticipo recibido</span><input name="deposit" type="number" min="0" defaultValue={order.deposit || 0}/></label></div><div className="money-summary"><div><span>TOTAL</span><strong>{money(estimate)}</strong></div><div><span>ANTICIPO</span><strong>{money(order.deposit || 0)}</strong></div><div><span>SALDO</span><strong>{money(balance)}</strong></div></div></section>
      <section className="detail-card"><div className="detail-card-title"><span>03</span><div><h2>Evidencia fotográfica</h2><p>{order.photoUrls?.length || 0} imágenes guardadas.</p></div></div>{order.photoUrls?.length ? <div className="photo-grid">{order.photoUrls.map((url, index) => <a href={url} target="_blank" rel="noreferrer" key={url}><img src={url} alt={`Evidencia ${index + 1}`}/><span>Ampliar</span></a>)}</div> : <div className="no-photos">Todavía no hay fotografías.</div>}<label className="photo-drop detail-upload"><input name="extraPhotos" type="file" accept="image/*" multiple onChange={(e) => setPhotoCount(Math.min(6, e.target.files?.length || 0))}/><span className="camera">＋</span><strong>{photoCount ? `${photoCount} fotos para agregar` : "Agregar fotografías"}</strong><small>Hasta 6 imágenes por vez</small></label></section><div className="sticky-save"><span>Los cambios se reflejan en el seguimiento del cliente.</span><button className="primary large" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button></div></form>
      <aside className="detail-aside"><section className={`approval-card approval-${approval}`}><span className="eyebrow">DECISIÓN DEL CLIENTE</span><strong>{approval === "approved" ? "✓ Presupuesto aprobado" : approval === "rejected" ? "× Presupuesto rechazado" : "⌛ Esperando respuesta"}</strong><p>{approval === "pending" ? "Compartí el seguimiento para que el cliente pueda decidir." : `Respondió ${publicState?.approvalAt ? relativeDate(publicState.approvalAt) : "desde su seguimiento"}.`}</p></section><section className="history-card"><h3>Historial</h3><div>{[...(order.history || [{ label: "Equipo recibido", at: order.createdAt }])].reverse().map((event, index) => <article key={`${event.at}-${index}`}><i/><div><strong>{event.label}</strong><small>{new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(event.at)}</small></div></article>)}</div></section><section className="customer-card"><span>CLIENTE</span><strong>{order.customerName}</strong><a href={`https://wa.me/${order.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">Abrir WhatsApp ↗</a></section></aside></div>
  </div>{showReceipt && <Receipt order={order} profile={profile} onClose={() => setShowReceipt(false)} />}</>;
}

function Receipt({ order, profile, onClose }: { order: Order; profile?: WorkshopProfile; onClose: () => void }) {
  const currency = profile?.currency || "ARS";
  const total = order.finalEstimate || order.estimate || 0;
  const balance = Math.max(0, total - (order.deposit || 0));
  const trackingUrl = typeof window !== "undefined" ? `${window.location.origin}/?seguimiento=${order.code}` : order.code;
  return <div className="receipt-overlay" role="dialog" aria-modal="true" aria-label="Comprobante de reparación"><div className="receipt-actions no-print"><button onClick={onClose}>Cerrar</button><button className="primary" onClick={() => window.print()}>Imprimir / Guardar PDF</button></div><article className="receipt-paper"><header className="receipt-header"><div className="receipt-workshop">{profile?.logoUrl ? <img src={profile.logoUrl} alt="Logo del taller"/> : <span className="brand-mark">TL</span>}<div><h1>{profile?.name || "TallerListo"}</h1><p>{profile?.address || "Servicio técnico"}</p><p>{profile?.whatsapp && `WhatsApp ${profile.whatsapp}`}</p></div></div><div className="receipt-number"><span>ORDEN DE SERVICIO</span><strong>{order.code}</strong><small>{new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(order.createdAt)}</small></div></header><section className="receipt-status"><span>ESTADO ACTUAL</span><strong>{order.status}</strong></section><section className="receipt-grid"><div><span>CLIENTE</span><strong>{order.customerName}</strong><p>{order.phone}</p></div><div><span>EQUIPO</span><strong>{order.brand} {order.model}</strong><p>Código {order.code}</p></div></section><section className="receipt-section"><span>PROBLEMA INFORMADO</span><p>{order.issue}</p></section>{order.diagnosis && <section className="receipt-section"><span>DIAGNÓSTICO TÉCNICO</span><p>{order.diagnosis}</p></section>}<section className="receipt-amounts"><div><span>PRESUPUESTO</span><strong>{money(total, currency)}</strong></div><div><span>ANTICIPO</span><strong>{money(order.deposit || 0, currency)}</strong></div><div className="balance"><span>SALDO</span><strong>{money(balance, currency)}</strong></div></section>{Boolean(order.photoUrls?.length) && <section className="receipt-photos"><span>EVIDENCIA DE RECEPCIÓN</span><div>{order.photoUrls?.slice(0, 4).map((url, index) => <img src={url} alt={`Estado del equipo ${index + 1}`} key={url}/>)}</div></section>}<section className="receipt-warranty"><span>CONDICIONES Y GARANTÍA</span><p>{profile?.warrantyText || "Garantía de 30 días únicamente sobre la reparación realizada."}</p><p>El cliente declara que los datos y el estado visible del equipo son correctos. Los accesorios no detallados no se consideran recibidos.</p></section><section className="receipt-tracking"><div><span>SEGUIMIENTO</span><strong>{order.code}</strong><p>{trackingUrl}</p></div><p>Consultá el estado y respondé presupuestos desde cualquier teléfono.</p></section><section className="receipt-signatures"><div><i/><span>Firma del cliente</span><small>Aclaración y documento</small></div><div><i/><span>Recibido por el taller</span><small>Fecha y hora</small></div></section><footer><span>{profile?.receiptFooter || "Gracias por confiar en nuestro taller."}</span><small>Comprobante generado con TallerListo</small></footer></article></div>;
}

function NewOrder({ onSubmit, busy, onCancel }: { onSubmit: (e: FormEvent<HTMLFormElement>) => void; busy: boolean; onCancel: () => void }) {
  const [photoNames, setPhotoNames] = useState<string[]>([]);
  return <div className="content narrow"><section className="page-heading compact"><div><span className="eyebrow">NUEVO INGRESO</span><h1>Recibir un equipo</h1><p>Documentá su estado y entregá un seguimiento desde el primer minuto.</p></div></section><form className="intake-form" onSubmit={onSubmit}><section className="form-section"><div className="section-number">01</div><div className="section-content"><h2>Cliente</h2><p>¿A quién pertenece el equipo?</p><div className="form-grid"><label><span>Nombre y apellido *</span><input name="customerName" required placeholder="Ej. Ana Fernández"/></label><label><span>WhatsApp *</span><input name="phone" required inputMode="tel" placeholder="Ej. 11 2345 6789"/></label></div></div></section><section className="form-section"><div className="section-number">02</div><div className="section-content"><h2>Equipo y problema</h2><p>La información que verá el taller.</p><div className="form-grid"><label><span>Marca *</span><input name="brand" required placeholder="Ej. Samsung"/></label><label><span>Modelo *</span><input name="model" required placeholder="Ej. Galaxy A54"/></label><label className="full"><span>Problema informado *</span><textarea name="issue" required placeholder="Contá brevemente qué le sucede…"/></label><label><span>Presupuesto estimado</span><input name="estimate" type="number" min="0" inputMode="numeric" placeholder="$ 0"/></label><label><span>Notas internas</span><input name="notes" placeholder="Golpes, accesorios, PIN…"/></label></div></div></section><section className="form-section"><div className="section-number">03</div><div className="section-content"><h2>Evidencia de ingreso</h2><p>Hasta 4 fotos para evitar discusiones posteriores.</p><label className="photo-drop"><input name="photos" type="file" accept="image/*" capture="environment" multiple onChange={(e) => setPhotoNames(Array.from(e.target.files || []).slice(0, 4).map((f) => f.name))}/><span className="camera">◎</span><strong>{photoNames.length ? `${photoNames.length} foto${photoNames.length > 1 ? "s" : ""} seleccionada${photoNames.length > 1 ? "s" : ""}` : "Sacá fotos o elegilas del dispositivo"}</strong><small>Frente, dorso y daños visibles · JPG o PNG</small></label></div></section><div className="form-actions"><button type="button" className="secondary" onClick={onCancel}>Cancelar</button><button className="primary large" disabled={busy}>{busy ? "Guardando…" : "Crear orden y seguimiento →"}</button></div></form></div>;
}

function TrackingPage({ code, order }: { code: string; order: PublicOrder | null | undefined }) {
  const current = order ? statuses.indexOf(order.status) : -1;
  const [decisionBusy, setDecisionBusy] = useState(false);
  async function decide(approvalStatus: "approved" | "rejected") {
    if (!order || order.approvalStatus !== "pending") return;
    setDecisionBusy(true);
    try {
      await update(ref(db, `publicOrders/${order.code}`), { approvalStatus, approvalAt: Date.now() });
    } finally {
      setDecisionBusy(false);
    }
  }
  return <main className="tracking"><header><div className="brand"><span className="brand-mark">TL</span><span><strong>TallerListo</strong><small>Seguimiento de reparación</small></span></div><span className="secure">● Actualización segura</span></header><div className="tracking-content">{order === undefined ? <div className="tracking-card loading-card"><span className="spinner"/><h2>Buscando tu reparación…</h2></div> : order === null ? <div className="tracking-card not-found"><span>?</span><h1>No encontramos esa orden</h1><p>Revisá el código <strong>{code}</strong> o pedile al taller un nuevo enlace.</p><a href="/">Volver al inicio</a></div> : <><section className="tracking-hero"><span className="eyebrow">ORDEN {order.code}</span><h1>Hola, {order.customerName}.</h1><p>Tu <strong>{order.brand} {order.model}</strong> está en buenas manos.</p></section><section className="tracking-card"><div className="current-status"><span className="pulse">✓</span><div><small>ESTADO ACTUAL</small><h2>{order.status}</h2><p>Última actualización {relativeDate(order.updatedAt)}</p></div></div><div className="timeline">{statuses.slice(0, 5).map((status, index) => <div key={status} className={index <= current ? "done" : ""}><span>{index < current ? "✓" : index + 1}</span><p>{status}</p></div>)}</div>{(order.diagnosis || order.finalEstimate) && <section className="customer-estimate"><span className="eyebrow">DIAGNÓSTICO Y PRESUPUESTO</span>{order.diagnosis && <p>{order.diagnosis}</p>}{Boolean(order.finalEstimate) && <div><span>Total presupuestado</span><strong>{money(order.finalEstimate || 0)}</strong></div>}{order.approvalStatus === "pending" ? <><small>Al decidir, tu respuesta quedará registrada y no podrá modificarse desde este enlace.</small><div className="decision-actions"><button disabled={decisionBusy} className="reject" onClick={() => decide("rejected")}>Rechazar</button><button disabled={decisionBusy} className="approve" onClick={() => decide("approved")}>✓ Aprobar presupuesto</button></div></> : <div className={`decision-result ${order.approvalStatus}`}><strong>{order.approvalStatus === "approved" ? "✓ Presupuesto aprobado" : "× Presupuesto rechazado"}</strong><span>Tu respuesta fue registrada correctamente.</span></div>}</section>}<div className="tracking-note"><span>i</span><p>El taller te avisará por WhatsApp cuando el equipo esté listo.</p></div></section></>}</div><footer>Impulsado por <strong>TallerListo</strong> · El seguimiento simple para talleres</footer></main>;
}
