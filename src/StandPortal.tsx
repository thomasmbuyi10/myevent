import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Check, Minus, Menu, Plus, Printer, Save, ScanLine, ShoppingBasket, Store, Wallet } from 'lucide-react';
import { makeTicketQr } from './qr';
import { resolveApiBase } from './api-base';

type StandItem = { id: string; name: string; description: string | null; priceFc: number; imageUrl: string | null; isAvailable?: boolean };
type StandData = {
  id: string;
  name: string;
  slug: string;
  managerEmail?: string | null;
  managerId?: string | null;
  description: string | null;
  menuImageUrl: string | null;
  event?: { name: string; venue?: string };
  items: StandItem[];
};
type OrderLine = { id?: string; standItemId?: string; name: string; unitPriceFc: number; quantity: number };
type StandOrder = { id: string; amountFc: number; commissionFc: number; vendorAmountFc: number; createdAt?: string; items: OrderLine[] };
type OrderReceipt = { id: string; code: string; status: string; amountFc: number; commissionFc: number; items: OrderLine[]; standName?: string };
type ApiError = { message?: string };

const API_BASE = resolveApiBase(import.meta.env.VITE_API_URL, import.meta.env.PROD, window.location.origin);
const money = (value: number) => new Intl.NumberFormat('fr-FR').format(value);
const getAuthToken = () => localStorage.getItem('my-event-token') || '';

