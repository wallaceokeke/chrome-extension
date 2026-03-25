const { getCheckoutSession } = require('../lib/stripe');
const { updateUserSubscription, logSubscriptionEvent } = require('../lib/firebase');

async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { session_id } = req.query;

    if (!session_id) {
      return res.status(400).send(generateErrorPage('Session ID is required'));
    }

    // Get checkout session from Stripe
    const session = await getCheckoutSession(session_id);

    if (session.payment_status !== 'paid') {
      return res.status(400).send(generateErrorPage('Payment not completed'));
    }

    const userId = session.metadata.userId;
    const plan = session.metadata.plan;
    const subscription = session.subscription;

    // Update user subscription in Firebase
    await updateUserSubscription(userId, {
      status: subscription.status,
      plan: plan,
      stripeCustomerId: session.customer.id,
      stripeSubscriptionId: subscription.id,
      currentPeriodEnd: new Date(subscription.current_period_end * 1000).toISOString(),
      cancelAtPeriodEnd: false
    });

    // Log the event
    await logSubscriptionEvent(userId, {
      type: 'subscription_created',
      data: {
        plan,
        subscriptionId: subscription.id,
        amount: session.amount_total
      }
    });

    // Return success page that communicates with extension
    res.status(200).send(generateSuccessPage(plan, userId));

  } catch (error) {
    console.error('Payment success error:', error);
    res.status(500).send(generateErrorPage(error.message));
  }
}

function generateSuccessPage(plan, userId) {
  return `
<!DOCTYPE html>
<html>
<head>
  <title>Payment Successful - Proffy</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      color: white;
    }
    .container {
      text-align: center;
      padding: 40px;
      background: rgba(255,255,255,0.1);
      border-radius: 20px;
      backdrop-filter: blur(10px);
      max-width: 500px;
    }
    .success-icon {
      width: 80px;
      height: 80px;
      background: #00c853;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 24px;
      font-size: 40px;
    }
    h1 { margin-bottom: 16px; color: #00c853; }
    p { color: #ccc; margin-bottom: 24px; line-height: 1.6; }
    .plan-badge {
      display: inline-block;
      background: linear-gradient(135deg, #667eea, #764ba2);
      padding: 8px 24px;
      border-radius: 20px;
      font-weight: bold;
      text-transform: uppercase;
      margin-bottom: 24px;
    }
    .info { font-size: 14px; color: #888; }
  </style>
</head>
<body>
  <div class="container">
    <div class="success-icon">✓</div>
    <h1>Payment Successful!</h1>
    <div class="plan-badge">${plan} Plan</div>
    <p>Your subscription is now active. You can close this window and return to the extension.</p>
    <p class="info">Your live trading features are now enabled.</p>
  </div>
  <script>
    // Try to communicate with the extension
    if (window.opener) {
      window.opener.postMessage({
        type: 'PROFFY_PAYMENT_SUCCESS',
        plan: '${plan}',
        userId: '${userId}'
      }, '*');
    }
    
    // Auto-close after 5 seconds
    setTimeout(() => {
      window.close();
    }, 5000);
  </script>
</body>
</html>
  `;
}

function generateErrorPage(message) {
  return `
<!DOCTYPE html>
<html>
<head>
  <title>Payment Error - Proffy</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      color: white;
    }
    .container {
      text-align: center;
      padding: 40px;
      background: rgba(255,255,255,0.1);
      border-radius: 20px;
      backdrop-filter: blur(10px);
      max-width: 500px;
    }
    .error-icon {
      width: 80px;
      height: 80px;
      background: #ff5252;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 24px;
      font-size: 40px;
    }
    h1 { margin-bottom: 16px; color: #ff5252; }
    p { color: #ccc; margin-bottom: 24px; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="container">
    <div class="error-icon">✕</div>
    <h1>Payment Error</h1>
    <p>${message}</p>
    <p>Please try again or contact support.</p>
  </div>
</body>
</html>
  `;
}

module.exports = handler;
