import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, CalendarDays, Check, ChevronDown, CircleHelp,
  CreditCard, MapPin, Menu, Plus, ScanLine, ShieldCheck,
  Ticket, Wallet, X,
} from 'lucide-react';
import { makeTicketQr } from './qr';
import { StandPortal } from './StandPortal';
import { readApiJson } from './api-json';
import { resolveApiBase } from './api-base';
import { formatUsd, quoteDeposit, USD_TO_FC_RATE, type DepositCurrency } from './geniuspay-money';
import './event-photos.css';

type Role = 'client' | 'organizer' | 'vendor' | 'controller' | 'admin';
type EventItem = {
  id: string; title: string; date: string; location: string; price: number;
  category: string; color: string; art: string; attendees: string; ticketTypes?: Array<{ id?: string; name: string; category: string; price: number }>;
  services?: Array<{ id?: string; name: string; price: number }>; photos?: string[]; coverUrl?: string | null; ticketRequired?: boolean;
};
type TicketItem = { id: string; eventId: string; type: string; typeCategory?: string; price: number; used: boolean; status?: string; qrCode?: string; eventTitle?: string; eventDate?: string; location?: string };
type InvitationItem = { id: string; recipient: string | null; claimedAt: string | null; creatorId: string; claimantId: string | null; ticket: { id: string; status: string } | null; event: { id: string; name: string; venue: string; startsAt: string } };
type WalletEntry = { amountFc: number; kind: string; note: string | null; createdAt: string };
type ManagedEvent = { id: string; name: string; startsAt: string; venue: string; status: string; coverUrl?: string | null; photos?: string[]; organizer: { phone: string | null; email?: string | null } };
type OrganizerEvent = { id: string; name: string; startsAt: string; venue: string; status: string; coverUrl?: string | null; photos?: string[]; ticketRequired: boolean; ticketTypes: Array<{ name: string; category: string; quantity: number; soldCount: number; priceFc: number }> };
type ManagedUser = { id: string; phone: string | null; email: string | null; displayName: string | null; roles: Array<{ role: string; scopeId: string | null }> };
type StandDraft = { name: string; managerEmail: string };
type StandLink = { id: string; name: string; slug: string; managerEmail: string; publicUrl: string; managerUrl: string; emailSent?: boolean };
type CommissionRule = { transactionKind: string; rateBps: number; isActive: boolean };
type CommissionReport = { totalCommissionFc: number; transactionCount: number; byKind: Array<{ transactionKind: string; grossFc: number; commissionFc: number; count: number }>; entries: Array<{ transactionKind: string; grossFc: number; amountFc: number; rateBps: number; createdAt: string }> };
type GeniusPayCheck = { ready: boolean; endpoint?: string; configuredMode?: string | null; keyMode?: string | null; providerMode?: string | null; merchantActive?: boolean; webhookSecretConfigured?: boolean; httpStatus?: number; providerErrorCode?: string | null; message: string };
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

const events: EventItem[] = import.meta.env.DEV ? [
  { id: 'demo-music', title: 'Kinshasa en musique', date: 'Sam. 12 déc. · 18 h', location: 'Grande Halle de la Gombe', price: 5000, category: 'MUSIQUE', color: '#f2644b', art: '♫', attendees: 'La nuit va vibrer', services: [{ id: 'demo-drink', name: 'Boisson', price: 1500 }, { id: 'demo-parking', name: 'Parking', price: 2000 }] },
  { id: 'demo-lights', title: 'Festival des lumières', date: 'Dim. 20 déc. · 16 h', location: 'Jardin botanique', price: 3000, category: 'FESTIVAL', color: '#8868e9', art: '✳', attendees: 'Une soirée magique', services: [{ id: 'demo-meal', name: 'Repas', price: 5000 }] },
  { id: 'demo-comedy', title: 'Rires de Kin', date: 'Ven. 15 jan. · 19 h', location: 'Showbuzz, Ngaliema', price: 8000, category: 'HUMOUR', color: '#eea638', art: '☺', attendees: 'Le meilleur du stand-up' },
] : [];
const roleNames: Record<Role, string> = { client: 'Utilisateur', organizer: 'Organisateur', vendor: 'Gérant de stand', controller: 'Contrôleur', admin: 'Administrateur' };
const API_BASE = resolveApiBase(import.meta.env.VITE_API_URL, import.meta.env.PROD, window.location.origin);
const DEMO_MODE = import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === 'true';
const ORGANIZER_PHONE = '+243974151873';
const ORGANIZER_EMAIL = 'Myeventmy14@gmail.com';
const money = (value: number) => new Intl.NumberFormat('fr-FR').format(value);

async function compressEventPhoto(file: File) {
  if (!file.type.startsWith('image/')) throw new Error('Choisis un fichier image.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Chaque photo doit faire moins de 12 Mo.');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('Impossible de lire cette photo.'); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Impossible de traiter cette photo.')), 'image/jpeg', 0.78));
  if (blob.size > 800 * 1024) throw new Error('Une photo reste trop volumineuse après compression. Essaie une autre image.');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Impossible de lire cette photo.'));
    reader.onerror = () => reject(new Error('Impossible de lire cette photo.'));
    reader.readAsDataURL(blob);
  });
}