export function StandPortal({ slug }: { slug: string }) {
  const initialParams = new URLSearchParams(window.location.search);
  const [managerToken] = useState(() => {
    const token = initialParams.get('manage') || sessionStorage.getItem('my-event-manager-' + slug) || '';
    if (token) sessionStorage.setItem('my-event-manager-' + slug, token);
    return token;
  });
  const [stand, setStand] = useState<StandData | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [description, setDescription] = useState('');
  const [menuImageUrl, setMenuImageUrl] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [managerClaimed, setManagerClaimed] = useState(false);
  const [managerVerified, setManagerVerified] = useState(false);
  const [orders, setOrders] = useState<StandOrder[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannedOrderId, setScannedOrderId] = useState('');
  const [orderBusy, setOrderBusy] = useState(false);
  const [lastOrder, setLastOrder] = useState<OrderReceipt | null>(() => {
    try { return JSON.parse(localStorage.getItem('my-event-order-' + slug) || 'null') as OrderReceipt | null; }
    catch { return null; }
  });
  const [checkoutKey, setCheckoutKey] = useState(() => localStorage.getItem('my-event-checkout-key-' + slug) || '');
  const [cart, setCart] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('my-event-cart-' + slug) || '{}') as Record<string, number>; }
    catch { return {}; }
  });
  const cacheKey = 'my-event-stand-' + slug;
  const cartKey = 'my-event-cart-' + slug;
  const publicUrl = useMemo(() => new URL('/?stand=' + encodeURIComponent(slug), window.location.origin).toString(), [slug]);
  const cartItems = stand?.items.filter((item) => (cart[item.id] || 0) > 0) || [];
  const cartTotal = cartItems.reduce((sum, item) => sum + item.priceFc * cart[item.id], 0);
  const scannedOrder = orders.find((order) => order.id === scannedOrderId);

  async function loadOrders() {
    if (!managerToken) return;
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage/orders', { headers: { 'x-stand-manager-token': managerToken } });
      const result = await response.json() as StandOrder[] & ApiError;
      if (!response.ok || !Array.isArray(result)) throw new Error(result.message || 'Impossible de charger les commandes.');
      setOrders(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Impossible de charger les commandes.');
    }
  }

  async function loadStand() {
    setLoading(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + (managerToken ? '/manage' : ''), {
        headers: managerToken ? { 'x-stand-manager-token': managerToken } : {},
      });
      const result = await response.json() as StandData & ApiError;
      if (!response.ok || !result.id) throw new Error(result.message || 'Ce stand est introuvable.');
      setStand(result);
      setDescription(result.description || '');
      setMenuImageUrl(result.menuImageUrl || '');
      setManagerClaimed(Boolean(result.managerId));
      setManagerVerified(false);
      setOffline(false);
      localStorage.setItem(cacheKey, JSON.stringify(result));
      if (managerToken) {
        initialParams.delete('manage');
        const query = initialParams.toString();
        window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : ''));
        await loadOrders();
      }
    } catch (error) {
      setOffline(true);
      try {
        const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null') as StandData | null;
        if (cached) {
          setStand(cached);
          setDescription(cached.description || '');
          setMenuImageUrl(cached.menuImageUrl || '');
          setManagerClaimed(Boolean(cached.managerId));
          setMessage('Menu hors ligne : tu peux le consulter et préparer ton panier. Le paiement demande une connexion.');
        } else {
          setMessage(error instanceof Error ? error.message : 'Impossible de charger ce stand.');
        }
      } catch {
        setMessage('Impossible de charger ce stand.');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadStand(); }, [slug, managerToken]);
  useEffect(() => { localStorage.setItem(cartKey, JSON.stringify(cart)); }, [cartKey, cart]);

  async function saveStand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!managerToken || offline) return;
    setSaving(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-stand-manager-token': managerToken },
        body: JSON.stringify({ description, menuImageUrl }),
      });
      const result = await response.json() as Partial<StandData> & ApiError;
      if (!response.ok) throw new Error(result.message || 'Impossible d’enregistrer le menu.');
      setStand((current) => current ? { ...current, ...result } : current);
      setMessage('La présentation du stand a été enregistrée.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Enregistrement impossible.');
    } finally { setSaving(false); }
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!managerToken || offline) return;
    setSaving(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-stand-manager-token': managerToken },
        body: JSON.stringify({ name: itemName, description: itemDescription, priceFc: Number(itemPrice), imageUrl: itemImageUrl }),
      });
      const result = await response.json() as StandItem & ApiError;
      if (!response.ok || !result.id) throw new Error(result.message || 'Impossible d’ajouter cet article.');
      setStand((current) => current ? { ...current, items: [result, ...current.items] } : current);
      setItemName(''); setItemDescription(''); setItemPrice(''); setItemImageUrl('');
      setMessage('Article ajouté au menu.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Ajout impossible.');
    } finally { setSaving(false); }
  }

  async function toggleItem(item: StandItem) {
    if (!managerToken || offline) return;
    const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage/items/' + encodeURIComponent(item.id), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-stand-manager-token': managerToken },
      body: JSON.stringify({ isAvailable: !item.isAvailable }),
    });
    const result = await response.json() as StandItem & ApiError;
    if (!response.ok) { setMessage(result.message || 'Impossible de modifier la disponibilité.'); return; }
    setStand((current) => current ? { ...current, items: current.items.map((row) => row.id === result.id ? result : row) } : current);
  }

  async function claimManager() {
    const authToken = getAuthToken();
    if (!authToken) { setMessage('Connecte-toi au compte correspondant à ' + (stand?.managerEmail || 'l’e-mail du gérant') + ', puis reviens sur ce lien.'); return; }
    setSaving(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage/claim', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + authToken, 'x-stand-manager-token': managerToken },
      });
      const result = await response.json() as { claimed?: boolean; message?: string };
      if (!response.ok) throw new Error(result.message || 'Impossible d’associer ce compte au stand.');
      setManagerClaimed(Boolean(result.claimed));
      setManagerVerified(Boolean(result.claimed));
      setMessage('Compte gérant associé. Les revenus des commandes seront versés sur ton portefeuille E-Bucks.');
      await loadOrders();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Association impossible.');
    } finally { setSaving(false); }
  }

  async function placeOrder() {
    const authToken = getAuthToken();
    if (!navigator.onLine || offline) { setMessage('La commande et le paiement E-Bucks nécessitent une connexion Internet.'); return; }
    if (!authToken) { setMessage('Connecte-toi à ton compte my.event puis reviens ici pour payer.'); return; }
    if (!cartItems.length) { setMessage('Ajoute des articles à ton panier.'); return; }
    setOrderBusy(true);
    try {
      const idempotencyKey = checkoutKey || window.crypto.randomUUID();
      if (!checkoutKey) {
        localStorage.setItem('my-event-checkout-key-' + slug, idempotencyKey);
        setCheckoutKey(idempotencyKey);
      }
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + authToken },
        body: JSON.stringify({
          items: cartItems.map((item) => ({ itemId: item.id, quantity: cart[item.id] })),
          idempotencyKey,
        }),
      });
      const result = await response.json() as OrderReceipt & ApiError;
      if (!response.ok || !result.id) throw new Error(result.message || 'La commande n’a pas pu être payée.');
      setLastOrder(result);
      localStorage.setItem('my-event-order-' + slug, JSON.stringify(result));
      localStorage.removeItem('my-event-checkout-key-' + slug);
      setCheckoutKey('');
      setCart({});
      setMessage('E-Bucks réservés. Présente ce QR au gérant ; le paiement sera finalisé après sa validation.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'La commande n’a pas pu être payée.');
    } finally { setOrderBusy(false); }
  }

  async function cancelOrder() {
    if (!lastOrder) return;
    const authToken = getAuthToken();
    setOrderBusy(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/orders/' + encodeURIComponent(lastOrder.id) + '/cancel', {
        method: 'POST', headers: { authorization: 'Bearer ' + authToken },
      });
      const result = await response.json() as { cancelled?: boolean; amountFc?: number; message?: string };
      if (!response.ok || !result.cancelled) throw new Error(result.message || 'La commande ne peut plus être annulée.');
      setLastOrder(null);
      localStorage.removeItem('my-event-order-' + slug);
      setMessage(money(result.amountFc || 0) + ' E-Bucks rendus sur ton portefeuille.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Annulation impossible.');
    } finally { setOrderBusy(false); }
  }

  async function refreshOrderStatus() {
    if (!lastOrder) return;
    const authToken = getAuthToken();
    if (!authToken) { setMessage('Connecte-toi pour actualiser cette commande.'); return; }
    setOrderBusy(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/orders/' + encodeURIComponent(lastOrder.id), {
        headers: { authorization: 'Bearer ' + authToken },
      });
      const result = await response.json() as OrderReceipt & ApiError;
      if (!response.ok || !result.id) throw new Error(result.message || 'Impossible d’actualiser la commande.');
      setLastOrder(result);
      localStorage.setItem('my-event-order-' + slug, JSON.stringify(result));
      setMessage(result.status === 'CONFIRMED' ? 'Commande validée par le gérant.' : 'La commande attend encore la validation du gérant.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Impossible d’actualiser la commande.');
    } finally { setOrderBusy(false); }
  }

  function handleScannedCode(rawCode: string) {
    const code = extractOrderCode(rawCode);
    if (!orders.some((order) => order.id === code)) {
      setMessage('Commande introuvable ou déjà traitée. Actualise la liste puis réessaie.');
      return;
    }
    setScannedOrderId(code);
    setScannerOpen(false);
    setMessage('');
  }

  async function confirmScannedOrder() {
    if (!scannedOrderId || !managerToken) return;
    setOrderBusy(true);
    try {
      const response = await fetch(API_BASE + '/api/stands/' + encodeURIComponent(slug) + '/manage/orders/' + encodeURIComponent(scannedOrderId) + '/confirm', {
        method: 'POST', headers: { 'x-stand-manager-token': managerToken, authorization: 'Bearer ' + getAuthToken() },
      });
      const result = await response.json() as { confirmed?: boolean; alreadyConfirmed?: boolean; amountFc?: number; commissionFc?: number; message?: string };
      if (!response.ok || !result.confirmed) throw new Error(result.message || 'Impossible de confirmer cette commande.');
      setScannedOrderId('');
      setMessage(result.alreadyConfirmed ? 'Cette commande était déjà confirmée.' : 'Commande validée. ' + money(result.amountFc || 0) + ' E-Bucks versés au gérant.');
      await loadOrders();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Confirmation impossible.');
    } finally { setOrderBusy(false); }
  }

  if (loading) return <div className="stand-portal"><main className="main narrow"><div className="admin-empty">Chargement du stand…</div></main></div>;
  if (!stand) return <div className="stand-portal"><main className="main narrow"><div className="admin-empty">{message || 'Ce stand est introuvable.'}</div><a className="back-link" href="/">Retour à my.event</a></main></div>;

  return <div className="stand-portal">
    <header className="stand-portal-header">
      <a className="back-link" href="/"><ArrowLeft size={17}/> my.event</a>
      <span className={offline ? 'connection-pill' : 'connection-pill live-mode'}>{offline ? 'MENU HORS LIGNE' : 'MENU NUMÉRIQUE'}</span>
    </header>
    <main className="main narrow">
      <div className="stand-page-heading">
        <span className="stand-page-icon"><Store size={23}/></span>
        <p className="eyebrow">{stand.event?.name || 'MY.EVENT'}</p>
        <h1>{stand.name}</h1>
        <p className="muted">{stand.event?.venue || 'Menu et articles du stand'}</p>
      </div>

      {managerToken ? <>
        <section className="stand-print-card">
          <div className="stand-qr-print">
            <b>{stand.name}</b>
            <p>Scanne ce QR pour voir le menu et commander.</p>
            <QrCode value={publicUrl}/>
            <small>{publicUrl}</small>
          </div>
          <button className="button outline-light full print-button" onClick={() => window.print()}><Printer size={18}/>Imprimer le QR du menu</button>
        </section>

        {stand.managerEmail && !managerVerified && <section className="demo-callout manager-claim">
          <div><b>Active les paiements du stand</b><p>Connecte-toi avec {stand.managerEmail} pour recevoir les revenus des commandes.</p></div>
          <a className="small-action" href="/" target="_blank" rel="noreferrer">Connexion my.event</a>
          <button className="small-action" disabled={saving || offline} onClick={() => void claimManager()}>{saving ? 'Vérification…' : managerClaimed ? 'Vérifier mon compte gérant' : 'Activer mon compte gérant'}</button>
        </section>}

        <form className="purchase-box" onSubmit={(event) => void saveStand(event)}>
          <h2>Présentation du stand</h2>
          <label className="field-label">Description<textarea rows={3} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Décris le stand et ce qu’on y trouve"/></label>
          <label className="field-label">Lien d’une affiche ou d’un menu existant<input type="url" value={menuImageUrl} onChange={(event) => setMenuImageUrl(event.target.value)} placeholder="https://exemple.com/menu.jpg"/></label>
          <button className="button primary full" disabled={saving || offline}><Save size={17}/>{saving ? 'Enregistrement…' : 'Enregistrer la présentation'}</button>
        </form>

        <form className="purchase-box" onSubmit={(event) => void addItem(event)}>
          <h2>Écrire le menu</h2>
          <label className="field-label">Nom de l’article<input value={itemName} onChange={(event) => setItemName(event.target.value)} maxLength={80} required placeholder="Ex. Poulet mayo"/></label>
          <label className="field-label">Description<input value={itemDescription} onChange={(event) => setItemDescription(event.target.value)} maxLength={500} placeholder="Détail ou accompagnement"/></label>
          <label className="field-label">Prix en FC<input type="number" min="0" max="10000000" value={itemPrice} onChange={(event) => setItemPrice(event.target.value)} required/></label>
          <label className="field-label">Lien de la photo<input type="url" value={itemImageUrl} onChange={(event) => setItemImageUrl(event.target.value)} placeholder="https://exemple.com/article.jpg"/></label>
          <button className="button primary full" disabled={saving || offline}><Plus size={17}/>{saving ? 'Ajout…' : 'Ajouter au menu'}</button>
        </form>

        <section className="stand-orders">
          <div className="section-title"><div><p className="eyebrow">VENTES DU STAND</p><h2>Commandes à valider</h2></div><button className="icon-button" aria-label="Actualiser les commandes" onClick={() => void loadOrders()}>↻</button></div>
          {!managerVerified && <p className="muted">Vérifie le compte du gérant avec l’adresse {stand.managerEmail || 'du stand'} avant d’accepter des paiements.</p>}
          {scannerOpen ? <OrderScanner onCode={handleScannedCode} onCancel={() => setScannerOpen(false)}/> : <button className="button primary full" disabled={!managerVerified || offline} onClick={() => setScannerOpen(true)}><ScanLine size={19}/>Scanner le QR d’une commande</button>}
          {scannedOrder && <div className="purchase-box order-confirm-card"><p className="eyebrow">COMMANDE À VALIDER</p><b>Code {scannedOrder.id}</b>{scannedOrder.items.map((item, index) => <div className="summary-line" key={index}><span>{item.quantity} × {item.name}</span><span>{money(item.unitPriceFc * item.quantity)} FC</span></div>)}<div className="summary-line"><strong>Total client</strong><strong>{money(scannedOrder.amountFc)} FC</strong></div><p className="muted">Après validation, {money(scannedOrder.vendorAmountFc)} E-Bucks seront versés au gérant. Commission : {money(scannedOrder.commissionFc)} FC.</p><button className="button primary full" disabled={orderBusy || !managerVerified} onClick={() => void confirmScannedOrder()}><Check size={18}/>{orderBusy ? 'Validation…' : 'Confirmer la remise et le paiement'}</button><button className="text-button full" onClick={() => setScannedOrderId('')}>Retour</button></div>}
          {orders.length ? orders.map((order) => <article className="list-card" key={order.id}><div className="transaction-icon"><ShoppingBasket size={18}/></div><div className="transaction-copy"><b>{money(order.amountFc)} FC · {order.items.length} article(s)</b><small>Code {order.id} · {order.items.map((item) => item.quantity + ' × ' + item.name).join(', ')}</small></div></article>) : <div className="admin-empty">Aucune commande en attente.</div>}
        </section>

        {stand.items.map((item) => <div className="list-card stand-item-row" key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt=""/> : <span className="transaction-icon"><Menu size={18}/></span>}<div className="transaction-copy"><b>{item.name}</b><small>{money(item.priceFc)} FC · {item.isAvailable ? 'Disponible' : 'Masqué'}</small></div><button className="small-action" disabled={offline} onClick={() => void toggleItem(item)}>{item.isAvailable ? 'Masquer' : 'Afficher'}</button></div>)}
      </> : <>
        {stand.menuImageUrl && <img className="stand-menu-image" src={stand.menuImageUrl} alt={'Menu de ' + stand.name}/>}
        <p className="muted stand-description">{stand.description}</p>
        {stand.items.length ? stand.items.map((item) => <article className="list-card stand-item-row" key={item.id}>
          {item.imageUrl ? <img src={item.imageUrl} alt=""/> : <span className="transaction-icon"><Menu size={18}/></span>}
          <div className="transaction-copy"><b>{item.name}</b>{item.description && <small>{item.description}</small>}<small>{money(item.priceFc)} FC</small></div>
          <div className="cart-controls"><button className="icon-button" aria-label={'Retirer ' + item.name} disabled={!cart[item.id] || Boolean(checkoutKey)} onClick={() => setCart((current) => ({ ...current, [item.id]: Math.max(0, (current[item.id] || 0) - 1) }))}><Minus size={15}/></button><b>{cart[item.id] || 0}</b><button className="icon-button" aria-label={'Ajouter ' + item.name} disabled={offline || Boolean(checkoutKey) || item.isAvailable === false} onClick={() => setCart((current) => ({ ...current, [item.id]: (current[item.id] || 0) + 1 }))}><Plus size={15}/></button></div>
        </article>) : <div className="admin-empty">Le gérant prépare le menu de ce stand.</div>}

        {lastOrder ? <section className="purchase-box customer-order-card">
          <p className="eyebrow">COMMANDE EN COURS</p><h2>{lastOrder.status === 'CONFIRMED' ? 'Commande validée' : 'Présente ce QR au gérant'}</h2>
          <div className="order-qr"><QrCode value={lastOrder.code}/></div>
          <p className="centered muted">Code {lastOrder.code}</p>
          <div className="summary-line"><span>Montant réservé</span><strong>{money(lastOrder.amountFc)} E-Bucks</strong></div>
          <p className="muted">Tes E-Bucks sont débités et gardés en attente jusqu’à la validation du gérant.</p>
          {lastOrder.status !== 'CONFIRMED' && <button className="small-action" disabled={orderBusy || offline} onClick={() => void refreshOrderStatus()}>Actualiser le statut</button>}
          {lastOrder.status === 'AWAITING_VENDOR' && <button className="text-button full" disabled={orderBusy || offline} onClick={() => void cancelOrder()}>Annuler et récupérer mes E-Bucks</button>}
        </section> : cartItems.length > 0 && <section className="purchase-box cart-card">
          <p className="eyebrow">TON PANIER</p><h2>{cartItems.reduce((sum, item) => sum + cart[item.id], 0)} article(s)</h2>
          {cartItems.map((item) => <div className="summary-line" key={item.id}><span>{cart[item.id]} × {item.name}</span><strong>{money(item.priceFc * cart[item.id])} FC</strong></div>)}
          <div className="summary-line cart-total"><strong>Total débité</strong><strong>{money(cartTotal)} E-Bucks</strong></div>
          {checkoutKey && <p className="muted">Cette commande attend une réponse du serveur. Réessaie avec le même panier pour éviter un double débit.</p>}
          {getAuthToken() ? <button className="button primary full" disabled={orderBusy || offline || !navigator.onLine} onClick={() => void placeOrder()}><Wallet size={18}/>{orderBusy ? 'Paiement…' : checkoutKey ? 'Réessayer la validation' : 'Valider et payer'}</button> : <a className="button primary full" href="/" target="_blank" rel="noreferrer">Se connecter pour payer</a>}
          <p className="muted">La commande est réglée en E-Bucks. La validation du gérant finalise le versement au stand.</p>
        </section>}
      </>}
      {message && <div className="login-message"><Check size={15}/>{message}</div>}
      {offline && <p className="offline-note">Le menu et le panier restent disponibles hors ligne. Les modifications et paiements doivent être envoyés quand la connexion est rétablie.</p>}
    </main>
  </div>;
}

