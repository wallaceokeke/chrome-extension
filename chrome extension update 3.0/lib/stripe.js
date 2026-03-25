const Stripe = require('stripe');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Price IDs from environment – will be auto-created when empty
const PRICE_IDS = {
  pro: process.env.STRIPE_PRO_PRICE_ID || null,
  premium: process.env.STRIPE_PREMIUM_PRICE_ID || null
};

// Plan definitions used when auto-creating products in Stripe
const PLAN_DEFS = {
  pro:     { name: 'BTEP Pro',     amount: 2900, description: 'Pro – 1 live account' },
  premium: { name: 'BTEP Premium', amount: 7900, description: 'Premium – 5 live accounts' }
};

/**
 * Lazily ensure a Stripe Price ID exists for the given plan.
 * If STRIPE_<PLAN>_PRICE_ID is set in env, use it.
 * Otherwise create a Product + recurring Price and cache the ID.
 */
async function ensurePriceId(plan) {
  if (PRICE_IDS[plan]) return PRICE_IDS[plan];

  const def = PLAN_DEFS[plan];
  if (!def) throw new Error(`Unknown plan: ${plan}`);

  // Check if we already have a product with this name
  const products = await stripe.products.list({ limit: 100 });
  let product = products.data.find(p => p.name === def.name && p.active);
  if (!product) {
    product = await stripe.products.create({
      name: def.name,
      description: def.description
    });
    console.log(`Created Stripe product: ${product.id} (${def.name})`);
  }

  // Look for an existing active price matching amount + interval
  const prices = await stripe.prices.list({ product: product.id, active: true, limit: 10 });
  let price = prices.data.find(p => p.unit_amount === def.amount && p.recurring?.interval === 'month');
  if (!price) {
    price = await stripe.prices.create({
      product: product.id,
      unit_amount: def.amount,
      currency: 'usd',
      recurring: { interval: 'month' }
    });
    console.log(`Created Stripe price: ${price.id} ($${def.amount / 100}/mo)`);
  }

  PRICE_IDS[plan] = price.id;
  return price.id;
}

// Create or get Stripe customer
async function getOrCreateCustomer(email, userId) {
  // Search for existing customer
  const customers = await stripe.customers.list({
    email: email,
    limit: 1
  });

  if (customers.data.length > 0) {
    return customers.data[0];
  }

  // Create new customer
  return await stripe.customers.create({
    email: email,
    metadata: {
      userId: userId
    }
  });
}

// Create checkout session
async function createCheckoutSession(customerId, plan, userId, overrides = {}) {
  const priceId = await ensurePriceId(plan);

  const sessionParams = {
    customer: customerId,
    payment_method_types: ['card'],
    line_items: [
      {
        price: priceId,
        quantity: 1
      }
    ],
    mode: 'subscription',
    success_url: overrides.successUrl
      || `${process.env.SUCCESS_URL}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: overrides.cancelUrl
      || process.env.CANCEL_URL,
    metadata: {
      userId: userId,
      plan: plan
    },
    subscription_data: {
      metadata: {
        userId: userId,
        plan: plan
      }
    },
    allow_promotion_codes: true
  };

  const session = await stripe.checkout.sessions.create(sessionParams);
  return session;
}

// Create customer portal session
async function createPortalSession(customerId, returnUrl) {
  return await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl
  });
}

// Get subscription details
async function getSubscription(subscriptionId) {
  return await stripe.subscriptions.retrieve(subscriptionId);
}

// Cancel subscription
async function cancelSubscription(subscriptionId, immediately = false) {
  if (immediately) {
    return await stripe.subscriptions.cancel(subscriptionId);
  }
  
  return await stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: true
  });
}

// Pause subscription (using pause_collection)
async function pauseSubscription(subscriptionId) {
  return await stripe.subscriptions.update(subscriptionId, {
    pause_collection: {
      behavior: 'mark_uncollectible'
    }
  });
}

// Resume subscription
async function resumeSubscription(subscriptionId) {
  return await stripe.subscriptions.update(subscriptionId, {
    pause_collection: null,
    cancel_at_period_end: false
  });
}

// Verify webhook signature
function verifyWebhookSignature(payload, signature) {
  return stripe.webhooks.constructEvent(
    payload,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET
  );
}

// Get checkout session
async function getCheckoutSession(sessionId) {
  return await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ['subscription', 'customer']
  });
}

// Get detailed subscription with expanded data
async function getSubscriptionDetails(subscriptionId) {
  return await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['default_payment_method', 'latest_invoice']
  });
}

// Get customer payment methods
async function getPaymentMethod(paymentMethodId) {
  if (!paymentMethodId) return null;
  return await stripe.paymentMethods.retrieve(paymentMethodId);
}

// Get customer invoices
async function getInvoices(customerId, limit = 10) {
  const invoices = await stripe.invoices.list({
    customer: customerId,
    limit: limit
  });
  return invoices.data;
}

module.exports = {
  stripe,
  PRICE_IDS,
  ensurePriceId,
  getOrCreateCustomer,
  createCheckoutSession,
  createPortalSession,
  getSubscription,
  getSubscriptionDetails,
  getPaymentMethod,
  getInvoices,
  cancelSubscription,
  pauseSubscription,
  resumeSubscription,
  verifyWebhookSignature,
  getCheckoutSession
};
