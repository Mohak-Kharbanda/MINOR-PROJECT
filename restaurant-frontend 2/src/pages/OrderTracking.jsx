import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Bike, CheckCircle2, Info, Lock, MapPin, Phone, Receipt, RotateCcw, Star, Store, Utensils } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { formatAddress, formatDateTime, formatTime12 } from '../utils/format.js';
import { ORDER_TYPES, PAYMENT_METHODS, statusMessage } from '../utils/status.js';
import { BillSummary, OrderItems, OrderStepper, RateOrderModal } from '../components/OrderBits.jsx';
import { Badge, ConfirmDialog, EmptyState, OrderStatusBadge, PaymentBadge, Stars } from '../components/ui.jsx';
import { useReorder } from './customer/useReorder.js';

const TYPE_ICON = { delivery: Bike, pickup: Store, 'dine-in': Utensils };

export default function OrderTracking() {
  const { id } = useParams();
  const { state } = useLocation();
  const { orders, user, settings, cancelOrder, isGuestOrderOnThisDevice } = useApp();
  const reorder = useReorder();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [rating, setRating] = useState(null);

  const order = orders.find((o) => o.id === id);
  if (!order) {
    return (
      <div className="container narrow">
        <EmptyState icon={Receipt} title="Order not found" text={`We couldn't find order #${id}.`} action={<Link to="/track" className="btn btn-primary">Track another order</Link>} />
      </div>
    );
  }

  // Customers can only see their own orders; guests only orders placed on this device or verified by phone.
  const isStaff = user && user.role !== 'customer';
  const isOwner = user && order.userId === user.id;
  const guestOk = !order.userId && (isGuestOrderOnThisDevice(order.id) || state?.verified);
  if (!isStaff && !isOwner && !guestOk) {
    return (
      <div className="container narrow">
        <EmptyState
          icon={Lock} title="This order is private"
          text={order.userId ? 'Sign in with the account that placed this order to view it.' : 'Verify the order using the phone number it was placed with.'}
          action={order.userId ? <Link to="/login" state={{ from: `/order/${id}` }} className="btn btn-primary">Sign in</Link> : <Link to="/track" className="btn btn-primary">Verify order</Link>}
        />
      </div>
    );
  }

  const TypeIcon = TYPE_ICON[order.type];
  const canCancel = order.status === 'placed' && (isOwner || guestOk);
  const done = ['completed', 'cancelled'].includes(order.status);

  return (
    <div className="container track-page">
      {state?.justPlaced && (
        <div className="success-banner">
          <CheckCircle2 size={22} />
          <div>
            <strong>Thank you, {order.customer.name.split(' ')[0]}! Your order has been placed.</strong>
            <span>A confirmation has been sent to {order.customer.email || order.customer.phone}.</span>
          </div>
        </div>
      )}

      <div className="track-head card">
        <div className="track-head-top">
          <div>
            <div className="eyebrow">Order #{order.id}</div>
            <h1 className="track-title">{statusMessage(order)}</h1>
            <p className="muted small">Placed {formatDateTime(order.createdAt)} · <TypeIcon size={14} className="inline-icon" /> {ORDER_TYPES[order.type]}
              {order.scheduledFor && <> · Scheduled for {formatTime12(order.scheduledFor)}</>}
            </p>
          </div>
          <OrderStatusBadge status={order.status} type={order.type} />
        </div>
        <OrderStepper order={order} />
        {!done && (
          <p className="live-note"><span className="live-dot" /> This page updates automatically as the restaurant updates your order.</p>
        )}
      </div>

      <div className="two-col">
        <div className="card">
          <h2 className="card-title">Items</h2>
          <OrderItems items={order.items} />
          {order.instructions && (
            <div className="hint-box"><Info size={16} /> <span><strong>Your instructions:</strong> {order.instructions}</span></div>
          )}
          {order.rating && (
            <div className="rating-box">
              <strong>Your feedback</strong> <Stars value={order.rating.stars} />
              {order.rating.comment && <p className="muted">“{order.rating.comment}”</p>}
            </div>
          )}
        </div>

        <aside className="stack">
          <div className="card">
            <h2 className="card-title">{order.type === 'delivery' ? 'Delivering to' : order.type === 'pickup' ? 'Pickup from' : 'Table'}</h2>
            <p className="info-line">
              {order.type === 'delivery' && <><MapPin size={16} /> {formatAddress(order.address)}</>}
              {order.type === 'pickup' && <><Store size={16} /> {settings.name}, {settings.address}</>}
              {order.type === 'dine-in' && <><Utensils size={16} /> Table {order.table}</>}
            </p>
            <p className="info-line muted small"><Phone size={16} /> {order.customer.name} · {order.customer.phone || '—'}</p>
          </div>
          <div className="card">
            <h2 className="card-title">Bill</h2>
            <BillSummary order={order} />
            <div className="pay-line">
              <span>{PAYMENT_METHODS[order.payment.method]}</span>
              <PaymentBadge status={order.payment.status} />
            </div>
          </div>
          <div className="card actions-card">
            {canCancel && <button className="btn btn-danger-ghost btn-block" onClick={() => setConfirmCancel(true)}>Cancel order</button>}
            {order.status === 'completed' && isOwner && !order.rating && (
              <button className="btn btn-primary btn-block" onClick={() => setRating(order)}><Star size={16} /> Rate this order</button>
            )}
            {isOwner && done && <button className="btn btn-ghost btn-block" onClick={() => reorder(order)}><RotateCcw size={16} /> Order again</button>}
            {isOwner && <Link to="/account?tab=orders" className="btn btn-ghost btn-block">All my orders</Link>}
            {!isOwner && !isStaff && <Link to="/register" className="btn btn-ghost btn-block">Create an account to save orders</Link>}
            {!canCancel && !done && <p className="muted small center">Need to change something? Call us on {settings.phone}.</p>}
          </div>
        </aside>
      </div>

      {!done && !isStaff && (
        <p className="demo-note">
          <Badge tone="blue">Demo tip</Badge> Open a new tab, sign in as <strong>Kitchen Staff</strong>, and move this order along — this page updates live.
        </p>
      )}

      <ConfirmDialog
        open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel this order?"
        message={order.payment.status === 'paid' ? 'Your payment will be refunded to the original payment method within 5–7 working days.' : 'Your order will be cancelled and you will not be charged.'}
        confirmLabel="Yes, cancel order" onConfirm={() => cancelOrder(order.id, 'Cancelled by customer')}
      />
      <RateOrderModal order={rating} onClose={() => setRating(null)} />
    </div>
  );
}
