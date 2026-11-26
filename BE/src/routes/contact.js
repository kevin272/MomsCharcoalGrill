const express = require("express");
const router = express.Router();
const Contact = require("../models/ContactMessage");
const { authenticateToken, requirePermission, publicSubmitRateLimit } = require("../middlewares/auth");

const clean = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const { sendResponse, sendError } = require("../utils/response");

// ✅ Public: Submit contact form
router.post("/", publicSubmitRateLimit, async (req, res) => {
  try {
    const name = clean(req.body?.name, 200);
    const email = clean(req.body?.email, 254);
    const number = clean(req.body?.number, 50);
    const subject = clean(req.body?.subject, 300);
    const message = clean(req.body?.message, 5000);

    if (!name || !email || !subject || !message) {
      return sendError(res, 400, "All required fields must be filled.");
    }
    if (!EMAIL_RE.test(email)) {
      return sendError(res, 400, "Please enter a valid email address.");
    }

    const contact = new Contact({
      name,
      email,
      number,
      subject,
      message,
    });

    await contact.save();
    sendResponse(res, { id: contact._id }, "Message submitted successfully", 201);
  } catch (err) {
    sendError(res, 500, "Error submitting message", err.message);
  }
});

// ✅ Admin: List all messages
router.get(
  "/list",
  authenticateToken,
  requirePermission("manage-messages"),
  async (req, res) => {
    try {
      const messages = await Contact.find().sort({ createdAt: -1 });
      sendResponse(res, messages, "Messages retrieved successfully");
    } catch (err) {
      sendError(res, 500, "Error fetching messages", err.message);
    }
  }
);

// ✅ Admin: Mark as read/replied
router.put(
  "/:id/status",
  authenticateToken,
  requirePermission("manage-messages"),
  async (req, res) => {
    try {
      const { status } = req.body;
      const validStatuses = ["new", "read", "replied"];
      if (!validStatuses.includes(status)) {
        return sendError(res, 400, "Invalid status value");
      }

      const contact = await Contact.findByIdAndUpdate(
        req.params.id,
        { status },
        { new: true }
      );

      if (!contact) return sendError(res, 404, "Message not found");
      sendResponse(res, contact, "Message status updated");
    } catch (err) {
      sendError(res, 500, "Error updating message", err.message);
    }
  }
);

// ✅ Admin: Delete message
router.delete(
  "/:id",
  authenticateToken,
  requirePermission("manage-messages"),
  async (req, res) => {
    try {
      const contact = await Contact.findByIdAndDelete(req.params.id);
      if (!contact) return sendError(res, 404, "Message not found");
      sendResponse(res, null, "Message deleted successfully");
    } catch (err) {
      sendError(res, 500, "Error deleting message", err.message);
    }
  }
);

module.exports = router;
