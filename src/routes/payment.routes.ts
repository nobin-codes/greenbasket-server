
import { Router } from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();

const CLIENT_URL = (
  process.env.CLIENT_URL || "http://localhost:3000"
).replace(/\/$/, "");

const SERVER_URL = (
  process.env.SERVER_URL || "http://localhost:5000"
).replace(/\/$/, "");

function getGatewayUrls() {
  const live = process.env.SSLCOMMERZ_IS_LIVE === "true";

  return {
    initiate: live
      ? "https://securepay.sslcommerz.com/gwprocess/v4/api.php"
      : "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
    validate: live
      ? "https://securepay.sslcommerz.com/validator/api/validationserverAPI.php"
      : "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
  };
}

function getCredentials() {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;

  if (!storeId || !storePassword) {
    throw new Error("SSLCommerz credentials are not configured.");
  }

  return { storeId, storePassword };
}

async function validateTransaction(valId: string) {
  const credentials = getCredentials();
  const urls = getGatewayUrls();

  const params = new URLSearchParams({
    val_id: valId,
    store_id: credentials.storeId,
    store_passwd: credentials.storePassword,
    format: "json",
  });

  const response = await fetch(`${urls.validate}?${params.toString()}`, {
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error("SSLCommerz validation request failed.");
  }

  return (await response.json()) as {
    status?: string;
    tran_id?: string;
    val_id?: string;
    amount?: string;
    currency?: string;
    tran_date?: string;
    risk_level?: string;
  };
}

// Restore reserved inventory only once for an unpaid order.
async function restoreOrderStock(
  orderId: string,
  reason: string,
) {
  const order = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentMethod: "sslcommerz",
      paymentStatus: "unpaid",
      status: "pending",
    },
    {
      $set: {
        paymentStatus: "failed",
        status: "cancelled",
        paymentFailureReason: reason,
      },
    },
    { new: true },
  );

  if (!order) return;

  for (const item of order.items) {
    await Product.updateOne(
      { _id: item.product },
      {
        $inc: {
          stock: item.quantity,
          salesCount: -item.quantity,
        },
      },
    );
  }
}

async function handleSuccessfulPayment(
  valId: string,
  tranId: string,
) {
  const validation = await validateTransaction(valId);

  if (
    !["VALID", "VALIDATED"].includes(validation.status || "") ||
    validation.tran_id !== tranId ||
    (validation.val_id && validation.val_id !== valId)
  ) {
    throw new Error("Payment validation failed.");
  }

  const order = await Order.findOne({
    transactionId: tranId,
    paymentMethod: "sslcommerz",
  });

  if (!order) {
    throw new Error("Payment order not found.");
  }

  const paidAmount = Number(validation.amount);
  const orderAmount = Number(order.total);

  if (
    !Number.isFinite(paidAmount) ||
    !Number.isFinite(orderAmount) ||
    Math.abs(paidAmount - orderAmount) > 0.01 ||
    validation.currency !== "BDT"
  ) {
    throw new Error("Payment amount or currency does not match.");
  }

  if (Number(validation.risk_level) === 1) {
    throw new Error("Payment requires additional risk verification.");
  }

  // Repeated callbacks must not update an already paid order.
  if (order.paymentStatus === "paid") {
    return order;
  }

  if (
    order.paymentStatus !== "unpaid" ||
    order.status !== "pending"
  ) {
    throw new Error("This order is no longer awaiting payment.");
  }

  const parsedDate = validation.tran_date
    ? new Date(validation.tran_date)
    : new Date();

  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: "unpaid",
      status: "pending",
      paymentMethod: "sslcommerz",
    },
    {
      $set: {
        paymentStatus: "paid",
        transactionId: tranId,
        paymentCompletedAt: Number.isNaN(parsedDate.getTime())
          ? new Date()
          : parsedDate,
        paymentFailureReason: "",
      },
    },
    { new: true },
  );

  if (!updatedOrder) {
    const latestOrder = await Order.findById(order._id);

    if (latestOrder?.paymentStatus === "paid") {
      return latestOrder;
    }

    throw new Error("Unable to confirm payment for this order.");
  }

  return updatedOrder;
}

