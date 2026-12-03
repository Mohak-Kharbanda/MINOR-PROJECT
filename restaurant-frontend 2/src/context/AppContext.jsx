/* eslint-disable react-refresh/only-export-components */
// Central app state.
//
// This frontend runs in "demo mode": data lives in localStorage so the whole UI can be
// clicked through without the backend. Each action below maps 1:1 to an Express route
// (noted in comments) — swap the body for an API call when the backend is connected.
// Data is shared between browser tabs, while the signed-in user is per tab, so you can
// open the customer site in one tab and the kitchen dashboard in another.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createSeedState } from '../data/seed.js';
import { formatCurrency, toDateKey } from '../utils/format.js';
import { calcTotals, itemCount } from '../utils/pricing.js';
import { canSetStatus, ROLE_LABELS, statusLabel } from '../utils/status.js';

const STORAGE_KEY = 'saffron-table:data:v1';
const SESSION_KEY = 'saffron-table:session';
const GUEST_ORDERS_KEY = 'saffron-table:guest-orders';

const AppContext = createContext(null);

const uid = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const nowIso = () => new Date().toISOString();

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1) return parsed;
    }
  } catch { /* fall through to fresh seed */ }
  return createSeedState();
}

const readJson = (storage, key, fallback) => {
  try { return JSON.parse(storage.getItem(key)) ?? fallback; } catch { return fallback; }
};

export const homeFor = (role) =>
  ({ admin: '/admin', kitchen: '/kitchen', foh: '/foh', customer: '/account' })[role] || '/';

