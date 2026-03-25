const { verifyWebhookSignature, getSubscription } = require('../../lib/stripe');
const { 
  getUserByStripeCustomerId, 
  updateUserSubscription, 
  recordPaymentFailure,
  cancelSubscription,
  pauseSubscription,
  logSubscriptionEvent 
} = require('../../lib/firebase');

// Disable body parsing for webhook (need raw body for signature verification)
const config = {
  api: {
    bodyParser: false
  }
};

async function getRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let event;

  try {
    const rawBody = await getRawBody(req);
    const signature = req.headers['stripe-signature'];

    if (!signature) {
      return res.status(400).json({ error: 'Missing stripe-signature header' });
    }

    event = verifyWebhookSignature(rawBody, signature);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: `Webhook Error: ${err.message}` });
  }

  // Handle the event
  try {
    switch (event.type) {
      case 'checkout.session.completed':
        await handleCheckoutComplete(event.data.object);
        break;

      case 'customer.subscription.created':
        await handleSubscriptionCreated(event.data.object);
        break;

      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(event.data.object);
        break;

      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event.data.object);
        break;

      case 'customer.subscription.paused':
        await handleSubscriptionPaused(event.data.object);
        break;

      case 'customer.subscription.resumed':
        await handleSubscriptionResumed(event.data.object);
        break;

      case 'invoice.payment_succeeded':
        await handlePaymentSucceeded(event.data.object);
        break;

      case 'invoice.payment_failed':
        await handlePaymentFailed(event.data.object);
        break;

      case 'customer.subscription.trial_will_end':
        await handleTrialWillEnd(event.data.object);
        break;

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    res.status(200).json({ received: true });
  } catch (error) {
    console.error('Webhook handler error:', error);
    res.status(500).json({ error: error.message });
  }
}

async function handleCheckoutComplete(session) {
  console.log('Checkout completed:', session.id);
  // Most logic is in payment-success.js, but log for redundancy
  const userId = session.metadata?.userId;
  if (userId) {
    await logSubscriptionEvent(userId, {
      type: 'checkout_completed',
      data: { sessionId: session.id }
    });
  }
}

async function handleSubscriptionCreated(subscription) {
  console.log('Subscription created:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) {
    console.error('User not found for customer:', subscription.customer);
    return;
  }

  const plan = subscription.metadata?.plan || 'pro';
  
  await updateUserSubscription(user.id, {
    status: subscription.status,
    plan: plan,
    stripeCustomerId: subscription.customer,
    stripeSubscriptionId: subscription.id,
    currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString()
  });

  await logSubscriptionEvent(user.id, {
    type: 'subscription_created',
    data: { subscriptionId: subscription.id, plan }
  });
}

async function handleSubscriptionUpdated(subscription) {
  console.log('Subscription updated:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) return;

  await updateUserSubscription(user.id, {
    status: subscription.status,
    plan: subscription.metadata?.plan || user.subscription?.plan || 'pro',
    stripeCustomerId: subscription.customer,
    stripeSubscriptionId: subscription.id,
    currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString(),
    cancelAtPeriodEnd: subscription.cancel_at_period_end
  });

  await logSubscriptionEvent(user.id, {
    type: 'subscription_updated',
    data: { 
      status: subscription.status,
      cancelAtPeriodEnd: subscription.cancel_at_period_end
    }
  });
}

async function handleSubscriptionDeleted(subscription) {
  console.log('Subscription deleted:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) return;

  await cancelSubscription(user.id);
  
  await logSubscriptionEvent(user.id, {
    type: 'subscription_deleted',
    data: { subscriptionId: subscription.id }
  });
}

async function handleSubscriptionPaused(subscription) {
  console.log('Subscription paused:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) return;

  await pauseSubscription(user.id);
  
  await logSubscriptionEvent(user.id, {
    type: 'subscription_paused',
    data: { subscriptionId: subscription.id }
  });
}

async function handleSubscriptionResumed(subscription) {
  console.log('Subscription resumed:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) return;

  await updateUserSubscription(user.id, {
    status: subscription.status,
    plan: subscription.metadata?.plan || user.subscription?.plan,
    stripeCustomerId: subscription.customer,
    stripeSubscriptionId: subscription.id,
    currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString()
  });

  await logSubscriptionEvent(user.id, {
    type: 'subscription_resumed',
    data: { subscriptionId: subscription.id }
  });
}

async function handlePaymentSucceeded(invoice) {
  console.log('Payment succeeded:', invoice.id);
  
  if (invoice.subscription) {
    const user = await getUserByStripeCustomerId(invoice.customer);
    if (!user) return;

    // Reset any payment failure flags
    const subscription = await getSubscription(invoice.subscription);
    
    await updateUserSubscription(user.id, {
      status: 'active',
      plan: user.subscription?.plan,
      stripeCustomerId: invoice.customer,
      stripeSubscriptionId: invoice.subscription,
      currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString()
    });

    await logSubscriptionEvent(user.id, {
      type: 'payment_succeeded',
      data: { 
        invoiceId: invoice.id,
        amount: invoice.amount_paid
      }
    });
  }
}

async function handlePaymentFailed(invoice) {
  console.log('Payment failed:', invoice.id);
  
  const user = await getUserByStripeCustomerId(invoice.customer);
  if (!user) return;

  await recordPaymentFailure(user.id, {
    reason: invoice.last_payment_error?.message || 'Payment failed',
    invoiceId: invoice.id,
    attemptCount: invoice.attempt_count
  });

  await logSubscriptionEvent(user.id, {
    type: 'payment_failed',
    data: { 
      invoiceId: invoice.id,
      reason: invoice.last_payment_error?.message,
      attemptCount: invoice.attempt_count
    }
  });
}

async function handleTrialWillEnd(subscription) {
  console.log('Trial will end:', subscription.id);
  
  const user = await getUserByStripeCustomerId(subscription.customer);
  if (!user) return;

  await logSubscriptionEvent(user.id, {
    type: 'trial_will_end',
    data: { 
      subscriptionId: subscription.id,
      trialEnd: new Date(subscription.trial_end * 1000).toISOString()
    }
  });
}

module.exports = handler;
module.exports.config = config;
