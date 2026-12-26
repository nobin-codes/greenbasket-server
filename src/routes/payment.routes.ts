
import { Router } from "express";
import mongoose from "mongoose";
import Stripe from "stripe";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";

const router = Router();

const CLIENT_URL = (
  process.env.CLIENT_URL || "http://localhost:3000"
).replace(/\/$/, "");

let stripeClient: Stripe | null = null;

function getStripe(): Stripe {
  const secretKey = process.env.STRIPE_SECRET_KEY;

  if (!secretKey) {
    throw new Error("Stripe secret key is not configured.");
  }

  if (!stripeClient) {
    stripeClient = new Stripe(secretKey);
  }

  return stripeClient;
}

type PaymentCurrency = "BDT" | "USD";

export async function startStripePayment(
  order: {
    _id: mongoose.Types.ObjectId;
    total: number;
    customerEmail: string;
    customerName: string;
  },
  currency: PaymentCurrency,
) {
  const stripe = getStripe();

  const exchangeRate =
    currency === "USD"
      ? Number(process.env.STRIPE_BDT_TO_USD_RATE)
      : 1;

  if (
    currency === "USD" &&
    (!Number.isFinite(exchangeRate) || exchangeRate <= 0)
  ) {
    throw new Error("A valid BDT to USD exchange rate is required.");
  }

  const paymentAmount =
    currency === "USD"
      ? Math.round(order.total * exchangeRate * 100) / 100
      : Math.round(order.total * 100) / 100;

  const amountInSmallestUnit = Math.round(paymentAmount * 100);

  if (
    !Number.isSafeInteger(amountInSmallestUnit) ||
    amountInSmallestUnit <= 0
  ) {
    throw new Error("Invalid Stripe payment amount.");
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",

    // Payment methods are managed through Stripe Dashboard settings.
    customer_email: order.customerEmail,
    client_reference_id: order._id.toString(),

    metadata: {
      orderId: order._id.toString(),
      currency,
    },

    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: currency.toLowerCase(),
          unit_amount: amountInSmallestUnit,
          product_data: {
            name: `GreenBasket Order ${order._id.toString()}`,
            description: "GreenBasket grocery purchase",
          },
        },
      },
    ],

    success_url: `${CLIENT_URL}/checkout?payment=success&orderId=${order._id.toString()}`,
    cancel_url: `${CLIENT_URL}/checkout?payment=cancelled&orderId=${order._id.toString()}`,
  });

  if (!session.url) {
    throw new Error("Stripe did not return a checkout URL.");
  }

  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentMethod: "stripe",
      paymentStatus: "unpaid",
      status: "pending",
    },
    {
      $set: {
        paymentCurrency: currency,
        paymentAmount,
        exchangeRate,
        stripeCheckoutSessionId: session.id,
        transactionId: session.id,
      },
    },
    { new: true },
  );

  if (!updatedOrder) {
    await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
    throw new Error("Order is no longer eligible for payment.");
  }

  return session.url;
}

async function restoreOrderStock(
  orderId: string,
  reason: string,
) {
  const order = await Order.findOneAndUpdate(
    {
      _id: orderId,
      paymentMethod: "stripe",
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

async function handleCompletedSession(
  session: Stripe.Checkout.Session,
) {
  const orderId = session.metadata?.orderId;

  if (!orderId || !mongoose.isValidObjectId(orderId)) {
    throw new Error("Invalid Stripe order reference.");
  }

  const order = await Order.findOne({
    _id: orderId,
    paymentMethod: "stripe",
  });

  if (!order) {
    throw new Error("Stripe order not found.");
  }

  if (order.paymentStatus === "paid") return;

  const expectedCurrency = order.paymentCurrency.toLowerCase();
  const expectedAmount = Math.round(order.paymentAmount * 100);

  if (
    session.payment_status !== "paid" ||
    session.id !== order.stripeCheckoutSessionId ||
    session.currency !== expectedCurrency ||
    session.amount_total !== expectedAmount
  ) {
    throw new Error("Stripe payment verification failed.");
  }

  if (order.status === "cancelled") {
    if (session.payment_intent) {
      await getStripe().refunds.create(
        {
          payment_intent: String(session.payment_intent),
        },
        {
          idempotencyKey: `greenbasket-late-payment-refund-${session.id}`,
        },
      );
    }

    return;
  }

  const updatedOrder = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentMethod: "stripe",
      stripeCheckoutSessionId: session.id,
      paymentStatus: "unpaid",
      status: "pending",
    },
    {
      $set: {
        paymentStatus: "paid",
        paymentCompletedAt: new Date(),
        stripePaymentIntentId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : "",
        transactionId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.id,
        paymentFailureReason: "",
      },
    },
    { new: true },
  );

  if (!updatedOrder) {
    const latestOrder = await Order.findById(order._id);

    if (latestOrder?.paymentStatus === "paid") return;

    if (latestOrder?.status === "cancelled" && session.payment_intent) {
      await getStripe().refunds.create(
        {
          payment_intent: String(session.payment_intent),
        },
        {
          idempotencyKey: `greenbasket-late-payment-refund-${session.id}`,
        },
      );

      return;
    }

    throw new Error("Could not confirm Stripe payment.");
  }
}

// Stripe webhook. Raw body is configured in app.ts.
router.post("/webhook", async (req, res) => {
  const signature = req.headers["stripe-signature"];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (
    typeof signature !== "string" ||
    !webhookSecret ||
    !Buffer.isBuffer(req.body)
  ) {
    res.status(400).send("Invalid webhook request.");
    return;
  }

  let event: Stripe.Event;

  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      signature,
      webhookSecret,
    );
  } catch (error) {
    console.error("Stripe signature verification failed:", error);
    res.status(400).send("Invalid Stripe signature.");
    return;
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        await handleCompletedSession(
          event.data.object as Stripe.Checkout.Session,
        );
        break;
      }

      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = session.metadata?.orderId;

        if (orderId && mongoose.isValidObjectId(orderId)) {
          await restoreOrderStock(
            orderId,
            "Stripe checkout session expired.",
          );
        }

        break;
      }

      case "checkout.session.async_payment_failed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = session.metadata?.orderId;

        if (orderId && mongoose.isValidObjectId(orderId)) {
          await restoreOrderStock(
            orderId,
            "Stripe payment failed.",
          );
        }

        break;
      }

      default:
        break;
    }

    res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe webhook processing failed:", error);
    res.status(500).send("Webhook processing failed.");
  }
});

export default router;
