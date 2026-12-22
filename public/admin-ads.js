const list = document.querySelector('#order-list');
load();

async function load() {
  try {
    const response = await fetch('/admin/api/orders', { credentials: 'same-origin' });
    if (response.status === 401) throw new Error('Admin authentication failed (401). Reload the page and sign in again.');
    const orders = await response.json();
    if (!response.ok) throw new Error(orders.error || `Could not load bookings (HTTP ${response.status}).`);
    if (!orders.length) { list.textContent = 'No bookings yet.'; return; }
    list.replaceChildren(...orders.map(render));
  } catch (error) {
    list.className = 'order-list order-error';
    list.textContent = `${error.message} Check the admin password and reload.`;
  }
}

function render(order) {
  const card = document.createElement('article');
  card.className = 'order-card';
  const head = document.createElement('div');
  head.className = 'order-head';
  const heading = document.createElement('h2');
  heading.textContent = order.testUpload
    ? `TEST UPLOAD · ${order.company}`
    : `${order.company} · ${order.package === '7day' ? '7 days' : '30 days'}`;
  const state = document.createElement('span');
  state.textContent = order.status.replaceAll('_', ' ');
  head.append(heading, state);
  const details = document.createElement('p');
  const delivery = order.status === 'running'
    ? ` · ${order.impressions || 0} image loads / ${order.clicks || 0} tracked clicks / ${order.ctrPercent || 0}% CTR · ends ${new Date(order.campaignEndsAt).toLocaleString()}`
    : '';
  details.textContent = order.testUpload
    ? `No payment taken · ${order.name} · ${new Date(order.createdAt).toLocaleString()}`
    : `${order.name} · ${order.email} · ${money(order.amountCents, order.currency)} · ${new Date(order.createdAt).toLocaleString()}${order.website ? ` · ${order.website}` : ''}${delivery}`;
  const creative = document.createElement('a');
  creative.href = `/admin/api/orders/${order.id}/creative`;
  creative.target = '_blank';
  creative.rel = 'noopener';
  creative.textContent = 'View uploaded creative';
  const actions = document.createElement('div');
  actions.className = 'order-actions';
  actions.append(creative);
  if (order.status === 'paid_pending_review') {
    const approve = document.createElement('button');
    approve.textContent = 'Approve and start';
    approve.onclick = () => decide(order.id, 'approve');
    const reject = document.createElement('button');
    reject.className = 'reject';
    reject.textContent = 'Reject and refund';
    reject.onclick = () => decide(order.id, 'reject');
    actions.append(approve, reject);
  }
  card.append(head, details, actions);
  return card;
}

function money(minor, currency) {
  const digits = new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / (10 ** digits));
}

async function decide(id, action) {
  if (action === 'reject' && !confirm('Reject this creative and issue a Stripe refund?')) return;
  try {
    const response = await fetch(`/admin/api/orders/${id}/${action}`, { method: 'POST' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Action failed.');
    load();
  } catch (error) { alert(error.message); }
}
