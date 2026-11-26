// src/routes/orders.js
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const Order = require('../models/Order');
const MenuItem = require('../models/MenuItem');
const Setting = require('../models/Setting');
const {
  sendOrderReceipt,
  sendOrderNotification,
  sendOrderPaid,
  sendOrderCompleted,
} = require('../utils/mailer');
const { authenticateToken, publicSubmitRateLimit } = require('../middlewares/auth');

const ORDER_STATUSES = Order.schema.path('status')?.enumValues || [];
const MAX_ITEMS = 100;
const MAX_QTY = 1000;
const MAX_UNIT_PRICE = 10000;

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isObjectId = (v) => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

const DELIVERY_FEE_KEY = 'deliveryFee';
const DEFAULT_DELIVERY_FEE = 50;
const DELIVERY_CACHE_TTL = 60 * 1000; // 1 minute
let deliveryFeeCache = { value: DEFAULT_DELIVERY_FEE, ts: 0 };

async function getDeliveryFee() {
  const now = Date.now();
  if (deliveryFeeCache.ts && now - deliveryFeeCache.ts < DELIVERY_CACHE_TTL) {
    return deliveryFeeCache.value;
  }

  try {
    const doc = await Setting.findOne({ key: DELIVERY_FEE_KEY });
    const feeValue = Number(doc?.value);
    const fee = Number.isFinite(feeValue) && feeValue >= 0 ? feeValue : DEFAULT_DELIVERY_FEE;
    deliveryFeeCache = { value: fee, ts: now };
    return fee;
  } catch (err) {
    // fall back to cached/default without blocking orders
    return deliveryFeeCache.value ?? DEFAULT_DELIVERY_FEE;
  }
}

// -------------------- LIST --------------------
router.get('/', authenticateToken, async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      Order.find().sort({ createdAt: -1 }).skip(skip).limit(limit),
      Order.countDocuments(),
    ]);

    res.json({ success: true, data: items, page, total, pages: Math.ceil(total / limit) });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// -------------------- GET ONE --------------------
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await Order.findById(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: item });
  } catch (e) {
    res.status(500).json({ success: false, message: e.message });
  }
});

// -------------------- CREATE --------------------
// Admin-only manual order creation. Public customers use /checkout.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { items, customer, paymentMode, notes, totals, delivery, status } = req.body || {};
    const item = await Order.create({ items, customer, paymentMode, notes, totals, delivery, status });
    res.status(201).json({ success: true, data: item });
  } catch (e) {
    res.status(400).json({ success: false, message: e.message });
  }
});

// -------------------- UPDATE + EMAIL HOOKS --------------------
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const current = await Order.findById(req.params.id);
    if (!current) return res.status(404).json({ success: false, message: 'Not found' });

    // Admins may only change workflow fields, never customer details or prices
    const update = {};
    if (req.body?.status !== undefined) {
      if (typeof req.body.status !== 'string' || (ORDER_STATUSES.length && !ORDER_STATUSES.includes(req.body.status))) {
        return res.status(400).json({ success: false, message: 'Invalid status' });
      }
      update.status = req.body.status;
    }
    if (req.body?.notes !== undefined) update.notes = str(req.body.notes, 2000);

    const prevStatus = current.status;
    const next = await Order.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });

    // Email triggers on status transitions
    if (prevStatus !== next.status) {
      const s = String(next.status).toLowerCase();
      if (s === 'paid') {
        sendOrderPaid({ order: next }).catch(console.error);
      }
      if (s === 'completed' || s === 'delivered') {
        sendOrderCompleted({ order: next }).catch(console.error);
      }
    }

    res.json({ success: true, data: next });
  } catch (e) {
    res.status(400).json({ success: false, message: e.message });
  }
});

// -------------------- DELETE --------------------
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await Order.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, message: 'Deleted' });
  } catch (e) {
    res.status(400).json({ success: false, message: e.message });
  }
});

