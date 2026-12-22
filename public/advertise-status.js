const params = new URLSearchParams(location.search);
const token = params.get('token');
const title = document.querySelector('#status-title');
const copy = document.querySelector('#status-copy');
let stopped = false;

if (!token) {
  if (params.get('checkout') !== 'cancelled') {
    title.textContent = 'Status link missing';
    copy.textContent = 'Open the private status link from your booking confirmation.';
  }
} else {
  refreshStatus();
  const timer = setInterval(() => { if (!stopped) refreshStatus(); }, 5000);
  setTimeout(() => { stopped = true; clearInterval(timer); }, 10 * 60 * 1000);
}

async function refreshStatus() {
  try {
    const response = await fetch(`/api/ad-orders/${encodeURIComponent(token)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('Booking not found');
    const order = await response.json();
    document.querySelector('#status-details').hidden = false;
    document.querySelector('#booking-id').textContent = order.id.slice(0, 8).toUpperCase();
    document.querySelector('#booking-package').textContent = order.package === '7day' ? '7 days' : '30 days';
    const priceFormat = new Intl.NumberFormat(undefined, { style: 'currency', currency: order.currency });
    document.querySelector('#booking-price').textContent = priceFormat.format(order.amountCents / (10 ** priceFormat.resolvedOptions().maximumFractionDigits));
    document.querySelector('#booking-payment').textContent = order.paymentStatus.replaceAll('_', ' ');

    if (order.status === 'upload_test') {
      title.textContent = 'Upload test saved';
      copy.textContent = 'The image upload was saved for admin review. No payment was taken.';
      stopped = true;
    } else if (order.status === 'paid_pending_review') {
      title.textContent = 'Payment received';
      copy.textContent = 'Your ad is awaiting review. The campaign starts after approval.';
    } else if (order.status === 'running') {
      title.textContent = 'Ad is running';
      copy.textContent = `Your ad is in rotation until ${new Date(order.campaignEndsAt).toLocaleString()}.`;
      document.querySelector('#delivery-row').hidden = false;
      document.querySelector('#booking-delivery').textContent = `${order.impressions} image loads · ${order.clicks} clicks · ${order.ctrPercent}% CTR`;
      stopped = true;
    } else if (order.status === 'rejected_refunded') {
      title.textContent = 'Refund completed';
      copy.textContent = 'Stripe confirmed the refund. The time for it to appear on the original payment method can vary.';
    } else if (order.status === 'rejected_refund_failed') {
      title.textContent = 'Refund needs attention';
      copy.textContent = 'The ad was not approved, but Stripe could not complete the refund. Please contact us.';
    } else if (order.status === 'rejected_refund_requested') {
      title.textContent = 'Ad not approved';
      copy.textContent = 'A refund has been submitted to Stripe. Your payment status below updates when Stripe confirms it.';
      stopped = true;
    } else if (order.status === 'awaiting_payment') {
      title.textContent = 'Complete checkout';
      copy.textContent = 'Payment has not been confirmed. Return to checkout from the original browser tab.';
    } else if (order.status === 'checkout_expired') {
      title.textContent = 'Checkout expired';
      copy.textContent = 'No payment was recorded. Start a new booking to try again.';
      stopped = true;
    } else if (order.status === 'payment_failed') {
      title.textContent = 'Payment not completed';
      copy.textContent = 'The payment did not complete. Please start a new booking.';
      stopped = true;
    } else if (order.status === 'ended') {
      title.textContent = 'Campaign ended';
      copy.textContent = `Your campaign ended on ${new Date(order.campaignEndsAt).toLocaleString()}. Final delivery: ${order.impressions} image loads and ${order.clicks} tracked clicks.`;
      document.querySelector('#delivery-row').hidden = false;
      document.querySelector('#booking-delivery').textContent = `${order.impressions} image loads · ${order.clicks} clicks · ${order.ctrPercent}% CTR`;
      stopped = true;
    } else {
      title.textContent = 'Booking received';
      copy.textContent = 'Your booking status is shown below.';
    }
  } catch {
    title.textContent = 'Booking not found';
    copy.textContent = 'This status link may be incomplete or expired. Please contact the site owner.';
    stopped = true;
  }
}