function App() {
  const [role, setRole] = useState<Role>('client');
  const [tab, setTab] = useState('events');
  const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null);
  const [ticket, setTicket] = useState<TicketItem | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('my-event-ticket') || 'null') as TicketItem | null;
      return saved && (DEMO_MODE || !saved.id.startsWith('ME-')) ? saved : null;
    } catch { return null; }
  });
  const [tickets, setTickets] = useState<TicketItem[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('my-event-tickets') || '[]') as TicketItem[];
      const normalized = saved.length ? saved : JSON.parse(localStorage.getItem('my-event-ticket') || 'null') ? [JSON.parse(localStorage.getItem('my-event-ticket') || 'null') as TicketItem] : [];
      return DEMO_MODE ? normalized : normalized.filter((item) => !item.id.startsWith('ME-'));
    } catch { return []; }
  });
  const [step, setStep] = useState(0);
  const [notice, setNotice] = useState('');
  const [ticketType, setTicketType] = useState('Standard');
  const [scanResult, setScanResult] = useState('');
  const [eventName, setEventName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('');
  const [eventVenue, setEventVenue] = useState('');
  const [eventPhotos, setEventPhotos] = useState<string[]>([]);
  const [ticketRequired, setTicketRequired] = useState(true);
  const [ticketPriceFc, setTicketPriceFc] = useState('5000');
  const [ticketName, setTicketName] = useState('Entrée Standard');
  const [ticketCategory, setTicketCategory] = useState('STANDARD');
  const [ticketQuantity, setTicketQuantity] = useState('100');
  const [serviceName, setServiceName] = useState('');
  const [servicePriceFc, setServicePriceFc] = useState('');
  const [standDrafts, setStandDrafts] = useState<StandDraft[]>([]);
  const [controllerEmails, setControllerEmails] = useState('');
  const [standLinks, setStandLinks] = useState<StandLink[]>([]);
  const [submittingEvent, setSubmittingEvent] = useState(false);
  const [purchasingTicket, setPurchasingTicket] = useState(false);
  const [myCreatedEvent, setMyCreatedEvent] = useState<EventItem | null>(null);
  const [showRoles, setShowRoles] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [balance, setBalance] = useState(() => {
    const saved = DEMO_MODE ? Number(localStorage.getItem('my-event-demo-balance')) : 0;
    return DEMO_MODE && Number.isFinite(saved) && saved >= 0 ? saved : DEMO_MODE ? 10000 : 0;
  });
  const [walletEntries, setWalletEntries] = useState<WalletEntry[]>(() => {
    if (!DEMO_MODE) return [];
    try { return JSON.parse(localStorage.getItem('my-event-demo-history') || '[]') as WalletEntry[]; } catch { return []; }
  });
  const [eventItems, setEventItems] = useState<EventItem[]>(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('my-event-events') || '[]') as EventItem[];
      const available = cached.filter((event) => DEMO_MODE || !event.id.startsWith('demo-'));
      return available.length ? available : DEMO_MODE ? events : [];
    } catch { return DEMO_MODE ? events : []; }
  });
  const [apiAvailable, setApiAvailable] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [authToken, setAuthToken] = useState(() => localStorage.getItem('my-event-token') || '');
  const [authRoles, setAuthRoles] = useState<string[]>([]);
  const [loginOpen, setLoginOpen] = useState(() => !localStorage.getItem('my-event-token'));
  const [loginStage, setLoginStage] = useState<'form' | 'code' | 'password'>('form');
  const [loginMode, setLoginMode] = useState<'register' | 'password' | 'code'>('register');
  const [loginName, setLoginName] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginPasswordConfirm, setLoginPasswordConfirm] = useState('');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [loginMessage, setLoginMessage] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [managedEvents, setManagedEvents] = useState<ManagedEvent[]>([]);
  const [organizerEvents, setOrganizerEvents] = useState<OrganizerEvent[]>([]);
  const [managedUsers, setManagedUsers] = useState<ManagedUser[]>([]);
  const [invitations, setInvitations] = useState<InvitationItem[]>([]);
  const [invitationCode, setInvitationCode] = useState('');
  const [commerceBusy, setCommerceBusy] = useState('');
  const [depositAmount, setDepositAmount] = useState('5000');
  const [depositCurrency, setDepositCurrency] = useState<DepositCurrency>('CDF');
  const [depositPhone, setDepositPhone] = useState('');
  const [depositOperator, setDepositOperator] = useState('auto');
  const [pendingUssdDepositId, setPendingUssdDepositId] = useState('');
  const [roleToAssign, setRoleToAssign] = useState('ORGANIZER');
  const [adminBusyId, setAdminBusyId] = useState('');
  const [commissionRules, setCommissionRules] = useState<CommissionRule[]>([]);
  const [commissionReport, setCommissionReport] = useState<CommissionReport | null>(null);
  const [geniusPayCheck, setGeniusPayCheck] = useState<GeniusPayCheck | null>(null);
  const [checkingGeniusPay, setCheckingGeniusPay] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [updateRegistration, setUpdateRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const reloadAfterUpdate = useRef(false);
  const automaticUpdateStarted = useRef(false);
  const userInteracted = useRef(false);

  useEffect(() => {
    const update = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  useEffect(() => {
    const markUserInteracted = () => { userInteracted.current = true; };
    window.addEventListener('pointerdown', markUserInteracted, true);
    window.addEventListener('keydown', markUserInteracted, true);
    return () => {
      window.removeEventListener('pointerdown', markUserInteracted, true);
      window.removeEventListener('keydown', markUserInteracted, true);
    };
  }, []);

  useEffect(() => {
    const handleInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setInstallHelpOpen(false);
      flash('myEvent est installé sur ton téléphone.');
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  useEffect(() => {
    fetch('/version.json', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() as Promise<{ version?: string }> : Promise.reject())
      .then(({ version }) => {
        if (!version) return;
        setAppVersion(version);
        const bundledVersion = import.meta.env.VITE_APP_BUILD_VERSION;
        if (bundledVersion && bundledVersion !== version) setUpdateAvailable(true);
        const previous = localStorage.getItem('my-event-version');
        if (previous && previous !== version) setUpdateAvailable(true);
        else if (!previous) localStorage.setItem('my-event-version', version);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let active = true;
    let registration: ServiceWorkerRegistration | null = null;
    const showWhenInstalled = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (active && worker.state === 'installed' && navigator.serviceWorker.controller) setUpdateAvailable(true);
      });
    };
    const handleControllerChange = () => {
      if (reloadAfterUpdate.current || automaticUpdateStarted.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    navigator.serviceWorker.register('/sw.js').then((result) => {
      registration = result;
      if (!active) return;
      setUpdateRegistration(result);
      if (result.waiting) setUpdateAvailable(true);
      showWhenInstalled(result.installing);
      result.addEventListener('updatefound', () => showWhenInstalled(result.installing));
      void result.update().catch(() => undefined);
    }).catch(() => undefined);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      void registration;
    };
  }, []);

  useEffect(() => {
    if (!updateAvailable || !appVersion || !isOnline || userInteracted.current || document.visibilityState !== 'visible') return;
    const timeout = window.setTimeout(() => {
      if (userInteracted.current || document.visibilityState !== 'visible' || !navigator.onLine) return;
      localStorage.setItem('my-event-version', appVersion);
      const waiting = updateRegistration?.waiting;
      if (waiting) {
        automaticUpdateStarted.current = true;
        waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        automaticUpdateStarted.current = true;
        window.location.reload();
      }
    }, 1200);
    return () => window.clearTimeout(timeout);
  }, [appVersion, isOnline, updateAvailable, updateRegistration]);

  useEffect(() => {
    if (role === 'admin' && tab === 'admin-settings' && authToken) void loadCommissionRules();
    if (role === 'admin' && tab === 'admin-settings' && authToken) void loadGeniusPayCheck();
    if (role === 'admin' && tab === 'admin-income' && authToken) void loadCommissionReport();
  }, [role, tab, authToken]);

  useEffect(() => {
    if (DEMO_MODE) return;
    localStorage.removeItem('my-event-demo-balance');
    localStorage.removeItem('my-event-demo-history');
    try {
      const cached = JSON.parse(localStorage.getItem('my-event-events') || '[]') as EventItem[];
      const available = cached.filter((event) => !event.id.startsWith('demo-'));
      localStorage.setItem('my-event-events', JSON.stringify(available));
      setEventItems(available);
    } catch { localStorage.removeItem('my-event-events'); }
    try {
      const cached = JSON.parse(localStorage.getItem('my-event-tickets') || '[]') as TicketItem[];
      const valid = cached.filter((item) => !item.id.startsWith('ME-'));
      localStorage.setItem('my-event-tickets', JSON.stringify(valid));
      setTickets(valid);
      const current = JSON.parse(localStorage.getItem('my-event-ticket') || 'null') as TicketItem | null;
      if (current?.id.startsWith('ME-')) {
        localStorage.removeItem('my-event-ticket');
        setTicket(null);
      }
    } catch {
      localStorage.removeItem('my-event-tickets');
      try {
        const current = JSON.parse(localStorage.getItem('my-event-ticket') || 'null') as TicketItem | null;
        if (current?.id.startsWith('ME-')) localStorage.removeItem('my-event-ticket');
      } catch { localStorage.removeItem('my-event-ticket'); }
    }
  }, []);

  useEffect(() => {
    type ApiEvent = { id: string; name: string; venue: string; city: string; startsAt: string; description: string | null; coverUrl?: string | null; photos?: string[]; ticketRequired?: boolean; ticketTypes: Array<{ id: string; name: string; category: string; priceFc: number }>; services: Array<{ id: string; name: string; priceFc: number }> };
    const colors = ['#f2644b', '#8868e9', '#eea638', '#388e83'];
    const symbols = ['♫', '✳', '☺', '✦'];
    fetch(`${API_BASE}/api/events`)
      .then((response) => response.ok ? response.json() as Promise<ApiEvent[]> : Promise.reject())
      .then((rows) => {
        setApiAvailable(true);
        if (rows.length === 0) { setEventItems([]); localStorage.setItem('my-event-events', '[]'); return; }
        const mapped = rows.map((event, index) => ({
          id: event.id,
          title: event.name,
          date: new Date(event.startsAt).toLocaleString('fr-CD', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
          location: `${event.venue}, ${event.city}`,
          price: event.ticketTypes[0]?.priceFc ?? 0,
          category: 'ÉVÉNEMENT',
          color: colors[index % colors.length],
          art: symbols[index % symbols.length],
          attendees: event.description || 'Un moment à partager',
          coverUrl: event.coverUrl,
          photos: event.photos || [],
          ticketRequired: event.ticketRequired ?? true,
          ticketTypes: event.ticketTypes.map((type) => ({ id: type.id, name: type.name, category: type.category, price: type.priceFc })),
          services: event.services.map((service) => ({ id: service.id, name: service.name, price: service.priceFc })),
        }));
        setEventItems(mapped);
        localStorage.setItem('my-event-events', JSON.stringify(mapped));
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const paymentId = searchParams.get('wallet_payment') || searchParams.get('deposit_payment');
    if (!paymentId || !authToken) return;
    let attempts = 0;
    let timer = 0;
    let cancelled = false;
    const checkDeposit = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/wallet/deposits/${encodeURIComponent(paymentId)}`, { headers: { authorization: `Bearer ${authToken}` } });
        if (!response.ok) throw new Error('Impossible de vérifier le paiement.');
        const result = await response.json() as { status: string };
        if (result.status === 'CONFIRMED') {
          const walletResponse = await fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } });
          if (walletResponse.ok) { const wallet = await walletResponse.json() as { balance: number; entries: WalletEntry[] }; setBalance(wallet.balance); setWalletEntries(wallet.entries); }
          flash('Paiement confirmé : tes E-Bucks ont été crédités.');
          window.history.replaceState({}, '', window.location.pathname);
          return;
        }
        if (result.status === 'FAILED' || result.status === 'CANCELLED') {
          flash('Le paiement n’a pas été confirmé. Tu peux réessayer.');
          window.history.replaceState({}, '', window.location.pathname);
          return;
        }
        attempts += 1;
        if (attempts < 12 && !cancelled) timer = window.setTimeout(() => void checkDeposit(), 2500);
        else flash('Le paiement est encore en attente de confirmation. Consulte ton portefeuille dans un instant.');
      } catch { flash('Le statut du paiement est indisponible pour le moment.'); }
    };
    void checkDeposit();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [authToken]);

  useEffect(() => {
    if (!pendingUssdDepositId || !authToken) return;
    let attempts = 0;
    let timer = 0;
    let cancelled = false;
    const checkDeposit = async () => {
      try {
        const response = await fetch(`${API_BASE}/api/wallet/deposits/${encodeURIComponent(pendingUssdDepositId)}`, { headers: { authorization: `Bearer ${authToken}` } });
        if (!response.ok) throw new Error('Impossible de vérifier le paiement.');
        const result = await response.json() as { status: string };
        if (result.status === 'CONFIRMED') {
          const walletResponse = await fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } });
          if (walletResponse.ok) { const wallet = await walletResponse.json() as { balance: number; entries: WalletEntry[] }; setBalance(wallet.balance); setWalletEntries(wallet.entries); }
          flash('Paiement confirmé : tes E-Bucks ont été crédités.');
          setPendingUssdDepositId('');
          return;
        }
        if (result.status === 'FAILED' || result.status === 'CANCELLED') {
          flash('Le paiement n’a pas été confirmé. Tu peux réessayer.');
          setPendingUssdDepositId('');
          return;
        }
        attempts += 1;
        if (attempts < 40 && !cancelled) timer = window.setTimeout(() => void checkDeposit(), 2500);
        else {
          flash('Le paiement attend encore la confirmation Mobile Money. Ton solde sera actualisé après validation.');
          setPendingUssdDepositId('');
        }
      } catch {
        flash('Le statut du paiement est indisponible. Consulte ton portefeuille après la validation Mobile Money.');
        setPendingUssdDepositId('');
      }
    };
    void checkDeposit();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [authToken, pendingUssdDepositId]);

  useEffect(() => {
    if (!authToken) return;
    fetch(`${API_BASE}/api/auth/me`, { headers: { authorization: `Bearer ${authToken}` } })
      .then(async (response) => {
        if (response.status === 401) {
          localStorage.removeItem('my-event-token');
          setAuthToken('');
          setAuthRoles([]);
          setLoginOpen(true);
          return null;
        }
        if (!response.ok) return null;
        return response.json() as Promise<{ roles: string[] }>;
      })
      .then((account) => {
        if (!account) return;
        setAuthRoles(account.roles);
        const firstRole = account.roles.map(toUiRole).find((item): item is Role => Boolean(item));
        if (firstRole) { setRole(firstRole); setTab(defaultTab(firstRole)); }
      })
      .catch(() => undefined);
  }, [authToken]);

  useEffect(() => {
    if (!authToken) return;
    fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } })
      .then((response) => response.ok ? response.json() as Promise<{ balance: number; entries: WalletEntry[] }> : Promise.reject())
      .then((wallet) => { setBalance(wallet.balance); setWalletEntries(wallet.entries); })
      .catch(() => undefined);
    fetch(`${API_BASE}/api/tickets/mine`, { headers: { authorization: `Bearer ${authToken}` } })
      .then((response) => response.ok ? response.json() as Promise<Array<{ id: string; status: string; event: { id: string; name: string; venue: string; startsAt: string }; ticketType: { name: string; category: string; priceFc: number } }>> : Promise.reject())
      .then((rows) => {
        const stored = rows.map((row) => ({ id: row.id, qrCode: row.id, eventId: row.event.id, eventTitle: row.event.name, eventDate: new Date(row.event.startsAt).toLocaleString('fr-CD', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), location: row.event.venue, type: row.ticketType.name, typeCategory: row.ticketType.category, price: row.ticketType.priceFc, status: row.status, used: row.status !== 'VALID' }));
        setTickets(stored);
        localStorage.setItem('my-event-tickets', JSON.stringify(stored));
      })
      .catch(() => undefined);
  }, [authToken]);

  useEffect(() => {
    if (!authToken || role !== 'admin') return;
    const headers = { authorization: `Bearer ${authToken}` };
    Promise.all([
      fetch(`${API_BASE}/api/admin/events`, { headers }),
      fetch(`${API_BASE}/api/admin/users`, { headers }),
    ]).then(async ([eventResponse, userResponse]) => {
      if (!eventResponse.ok || !userResponse.ok) throw new Error('Accès administrateur nécessaire.');
      const [eventRows, userRows] = await Promise.all([eventResponse.json(), userResponse.json()]) as [ManagedEvent[], ManagedUser[]];
      setManagedEvents(eventRows);
      setManagedUsers(userRows);
    }).catch(() => { setManagedEvents([]); setManagedUsers([]); });
  }, [authToken, role]);

  useEffect(() => {
    if (!authToken || role !== 'organizer') return;
    fetch(`${API_BASE}/api/organizer/events`, { headers: { authorization: `Bearer ${authToken}` } })
      .then((response) => response.ok ? response.json() as Promise<OrganizerEvent[]> : Promise.reject())
      .then(setOrganizerEvents)
      .catch(() => setOrganizerEvents([]));
  }, [authToken, role]);

  useEffect(() => {
    if (!authToken) { setInvitations([]); return; }
    fetch(`${API_BASE}/api/invitations/mine`, { headers: { authorization: `Bearer ${authToken}` } })
      .then((response) => response.ok ? response.json() as Promise<InvitationItem[]> : Promise.reject())
      .then(setInvitations)
      .catch(() => setInvitations([]));
  }, [authToken]);

  const ownEvents = useMemo(() => authToken
    ? organizerEvents.map((event) => ({
      id: event.id, title: event.name,
      date: new Date(event.startsAt).toLocaleString('fr-CD', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
      location: event.venue, price: 0, category: event.status, color: '#8868e9', art: '✳',
      attendees: `${event.ticketTypes.reduce((sum, type) => sum + type.soldCount, 0)} billets vendus`,
      photos: event.photos || [], coverUrl: event.coverUrl, ticketRequired: event.ticketRequired,
    }))
    : DEMO_MODE ? eventItems.slice(0, 1) : [], [authToken, eventItems, organizerEvents]);
  const flash = (message: string) => { setNotice(message); window.setTimeout(() => setNotice(''), 2600); };
  async function installMyEvent() {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (isStandalone) { flash('myEvent est déjà installé.'); return; }
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setInstallPrompt(null);
      return;
    }
    setInstallHelpOpen(true);
  }
  function applyAppUpdate() {
    if (appVersion) localStorage.setItem('my-event-version', appVersion);
    const waiting = updateRegistration?.waiting;
    if (!waiting) { window.location.reload(); return; }
    reloadAfterUpdate.current = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }
  const switchRole = (nextRole: Role) => {
    const allowed = Boolean(authToken) && (authRoles.includes(toApiRole(nextRole))
      || (nextRole === 'organizer' && (authRoles.includes('USER') || authRoles.includes('ORGANIZER')))
      || (nextRole === 'client' && authRoles.includes('USER')));
    if (!allowed) return;
    setRole(nextRole); setTab(defaultTab(nextRole)); setSelectedEvent(null); setStep(0); setShowRoles(false);
  };

  async function requestLoginCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loginMode === 'register') {
      if (loginName.trim().length < 2) { setLoginMessage('Entre un nom d’au moins 2 caractères.'); return; }
    }
    setLoginBusy(true);
    setLoginMessage('Envoi du code…');
    try {
      const response = await fetch(`${API_BASE}/api/auth/request-code`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: loginEmail }),
      });
      const result = await readApiJson<{ message?: string; debugCode?: string | number }>(response, 'inscription');
      setLoginStage('code');
      if (result.debugCode) setLoginCode(String(result.debugCode));
      setLoginMessage(result.debugCode ? `Code de démonstration : ${result.debugCode}` : 'Entre le code reçu par e-mail.');
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : 'Le serveur ne répond pas.');
    } finally { setLoginBusy(false); }
  }

  async function verifyLoginCode(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginMessage('Vérification…');
    try {
      const response = await fetch(`${API_BASE}/api/auth/verify-code`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: loginEmail, code: loginCode, ...(loginMode === 'register' ? { displayName: loginName.trim() } : {}) }),
      });
      const result = await readApiJson<{ accessToken?: string; user?: { roles: string[] }; message?: string }>(response, 'vérification du code');
      if (!result.accessToken) throw new Error(result.message || 'Code incorrect ou expiré.');
      localStorage.setItem('my-event-token', result.accessToken);
      setAuthToken(result.accessToken);
      setAuthRoles(result.user?.roles || []);
      const firstRole = result.user?.roles.map(toUiRole).find((item): item is Role => Boolean(item));
      if (firstRole) { setRole(firstRole); setTab(defaultTab(firstRole)); }
      if (loginMode === 'register') {
        setLoginStage('password');
        setLoginMessage('Adresse vérifiée. Choisis maintenant ton mot de passe de connexion.');
      } else {
        setLoginOpen(false);
        setLoginStage('form');
        setLoginMessage('');
        flash('Tu es connecté.');
      }
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : 'La connexion a échoué.');
    } finally { setLoginBusy(false); }
  }

  async function loginWithPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginBusy(true);
    setLoginMessage('Connexion…');
    try {
      const response = await fetch(`${API_BASE}/api/auth/login-password`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const result = await readApiJson<{ accessToken?: string; user?: { roles: string[] }; message?: string }>(response, 'connexion');
      if (!result.accessToken) throw new Error(result.message || 'E-mail ou mot de passe incorrect.');
      localStorage.setItem('my-event-token', result.accessToken);
      setAuthToken(result.accessToken);
      setAuthRoles(result.user?.roles || []);
      const firstRole = result.user?.roles.map(toUiRole).find((item): item is Role => Boolean(item));
      if (firstRole) { setRole(firstRole); setTab(defaultTab(firstRole)); }
      setLoginOpen(false);
      setLoginPassword('');
      setLoginMessage('');
      flash('Tu es connecté.');
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : 'La connexion a échoué.');
    } finally { setLoginBusy(false); }
  }

  async function saveLoginPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loginPassword.length < 8) { setLoginMessage('Choisis un mot de passe d’au moins 8 caractères.'); return; }
    if (loginPassword !== loginPasswordConfirm) { setLoginMessage('Les deux mots de passe ne correspondent pas.'); return; }
    setLoginBusy(true);
    setLoginMessage('Enregistrement…');
    try {
      const response = await fetch(`${API_BASE}/api/auth/set-password`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` }, body: JSON.stringify({ password: loginPassword }),
      });
      await readApiJson<{ message?: string }>(response, 'création du compte');
      setLoginOpen(false);
      setLoginStage('form');
      setLoginPassword('');
      setLoginPasswordConfirm('');
      setLoginMessage('');
      flash('Compte créé. Tu es connecté.');
    } catch (error) {
      setLoginMessage(error instanceof Error ? error.message : 'Impossible d’enregistrer le mot de passe.');
    } finally { setLoginBusy(false); }
  }

  async function submitOrganizerEvent() {
    const startsAt = new Date(`${eventDate}T${eventTime || '18:00'}`);
    const ticketPrice = Number(ticketPriceFc);
    const quantity = Number(ticketQuantity);
    const servicePrice = Number(servicePriceFc || 0);
    const requestedStands = standDrafts.map((stand) => ({ name: stand.name.trim(), managerEmail: stand.managerEmail.trim().toLowerCase() })).filter((stand) => stand.name || stand.managerEmail);
    if (!eventName.trim() || !eventVenue.trim() || !eventDate || startsAt <= new Date()) {
      flash('Vérifie le nom, le lieu et choisis une date à venir.');
      setStep(!eventName.trim() ? 1 : 2);
      return;
    }
    if ((ticketRequired && (!ticketName.trim() || !Number.isInteger(ticketPrice) || ticketPrice < 0 || !Number.isInteger(quantity) || quantity < 1))
      || (serviceName.trim() && (!Number.isInteger(servicePrice) || servicePrice < 0))) {
      flash('Vérifie le nom du billet, les prix et le nombre de places.');
      setStep(3);
      return;
    }
    if (requestedStands.length > 8 || requestedStands.some((stand) => stand.name.length > 60 || !stand.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(stand.managerEmail))) {
      flash('Chaque stand doit avoir un nom (60 caractères maximum) et un e-mail de gérant valide. Limite : 8 stands.');
      setStep(5);
      return;
    }
    if (!authToken) { setLoginOpen(true); return; }
    setSubmittingEvent(true);
    try {
      const headers = { 'content-type': 'application/json', authorization: `Bearer ${authToken}` };
      const createdResponse = await fetch(`${API_BASE}/api/organizer/events`, {
        method: 'POST', headers,
        body: JSON.stringify({
          name: eventName.trim(), venue: eventVenue.trim(), city: 'Kinshasa', startsAt: startsAt.toISOString(),
          photos: eventPhotos,
          ticketRequired,
          ticketTypes: ticketRequired ? [{ name: ticketName.trim(), category: ticketCategory, priceFc: Number(ticketPriceFc), quantity: Number(ticketQuantity) }] : [],
          services: serviceName.trim() ? [{ name: serviceName.trim(), priceFc: Number(servicePriceFc) }] : [],
        }),
      });
      const created = await createdResponse.json() as { id?: string; message?: string };
      if (!createdResponse.ok || !created.id) throw new Error(created.message || 'Impossible d’enregistrer l’événement.');
      if (requestedStands.length) {
        const standsResponse = await fetch(`${API_BASE}/api/organizer/events/${created.id}/stands`, { method: 'POST', headers, body: JSON.stringify({ stands: requestedStands }) });
        const createdStands = await standsResponse.json() as StandLink[] | { message?: string };
        if (!standsResponse.ok || !Array.isArray(createdStands)) throw new Error(!Array.isArray(createdStands) ? createdStands.message || 'Impossible de créer les stands.' : 'Impossible de créer les stands.');
        setStandLinks(createdStands);
      } else setStandLinks([]);
      for (const email of (ticketRequired ? controllerEmails.split(',').map((value) => value.trim()).filter(Boolean) : [])) {
        const staffResponse = await fetch(`${API_BASE}/api/organizer/events/${created.id}/staff`, {
          method: 'POST', headers, body: JSON.stringify({ email, role: 'CONTROLLER' }),
        });
        const staffResult = await staffResponse.json() as { message?: string };
        if (!staffResponse.ok) throw new Error(staffResult.message || `Impossible d’affecter ${email} au contrôle des billets.`);
      }
      const submitResponse = await fetch(`${API_BASE}/api/organizer/events/${created.id}/submit`, { method: 'POST', headers });
      const submitted = await submitResponse.json() as { message?: string };
      if (!submitResponse.ok) throw new Error(submitted.message || 'Impossible d’envoyer l’événement.');
      setMyCreatedEvent({ id: created.id, title: eventName, date: startsAt.toLocaleString('fr-CD', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), location: eventVenue, price: ticketRequired ? Number(ticketPriceFc) : 0, ticketRequired, category: 'PENDING_REVIEW', color: '#8868e9', art: '✳', attendees: 'En attente de validation', photos: eventPhotos });
      setOrganizerEvents((current) => [{ id: created.id!, name: eventName, startsAt: startsAt.toISOString(), venue: eventVenue, status: 'PENDING_REVIEW', photos: eventPhotos, ticketRequired, ticketTypes: ticketRequired ? [{ name: ticketName.trim(), category: ticketCategory, quantity: Number(ticketQuantity), soldCount: 0, priceFc: Number(ticketPriceFc) }] : [] }, ...current.filter((item) => item.id !== created.id)]);
      setStep(0);
      setTab('my-event');
      flash('Événement envoyé pour validation.');
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Le serveur ne répond pas.');
    } finally { setSubmittingEvent(false); }
  }

  async function reviewAdminEvent(eventId: string, decision: 'approve' | 'reject') {
    setAdminBusyId(eventId);
    try {
      const response = await fetch(`${API_BASE}/api/admin/events/${eventId}/review`, {
        method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ decision, ...(decision === 'reject' ? { note: 'Merci de corriger les informations avant publication.' } : {}) }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || 'La validation a échoué.');
      setManagedEvents((current) => current.filter((event) => event.id !== eventId));
      flash(decision === 'approve' ? 'Événement publié.' : 'Événement refusé.');
    } catch (error) { flash(error instanceof Error ? error.message : 'Le serveur ne répond pas.'); }
    finally { setAdminBusyId(''); }
  }

  async function assignAdminRole(userId: string) {
    setAdminBusyId(userId);
    try {
      const response = await fetch(`${API_BASE}/api/admin/users/${userId}/roles`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ role: roleToAssign }),
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message || 'Le rôle n’a pas été ajouté.');
      setManagedUsers((current) => current.map((user) => user.id === userId && !user.roles.some((item) => item.role === roleToAssign)
        ? { ...user, roles: [...user.roles, { role: roleToAssign, scopeId: null }] } : user));
      flash('Rôle attribué.');
    } catch (error) { flash(error instanceof Error ? error.message : 'Le serveur ne répond pas.'); }
    finally { setAdminBusyId(''); }
  }

  async function loadCommissionRules() {
    try {
      const response = await fetch(API_BASE + '/api/admin/commission-rules', { headers: { authorization: 'Bearer ' + authToken } });
      if (!response.ok) throw new Error('Impossible de charger les commissions.');
      const rows = await response.json() as CommissionRule[];
      setCommissionRules(rows);
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Impossible de charger les commissions.');
    }
  }

  async function loadCommissionReport() {
    try {
      const response = await fetch(API_BASE + '/api/admin/commission-report', { headers: { authorization: 'Bearer ' + authToken } });
      if (!response.ok) throw new Error('Impossible de charger le relevé des commissions.');
      setCommissionReport(await response.json() as CommissionReport);
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Impossible de charger le relevé des commissions.');
    }
  }

  async function loadGeniusPayCheck() {
    setCheckingGeniusPay(true);
    try {
      const response = await fetch(API_BASE + '/api/admin/geniuspay-check', { headers: { authorization: 'Bearer ' + authToken } });
      const result = await response.json() as GeniusPayCheck & { message?: string };
      if (!response.ok) throw new Error(result.message || 'Impossible de vérifier les clés GeniusPay.');
      setGeniusPayCheck(result);
    } catch (error) {
      setGeniusPayCheck({ ready: false, message: error instanceof Error ? error.message : 'Impossible de vérifier GeniusPay.' });
    } finally { setCheckingGeniusPay(false); }
  }

  async function saveCommissionRule(kind: string) {
    const rule = commissionRules.find((item) => item.transactionKind === kind);
    if (!rule) return;
    setAdminBusyId('commission-' + kind);
    try {
      const response = await fetch(API_BASE + '/api/admin/commission-rules/' + encodeURIComponent(kind), {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + authToken },
        body: JSON.stringify({ rateBps: rule.rateBps, isActive: rule.isActive }),
      });
      const result = await response.json() as CommissionRule & { message?: string };
      if (!response.ok) throw new Error(result.message || 'Impossible d’enregistrer cette commission.');
      setCommissionRules((current) => current.map((item) => item.transactionKind === kind ? result : item));
      flash('Règle de commission enregistrée.');
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Impossible d’enregistrer cette commission.');
    } finally { setAdminBusyId(''); }
  }

  async function buyTicket() {
    if (!selectedEvent) return;
    if (!authToken) {
      setLoginOpen(true);
      setLoginMessage('Connecte-toi pour acheter ce billet.');
      return;
    }
    if (!apiAvailable && !DEMO_MODE) { flash('Le serveur est indisponible. Le mode démo est désactivé.'); return; }
    const ticketChoices = selectedEvent.ticketTypes?.length ? selectedEvent.ticketTypes : DEMO_MODE ? [{ name: 'Entrée Standard', category: 'STANDARD', price: selectedEvent.price }] : [];
    if (!ticketChoices.length) { flash('Aucun billet disponible pour cet événement.'); return; }
    const selectedChoice = ticketChoices.find((choice) => choice.name === ticketType) || ticketChoices[0];
    const price = selectedChoice.price;
    setPurchasingTicket(true);
    try {
      let newTicket: TicketItem;
      if (apiAvailable && authToken) {
        if (!selectedChoice.id) throw new Error('Ce type de billet n’est pas disponible.');
        const response = await fetch(`${API_BASE}/api/tickets/purchase`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ ticketTypeId: selectedChoice.id, idempotencyKey: window.crypto.randomUUID() }),
        });
        const result = await response.json() as { id?: string; qrCode?: string; message?: string; event?: { id: string }; ticketType?: { name: string; category: string; priceFc: number } };
        if (!response.ok || !result.id) throw new Error(result.message || 'Le paiement n’a pas abouti.');
        newTicket = { id: result.id, qrCode: result.qrCode || result.id, eventId: result.event?.id || selectedEvent.id, type: result.ticketType?.name || ticketType, typeCategory: result.ticketType?.category, price: result.ticketType?.priceFc ?? price, used: false };
        const walletResponse = await fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } });
        if (walletResponse.ok) { const wallet = await walletResponse.json() as { balance: number; entries: WalletEntry[] }; setBalance(wallet.balance); setWalletEntries(wallet.entries); }
      } else {
        if (balance < price) throw new Error('Ton solde E-Bucks est insuffisant.');
        newTicket = { id: `ME-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, eventId: selectedEvent.id, type: ticketType, typeCategory: selectedChoice.category, price, used: false };
        setBalance((current) => { const next = current - price; localStorage.setItem('my-event-demo-balance', String(next)); return next; });
        const entry = { amountFc: -price, kind: 'TICKET_PURCHASE', note: `Billet · ${selectedEvent.title}`, createdAt: new Date().toISOString() };
        setWalletEntries((current) => { const next = [entry, ...current]; localStorage.setItem('my-event-demo-history', JSON.stringify(next)); return next; });
      }
      setTicket(newTicket);
      localStorage.setItem('my-event-ticket', JSON.stringify(newTicket));
      setTickets((current) => {
        const next = [newTicket, ...current.filter((item) => item.id !== newTicket.id)];
        localStorage.setItem('my-event-tickets', JSON.stringify(next));
        return next;
      });
      setStep(2);
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Le paiement n’a pas abouti.');
    } finally { setPurchasingTicket(false); }
  }

  async function buyEventService(service: { id?: string; name: string; price: number }) {
    if (!selectedEvent) return;
    if (!authToken) { setLoginOpen(true); setLoginMessage('Connecte-toi pour acheter ce service.'); return; }
    if (!apiAvailable && !DEMO_MODE) { flash('Le serveur est indisponible. Le mode démo est désactivé.'); return; }
    setCommerceBusy(service.id || service.name);
    try {
      if (apiAvailable && authToken) {
        if (!service.id) throw new Error('Ce service n’est plus disponible.');
        const response = await fetch(`${API_BASE}/api/services/purchase`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ serviceId: service.id, quantity: 1, idempotencyKey: window.crypto.randomUUID() }),
        });
        const result = await response.json() as { message?: string };
        if (!response.ok) throw new Error(result.message || 'Le paiement du service a échoué.');
        const walletResponse = await fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } });
        if (walletResponse.ok) { const wallet = await walletResponse.json() as { balance: number; entries: WalletEntry[] }; setBalance(wallet.balance); setWalletEntries(wallet.entries); }
      } else {
        if (balance < service.price) throw new Error('Ton solde E-Bucks est insuffisant.');
        setBalance((current) => { const next = current - service.price; localStorage.setItem('my-event-demo-balance', String(next)); return next; });
        const entry = { amountFc: -service.price, kind: 'SERVICE_PURCHASE', note: `${service.name} · ${selectedEvent.title}`, createdAt: new Date().toISOString() };
        setWalletEntries((current) => { const next = [entry, ...current]; localStorage.setItem('my-event-demo-history', JSON.stringify(next)); return next; });
      }
      flash(apiAvailable ? 'Service payé avec ton portefeuille E-Bucks.' : 'Service payé en démonstration : aucun argent réel débité.');
    } catch (error) { flash(error instanceof Error ? error.message : 'Le paiement du service a échoué.'); }
    finally { setCommerceBusy(''); }
  }

  async function topUpDemoWallet() {
    if (!authToken) { setLoginOpen(true); setLoginMessage('Connecte-toi pour créditer le portefeuille de démonstration.'); return; }
    if (!apiAvailable && !DEMO_MODE) { flash('Le serveur est indisponible. Le mode démo est désactivé.'); return; }
    if (apiAvailable && authToken) {
      setCommerceBusy('topup');
      try {
        const response = await fetch(`${API_BASE}/api/wallet/demo-top-up`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ amountFc: 10000, idempotencyKey: window.crypto.randomUUID() }),
        });
        const result = await response.json() as { balance?: number; entries?: WalletEntry[]; message?: string };
        if (!response.ok || result.balance === undefined) throw new Error(result.message || 'Recharge démo indisponible.');
        setBalance(result.balance);
        setWalletEntries(result.entries || []);
        flash('10 000 E-Bucks de démonstration ajoutés. Aucun argent réel débité.');
      } catch (error) { flash(error instanceof Error ? error.message : 'Recharge démo indisponible.'); }
      finally { setCommerceBusy(''); }
      return;
    }
    setBalance((current) => { const next = current + 10000; localStorage.setItem('my-event-demo-balance', String(next)); return next; });
    const entry = { amountFc: 10000, kind: 'TOP_UP', note: 'Recharge de démonstration', createdAt: new Date().toISOString() };
    setWalletEntries((current) => { const next = [entry, ...current]; localStorage.setItem('my-event-demo-history', JSON.stringify(next)); return next; });
    flash('10 000 E-Bucks de démonstration ajoutés. Aucun argent réel n’a été débité.');
  }

  async function startDeposit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!authToken) { setLoginOpen(true); setLoginMessage('Connecte-toi pour effectuer le paiement.'); return; }
    const quote = quoteDeposit(depositAmount, depositCurrency);
    if (!quote) {
      flash(depositCurrency === 'USD'
        ? 'Choisis un montant USD à deux décimales, équivalent à 1 000–1 000 000 FC.'
        : 'Choisis un montant entier entre 1 000 et 1 000 000 FC.');
      return;
    }
    setCommerceBusy('deposit');
    try {
      if (!navigator.onLine) throw new Error('Connecte-toi à Internet pour ouvrir le paiement sécurisé GeniusPay.');
      const response = await fetch(`${API_BASE}/api/wallet/deposits`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ amount: quote.inputAmount, currency: depositCurrency, phone: depositPhone, operator: depositOperator, idempotencyKey: window.crypto.randomUUID() }),
      });
      const result = await readApiJson<{ id?: string; paymentUrl?: string; ussdRequested?: boolean }>(response, 'paiement GeniusPay');
      if (result.paymentUrl) {
        const paymentUrl = new URL(result.paymentUrl, API_BASE);
        if (paymentUrl.protocol !== 'https:' && paymentUrl.origin !== new URL(API_BASE).origin) throw new Error('Adresse de paiement GeniusPay invalide.');
        window.location.assign(paymentUrl.toString());
      } else if (result.id && result.ussdRequested) {
        setPendingUssdDepositId(result.id);
        flash('Demande Mobile Money envoyée. Valide la notification USSD sur ton téléphone.');
      } else {
        throw new Error('GeniusPay n’a retourné ni lien de paiement ni demande USSD. Réessaie dans un instant.');
      }
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Le service de paiement ne répond pas.');
    } finally { setCommerceBusy(''); }
  }

  async function createInvitation(eventId: string) {
    if (!authToken) { setLoginOpen(true); setLoginMessage('Connecte-toi pour créer une invitation.'); return; }
    setCommerceBusy(eventId);
    try {
      const response = await fetch(`${API_BASE}/api/organizer/events/${eventId}/invitations`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` }, body: JSON.stringify({}),
      });
      const invitation = await response.json() as { id?: string; message?: string };
      if (!response.ok || !invitation.id) throw new Error(invitation.message || 'Impossible de créer l’invitation.');
      try { await navigator.clipboard.writeText(invitation.id); } catch { /* The invitation code remains visible in the notice. */ }
      flash(`Code d’invitation : ${invitation.id}`);
    } catch (error) { flash(error instanceof Error ? error.message : 'Impossible de créer l’invitation.'); }
    finally { setCommerceBusy(''); }
  }

  async function claimInvitation(codeValue = invitationCode) {
    const code = codeValue.trim();
    if (!code) { flash('Entre le code reçu.'); return; }
    if (!authToken) { setLoginOpen(true); setLoginMessage('Connecte-toi pour utiliser cette invitation.'); return; }
    setCommerceBusy('invitation');
    try {
      const response = await fetch(`${API_BASE}/api/invitations/${encodeURIComponent(code)}/claim`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` }, body: JSON.stringify({}),
      });
      const result = await response.json() as { invitationId?: string; ticketId?: string; qrCode?: string; event?: { id: string; name: string; venue: string; startsAt: string }; ticketType?: { name: string; priceFc: number }; message?: string };
      if (!response.ok || !result.ticketId || !result.event) throw new Error(result.message || 'Cette invitation ne peut pas être utilisée.');
      const newTicket: TicketItem = { id: result.ticketId, qrCode: result.qrCode, eventId: result.event.id, eventTitle: result.event.name, eventDate: new Date(result.event.startsAt).toLocaleString('fr-CD'), location: result.event.venue, type: result.ticketType?.name || 'Invitation', price: 0, used: false };
      setTickets((current) => { const next = [newTicket, ...current]; localStorage.setItem('my-event-tickets', JSON.stringify(next)); return next; });
      localStorage.setItem('my-event-ticket', JSON.stringify(newTicket));
      setInvitations((current) => current.map((invite) => invite.id === result.invitationId ? { ...invite, claimedAt: new Date().toISOString(), ticket: { id: result.ticketId!, status: 'VALID' } } : invite));
      setInvitationCode('');
      flash('Invitation acceptée : ton billet est dans Mes billets.');
    } catch (error) { flash(error instanceof Error ? error.message : 'Impossible d’utiliser cette invitation.'); }
    finally { setCommerceBusy(''); }
  }

  async function refundTicket(ticket: TicketItem) {
    if (ticket.used || !window.confirm(`Rembourser ${money(ticket.price)} FC sur ton portefeuille E-Bucks ?`)) return;
    setCommerceBusy(ticket.id);
    try {
      if (apiAvailable && authToken) {
        const response = await fetch(`${API_BASE}/api/tickets/${encodeURIComponent(ticket.id)}/refund`, {
          method: 'DELETE', headers: { authorization: `Bearer ${authToken}` },
        });
        const result = await response.json() as { amountFc?: number; message?: string };
        if (!response.ok) throw new Error(result.message || 'Le remboursement est refusé.');
        const walletResponse = await fetch(`${API_BASE}/api/wallet`, { headers: { authorization: `Bearer ${authToken}` } });
        if (walletResponse.ok) { const wallet = await walletResponse.json() as { balance: number; entries: WalletEntry[] }; setBalance(wallet.balance); setWalletEntries(wallet.entries); }
      } else {
        if (!DEMO_MODE) throw new Error('Le serveur est indisponible. Le mode démo est désactivé.');
        setBalance((current) => { const next = current + ticket.price; localStorage.setItem('my-event-demo-balance', String(next)); return next; });
        const entry = { amountFc: ticket.price, kind: 'REFUND', note: `Remboursement · ${ticket.eventTitle || ticket.id}`, createdAt: new Date().toISOString() };
        setWalletEntries((current) => { const next = [entry, ...current]; localStorage.setItem('my-event-demo-history', JSON.stringify(next)); return next; });
      }
      const refunded = { ...ticket, used: true, status: 'REFUNDED' };
      setTickets((current) => { const next = current.map((item) => item.id === ticket.id ? refunded : item); localStorage.setItem('my-event-tickets', JSON.stringify(next)); return next; });
      setTicket((current) => {
        if (current?.id !== ticket.id) return current;
        localStorage.setItem('my-event-ticket', JSON.stringify(refunded));
        return refunded;
      });
      flash(apiAvailable ? 'Billet remboursé dans ton portefeuille.' : 'Remboursement de démonstration effectué.');
    } catch (error) { flash(error instanceof Error ? error.message : 'Le remboursement est refusé.'); }
    finally { setCommerceBusy(''); }
  }

  async function verifyScannedTicket(code: string) {
    if (!authToken) { setLoginOpen(true); return; }
    if (!apiAvailable && !DEMO_MODE) { setScanResult('verify'); flash('La vérification nécessite une connexion au serveur.'); return; }
    if (apiAvailable && authToken) {
      try {
        const response = await fetch(`${API_BASE}/api/tickets/scan`, {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${authToken}` },
          body: JSON.stringify({ code }),
        });
        const result = await response.json() as { result?: string; message?: string };
        if (!response.ok) throw new Error(result.message || 'Vérification impossible.');
        setScanResult(result.result === 'VALID' ? 'valid' : result.result === 'ALREADY_USED' ? 'used' : result.result === 'NEEDS_REVIEW' ? 'verify' : 'invalid');
        return;
      } catch (error) {
        flash(error instanceof Error ? error.message : 'Vérification impossible.');
        setScanResult('verify');
        return;
      }
    }
    let localTicket: TicketItem | null = null;
    try { localTicket = JSON.parse(localStorage.getItem('my-event-ticket') || 'null') as TicketItem | null; } catch { /* Ignore damaged local demo data. */ }
    if (!localTicket || (localTicket.qrCode || localTicket.id) !== code) { setScanResult('invalid'); return; }
    if (localTicket.used) { setScanResult('used'); return; }
    const checkedTicket = { ...localTicket, used: true };
    localStorage.setItem('my-event-ticket', JSON.stringify(checkedTicket));
    setTicket(checkedTicket);
    setTickets((current) => { const next = current.map((item) => item.id === checkedTicket.id ? checkedTicket : item); localStorage.setItem('my-event-tickets', JSON.stringify(next)); return next; });
    setScanResult('valid');
  }

  function renderClient() {
    if (selectedEvent && step < 2) {
      if (!apiAvailable && !DEMO_MODE) { flash('Le serveur est indisponible. Le mode démo est désactivé.'); return; }
      if (selectedEvent.ticketRequired === false) return <main className="main narrow"><button className="back-link" onClick={() => { setSelectedEvent(null); setStep(0); }}><ArrowLeft size={18}/> Retour aux événements</button><div className="detail-heading"><div><p className="eyebrow">À KINSHASA</p><h1>{selectedEvent.title}</h1></div><span className="live-dot"/></div><div className="detail-facts"><div><CalendarDays size={18}/><span>{selectedEvent.date}</span></div><div><MapPin size={18}/><span>{selectedEvent.location}</span></div></div><div className="demo-callout"><ShieldCheck size={17}/> Entrée libre : pas de billet ni de contrôle à l’entrée.</div>{selectedEvent.services?.length ? <section className="purchase-box"><div><strong>Services disponibles</strong><p>Tu peux les acheter avec tes E-Bucks.</p></div>{selectedEvent.services.map((service) => <div className="summary-line" key={service.id || service.name}><span>{service.name}</span><button className="small-action" disabled={commerceBusy === (service.id || service.name)} onClick={() => void buyEventService(service)}>{commerceBusy === (service.id || service.name) ? 'Paiement…' : 'Acheter · ' + money(service.price) + ' FC'}</button></div>)}</section> : <div className="admin-empty">Cet événement est en entrée libre.</div>}</main>;
      const ticketChoices = selectedEvent.ticketTypes?.length ? selectedEvent.ticketTypes : DEMO_MODE ? [{ name: 'Entrée Standard', category: 'STANDARD', price: selectedEvent.price }] : [];
      const selectedChoice = ticketChoices.find((choice) => choice.name === ticketType) || ticketChoices[0];
      const price = selectedChoice?.price ?? 0;
      return <main className="main narrow">
        <button className="back-link" onClick={() => { setSelectedEvent(null); setStep(0); }}><ArrowLeft size={18} /> Retour aux événements</button>
        <div className="event-hero" style={{ '--art': selectedEvent.color } as React.CSSProperties}>{(selectedEvent.photos?.[0] || selectedEvent.coverUrl) && <img className="event-cover-image" src={selectedEvent.photos?.[0] || selectedEvent.coverUrl || ''} alt={`Photo de ${selectedEvent.title}`}/>}<span className="art-symbol">{selectedEvent.art}</span><span className="category">{selectedEvent.category}</span></div>
        {selectedEvent.photos && selectedEvent.photos.length > 1 && <div className="event-photo-gallery" aria-label="Photos de l’événement">{selectedEvent.photos.slice(1).map((photo, index) => <img key={`${index}-${photo.slice(0, 32)}`} src={photo} alt={`${selectedEvent.title}, photo ${index + 2}`}/>)}</div>}
        <div className="detail-heading"><div><p className="eyebrow">À KINSHASA</p><h1>{selectedEvent.title}</h1></div><span className="live-dot" /></div>
        <div className="detail-facts"><div><CalendarDays size={18}/><span>{selectedEvent.date}</span></div><div><MapPin size={18}/><span>{selectedEvent.location}</span></div></div>
        {step === 0 && selectedEvent.services?.length ? <section className="purchase-box"><div><strong>Services disponibles</strong><p>Tu peux les acheter séparément avec tes E-Bucks.</p></div>{selectedEvent.services.map((service) => <div className="summary-line" key={service.id || service.name}><span>{service.name}</span><button className="small-action" disabled={commerceBusy === (service.id || service.name)} onClick={() => void buyEventService(service)}>{commerceBusy === (service.id || service.name) ? 'Paiement…' : `Acheter · ${money(service.price)} FC`}</button></div>)}</section> : null}
         {step === 0 ? <section className="purchase-box"><div><strong>Choisis ton billet</strong><p>Le billet sera gardé dans ton téléphone.</p></div>
           {ticketChoices.length ? ticketChoices.map((choice, index) => <label className={`ticket-choice ${ticketType === choice.name ? 'chosen' : ''}`} key={`${choice.id || choice.name}-${index}`}><input type="radio" name="ticket" checked={ticketType === choice.name} onChange={() => setTicketType(choice.name)}/><span><b>{choice.name}</b><small>{ticketCategoryLabel(choice.category)} · accès à l’événement</small></span><strong>{money(choice.price)} FC</strong></label>) : <div className="admin-empty">Aucun billet disponible pour cet événement.</div>}
           <button className="button primary full" disabled={!ticketChoices.length} onClick={() => setStep(1)}>Continuer <ArrowRight size={18}/></button>
         </section> : <section className="purchase-box"><p className="eyebrow">RÉCAPITULATIF</p>{selectedChoice ? <><div className="summary-line"><span>{selectedChoice.name} · {ticketCategoryLabel(selectedChoice.category)} · 1 billet</span><strong>{money(price)} E‑Bucks</strong></div><div className="summary-line muted"><span>Solde disponible</span><span>{money(balance)} E‑Bucks</span></div></> : <div className="admin-empty">Aucun billet sélectionné.</div>}<div className="demo-callout"><CircleHelp size={17}/>{apiAvailable ? 'Le montant sera débité de ton portefeuille E-Bucks. Les frais configurés sont prélevés sur le versement de l’organisateur.' : DEMO_MODE ? 'Mode de démonstration local : aucun argent réel ne sera débité.' : 'Connexion au serveur requise : aucun paiement hors ligne.'}</div><button className="button primary full" disabled={!selectedChoice || purchasingTicket || (!apiAvailable && !DEMO_MODE)} onClick={() => void buyTicket()}><Wallet size={18}/> {purchasingTicket ? 'Paiement…' : 'Payer et recevoir mon billet'}</button><button className="text-button full" onClick={() => setStep(0)}><ArrowLeft size={16}/> Changer de billet</button></section>}
      </main>;
    }
    if (step === 2 && ticket) return <main className="main narrow"><div className="success-mark"><Check size={26}/></div><p className="eyebrow centered">C’EST FAIT !</p><h1 className="centered">Ton billet est prêt</h1><p className="centered muted">Garde ce QR pour entrer à l’événement.</p><TicketCard ticket={ticket} event={eventItems.find((item) => item.id === ticket.eventId)} onBack={() => { setSelectedEvent(null); setStep(0); setTab('tickets'); }}/></main>;
    if (tab === 'tickets') return <main className="main"><PageHeading eyebrow="TON ESPACE" title="Mes billets" description="Tes billets sont gardés ici, même sans Internet."/>{tickets.length ? <div className="tickets-list">{tickets.map((item) => <TicketCard key={item.id} ticket={item} event={eventItems.find((event) => event.id === item.eventId)} onRefund={!item.used ? () => void refundTicket(item) : undefined}/>)}</div> : <EmptyState icon={<Ticket/>} title="Pas encore de billet" text="Choisis un événement et ton billet apparaîtra ici." action="Voir les événements" onClick={() => setTab('events')}/>}</main>;
    if (tab === 'invitations') return <main className="main"><PageHeading eyebrow="TON ESPACE" title="Invitations" description="Entre un code reçu pour obtenir ton billet offert."/><div className="purchase-box"><label className="field-label">Code d’invitation<input value={invitationCode} onChange={(event) => setInvitationCode(event.target.value)} placeholder="Colle le code ici" autoComplete="off"/></label><button className="button primary full" disabled={commerceBusy === 'invitation'} onClick={() => void claimInvitation()}>{commerceBusy === 'invitation' ? 'Vérification…' : 'Utiliser le code'}</button></div>{invitations.length ? invitations.map((invite) => <div className="list-card" key={invite.id}><div className="transaction-icon"><Ticket size={18}/></div><div className="transaction-copy"><b>{invite.event.name}</b><small>{new Date(invite.event.startsAt).toLocaleString('fr-CD')} · {invite.ticket ? 'Billet obtenu' : 'Invitation disponible'}</small></div>{invite.ticket ? <span className="status-pill">Prêt</span> : <button className="small-action" disabled={commerceBusy === 'invitation'} onClick={() => void claimInvitation(invite.id)}>Accepter</button>}</div>) : <div className="admin-empty">Aucune invitation associée à ton compte. Tu peux saisir un code ci-dessus.</div>}</main>;
    if (tab === 'wallet') {
      const depositQuote = quoteDeposit(depositAmount, depositCurrency);
      const minAmount = depositCurrency === 'CDF' ? '1000' : '0.44';
      const maxAmount = depositCurrency === 'CDF' ? '1000000' : '434.78';
      return <main className="main">
        <PageHeading eyebrow="TON ARGENT" title="Mon argent" description="Ton solde, simplement."/>
        <div className="wallet-card">
          <div className="wallet-label"><Wallet size={18}/> MON SOLDE</div>
          <div className="wallet-value">{money(balance)} <span>E‑Bucks</span></div>
          <p>1 E‑Buck = 1 FC</p>
          {DEMO_MODE && <div className="wallet-actions"><button className="button light" disabled={commerceBusy === 'topup' || !apiAvailable} onClick={() => void topUpDemoWallet()}>{commerceBusy === 'topup' ? 'Recharge…' : apiAvailable ? 'Ajouter E-Bucks démo' : 'Recharge démo'}</button></div>}
          {DEMO_MODE && apiAvailable && <p className="demo-callout"><CircleHelp size={17}/> Recharge locale de démonstration, aucun transfert Mobile Money réel.</p>}
        </div>
        <form className="purchase-box deposit-box" onSubmit={(event) => void startDeposit(event)}>
          <h2>Payer par Mobile Money</h2>
          <p>Choisis le montant en francs congolais ou en dollars. Le taux appliqué est fixe : 1 USD = {money(USD_TO_FC_RATE)} FC.</p>
          <label className="field-label">Devise du montant<select value={depositCurrency} onChange={(event) => {
            const nextCurrency = event.target.value as DepositCurrency;
            const currentQuote = quoteDeposit(depositAmount, depositCurrency);
            setDepositCurrency(nextCurrency);
            if (currentQuote) setDepositAmount(nextCurrency === 'USD' ? formatUsd(currentQuote.providerAmountUsd) : String(currentQuote.walletGrossFc));
          }}><option value="CDF">Franc congolais (CDF)</option><option value="USD">Dollar américain (USD)</option></select></label>
          <label className="field-label">Montant à payer en {depositCurrency === 'CDF' ? 'FC' : 'USD'}<input type="number" min={minAmount} max={maxAmount} step={depositCurrency === 'CDF' ? '1' : '0.01'} value={depositAmount} onChange={(event) => setDepositAmount(event.target.value)} required/></label>
          <div className="deposit-quote" aria-live="polite">
            {depositQuote ? <><b>{depositCurrency === 'CDF' ? `${money(depositQuote.inputAmount)} FC ≈ ${formatUsd(depositQuote.providerAmountUsd)} USD` : `${formatUsd(depositQuote.inputAmount)} USD = ${money(depositQuote.walletGrossFc)} FC`}</b><small>GeniusPay reçoit {formatUsd(depositQuote.providerAmountUsd)} USD. La conversion USD est arrondie au centime; après confirmation, {money(depositQuote.walletGrossFc)} E-Bucks bruts sont crédités avant la commission.</small></> : <small>{depositCurrency === 'USD' ? 'Montant accepté : 0,44 à 434,78 USD, avec deux décimales.' : 'Montant accepté : 1 000 à 1 000 000 FC, en nombres entiers.'}</small>}
          </div>
          <label className="field-label">Opérateur<select value={depositOperator} onChange={(event) => setDepositOperator(event.target.value)}><option value="auto">Détection automatique par numéro</option><option value="VODACOM_MPESA_COD">M-Pesa (Vodacom)</option><option value="AIRTEL_COD">Airtel Money</option><option value="ORANGE_COD">Orange Money</option></select></label>
          <label className="field-label">Numéro Mobile Money<input type="tel" inputMode="tel" autoComplete="tel" value={depositPhone} onChange={(event) => setDepositPhone(event.target.value)} placeholder="+243 812 345 678" required/></label>
          <button className="button primary full" disabled={commerceBusy === 'deposit' || Boolean(pendingUssdDepositId)}>{commerceBusy === 'deposit' ? 'Préparation du paiement…' : pendingUssdDepositId ? 'En attente de validation…' : 'Payer'}</button>
          <div className="demo-callout"><CircleHelp size={17}/> GeniusPay envoie la demande au réseau choisi. Valide la notification Mobile Money/USSD sur ton téléphone. Les frais actifs sont déduits après confirmation.</div>
        </form>
        <div className="section-title"><h2>Dernières opérations</h2></div>
        {walletEntries.length ? walletEntries.slice(0,10).map((entry,index) => <div className="list-card" key={`${entry.createdAt}-${index}`}><div className="transaction-icon"><Wallet size={18}/></div><div className="transaction-copy"><b>{entry.note || 'Opération E-Bucks'}</b><small>{new Date(entry.createdAt).toLocaleString('fr-CD')}</small></div><strong className={entry.amountFc >= 0 ? 'amount-plus' : 'amount-minus'}>{entry.amountFc >= 0 ? '+' : '−'} {money(Math.abs(entry.amountFc))} FC</strong></div>) : <div className="admin-empty">Aucune opération pour le moment.</div>}
      </main>;
    }
    return <main className="main"><div className="welcome-row"><div><p className="eyebrow">KINSHASA, RDC</p><h1>Qu’est-ce qu’on<br/>fait aujourd’hui ?</h1></div><span className="avatar">M</span></div><div className="search-strip"><span className="search-dot"/> <span>Des bons moments, près de toi</span></div><div className="section-title"><div><p className="eyebrow">À NE PAS MANQUER</p><h2>Événements</h2></div><button className="icon-button" aria-label="Tous les événements"><ArrowRight size={19}/></button></div>{eventItems.length ? <div className="event-grid">{eventItems.map((event) => <EventCard key={event.id} event={event} onClick={() => { setSelectedEvent(event); setTicketType(event.ticketTypes?.[0]?.name || 'Standard'); setStep(0); }}/>)}</div> : <EmptyState icon={<CalendarDays/>} title="Pas encore d’événement" text="Reviens bientôt pour découvrir les prochains événements." action="Actualiser" onClick={() => window.location.reload()}/>}<div className="small-note"><ShieldCheck size={16}/> Billets sécurisés · Paiement simple</div></main>;
  }

  function renderOrganizer() {
    const standNames = standDrafts.map((stand) => stand.name.trim()).filter(Boolean).join(', ');
    if (step > 0) return <main className="main narrow"><button className="back-link" onClick={() => setStep(step - 1)}><ArrowLeft size={18}/> Retour</button><div className="step-indicator">ÉTAPE {Math.min(step, 6)} SUR 6 <div><i style={{ width: `${Math.min(step, 6) / 6 * 100}%` }}/></div></div>
      {step === 1 && <><PageHeading eyebrow="TON ÉVÉNEMENT" title="Comment s’appelle-t-il ?" description="On commence par les informations principales."/><label className="field-label">Nom de l’événement<input value={eventName} onChange={(event) => setEventName(event.target.value)} placeholder="Ex. Soirée de Kinshasa"/></label><label className="upload-box photo-picker">＋ Ajouter des photos <small>JPG, PNG ou WebP · 4 maximum</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={async (change) => { const files = Array.from(change.target.files || []).slice(0, 4); const totalSelected = change.target.files?.length || 0; change.target.value = ''; if (!files.length) return; if (totalSelected > 4) flash('Tu peux ajouter au maximum 4 photos.'); try { setEventPhotos(await Promise.all(files.map(compressEventPhoto))); } catch (error) { flash(error instanceof Error ? error.message : 'Impossible de traiter les photos.'); } }}/></label>{eventPhotos.length > 0 && <div className="event-photo-picker-grid">{eventPhotos.map((photo, index) => <div className="event-photo-preview" key={index}><img src={photo} alt={`Aperçu de la photo ${index + 1}`}/><button type="button" aria-label={`Retirer la photo ${index + 1}`} onClick={() => setEventPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))}>×</button></div>)}</div>}</>}
      {step === 2 && <><PageHeading eyebrow="DATE ET LIEU" title="Où et quand ?" description="Les invités verront ces informations."/><label className="field-label">Date<input type="date" value={eventDate} onChange={(event) => setEventDate(event.target.value)}/></label><label className="field-label">Heure<input type="time" value={eventTime} onChange={(event) => setEventTime(event.target.value)}/></label><label className="field-label">Lieu<input value={eventVenue} onChange={(event) => setEventVenue(event.target.value)} placeholder="Ex. Gombe, Kinshasa"/></label></>}
      {step === 3 && <><PageHeading eyebrow="ACCÈS" title="Billets obligatoires ?" description="Choisis si l’entrée sera contrôlée avec un billet."/><div className="ticket-mode-toggle" role="group" aria-label="Billets obligatoires"><button type="button" className={ticketRequired ? 'selected' : ''} onClick={() => setTicketRequired(true)}>Oui, avec billet</button><button type="button" className={!ticketRequired ? 'selected' : ''} onClick={() => { setTicketRequired(false); setControllerEmails(''); }}>Non, entrée libre</button></div>{ticketRequired ? <><label className="field-label">Nom du billet<input maxLength={80} value={ticketName} onChange={(event) => setTicketName(event.target.value)} placeholder="Ex. Entrée Standard" required/></label><label className="field-label">Catégorie<select value={ticketCategory} onChange={(event) => setTicketCategory(event.target.value)}><option value="STANDARD">Standard</option><option value="VIP">VIP</option><option value="VVIP">VVIP</option></select></label><label className="field-label">Prix en FC<input type="number" min="0" value={ticketPriceFc} onChange={(event) => setTicketPriceFc(event.target.value)} placeholder="5000"/></label><label className="field-label">Nombre de places<input type="number" min="1" value={ticketQuantity} onChange={(event) => setTicketQuantity(event.target.value)} placeholder="100"/></label></> : <div className="demo-callout"><ShieldCheck size={17}/> Entrée libre : aucun billet ni contrôleur ne sera nécessaire.</div>}</>}
      {step === 4 && <><PageHeading eyebrow="SERVICES" title="Un petit plus ?" description="Propose un service optionnel à réserver avec l’événement."/><label className="field-label">Nom du service<input value={serviceName} onChange={(event) => setServiceName(event.target.value)} placeholder="Ex. Repas, parking ou boisson" maxLength={80}/></label>{serviceName.trim() && <label className="field-label">Prix en FC<input type="number" min="0" value={servicePriceFc} onChange={(event) => setServicePriceFc(event.target.value)} placeholder="5000"/></label>}<p className="muted">Tu peux laisser ces champs vides pour passer cette étape.</p></>}
      {step === 5 && <><PageHeading eyebrow="STANDS NUMÉRIQUES" title="Ajoute les stands de l’événement" description="Ajoute chaque stand séparément. Son gérant recevra le lien privé pour écrire le menu."/><div className="stand-builder">{standDrafts.map((stand, index) => <div className="stand-draft-card" key={index}><label className="field-label">Nom du stand<input value={stand.name} onChange={(event) => setStandDrafts((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value } : row))} placeholder="Ex. Chez Mama K" maxLength={60}/></label><label className="field-label">E-mail du gérant<input type="email" inputMode="email" autoComplete="email" value={stand.managerEmail} onChange={(event) => setStandDrafts((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, managerEmail: event.target.value } : row))} placeholder="gerant@exemple.com" required/></label><button className="small-action secondary-action" type="button" onClick={() => setStandDrafts((current) => current.filter((_, rowIndex) => rowIndex !== index))}>Supprimer ce stand</button></div>)}<button className="button outline-light full" type="button" disabled={standDrafts.length >= 8} onClick={() => setStandDrafts((current) => [...current, { name: '', managerEmail: '' }])}><Plus size={18}/>Ajouter un stand</button></div><p className="muted">Le gérant pourra modifier le menu, imprimer son QR et valider les commandes. Maximum 8 stands.</p>{ticketRequired ? <><label className="field-label">E-mails des contrôleurs de billets<input type="text" inputMode="email" value={controllerEmails} onChange={(event) => setControllerEmails(event.target.value)} placeholder="controleur@exemple.com, autre@exemple.com" maxLength={500}/></label><p className="muted">Les contrôleurs doivent avoir un compte my.event. Sépare leurs e-mails par des virgules.</p></> : <div className="demo-callout"><ShieldCheck size={17}/> L’événement est en entrée libre : aucun contrôleur ne sera affecté.</div>}</>}
      {step === 6 ? <><div className="success-mark"><Check size={26}/></div><PageHeading eyebrow="RÉCAPITULATIF" title="Prêt à envoyer ?" description={`${eventName || 'Ton événement'} · ${ticketRequired ? `${ticketName} (${ticketCategoryLabel(ticketCategory)}) à ${money(Number(ticketPriceFc) || 0)} FC · ` : 'entrée libre · '}${serviceName.trim() ? `${serviceName.trim()} à ${money(Number(servicePriceFc) || 0)} FC · ` : ''}${standNames.trim() ? `${standNames.split(',').filter((name) => name.trim()).length} stand(s) numérique(s) · ` : ''}validation par my.event avant publication.`}/><div className="demo-callout"><ShieldCheck size={17}/> Ton événement sera vérifié avant d’être visible.</div><section className="contact-organizer"><b>Une question avant la validation ?</b><span>Contacte l’équipe my.event :</span><div><a href={`tel:${ORGANIZER_PHONE}`}>+243 974 151 873</a><a href={`mailto:${ORGANIZER_EMAIL}`}>{ORGANIZER_EMAIL}</a></div></section></> : null}
      {step < 6 && <button className="button primary full step-next" onClick={() => { if (step === 4 && serviceName.trim() && !servicePriceFc.trim()) { flash('Indique le prix du service ou retire son nom.'); return; } setStep(step + 1); }}>Continuer <ArrowRight size={18}/></button>}{step === 6 && <button className="button primary full step-next" disabled={submittingEvent} onClick={() => void submitOrganizerEvent()}>{submittingEvent ? 'Envoi…' : 'Envoyer pour validation'} {!submittingEvent && <Check size={18}/>}</button>}
    </main>;
    if (tab === 'sales') {
      const sold = organizerEvents.reduce((total, event) => total + event.ticketTypes.reduce((sum, type) => sum + type.soldCount, 0), 0);
      const capacity = organizerEvents.reduce((total, event) => total + event.ticketTypes.reduce((sum, type) => sum + type.quantity, 0), 0);
      const estimated = organizerEvents.reduce((total, event) => total + event.ticketTypes.reduce((sum, type) => sum + type.soldCount * type.priceFc, 0), 0);
      return <main className="main"><PageHeading eyebrow="MES VENTES" title="Mes ventes" description="Chiffres issus des billets enregistrés."/>{!authToken ? <div className="admin-empty">Connecte-toi pour consulter tes ventes.</div> : organizerEvents.length ? <><div className="stats-grid"><StatCard label="Billets vendus" value={String(sold)}/><StatCard label="Places restantes" value={String(Math.max(0, capacity - sold))}/><StatCard label="Montant des ventes" value={money(estimated) + ' FC'}/></div>{organizerEvents.map((event) => <div className="list-card" key={event.id}><div className="transaction-icon"><CalendarDays size={18}/></div><div className="transaction-copy"><b>{event.name}</b><small>{event.ticketTypes.reduce((sum, type) => sum + type.soldCount, 0)} billet(s) vendu(s) · {event.status}<br/>{event.ticketTypes.map((type) => `${ticketCategoryLabel(type.category)} · ${type.name}`).join(' / ')}</small></div></div>)}</> : <div className="admin-empty">Tes ventes apparaîtront après la publication de ton premier événement.</div>}</main>;
    }
    if (tab === 'wallet') return <main className="main"><PageHeading eyebrow="MES REVENUS" title="Mes revenus" description="Suivi des revenus réellement confirmés."/><div className="admin-empty">Aucun revenu confirmé à afficher pour le moment.</div></main>;
    const organizerEvent = myCreatedEvent || ownEvents[0];
    return <main className="main"><div className="welcome-row"><div><p className="eyebrow">ESPACE ORGANISATEUR</p><h1>Fais vivre<br/>ton idée.</h1></div><span className="avatar">O</span></div><button className="create-event" onClick={() => setStep(1)}><span><Plus size={24}/></span><b>Créer un événement</b><small>Quelques étapes, c’est tout.</small><ArrowRight className="create-arrow" size={19}/></button><div className="section-title"><div><p className="eyebrow">'TES ÉVÉNEMENTS'</p><h2>En cours</h2></div></div>{organizerEvent ? (authToken ? ownEvents : [organizerEvent]).map((event) => <div className="list-card" key={event.id}><div className="mini-art" style={{ background: event.color }}>{event.art}</div><div className="transaction-copy"><b>{event.title}</b><small>{event.attendees}</small></div><span className="status-pill">{event.category === 'PUBLISHED' ? 'En ligne' : event.category === 'PENDING_REVIEW' ? 'En vérification' : event.category}</span>{authToken && event.id && <button className="small-action" disabled={commerceBusy === event.id} onClick={() => void createInvitation(event.id)}>{commerceBusy === event.id ? 'Création…' : 'Inviter'}</button>}</div>) : <div className="admin-empty">Aucun événement pour le moment. Crée ton premier événement.</div>}{standLinks.length > 0 && <section className="stand-links"><div className="section-title"><div><p className="eyebrow">LIENS À PARTAGER</p><h2>Stands numériques</h2></div></div>{standLinks.map((stand) => <div className="list-card" key={stand.id}><div className="transaction-icon"><Menu size={18}/></div><div className="transaction-copy"><b>{stand.name}</b><small>{stand.emailSent ? `Invitation envoyée à ${stand.managerEmail}.` : `Transmets ce lien privé au gérant ${stand.managerEmail} pour activer son espace.`}</small></div><a className="small-action" href={stand.publicUrl} target="_blank" rel="noreferrer">Page publique</a><button className="small-action" onClick={() => { void navigator.clipboard.writeText(stand.managerUrl); flash(`Lien privé copié pour ${stand.name}.`); }}>Copier le lien gérant</button></div>)}</section>}</main>;
  }

  function renderVendor() {
    if (tab === 'stand') return <main className="main"><PageHeading eyebrow="MON STAND" title="Aucun stand lié" description="Ouvre le lien privé de ton stand pour gérer ses articles."/><div className="admin-empty">Aucune vente ni aucun solde fictif n’est affiché ici.</div></main>;
    return <main className="main"><PageHeading eyebrow="PAIEMENTS AU STAND" title="Fonction indisponible" description="Les paiements au stand apparaîtront ici lorsqu’ils seront confirmés par le serveur."/><div className="admin-empty">Aucune simulation de paiement n’est disponible en production.</div></main>;
  }

  function renderController() {
    return <main className="main controller-main"><div className="controller-top"><div className="brand"><BrandMark/><span>my.event</span></div><span className="online-tag"><i/> Prêt</span></div><div className="controller-body">{scanResult === 'scanning' ? <QrScanner onCode={(code) => void verifyScannedTicket(code)} onCancel={() => setScanResult('')}/> : scanResult ? <><div className={`scan-result ${scanResult === 'valid' ? 'valid' : scanResult === 'verify' ? 'verify' : 'invalid'}`}><div>{scanResult === 'valid' ? <Check size={40}/> : scanResult === 'verify' ? <CircleHelp size={40}/> : <X size={40}/>}</div><p>{scanResult === 'valid' ? 'BILLET VALIDE' : scanResult === 'used' ? 'DÉJÀ UTILISÉ' : scanResult === 'verify' ? 'VÉRIFICATION NÉCESSAIRE' : 'BILLET INVALIDE'}</p><small>{apiAvailable && authToken ? 'Résultat vérifié par le serveur.' : DEMO_MODE ? 'Résultat local de démonstration.' : 'Le serveur doit vérifier ce billet.'}</small></div><button className="button primary full" onClick={() => setScanResult('')}>Scanner un autre billet</button></> : <><div className="scanner-graphic"><ScanLine size={62}/><div className="scan-corner c1"/><div className="scan-corner c2"/><div className="scan-corner c3"/><div className="scan-corner c4"/></div><h1>Prêt à accueillir<br/>les invités ?</h1><p>Scanne le QR du billet à l’entrée.</p><button className="button primary scan-button" onClick={() => setScanResult('scanning')}><ScanLine size={22}/> Scanner un billet</button></>}</div><div className="offline-note"><ShieldCheck size={16}/> La validation des billets nécessite une connexion au serveur.</div></main>;
  }

  function renderAdmin() {
    const adminTabs = [{ id: 'admin-events', label: 'Événements' }, { id: 'admin-users', label: 'Utilisateurs' }, { id: 'admin-payments', label: 'Paiements' }, { id: 'admin-income', label: 'Revenus' }, { id: 'admin-settings', label: 'Paramètres' }];
    const active = adminTabs.find((item) => item.id === tab)?.label || 'Événements';
    return <main className="main"><PageHeading eyebrow="ADMINISTRATION" title={active} description="Tout est rangé au même endroit."/><div className="admin-tabs">{adminTabs.map((item) => <button key={item.id} className={tab === item.id ? 'selected' : ''} onClick={() => setTab(item.id)}>{item.label}</button>)}</div>
      {tab === 'admin-events' && <>
        <div className="admin-summary"><b>À vérifier</b><strong>{authToken ? `${managedEvents.length} événement${managedEvents.length === 1 ? '' : 's'}` : 'Connexion requise'}</strong><small>{authToken ? 'Événements envoyés par les organisateurs.' : 'Connecte-toi avec un compte administrateur.'}</small></div>
        {authToken ? (managedEvents.length ? managedEvents.map((event) => <div className="list-card admin-record" key={event.id}>{(event.photos?.[0] || event.coverUrl) ? <img className="admin-event-photo" src={event.photos?.[0] || event.coverUrl || ''} alt={'Photo de ' + event.name}/> : <div className="transaction-icon"><CalendarDays size={18}/></div>}<div className="transaction-copy"><b>{event.name}</b><small>{new Date(event.startsAt).toLocaleString('fr-FR')} · {event.venue}<br/>Organisateur : {event.organizer.email || event.organizer.phone || 'Compte e-mail'}</small></div><div className="admin-actions"><button className="small-action" disabled={adminBusyId === event.id} onClick={() => void reviewAdminEvent(event.id, 'approve')}>Approuver</button><button className="small-action secondary-action" disabled={adminBusyId === event.id} onClick={() => void reviewAdminEvent(event.id, 'reject')}>Refuser</button></div></div>) : <div className="admin-empty">Aucun événement en attente de validation.</div>) : <div className="admin-empty">Connecte-toi avec un compte administrateur pour consulter les événements.</div>}
      </>}
      {tab === 'admin-users' && <>
        {!authToken && <div className="demo-callout"><CircleHelp size={17}/> Connecte-toi avec un compte administrateur pour gérer les utilisateurs.</div>}
        <div className="role-assign"><label className="field-label">Rôle à attribuer<select value={roleToAssign} onChange={(event) => setRoleToAssign(event.target.value)}><option value="ORGANIZER">Organisateur</option><option value="VENDOR">Gérant de stand</option><option value="CONTROLLER">Contrôleur</option></select></label></div>
        {authToken ? (managedUsers.length ? managedUsers.map((user) => <div className="list-card admin-record" key={user.id}><div className="transaction-icon"><ShieldCheck size={18}/></div><div className="transaction-copy"><b>{user.displayName || user.email || user.phone || 'Utilisateur'}</b><small>{user.email || user.phone || 'Compte utilisateur'} · {user.roles.map((item) => item.role).join(', ') || 'USER'}</small></div><button className="small-action" disabled={adminBusyId === user.id || user.roles.some((item) => item.role === roleToAssign)} onClick={() => void assignAdminRole(user.id)}>{user.roles.some((item) => item.role === roleToAssign) ? 'Déjà attribué' : adminBusyId === user.id ? 'En cours…' : 'Attribuer'}</button></div>) : <div className="admin-empty">Aucun utilisateur trouvé.</div>) : <AdminItem title="Utilisateurs" detail="La liste apparaîtra après connexion administrateur." icon={<ShieldCheck/>}/>}
      </>}
      {tab === 'admin-payments' && <AdminItem title="Paiements" detail="Le relevé des paiements n’est pas encore disponible." icon={<Wallet/>}/>}
      {tab === 'admin-income' && <>
        <div className="admin-summary"><div className="section-title"><div><b>Commissions enregistrées</b><strong>{money(commissionReport?.totalCommissionFc ?? 0)} FC</strong><small>{commissionReport?.transactionCount ?? 0} mouvements comptabilisés · montant net des remboursements de frais</small></div><button className="small-action" onClick={() => void loadCommissionReport()}>Actualiser</button></div></div>
        {!authToken ? <div className="admin-empty">Connecte-toi avec un compte administrateur pour voir les commissions.</div> : commissionReport ? <>
          {commissionReport.byKind.map((item) => <div className="list-card" key={item.transactionKind}><div className="transaction-icon"><CreditCard size={18}/></div><div className="transaction-copy"><b>{commissionKindLabel(item.transactionKind)}</b><small>{item.count} mouvement(s) · volume {money(item.grossFc)} FC</small></div><strong>{money(item.commissionFc)} FC</strong></div>)}
          <div className="section-title"><h2>Derniers mouvements</h2></div>
          {commissionReport.entries.length ? commissionReport.entries.map((entry, index) => <div className="list-card" key={`${entry.createdAt}-${index}`}><div className="transaction-copy"><b>{commissionKindLabel(entry.transactionKind)}</b><small>{new Date(entry.createdAt).toLocaleString('fr-FR')} · taux {entry.rateBps / 100}% sur {money(entry.grossFc)} FC</small></div><strong className={entry.amountFc < 0 ? 'amount-minus' : 'amount-plus'}>{money(entry.amountFc)} FC</strong></div>) : <div className="admin-empty">Aucune commission enregistrée pour le moment.</div>}
        </> : <div className="admin-empty">Chargement du relevé…</div>}
        <p className="muted">Ce relevé comptabilise les frais dus. Il ne déclenche pas de virement bancaire automatique.</p>
      </>}
      {tab === 'admin-settings' && <>
        <section className="commission-settings geniuspay-settings">
          <div className="section-title"><div><p className="eyebrow">PAIEMENTS EN DIRECT</p><h2>GeniusPay</h2></div><button className="small-action" disabled={checkingGeniusPay || !authToken} onClick={() => void loadGeniusPayCheck()}>{checkingGeniusPay ? 'Vérification…' : 'Vérifier les clés'}</button></div>
          {geniusPayCheck ? <div className={`geniuspay-check ${geniusPayCheck.ready ? 'ready' : 'not-ready'}`}><b>{geniusPayCheck.ready ? 'Clés API acceptées' : 'Configuration à corriger'}</b><p>{geniusPayCheck.message}</p><small>Mode déclaré : {geniusPayCheck.configuredMode?.toUpperCase() || 'non défini'}{geniusPayCheck.configuredMode && geniusPayCheck.keyMode && geniusPayCheck.configuredMode !== geniusPayCheck.keyMode ? ' (mode corrigé selon les clés)' : ''} · Mode des clés : {geniusPayCheck.keyMode?.toUpperCase() || 'inconnu'} · Mode du compte : {geniusPayCheck.providerMode?.toUpperCase() || 'non vérifié'} · Secret webhook : {geniusPayCheck.webhookSecretConfigured ? 'présent, à comparer avec GeniusPay' : 'manquant'}{geniusPayCheck.httpStatus ? ` · HTTP ${geniusPayCheck.httpStatus}` : ''}{geniusPayCheck.providerErrorCode ? ` · ${geniusPayCheck.providerErrorCode}` : ''}</small></div> : <div className="admin-empty">Connecte-toi comme administrateur puis lance une vérification en lecture seule. Elle ne crée aucun paiement et ne débite aucun numéro.</div>}
        </section>
        <section className="commission-settings">
          <div className="section-title"><div><p className="eyebrow">TRANSACTIONS</p><h2>Règles de commission</h2></div><button className="small-action" onClick={() => void loadCommissionRules()}>Actualiser</button></div>
          <p className="muted">Les frais sont réglés à 2,5 % sur chaque type de transaction pris en charge. Sur les ventes, ils sont déduits du versement de l’organisateur ou du gérant. Sur un paiement qui crédite les E-Bucks ou un remboursement, ils sont déduits du montant crédité. Tu peux ajuster chaque taux ici.</p>
          {commissionRules.map((rule) => <div className="commission-rule-card" key={rule.transactionKind}>
            <div><b>{commissionKindLabel(rule.transactionKind)}</b><small>{rule.isActive ? 'Règle active' : 'Aucune commission prélevée'}</small></div>
            <label className="commission-rate">Taux (%)<input type="number" min="0" max="99.99" step="0.01" value={rule.rateBps / 100} onChange={(event) => { const value = Number(event.target.value); setCommissionRules((current) => current.map((item) => item.transactionKind === rule.transactionKind ? { ...item, rateBps: Math.max(0, Math.min(9999, Math.round((Number.isFinite(value) ? value : 0) * 100))) } : item)); }}/></label>
            <label className="commission-active"><input type="checkbox" checked={rule.isActive} onChange={(event) => setCommissionRules((current) => current.map((item) => item.transactionKind === rule.transactionKind ? { ...item, isActive: event.target.checked } : item))}/> Actif</label>
            <button className="small-action" disabled={adminBusyId === 'commission-' + rule.transactionKind} onClick={() => void saveCommissionRule(rule.transactionKind)}>{adminBusyId === 'commission-' + rule.transactionKind ? 'Enregistrement…' : 'Enregistrer'}</button>
          </div>)}
          {!commissionRules.length && <div className="admin-empty">Connecte-toi à l’API pour charger les règles de commission.</div>}
        </section>
      </>}
    </main>;
  }

  const renderContent = () => role === 'client' ? renderClient() : role === 'organizer' ? renderOrganizer() : role === 'vendor' ? renderVendor() : role === 'controller' ? renderController() : renderAdmin();
  const navs: Record<Exclude<Role,'controller'|'admin'>, {id:string;label:string;icon:React.ReactNode}[]> = {
    client: [{id:'events',label:'Événements',icon:<CalendarDays/>},{id:'tickets',label:'Mes billets',icon:<Ticket/>},{id:'invitations',label:'Invitations',icon:<Plus/>},{id:'wallet',label:'Mon argent',icon:<Wallet/>}],
    organizer: [{id:'my-event',label:'Mon événement',icon:<CalendarDays/>},{id:'sales',label:'Mes ventes',icon:<Ticket/>},{id:'wallet',label:'Mon argent',icon:<Wallet/>}],
    vendor: DEMO_MODE ? [{id:'stand',label:'Mon stand',icon:<Menu/>},{id:'scan-payment',label:'Scanner',icon:<ScanLine/>},{id:'vendor-sales',label:'Mes ventes',icon:<Ticket/>}] : [{id:'stand',label:'Mon stand',icon:<Menu/>}],
  };

  const standSlug = new URLSearchParams(window.location.search).get('stand');
  if (standSlug) return <StandPortal slug={standSlug}/>;

  return <div className="app-shell"><header className="topbar"><button className="brand-button" onClick={() => { setSelectedEvent(null); setStep(0); setTab(defaultTab(role)); }}><BrandMark/><span>my<span className="brand-dot">.</span>event</span></button><div className="top-actions">{DEMO_MODE && !apiAvailable && <span className="connection-pill demo-mode">MODE DÉMO</span>}{authToken && <><button className="role-switch" onClick={() => setShowRoles(!showRoles)}>{roleNames[role]} <ChevronDown size={16}/></button>{showRoles && <div className="role-menu">{(Object.keys(roleNames) as Role[]).filter((key) => authRoles.includes(toApiRole(key)) || (key === 'organizer' && (authRoles.includes('USER') || authRoles.includes('ORGANIZER'))) || (key === 'client' && authRoles.includes('USER'))).map((key) => <button key={key} onClick={() => switchRole(key)} className={role === key ? 'active' : ''}>{roleNames[key]}</button>)}</div>}</>}<button className="avatar top-avatar" aria-label={authToken ? 'Se déconnecter' : 'Se connecter'} onClick={() => { if (authToken) { localStorage.removeItem('my-event-token'); setAuthToken(''); setAuthRoles([]); setRole('client'); setTab('events'); flash('Tu es déconnecté.'); } else setLoginOpen(true); }}>{authToken ? '✓' : 'M'}</button></div></header>
    {updateAvailable && <div className="app-update-banner" role="status"><span>Une mise à jour de myEvent est disponible.</span><button className="small-action" onClick={applyAppUpdate}>Mettre à jour</button></div>}
    {role === 'client' && tab === 'events' && !selectedEvent && <div className="install-entry"><button type="button" className="button primary full" onClick={() => void installMyEvent()}>Télécharger myEvent</button></div>}
    {!isOnline && <div className="offline-banner" role="status">Hors ligne · les événements et billets enregistrés restent disponibles. Les paiements et validations sont suspendus.</div>}
    {renderContent()}
    <footer className="app-footer">by <strong>ThomasCorp</strong></footer>
    {role !== 'controller' && <nav className={`bottom-nav ${role === 'admin' ? 'admin-nav' : ''}`}>{role === 'admin' ? <div className="nav-hint">Administration</div> : navs[role].map((item) => <button key={item.id} className={tab === item.id || (item.id === 'my-event' && !['sales','wallet'].includes(tab)) || (item.id === 'stand' && ['scan-payment'].includes(tab)) ? 'active' : ''} onClick={() => { setTab(item.id); setSelectedEvent(null); setStep(0); }}><span>{item.icon}</span><small>{item.label}</small></button>)}</nav>}
    {notice && <div className="toast"><Check size={16}/>{notice}</div>}
    {installHelpOpen && <div className="login-overlay" onClick={() => setInstallHelpOpen(false)}><section className="login-dialog install-help" role="dialog" aria-modal="true" aria-labelledby="install-title" onClick={(event) => event.stopPropagation()}><button className="dialog-close" aria-label="Fermer" onClick={() => setInstallHelpOpen(false)}><X size={19}/></button><div className="login-icon"><BrandMark/></div><p className="eyebrow">MY.EVENT SUR TON TÉLÉPHONE</p><h2 id="install-title">Installer myEvent</h2><p className="muted">{/iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'Dans Safari, touche Partager, puis « Sur l’écran d’accueil » et « Ajouter ».' : 'Dans Chrome, ouvre le menu ⋮ puis choisis « Installer l’application » ou « Ajouter à l’écran d’accueil ».'}</p><button className="button primary full" onClick={() => setInstallHelpOpen(false)}>Compris</button></section></div>}
    {loginOpen && <div className="login-overlay"><section className="login-dialog" role="dialog" aria-modal="true" aria-labelledby="login-title">{loginStage !== 'password' && <button className="dialog-close" aria-label="Fermer la connexion" title="Revenir à l’écran principal" onClick={() => { setLoginOpen(false); setLoginMessage(''); }}><X size={19}/></button>}<div className="login-icon"><BrandMark/></div><p className="eyebrow">COMPTE MY.EVENT</p><h2 id="login-title">{loginStage === 'password' ? 'Choisis ton mot de passe' : loginStage === 'code' ? 'Vérifier ton e-mail' : loginMode === 'register' ? 'Créer un compte' : loginMode === 'password' ? 'Se connecter' : 'Recevoir un code'}</h2><p className="muted">{loginStage === 'password' ? 'Ton adresse est vérifiée. Définis maintenant ton mot de passe de connexion.' : loginStage === 'code' ? `Code envoyé à ${loginEmail}` : loginMode === 'register' ? 'Commence par ton nom et ton e-mail. Après vérification, tu choisiras ton mot de passe de connexion.' : loginMode === 'password' ? 'Connecte-toi avec l’adresse e-mail et le mot de passe de ton compte.' : 'Nous t’enverrons un code à 6 chiffres pour vérifier ton adresse e-mail.'}</p>{loginStage === 'form' ? <><div className="login-modes"><button type="button" className={loginMode === 'register' ? 'active' : ''} onClick={() => { setLoginMode('register'); setLoginMessage(''); }}>Créer un compte</button><button type="button" className={loginMode === 'password' ? 'active' : ''} onClick={() => { setLoginMode('password'); setLoginMessage(''); }}>Connexion</button></div>{loginMode === 'password' ? <form onSubmit={loginWithPassword}><label className="field-label">Adresse e-mail<input autoFocus type="email" inputMode="email" autoComplete="email" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} placeholder="toi@exemple.com" required/></label><label className="field-label">Mot de passe<input type="password" autoComplete="current-password" value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} placeholder="Ton mot de passe" required/></label><button className="button primary full" disabled={loginBusy}>{loginBusy ? 'Connexion…' : 'Se connecter'}</button><button className="text-button full" type="button" onClick={() => { setLoginMode('code'); setLoginMessage(''); }}>Recevoir un code par e-mail</button></form> : <form onSubmit={requestLoginCode}>{loginMode === 'register' && <label className="field-label">Nom affiché<input autoFocus autoComplete="name" maxLength={80} value={loginName} onChange={(event) => setLoginName(event.target.value)} placeholder="Ton nom" required/></label>}<label className="field-label">Adresse e-mail<input autoFocus={loginMode !== 'register'} type="email" inputMode="email" autoComplete="email" value={loginEmail} onChange={(event) => setLoginEmail(event.target.value)} placeholder="toi@exemple.com" required/></label><button className="button primary full" disabled={loginBusy}>{loginBusy ? 'Envoi…' : loginMode === 'register' ? 'Vérifier mon adresse e-mail' : 'Recevoir un code par e-mail'}</button></form>}</> : loginStage === 'code' ? <form onSubmit={verifyLoginCode}><label className="field-label">Code à 6 chiffres<input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={loginCode} onChange={(event) => setLoginCode(event.target.value.replace(/\D/g, '').slice(0,6))} placeholder="000000" required/></label><button className="button primary full" disabled={loginBusy}>{loginBusy ? 'Vérification…' : loginMode === 'register' ? 'Vérifier mon adresse' : 'Vérifier et me connecter'}</button><button className="text-button full" type="button" onClick={() => { setLoginStage('form'); setLoginCode(''); setLoginMessage(''); }}>Changer les informations</button></form> : <form onSubmit={saveLoginPassword}><label className="field-label">Mot de passe de connexion<input autoFocus type="password" autoComplete="new-password" minLength={8} maxLength={128} value={loginPassword} onChange={(event) => setLoginPassword(event.target.value)} placeholder="8 caractères minimum" required/></label><label className="field-label">Confirmer le mot de passe<input type="password" autoComplete="new-password" minLength={8} maxLength={128} value={loginPasswordConfirm} onChange={(event) => setLoginPasswordConfirm(event.target.value)} placeholder="Répète ton mot de passe" required/></label><button className="button primary full" disabled={loginBusy}>{loginBusy ? 'Enregistrement…' : 'Créer mon compte'}</button></form>}{loginMessage && <div className="login-message">{loginMessage}</div>}</section></div>}
    <button className="help-button" onClick={() => flash('Besoin d’aide ? Bientôt disponible.') } aria-label="Aide"><CircleHelp size={19}/></button>
    {showMenu && <button className="modal-scrim" onClick={() => setShowMenu(false)} aria-label="Fermer le menu"/>}
  </div>;
}