// -------------------- CHECKOUT + RECEIPT EMAIL --------------------
router.post('/checkout', publicSubmitRateLimit, async (req, res) => {
  try {
    const { items = [], customer, paymentMode = 'COD', notes = '', delivery: deliveryInput } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'No items provided' });
    }
    if (items.length > MAX_ITEMS) {
      return res.status(400).json({ success: false, message: 'Too many items in one order' });
    }
    if (!customer || !str(customer.name) || !str(customer.phone)) {
      return res.status(400).json({ success: false, message: 'Customer details are required' });
    }
    const customerEmail = str(customer.email, 254);
    if (customerEmail && !EMAIL_RE.test(customerEmail)) {
      return res.status(400).json({ success: false, message: 'Invalid email address' });
    }

    // Normalize/sanitize paymentMode into a valid string
    const normalizedMode = typeof paymentMode === 'string'
      ? String(paymentMode).toUpperCase().trim()
      : '';
    const safePaymentMode = ['COD', 'PAY_TO_CALL'].includes(normalizedMode)
      ? normalizedMode
      : 'COD';
    const rawDeliveryMethod = deliveryInput?.method || req.body?.deliveryMethod || req.body?.fulfillmentMethod;
    const normalizedDeliveryMethod = typeof rawDeliveryMethod === 'string'
      ? String(rawDeliveryMethod).toLowerCase().trim()
      : '';
    const deliveryMethod = normalizedDeliveryMethod === 'pickup' ? 'pickup' : 'delivery';

    const orderItems = [];
    let subtotal = 0;
    for (const item of items) {
      if (!item || typeof item !== 'object') {
        return res.status(400).json({ success: false, message: 'Invalid item' });
      }
      const qty = Math.max(parseInt(item.qty) || 1, 1);
      if (qty > MAX_QTY) {
        return res.status(400).json({ success: false, message: 'Quantity too large' });
      }
      let menuItemId, name, price, image = '';
      const extra = str(item.extra || item.selection || '', 2000);
      const rawSelections = Array.isArray(item.items) ? item.items : (Array.isArray(item.selectedItems) ? item.selectedItems : []);

      const selections = rawSelections.map((sel, idx) => {
        const sQty = Math.max(parseInt(sel.qty || sel.quantity || 0) || 0, 0);
        const extras = Array.isArray(sel.extras) ? sel.extras.filter(Boolean).map(String) : [];
        return {
          menuItem: isObjectId(sel.menuItem) ? sel.menuItem : (isObjectId(sel.id) ? sel.id : undefined),
          name: str(sel.name, 200) || `Item ${idx + 1}`,
          qty: Math.min(sQty, MAX_QTY),
          extras: extras.slice(0, 20).map((e) => e.slice(0, 100)),
        };
      });
      const selectionSummary = selections.length
        ? selections.map((s) => {
            const e = s.extras?.length ? ` (${s.extras.join(', ')})` : '';
            return `${s.name} x${s.qty}${e}`;
          }).join(' | ')
        : extra;

      const doc = isObjectId(item.menuItem) ? await MenuItem.findById(item.menuItem) : null;
      if (doc) {
        // Trusted: price comes from the database, not the browser
        menuItemId = doc._id; name = doc.name; price = Number(doc.price) || 0; image = doc.image || '';
      } else {
        // Items without a DB record (catering packages, static hot dishes). Their
        // price still comes from the client, so bound it; staff confirm before payment.
        price = Number(item.price);
        if (!Number.isFinite(price) || price < 0 || price > MAX_UNIT_PRICE) {
          return res.status(400).json({ success: false, message: 'Invalid item price' });
        }
        menuItemId = new mongoose.Types.ObjectId();
        name = str(item.name, 200); image = str(item.image, 1000);
        if (!name) return res.status(400).json({ success: false, message: 'Item name is required' });
      }

      subtotal += price * qty;
      orderItems.push({ menuItem: menuItemId, name, price, qty, image, extra, selections, selectionSummary });
    }

    const gst = Math.round(subtotal * 0.1);
    const configuredDeliveryFee = await getDeliveryFee();
    const deliveryFee = subtotal > 0 && deliveryMethod !== 'pickup' ? configuredDeliveryFee : 0;
    const grandTotal = subtotal + gst + deliveryFee;
    const totals = { subtotal, gst, delivery: deliveryFee, grandTotal };

    const customerDoc = {
      name: str(customer.name, 200),
      phone: str(customer.phone, 50),
      email: customerEmail,
      address: str(customer.address, 500),
    };

    const order = await Order.create({
      items: orderItems,
      customer: customerDoc,
      delivery: { method: deliveryMethod },
      paymentMode: safePaymentMode, // ✅ string, not a schema object
      totals,
      notes: str(notes, 2000),
      status: 'new',
    });

    sendOrderReceipt({ order }).catch(console.error);
    sendOrderNotification({ order }).catch(console.error);
    res.status(201).json({ success: true, data: order });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: 'Unable to checkout' });
  }
});


module.exports = router;
