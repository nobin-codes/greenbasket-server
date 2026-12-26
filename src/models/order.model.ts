
import mongoose, { Schema } from "mongoose";

const orderItemSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, required: true },
    image: { type: String, default: "" },
    unit: { type: String, required: true },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    store: { type: Schema.Types.ObjectId, ref: "Store" },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    customerId: { type: String, required: true, index: true },
    customerName: { type: String, required: true },
    customerEmail: { type: String, required: true },
    phone: { type: String, required: true },
    address: { type: String, required: true },
    city: { type: String, required: true },
    postalCode: { type: String, default: "" },
    notes: { type: String, default: "" },

    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true, min: 0 },
    deliveryFee: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },

    paymentMethod: {
      type: String,
      enum: ["cod", "stripe", "sslcommerz"],
      default: "cod",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "failed"],
      default: "unpaid",
    },

    // Currency selected for Stripe checkout.
    paymentCurrency: {
      type: String,
      enum: ["BDT", "USD"],
      default: "BDT",
    },

    // Amount charged through Stripe, stored separately from the BDT order total.
    paymentAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // USD conversion rate used when creating the Stripe session.
    exchangeRate: {
      type: Number,
      default: 1,
      min: 0,
    },

    stripeCheckoutSessionId: {
      type: String,
      default: "",
      index: true,
    },

    stripePaymentIntentId: {
      type: String,
      default: "",
      index: true,
    },

    transactionId: {
      type: String,
      default: "",
      index: true,
    },
    paymentCompletedAt: {
      type: Date,
      default: null,
    },
    paymentFailureReason: {
      type: String,
      default: "",
    },
    cancellationReason: {
      type: String,
      default: "",
    },

    status: {
      type: String,
      enum: [
        "pending",
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "cancelled",
      ],
      default: "pending",
    },
  },
  { timestamps: true },
);

const Order =
  mongoose.models.Order || mongoose.model("Order", orderSchema);

export default Order;