function commissionKindLabel(kind: string) {
  return ({
    TOP_UP: 'Paiements E-Bucks',
    TICKET_PURCHASE: 'Achats de billets',
    SERVICE_PURCHASE: 'Achats de services',
    STAND_PAYMENT: 'Commandes de stands',
    REFUND: 'Remboursements',
  } as Record<string, string>)[kind] || kind;
}

function ticketCategoryLabel(category?: string) {
  return ({ STANDARD: 'Standard', VIP: 'VIP', VVIP: 'VVIP' } as Record<string, string>)[category || 'STANDARD'] || 'Standard';
}

function defaultTab(role: Role) { return role === 'client' ? 'events' : role === 'organizer' ? 'my-event' : role === 'vendor' ? 'stand' : role === 'admin' ? 'admin-events' : 'controller'; }
function toApiRole(role: Role) { return ({ client: 'USER', organizer: 'ORGANIZER', vendor: 'VENDOR', controller: 'CONTROLLER', admin: 'ADMIN' } as const)[role]; }
function toUiRole(role: string): Role | undefined { return ({ USER: 'client', ORGANIZER: 'organizer', VENDOR: 'vendor', CONTROLLER: 'controller', ADMIN: 'admin' } as const)[role as 'USER' | 'ORGANIZER' | 'VENDOR' | 'CONTROLLER' | 'ADMIN']; }

