import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { Field, PageHeader } from '../components/ui.jsx';

const digits = (s) => s.replace(/\D/g, '').slice(-10);

export default function TrackOrder() {
  const { orders, user } = useApp();
  const navigate = useNavigate();
  const [orderNo, setOrderNo] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');

  const submit = (e) => {
    e.preventDefault();
    const id = orderNo.replace(/\D/g, '');
    const order = orders.find((o) => o.id === id);
    if (!order || !order.customer.phone || digits(order.customer.phone) !== digits(phone)) {
      setError("We couldn't find an order with that number and phone. Please check and try again.");
      return;
    }
    navigate(`/order/${order.id}`, { state: { verified: true } });
  };

  return (
    <div className="container narrow">
      <PageHeader title="Track your order" subtitle="Enter your order number and the mobile number used to place it." />
      <form className="card form-card" onSubmit={submit} noValidate>
        <Field label="Order number" htmlFor="t-order" hint="e.g. 1234 — it's in your confirmation message">
          <input id="t-order" value={orderNo} onChange={(e) => { setOrderNo(e.target.value); setError(''); }} placeholder="#1234" required />
        </Field>
        <Field label="Mobile number" htmlFor="t-phone">
          <input id="t-phone" type="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setError(''); }} placeholder="98765 43210" required />
        </Field>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <button className="btn btn-primary btn-block" disabled={!orderNo || !phone}><Search size={16} /> Track order</button>
        {user?.role === 'customer'
          ? <p className="muted small center">Signed in? See all your orders in <Link to="/account?tab=orders">My account</Link>.</p>
          : <p className="muted small center">Have an account? <Link to="/login" state={{ from: '/account?tab=orders' }}>Sign in</Link> to see all your orders.</p>}
      </form>
    </div>
  );
}
