import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Check, Menu, Plus, Save, Store } from 'lucide-react';

type StandData = {
  id: string;
  name: string;
  description: string | null;
  menuImageUrl: string | null;
  event?: { name: string; venue?: string };
  items: Array<{ id: string; name: string; description: string | null; priceFc: number; imageUrl: string | null; isAvailable?: boolean }>;
};

const API_BASE = (import.meta.env.VITE_API_URL || (import.meta.env.PROD ? window.location.origin : 'http://localhost:3000')).replace(/\/$/, '');
const formatPrice = (value: number) => new Intl.NumberFormat('fr-FR').format(value);

export function StandPortal({ slug }: { slug: string }) {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('manage') || '';
  const [stand, setStand] = useState<StandData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [description, setDescription] = useState('');
  const [menuImageUrl, setMenuImageUrl] = useState('');
  const [itemName, setItemName] = useState('');
  const [itemDescription, setItemDescription] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemImageUrl, setItemImageUrl] = useState('');

  async function loadStand() {
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/stands/${encodeURIComponent(slug)}${token ? '/manage' : ''}`, {
        headers: token ? { 'x-stand-manager-token': token } : {},
      });
      const result = await response.json() as StandData & { message?: string };
      if (!response.ok) throw new Error(result.message || 'Ce stand est introuvable.');
      setStand(result);
      setDescription(result.description || '');
      setMenuImageUrl(result.menuImageUrl || '');
      if (token) {
        params.delete('manage');
        const query = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Impossible de charger ce stand.');
    } finally { setLoading(false); }
  }

  useEffect(() => { void loadStand(); }, [slug]);

  async function saveStand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setSaving(true);
    try {
      const response = await fetch(`${API_BASE}/api/stands/${encodeURIComponent(slug)}/manage`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-stand-manager-token': token },
        body: JSON.stringify({ description, menuImageUrl }),
      });
      const result = await response.json() as StandData & { message?: string };
      if (!response.ok) throw new Error(result.message || 'Impossible d’enregistrer le menu.');
      setStand((current) => current ? { ...current, ...result } : current);
      setMessage('La présentation du stand a été enregistrée.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Enregistrement impossible.'); }
    finally { setSaving(false); }
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setSaving(true);
    try {
      const response = await fetch(`${API_BASE}/api/stands/${encodeURIComponent(slug)}/manage/items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-stand-manager-token': token },
        body: JSON.stringify({ name: itemName, description: itemDescription, priceFc: Number(itemPrice), imageUrl: itemImageUrl }),
      });
      const result = await response.json() as StandData['items'][number] & { message?: string };
      if (!response.ok) throw new Error(result.message || 'Impossible d’ajouter cet article.');
      setStand((current) => current ? { ...current, items: [result, ...current.items] } : current);
      setItemName(''); setItemDescription(''); setItemPrice(''); setItemImageUrl('');
      setMessage('Article ajouté au menu.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Ajout impossible.'); }
    finally { setSaving(false); }
  }

  async function toggleItem(item: StandData['items'][number]) {
    if (!token) return;
    const response = await fetch(`${API_BASE}/api/stands/${encodeURIComponent(slug)}/manage/items/${encodeURIComponent(item.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', 'x-stand-manager-token': token },
      body: JSON.stringify({ isAvailable: !item.isAvailable }),
    });
    if (!response.ok) { setMessage('Impossible de modifier la disponibilité.'); return; }
    const updated = await response.json() as StandData['items'][number];
    setStand((current) => current ? { ...current, items: current.items.map((row) => row.id === updated.id ? updated : row) } : current);
  }

  return <div className="stand-portal"><header className="stand-portal-header"><a className="back-link" href={window.location.pathname}><ArrowLeft size={17}/> my.event</a><span className="connection-pill live-mode">STAND NUMÉRIQUE</span></header>{loading ? <main className="main narrow"><div className="admin-empty">Chargement du stand…</div></main> : !stand ? <main className="main narrow"><div className="admin-empty">{message || 'Ce stand est introuvable.'}</div></main> : <main className="main narrow"><div className="stand-page-heading"><span className="stand-page-icon"><Store size={23}/></span><p className="eyebrow">{stand.event?.name || 'MY.EVENT'}</p><h1>{stand.name}</h1><p className="muted">{stand.event?.venue || 'Menu et articles du stand'}</p></div>{token ? <><form className="purchase-box" onSubmit={(event) => void saveStand(event)}><h2>Présentation du stand</h2><label className="field-label">Description<textarea rows={3} maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Décris le stand et ce qu’on y trouve"/></label><label className="field-label">Lien de l’affiche ou du menu<input type="url" value={menuImageUrl} onChange={(event) => setMenuImageUrl(event.target.value)} placeholder="https://exemple.com/menu.jpg"/></label><button className="button primary full" disabled={saving}><Save size={17}/>{saving ? 'Enregistrement…' : 'Enregistrer le menu'}</button></form><form className="purchase-box" onSubmit={(event) => void addItem(event)}><h2>Ajouter un article</h2><label className="field-label">Nom<input value={itemName} onChange={(event) => setItemName(event.target.value)} maxLength={80} required placeholder="Ex. Poulet mayo"/></label><label className="field-label">Description<input value={itemDescription} onChange={(event) => setItemDescription(event.target.value)} maxLength={500} placeholder="Détail ou accompagnement"/></label><label className="field-label">Prix en FC<input type="number" min="0" max="10000000" value={itemPrice} onChange={(event) => setItemPrice(event.target.value)} required/></label><label className="field-label">Lien de la photo<input type="url" value={itemImageUrl} onChange={(event) => setItemImageUrl(event.target.value)} placeholder="https://exemple.com/article.jpg"/></label><button className="button primary full" disabled={saving}><Plus size={17}/>{saving ? 'Ajout…' : 'Ajouter au menu'}</button></form>{stand.items.map((item) => <div className="list-card stand-item-row" key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt=""/> : <span className="transaction-icon"><Menu size={18}/></span>}<div className="transaction-copy"><b>{item.name}</b><small>{formatPrice(item.priceFc)} FC · {item.isAvailable ? 'Disponible' : 'Masqué'}</small></div><button className="small-action" onClick={() => void toggleItem(item)}>{item.isAvailable ? 'Masquer' : 'Afficher'}</button></div>)}</> : <>{stand.menuImageUrl && <img className="stand-menu-image" src={stand.menuImageUrl} alt={`Menu de ${stand.name}`}/>}<p className="muted stand-description">{stand.description}</p>{stand.items.length ? stand.items.map((item) => <article className="list-card stand-item-row" key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt=""/> : <span className="transaction-icon"><Menu size={18}/></span>}<div className="transaction-copy"><b>{item.name}</b>{item.description && <small>{item.description}</small>}</div><strong>{formatPrice(item.priceFc)} FC</strong></article>) : <div className="admin-empty">Le gérant prépare le menu de ce stand.</div>}</>}{message && <div className="login-message"><Check size={15}/>{message}</div>}</main>}</div>;
}