function BrandMark() { return <span className="brand-mark"><i/><i/><i/><i/></span>; }
function PageHeading({eyebrow,title,description}:{eyebrow:string;title:string;description?:string}) { return <div className="page-heading"><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{description && <p className="muted">{description}</p>}</div>; }
function EventCard({event,onClick}:{event:EventItem;onClick:()=>void}) { return <article className="event-card"><button className="event-art" onClick={onClick} style={{ '--art': event.color } as React.CSSProperties}>{(event.photos?.[0] || event.coverUrl) && <img className="event-cover-image" src={event.photos?.[0] || event.coverUrl || ''} alt=""/>}<span className="art-spark">{event.art}</span><span className="category">{event.category}</span><span className="art-copy">{event.attendees}</span></button><div className="event-card-copy"><h3>{event.title}</h3><p><CalendarDays size={14}/>{event.date}</p><p><MapPin size={14}/>{event.location}</p><div className="event-card-bottom"><span>{event.ticketRequired === false ? 'Entrée libre' : <>Dès <b>{money(event.price)} FC</b></>}</span><button onClick={onClick} aria-label={`Voir ${event.title}`}><ArrowRight size={17}/></button></div></div></article>; }
function TicketCard({ticket,event,onBack,onRefund}:{ticket:TicketItem;event?:EventItem;onBack?:()=>void;onRefund?:()=>void}) { const refunded = ticket.status === 'REFUNDED'; return <div className="ticket-card"><div className="ticket-card-top"><div><span className="category ticket-category">BILLET {ticketCategoryLabel(ticket.typeCategory).toUpperCase()} · {ticket.type.toUpperCase()}</span><h2>{event?.title || ticket.eventTitle || 'Événement my.event'}</h2><p>{event?.date || ticket.eventDate || 'Date à confirmer'}</p></div><span className="ticket-status">{refunded ? <X size={13}/> : ticket.used ? <X size={13}/> : <Check size={13}/>} {refunded ? 'Remboursé' : ticket.used ? 'Déjà utilisé' : 'Valide'}</span></div>{refunded ? <div className="qr-panel"><small>Ce billet ne peut plus servir à l’entrée.</small></div> : <div className="qr-panel"><QrCode value={ticket.qrCode || ticket.id}/><small>{ticket.id}</small></div>}<div className="ticket-card-bottom"><span>{event?.location || ticket.location || 'Kinshasa'}</span><b>{money(ticket.price)} FC</b></div>{onRefund && <button className="text-button full" onClick={onRefund}>Demander un remboursement</button>}{onBack && <button className="button primary full ticket-back" onClick={onBack}>Voir mes billets</button>}<div className="demo-stamp">{ticket.id.startsWith('ME-') ? 'DÉMONSTRATION' : 'BILLET SÉCURISÉ'}</div></div>; }
function QrCode({value}:{value:string}) { const modules = useMemo(() => makeTicketQr(value), [value]); const size = modules.length; const path = modules.flatMap((row,y) => row.flatMap((dark,x) => dark ? [`M${x+4} ${y+4}h1v1h-1z`] : [])).join(''); return <svg className="qr-code" role="img" aria-label="QR du billet" viewBox={`0 0 ${size+8} ${size+8}`}><rect width={size+8} height={size+8} fill="white"/><path d={path} fill="#11131a"/></svg>; }
function QrScanner({onCode,onCancel}:{onCode:(code:string)=>void;onCancel:()=>void}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraError, setCameraError] = useState('');
  const [manualCode, setManualCode] = useState('');
  useEffect(() => {
    type Detector = { detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
    type DetectorConstructor = new (options: { formats: string[] }) => Detector;
    const Barcode = (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
    if (!Barcode) { setCameraError('Le scan caméra n’est pas disponible sur cet appareil.'); return; }
    let active = true;
    let animation = 0;
    let stream: MediaStream | undefined;
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (!active || !videoRef.current) { stream.getTracks().forEach((track) => track.stop()); return; }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const detector = new Barcode({ formats: ['qr_code'] });
        const read = async () => {
          if (!active || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes[0]?.rawValue) { onCode(codes[0].rawValue); return; }
          } catch { /* The next video frame may decode successfully. */ }
          animation = requestAnimationFrame(() => void read());
        };
        void read();
      } catch {
        setCameraError('Autorise la caméra ou saisis le code du billet.');
      }
    };
    void start();
    return () => { active = false; cancelAnimationFrame(animation); stream?.getTracks().forEach((track) => track.stop()); };
  }, [onCode, videoRef]);
  return <div className="qr-scanner"><video ref={(element) => { videoRef.current = element; }} muted playsInline/><p>{cameraError || 'Place le QR du billet dans le cadre.'}</p><form onSubmit={(event) => { event.preventDefault(); if (manualCode.trim()) onCode(manualCode.trim()); }}><label className="field-label">Code du billet<input value={manualCode} onChange={(event) => setManualCode(event.target.value)} placeholder="Saisir le code" autoComplete="off"/></label><button className="button primary full" disabled={!manualCode.trim()}>Vérifier le code</button></form><button className="text-button" onClick={onCancel}>Annuler</button></div>;
}
function EmptyState({icon,title,text,action,onClick}:{icon:React.ReactNode;title:string;text:string;action:string;onClick:()=>void}) { return <div className="empty-state"><span className="empty-icon">{icon}</span><h2>{title}</h2><p>{text}</p><button className="button primary" onClick={onClick}>{action}</button></div>; }
function StatCard({label,value}:{label:string;value:string}) { return <div className="stat-card"><small>{label}</small><strong>{value}</strong></div>; }
function AdminItem({title,detail,icon}:{title:string;detail:string;icon:React.ReactNode}) { return <div className="list-card"><div className="transaction-icon">{icon}</div><div className="transaction-copy"><b>{title}</b><small>{detail}</small></div><ArrowRight size={17}/></div>; }

export default App;