// Initiate payment for an existing customer order.
router.post("/initiate/:orderId", requireAuth, async (req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const { orderId } = req.params;

    if (!mongoose.isValidObjectId(orderId)) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID.",
      });
      return;
    }

    const order = await Order.findOne({
      _id: orderId,
      customerId: session.user.id,
      paymentMethod: "sslcommerz",
      paymentStatus: "unpaid",
      status: "pending",
    });

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Pending online payment order not found.",
      });
      return;
    }

    if (
      !Number.isFinite(Number(order.total)) ||
      Number(order.total) < 10 ||
      Number(order.total) > 500000
    ) {
      res.status(400).json({
        success: false,
        message: "SSLCommerz supports payments from BDT 10 to BDT 500,000.",
      });
      return;
    }

    const credentials = getCredentials();
    const urls = getGatewayUrls();

    const tranId =
      order.transactionId ||
      `GB${Date.now()}${order._id.toString().slice(-8)}`;

    order.transactionId = tranId;
    await order.save();

    const data = new URLSearchParams({
      store_id: credentials.storeId,
      store_passwd: credentials.storePassword,
      total_amount: Number(order.total).toFixed(2),
      currency: "BDT",
      tran_id: tranId,
      product_category: "grocery",
      product_name: "GreenBasket Grocery Order",
      product_profile: "general",
      shipping_method: "Courier",
      success_url: `${SERVER_URL}/api/payments/success`,
      fail_url: `${SERVER_URL}/api/payments/fail`,
      cancel_url: `${SERVER_URL}/api/payments/cancel`,
      ipn_url: `${SERVER_URL}/api/payments/ipn`,
      cus_name: order.customerName,
      cus_email: order.customerEmail || "customer@example.com",
      cus_add1: order.address,
      cus_city: order.city,
      cus_postcode: order.postalCode || "0000",
      cus_country: "Bangladesh",
      cus_phone: order.phone,
      ship_name: order.customerName,
      ship_add1: order.address,
      ship_city: order.city,
      ship_postcode: order.postalCode || "0000",
      ship_country: "Bangladesh",
    });

    const response = await fetch(urls.initiate, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: data,
      signal: AbortSignal.timeout(20000),
    });

    const result = (await response.json()) as {
      status?: string;
      GatewayPageURL?: string;
      failedreason?: string;
    };

    if (
      !response.ok ||
      result.status !== "SUCCESS" ||
      !result.GatewayPageURL
    ) {
      throw new Error(
        result.failedreason || "Unable to start SSLCommerz payment.",
      );
    }

    res.json({
      success: true,
      data: {
        paymentUrl: result.GatewayPageURL,
        orderId: order._id,
      },
    });
  } catch (error) {
    next(error);
  }
});

// SSLCommerz successful payment callback.
router.post("/success", async (req, res) => {
  try {
    const valId = String(req.body?.val_id || "");
    const tranId = String(req.body?.tran_id || "");

    if (!valId || !tranId) {
      res.redirect(`${CLIENT_URL}/checkout?payment=failed`);
      return;
    }

    const order = await handleSuccessfulPayment(valId, tranId);

    res.redirect(
      `${CLIENT_URL}/checkout?payment=success&orderId=${encodeURIComponent(
        String(order._id),
      )}`,
    );
  } catch (error) {
    console.error("SSLCommerz success callback:", error);

    res.redirect(
      `${CLIENT_URL}/checkout?payment=verification_failed`,
    );
  }
});

// SSLCommerz failed payment callback.
router.post("/fail", async (req, res) => {
  try {
    const tranId = String(req.body?.tran_id || "");

    if (tranId) {
      const order = await Order.findOne({
        transactionId: tranId,
        paymentMethod: "sslcommerz",
      });

      if (order) {
        await restoreOrderStock(
          String(order._id),
          "SSLCommerz payment failed.",
        );
      }
    }

    res.redirect(`${CLIENT_URL}/checkout?payment=failed`);
  } catch (error) {
    console.error("SSLCommerz failure callback:", error);
    res.redirect(`${CLIENT_URL}/checkout?payment=failed`);
  }
});

// SSLCommerz cancelled payment callback.
router.post("/cancel", async (req, res) => {
  try {
    const tranId = String(req.body?.tran_id || "");

    if (tranId) {
      const order = await Order.findOne({
        transactionId: tranId,
        paymentMethod: "sslcommerz",
      });

      if (order) {
        await restoreOrderStock(
          String(order._id),
          "Customer cancelled the SSLCommerz payment.",
        );
      }
    }

    res.redirect(`${CLIENT_URL}/checkout?payment=cancelled`);
  } catch (error) {
    console.error("SSLCommerz cancellation callback:", error);
    res.redirect(`${CLIENT_URL}/checkout?payment=cancelled`);
  }
});

// Server-to-server Instant Payment Notification.
router.post("/ipn", async (req, res) => {
  try {
    const valId = String(req.body?.val_id || "");
    const tranId = String(req.body?.tran_id || "");

    if (!valId || !tranId) {
      res.status(400).send("Invalid notification.");
      return;
    }

    await handleSuccessfulPayment(valId, tranId);

    res.status(200).send("IPN processed.");
  } catch (error) {
    console.error("SSLCommerz IPN:", error);
    res.status(400).send("Payment notification could not be verified.");
  }
});

export default router;