function extractOrderCode(value: string) {
  try {
    const url = new URL(value);
    return url.searchParams.get('order') || url.pathname.split('/').filter(Boolean).pop() || value;
  } catch { return value.trim(); }
}

function QrCode({ value }: { value: string }) {
  const modules = useMemo(() => makeTicketQr(value), [value]);
  const size = modules.length;
  const path = modules.flatMap((row, y) => row.flatMap((dark, x) => dark ? ['M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z'] : [])).join('');
  return <svg className="qr-code" role="img" aria-label="QR du menu ou de la commande" viewBox={'0 0 ' + (size + 8) + ' ' + (size + 8)}><rect width={size + 8} height={size + 8} fill="white"/><path d={path} fill="#11131a"/></svg>;
}

function OrderScanner({ onCode, onCancel }: { onCode: (code: string) => void; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  const [cameraError, setCameraError] = useState('');
  const [manualCode, setManualCode] = useState('');
  useEffect(() => { onCodeRef.current = onCode; }, [onCode]);
  useEffect(() => {
    type Detector = { detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
    type DetectorConstructor = new (options: { formats: string[] }) => Detector;
    const Barcode = (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
    if (!Barcode) { setCameraError('Le scan caméra n’est pas disponible. Saisis le code affiché sous le QR.'); return; }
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
            if (codes[0]?.rawValue) { onCodeRef.current(codes[0].rawValue); return; }
          } catch { /* Read the next frame. */ }
          animation = requestAnimationFrame(() => void read());
        };
        void read();
      } catch { setCameraError('Autorise la caméra ou saisis le code de la commande.'); }
    };
    void start();
    return () => { active = false; cancelAnimationFrame(animation); stream?.getTracks().forEach((track) => track.stop()); };
  }, []);
  return <div className="qr-scanner order-scanner"><video ref={videoRef} muted playsInline/><p>{cameraError || 'Place le QR de la commande dans le cadre.'}</p><form onSubmit={(event) => { event.preventDefault(); if (manualCode.trim()) onCode(manualCode.trim()); }}><label className="field-label">Code de commande<input value={manualCode} onChange={(event) => setManualCode(event.target.value)} placeholder="Saisir le code sous le QR" autoComplete="off"/></label><button className="button primary full" disabled={!manualCode.trim()}>Vérifier la commande</button></form><button className="text-button full" onClick={onCancel}>Fermer le scanner</button></div>;
}
