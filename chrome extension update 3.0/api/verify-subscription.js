const corsMiddleware = require('../lib/cors');
const { getSubscriptionDetails, getInvoices } = require('../lib/stripe');
const { getUser, getUserByEmail } = require('../lib/firebase');
const { verifyToken } = require('../lib/auth');

// Plan pricing for display
const PLAN_PRICING = {
  pro: { amount: 29, interval: 'month' },
  premium: { amount: 79, interval: 'month' }
};

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    let userId = req.body.userId;
    let email = req.body.email;
    const includeDetails = req.body.includeDetails === true;

    // Also accept from auth token
    if (!userId && !email) {
      try {
        const decoded = await verifyToken(req);
        userId = decoded?.uid;
        email = decoded?.email;
      } catch (_) {}
    }

    if (!userId && !email) {
      return res.status(400).json({ error: 'User ID or email is required' });
    }

    // Get user from Firebase
    let user;
    if (userId) {
      user = await getUser(userId);
    } else {
      user = await getUserByEmail(email);
    }

    if (!user) {
      return res.status(200).json({
        active: false,
        status: 'none',
        plan: null,
        message: 'User not found'
      });
    }

    const subscription = user.subscription;

    // If no Stripe subscription, return Firebase status
    if (!subscription?.stripeSubscriptionId) {
      return res.status(200).json({
        active: false,
        status: subscription?.status || 'none',
        plan: subscription?.plan || null,
        currentPeriodEnd: subscription?.currentPeriodEnd || null
      });
    }

    // Verify with Stripe for accurate status
    try {
      const stripeSubscription = await getSubscriptionDetails(subscription.stripeSubscriptionId);
      
      const isActive = ['active', 'trialing'].includes(stripeSubscription.status);
      const plan = subscription.plan;
      const pricing = PLAN_PRICING[plan] || { amount: 0, interval: 'month' };
      
      // Build base response
      const response = {
        active: isActive,
        status: stripeSubscription.status,
        plan: plan,
        currentPeriodEnd: new Date(stripeSubscription.current_period_end * 1000).toISOString(),
        currentPeriodStart: new Date(stripeSubscription.current_period_start * 1000).toISOString(),
        cancelAtPeriodEnd: stripeSubscription.cancel_at_period_end,
        maxLiveAccounts: plan === 'premium' ? 5 : (plan === 'pro' ? 1 : 0),
        // Billing info
        billingAmount: pricing.amount,
        billingInterval: pricing.interval,
        created: new Date(stripeSubscription.created * 1000).toISOString()
      };

      // Add payment method details if available
      const paymentMethod = stripeSubscription.default_payment_method;
      if (paymentMethod && typeof paymentMethod === 'object') {
        response.paymentMethod = {
          type: paymentMethod.type,
          brand: paymentMethod.card?.brand || null,
          last4: paymentMethod.card?.last4 || null,
          expMonth: paymentMethod.card?.exp_month || null,
          expYear: paymentMethod.card?.exp_year || null
        };
      }

      // If detailed info requested, include invoices
      if (includeDetails && subscription.stripeCustomerId) {
        try {
          const invoices = await getInvoices(subscription.stripeCustomerId, 5);
          response.invoices = invoices.map(inv => ({
            id: inv.id,
            number: inv.number,
            status: inv.status,
            amount: inv.amount_paid / 100,
            currency: inv.currency,
            date: new Date(inv.created * 1000).toISOString(),
            pdfUrl: inv.invoice_pdf,
            hostedUrl: inv.hosted_invoice_url
          }));
        } catch (invErr) {
          console.error('Failed to fetch invoices:', invErr);
          response.invoices = [];
        }
      }

      res.status(200).json(response);
    } catch (stripeError) {
      // If Stripe fails, use cached Firebase data
      console.error('Stripe verification failed:', stripeError);
      res.status(200).json({
        active: ['active', 'trialing'].includes(subscription.status),
        status: subscription.status,
        plan: subscription.plan,
        currentPeriodEnd: subscription.currentPeriodEnd,
        cached: true
      });
    }

  } catch (error) {
    console.error('Verify subscription error:', error);
    res.status(500).json({ error: error.message });
  }
}

module.exports = corsMiddleware(handler);
