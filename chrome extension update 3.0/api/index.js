const corsMiddleware = require('../lib/cors');

async function handler(req, res) {
  res.status(200).json({
    name: 'Proffy API',
    version: '1.0.0',
    status: 'running',
    endpoints: [
      'POST /api/create-checkout-session',
      'POST /api/create-portal-session',
      'POST /api/verify-subscription',
      'GET  /api/payment-success',
      'POST /api/cancel-subscription',
      'POST /api/webhooks/stripe'
    ]
  });
}

module.exports = corsMiddleware(handler);