export function AppProvider({ children }) {
  const [data, setData] = useState(loadData);
  const [sessionId, setSessionId] = useState(() => readJson(sessionStorage, SESSION_KEY, null));
  const [toasts, setToasts] = useState([]);

  const dataRef = useRef(data);
  dataRef.current = data;

  const user = useMemo(
    () => data.users.find((u) => u.id === sessionId && u.active) || null,
    [data.users, sessionId],
  );
  const userRef = useRef(user);
  userRef.current = user;

  // Persist + sync between tabs.
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { console.warn('Could not save demo data', e); }
  }, [data]);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try { setData(JSON.parse(e.newValue)); } catch { /* ignore */ }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // ---------- helpers ----------
  const toast = useCallback((message, tone = 'success') => {
    const id = uid('t');
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800);
  }, []);

  const withLog = (d, text) => ({
    ...d,
    activity: [{ id: uid('a'), at: nowIso(), by: userRef.current?.name || 'Guest', text }, ...d.activity].slice(0, 200),
  });

  const withNotification = (d, userId, text, orderId = null) =>
    userId
      ? { ...d, notifications: [{ id: uid('n'), userId, orderId, text, at: nowIso(), read: false }, ...d.notifications].slice(0, 60) }
      : d;

  /** Front-end guard mirroring the API's role middleware. */
  const allow = (roles) => {
    if (userRef.current && roles.includes(userRef.current.role)) return true;
    toast('You do not have permission to do that.', 'error');
    return false;
  };

  // ---------- auth (POST /api/auth/login, /register) ----------
  const setSession = (id) => {
    try {
      if (id) sessionStorage.setItem(SESSION_KEY, JSON.stringify(id));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch { /* ignore */ }
    setSessionId(id);
  };

  const login = (email) => {
    const u = dataRef.current.users.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
    if (!u) return { error: 'No account found with that email address.' };
    if (!u.active) return { error: 'This account has been deactivated. Please contact the manager.' };
    setSession(u.id);
    return { user: u };
  };

  const register = ({ name, email, phone }) => {
    if (dataRef.current.users.some((x) => x.email.toLowerCase() === email.trim().toLowerCase())) {
      return { error: 'An account with this email already exists.' };
    }
    const u = { id: uid('u'), name: name.trim(), email: email.trim(), phone: phone.trim(), role: 'customer', active: true, addresses: [], createdAt: nowIso() };
    setData((d) => ({ ...d, users: [...d.users, u] }));
    setSession(u.id);
    return { user: u };
  };

  const logout = () => setSession(null);

  const updateProfile = (patch) => {
    const id = userRef.current?.id;
    if (!id) return;
    setData((d) => ({ ...d, users: d.users.map((u) => (u.id === id ? { ...u, ...patch } : u)) }));
  };

  const addAddress = (address) => {
    const id = userRef.current?.id;
    if (!id) return null;
    const a = { id: uid('a'), ...address };
    setData((d) => ({ ...d, users: d.users.map((u) => (u.id === id ? { ...u, addresses: [...(u.addresses || []), a] } : u)) }));
    return a;
  };

  const removeAddress = (addressId) => {
    const id = userRef.current?.id;
    setData((d) => ({
      ...d,
      users: d.users.map((u) => (u.id === id ? { ...u, addresses: (u.addresses || []).filter((a) => a.id !== addressId) } : u)),
    }));
  };

  // ---------- cart ----------
  const addToCart = (line) => {
    const key = [line.itemId, JSON.stringify(line.selections || {}), (line.addOns || []).join('|'), line.note || ''].join('~');
    setData((d) => {
      const existing = d.cart.find((l) => l.key === key);
      const cart = existing
        ? d.cart.map((l) => (l.key === key ? { ...l, qty: l.qty + line.qty } : l))
        : [...d.cart, { ...line, key }];
      return { ...d, cart };
    });
  };
  const updateQty = (key, qty) =>
    setData((d) => ({ ...d, cart: qty <= 0 ? d.cart.filter((l) => l.key !== key) : d.cart.map((l) => (l.key === key ? { ...l, qty } : l)) }));
  const removeFromCart = (key) => setData((d) => ({ ...d, cart: d.cart.filter((l) => l.key !== key) }));
  const clearCart = () => setData((d) => ({ ...d, cart: [] }));

  // ---------- orders (POST /api/orders, PATCH /api/orders/:id/status) ----------
  const findPromo = (code) =>
    code ? dataRef.current.promos.find((p) => p.code === code.trim().toUpperCase() && p.active) || null : null;

  const decrementStock = (menu, items) =>
    menu.map((m) => {
      const qty = items.filter((l) => l.itemId === m.id).reduce((s, l) => s + l.qty, 0);
      if (!qty || m.stock == null) return m;
      const stock = Math.max(0, m.stock - qty);
      return { ...m, stock, available: stock > 0 ? m.available : false };
    });

  const placeOrder = ({ type, customer, address = null, table = null, scheduledFor = null, instructions = '', paymentMethod, promoCode }) => {
    const d = dataRef.current;
    const promo = findPromo(promoCode);
    const items = d.cart.map(({ key, image, ...rest }) => rest); // snapshot names + prices at order time
    const totals = calcTotals(items, { type, settings: d.settings, promo });
    const now = nowIso();
    const order = {
      id: String(d.nextOrderNo), no: d.nextOrderNo, createdAt: now, userId: userRef.current?.id || null,
      customer, type, address, table, scheduledFor, instructions, items, ...totals,
      promoCode: totals.discount ? promo.code : null,
      payment: { method: paymentMethod, status: paymentMethod === 'card' || paymentMethod === 'upi' ? 'paid' : 'pending' },
      status: 'placed', history: [{ status: 'placed', at: now, by: customer.name }], rating: null, source: 'online',
    };
    setData((prev) => {
      let next = {
        ...prev,
        orders: [order, ...prev.orders],
        cart: [],
        nextOrderNo: prev.nextOrderNo + 1,
        menu: decrementStock(prev.menu, items),
        promos: totals.discount ? prev.promos.map((p) => (p.id === promo.id ? { ...p, uses: (p.uses || 0) + 1 } : p)) : prev.promos,
      };
      next = withLog(next, `Order #${order.id} placed (${type}, ${formatCurrency(order.total)})`);
      return withNotification(next, order.userId, `Order #${order.id} was placed`, order.id);
    });
    if (!order.userId) {
      const mine = readJson(localStorage, GUEST_ORDERS_KEY, []);
      try { localStorage.setItem(GUEST_ORDERS_KEY, JSON.stringify([...mine, order.id])); } catch { /* ignore */ }
    }
    return order;
  };

  /** Front-of-house creates a dine-in order for a table. */
  const createStaffOrder = ({ table, items, instructions = '' }) => {
    if (!allow(['foh', 'admin'])) return null;
    const d = dataRef.current;
    const totals = calcTotals(items, { type: 'dine-in', settings: d.settings, promo: null });
    const now = nowIso();
    const by = userRef.current.name;
    const order = {
      id: String(d.nextOrderNo), no: d.nextOrderNo, createdAt: now, userId: null,
      customer: { name: `Table ${table}`, phone: '', email: '' }, type: 'dine-in', address: null, table, scheduledFor: null,
      instructions, items, ...totals, promoCode: null, payment: { method: 'pay-at-table', status: 'pending' },
      status: 'confirmed', history: [{ status: 'placed', at: now, by }, { status: 'confirmed', at: now, by }], rating: null, source: 'staff',
    };
    setData((prev) => withLog({
      ...prev,
      orders: [order, ...prev.orders],
      nextOrderNo: prev.nextOrderNo + 1,
      menu: decrementStock(prev.menu, items),
      tables: prev.tables.map((t) => (t.id === table ? { ...t, status: 'occupied' } : t)),
    }, `Dine-in order #${order.id} created for table ${table}`));
    toast(`Order #${order.id} sent to the kitchen`);
    return order;
  };

  const updateOrderStatus = (id, to, note = '') => {
    const order = dataRef.current.orders.find((o) => o.id === id);
    if (!order) return false;
    if (!canSetStatus(userRef.current?.role, order, to)) {
      toast('Your role cannot make that status change.', 'error');
      return false;
    }
    const at = nowIso();
    const label = statusLabel(to, order.type);
    setData((prev) => {
      let next = {
        ...prev,
        orders: prev.orders.map((o) => (o.id === id
          ? {
            ...o, status: to,
            history: [...o.history, { status: to, at, by: userRef.current.name, ...(note ? { note } : {}) }],
            payment: to === 'completed' && o.payment.status === 'pending' ? { ...o.payment, status: 'paid' } : o.payment,
          }
          : o)),
      };
      if (order.type === 'dine-in' && to === 'completed' && order.table) {
        next.tables = next.tables.map((t) => (t.id === order.table ? { ...t, status: 'cleaning' } : t));
      }
      next = withLog(next, `Order #${id} → ${label}`);
      return withNotification(next, order.userId, `Order #${id}: ${label}`, id);
    });
    toast(`Order #${id} → ${label}`);
    return true;
  };

  const cancelOrder = (id, reason = '') => {
    const u = userRef.current;
    const order = dataRef.current.orders.find((o) => o.id === id);
    if (!order) return false;
    const guestOwns = !order.userId && readJson(localStorage, GUEST_ORDERS_KEY, []).includes(id);
    const owner = (u && order.userId === u.id) || guestOwns;
    const isAdmin = u?.role === 'admin';
    if (!isAdmin && !(owner && order.status === 'placed')) {
      toast('This order can no longer be cancelled online. Please call the restaurant.', 'error');
      return false;
    }
    const at = nowIso();
    setData((prev) => {
      const next = {
        ...prev,
        orders: prev.orders.map((o) => (o.id === id
          ? {
            ...o, status: 'cancelled',
            history: [...o.history, { status: 'cancelled', at, by: u?.name || o.customer.name, note: reason }],
            payment: { ...o.payment, status: o.payment.status === 'paid' && !isAdmin ? 'refunded' : o.payment.status === 'pending' ? 'void' : o.payment.status },
          }
          : o)),
      };
      return withNotification(withLog(next, `Order #${id} cancelled${reason ? ` — ${reason}` : ''}`), order.userId, `Order #${id} was cancelled`, id);
    });
    toast(`Order #${id} cancelled`);
    return true;
  };

  const refundOrder = (id) => {
    if (!allow(['admin'])) return;
    const order = dataRef.current.orders.find((o) => o.id === id);
    setData((prev) => withNotification(withLog({
      ...prev,
      orders: prev.orders.map((o) => (o.id === id ? { ...o, payment: { ...o.payment, status: 'refunded' } } : o)),
    }, `Refund issued for order #${id} (${formatCurrency(order.total)})`), order.userId, `A refund of ${formatCurrency(order.total)} for order #${id} has been issued`, id));
    toast(`Refund of ${formatCurrency(order.total)} issued`);
  };

  const rateOrder = (id, stars, comment) => {
    setData((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === id ? { ...o, rating: { stars, comment, at: nowIso() } } : o)),
    }));
    toast('Thanks for your feedback!');
  };

  const isGuestOrderOnThisDevice = (id) => readJson(localStorage, GUEST_ORDERS_KEY, []).includes(id);

  // ---------- reservations (POST /api/reservations, PATCH /api/reservations/:id) ----------
  const createReservation = (form) => {
    const d = dataRef.current;
    const r = {
      id: `R${d.nextResNo}`, userId: userRef.current?.role === 'customer' ? userRef.current.id : null,
      status: 'pending', table: null, createdAt: nowIso(), ...form,
    };
    setData((prev) => withNotification(
      withLog({ ...prev, reservations: [...prev.reservations, r], nextResNo: prev.nextResNo + 1 }, `Reservation ${r.id} requested for ${r.guests} guests`),
      r.userId, `Reservation ${r.id} received — we'll confirm it shortly`,
    ));
    return r;
  };

  const updateReservation = (id, patch) => {
    const u = userRef.current;
    const r = dataRef.current.reservations.find((x) => x.id === id);
    if (!r) return false;
    const isStaff = ['admin', 'foh'].includes(u?.role);
    const isOwnerCancel = u && r.userId === u.id && Object.keys(patch).every((k) => k === 'status') && patch.status === 'cancelled';
    if (!isStaff && !isOwnerCancel) {
      toast('You do not have permission to change this reservation.', 'error');
      return false;
    }
    setData((prev) => {
      const updated = { ...r, ...patch };
      let tables = prev.tables;
      const setTable = (tid, status) => { tables = tables.map((t) => (t.id === tid ? { ...t, status } : t)); };
      const tableOf = (tid) => tables.find((t) => t.id === tid);
      if ('table' in patch && r.table && r.table !== patch.table && tableOf(r.table)?.status === 'reserved') setTable(r.table, 'free');
      if (updated.table) {
        if (updated.status === 'seated') setTable(updated.table, 'occupied');
        else if (updated.status === 'completed') setTable(updated.table, 'cleaning');
        else if (updated.status === 'cancelled') { if (tableOf(updated.table)?.status === 'reserved') setTable(updated.table, 'free'); }
        else if (tableOf(updated.table)?.status === 'free' && updated.date === toDateKey()) setTable(updated.table, 'reserved');
      }
      const parts = [];
      if (patch.status && patch.status !== r.status) parts.push(`status → ${patch.status}`);
      if ('table' in patch && patch.table !== r.table) parts.push(patch.table ? `table → ${patch.table}` : 'table cleared');
      if (patch.date || patch.time || patch.guests) parts.push('details updated');
      let next = { ...prev, tables, reservations: prev.reservations.map((x) => (x.id === id ? updated : x)) };
      next = withLog(next, `Reservation ${id} (${r.name}): ${parts.join(', ') || 'updated'}`);
      if (patch.status && patch.status !== r.status && ['confirmed', 'cancelled'].includes(patch.status)) {
        next = withNotification(next, r.userId, `Your reservation ${id} was ${patch.status}`);
      }
      return next;
    });
    if (patch.status) toast(`Reservation ${id} ${patch.status === 'seated' ? 'seated' : patch.status}`);
    return true;
  };

  // ---------- tables & waitlist ----------
  const setTableStatus = (id, status) => {
    if (!allow(['foh', 'admin'])) return;
    setData((prev) => withLog({ ...prev, tables: prev.tables.map((t) => (t.id === id ? { ...t, status } : t)) }, `Table ${id} marked ${status}`));
  };
  const addToWaitlist = (entry) => {
    if (!allow(['foh', 'admin'])) return;
    setData((prev) => ({ ...prev, waitlist: [...prev.waitlist, { id: uid('w'), addedAt: nowIso(), ...entry }] }));
    toast(`${entry.name} added to the waitlist`);
  };
  const removeFromWaitlist = (id) => setData((prev) => ({ ...prev, waitlist: prev.waitlist.filter((w) => w.id !== id) }));
  const seatFromWaitlist = (id, tableId) => {
    if (!allow(['foh', 'admin'])) return;
    const w = dataRef.current.waitlist.find((x) => x.id === id);
    setData((prev) => withLog({
      ...prev,
      waitlist: prev.waitlist.filter((x) => x.id !== id),
      tables: prev.tables.map((t) => (t.id === tableId ? { ...t, status: 'occupied' } : t)),
    }, `Seated walk-in ${w.name} (${w.guests}) at ${tableId}`));
    toast(`${w.name} seated at ${tableId}`);
  };

  // ---------- menu (admin: /api/menu) ----------
  const saveMenuItem = (item) => {
    if (!allow(['admin'])) return;
    const existing = item.id && dataRef.current.menu.find((m) => m.id === item.id);
    let msg;
    if (existing) {
      msg = existing.price !== item.price
        ? `Updated "${item.name}" (price ${formatCurrency(existing.price)} → ${formatCurrency(item.price)})`
        : `Updated menu item "${item.name}"`;
    } else msg = `Added menu item "${item.name}"`;
    const saved = existing ? item : { ...item, id: uid('m'), rating: 0 };
    setData((prev) => withLog({
      ...prev,
      menu: existing ? prev.menu.map((m) => (m.id === item.id ? saved : m)) : [...prev.menu, saved],
    }, msg));
    toast(existing ? 'Menu item updated' : 'Menu item added');
  };
  const patchMenuItem = (id, patch, message) => {
    if (!allow(['admin'])) return;
    setData((prev) => withLog({ ...prev, menu: prev.menu.map((m) => (m.id === id ? { ...m, ...patch } : m)) }, message));
  };
  const deleteMenuItem = (id) => {
    if (!allow(['admin'])) return;
    const item = dataRef.current.menu.find((m) => m.id === id);
    setData((prev) => withLog({ ...prev, menu: prev.menu.filter((m) => m.id !== id) }, `Removed menu item "${item.name}"`));
    toast(`"${item.name}" removed (past orders are unaffected)`);
  };
  const saveCategory = (cat) => {
    if (!allow(['admin'])) return;
    setData((prev) => {
      const exists = prev.categories.some((c) => c.id === cat.id);
      return withLog({
        ...prev,
        categories: exists ? prev.categories.map((c) => (c.id === cat.id ? cat : c)) : [...prev.categories, cat],
      }, `${exists ? 'Updated' : 'Added'} category "${cat.name}"`);
    });
  };
  const deleteCategory = (id) => {
    if (!allow(['admin'])) return;
    const cat = dataRef.current.categories.find((c) => c.id === id);
    setData((prev) => withLog({ ...prev, categories: prev.categories.filter((c) => c.id !== id) }, `Removed category "${cat.name}"`));
  };

  // ---------- staff (admin: /api/staff) ----------
  const saveStaff = (member) => {
    if (!allow(['admin'])) return { error: 'Not allowed' };
    const d = dataRef.current;
    const clash = d.users.find((u) => u.email.toLowerCase() === member.email.toLowerCase() && u.id !== member.id);
    if (clash) return { error: 'Another account already uses this email.' };
    if (member.id) {
      setData((prev) => withLog({ ...prev, users: prev.users.map((u) => (u.id === member.id ? { ...u, ...member } : u)) },
        `Updated staff member ${member.name} (${ROLE_LABELS[member.role]})`));
      toast('Staff member updated');
    } else {
      const m = { ...member, id: uid('u'), active: true, createdAt: nowIso() };
      setData((prev) => withLog({ ...prev, users: [...prev.users, m] }, `Added staff member ${m.name} (${ROLE_LABELS[m.role]})`));
      toast(`Invitation sent to ${m.email}`);
    }
    return { ok: true };
  };
  const toggleStaffActive = (id) => {
    if (!allow(['admin'])) return;
    if (id === userRef.current.id) { toast('You cannot deactivate your own account.', 'error'); return; }
    const m = dataRef.current.users.find((u) => u.id === id);
    setData((prev) => withLog({ ...prev, users: prev.users.map((u) => (u.id === id ? { ...u, active: !u.active } : u)) },
      `${m.active ? 'Deactivated' : 'Reactivated'} staff account ${m.name}`));
  };

  // ---------- promotions (admin: /api/promotions) ----------
  const savePromo = (promo) => {
    if (!allow(['admin'])) return { error: 'Not allowed' };
    const clash = dataRef.current.promos.find((p) => p.code === promo.code && p.id !== promo.id);
    if (clash) return { error: 'A promotion with this code already exists.' };
    setData((prev) => withLog({
      ...prev,
      promos: promo.id ? prev.promos.map((p) => (p.id === promo.id ? promo : p)) : [...prev.promos, { ...promo, id: uid('p'), uses: 0 }],
    }, `${promo.id ? 'Updated' : 'Created'} promotion ${promo.code}`));
    toast(`Promotion ${promo.code} saved`);
    return { ok: true };
  };
  const togglePromo = (id) => {
    if (!allow(['admin'])) return;
    const p = dataRef.current.promos.find((x) => x.id === id);
    setData((prev) => withLog({ ...prev, promos: prev.promos.map((x) => (x.id === id ? { ...x, active: !x.active } : x)) },
      `${p.active ? 'Paused' : 'Activated'} promotion ${p.code}`));
  };
  const deletePromo = (id) => {
    if (!allow(['admin'])) return;
    const p = dataRef.current.promos.find((x) => x.id === id);
    setData((prev) => withLog({ ...prev, promos: prev.promos.filter((x) => x.id !== id) }, `Deleted promotion ${p.code}`));
  };

  // ---------- settings ----------
  const updateSettings = (settings) => {
    if (!allow(['admin'])) return;
    setData((prev) => withLog({ ...prev, settings }, 'Updated restaurant settings'));
    toast('Settings saved');
  };

  const resetDemo = () => {
    setData(createSeedState());
    try { localStorage.removeItem(GUEST_ORDERS_KEY); } catch { /* ignore */ }
    toast('Demo data has been reset');
  };

  const markNotificationsRead = () => {
    const id = userRef.current?.id;
    setData((prev) => ({ ...prev, notifications: prev.notifications.map((n) => (n.userId === id ? { ...n, read: true } : n)) }));
  };

  const value = {
    ...data,
    user,
    toasts,
    toast,
    cartCount: itemCount(data.cart),
    login, register, logout, updateProfile, addAddress, removeAddress,
    addToCart, updateQty, removeFromCart, clearCart,
    findPromo, placeOrder, createStaffOrder, updateOrderStatus, cancelOrder, refundOrder, rateOrder, isGuestOrderOnThisDevice,
    createReservation, updateReservation,
    setTableStatus, addToWaitlist, removeFromWaitlist, seatFromWaitlist,
    saveMenuItem, patchMenuItem, deleteMenuItem, saveCategory, deleteCategory,
    saveStaff, toggleStaffActive,
    savePromo, togglePromo, deletePromo,
    updateSettings, resetDemo, markNotificationsRead,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}
