
import { Router } from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";
import { startStripePayment } from "./payment.routes.js";

const router = Router();

type PaymentMethod = "cod" | "stripe";
type PaymentCurrency = "BDT" | "USD";
type OrderReasonType = "cancellation" | "payment";

class PaymentGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentGatewayError";
  }
}

async function cancelUnpaidOrderAndRestoreStock(
  orderId: string,
  reason: string,
  reasonType: OrderReasonType = "cancellation",
  customerId?: string,
) {
  const filter: Record<string, unknown> = {
    _id: orderId,
    status: "pending",
    paymentStatus: "unpaid",
  };

  if (customerId) {
    filter.customerId = customerId;
  }

  const reasonField =
    reasonType === "payment"
      ? "paymentFailureReason"
      : "cancellationReason";

  const order = await Order.findOneAndUpdate(
    filter,
    {
      $set: {
        status: "cancelled",
        [reasonField]: reason,
      },
    },
    { new: true },
  );

  if (!order) return null;

  try {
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
  } catch (error) {
    console.error(
      `Inventory restoration failed for order ${orderId}:`,
      error,
    );

    throw new Error(
      `Order ${orderId} was cancelled, but inventory restoration needs reconciliation.`,
    );
  }

  return order;
}

// Customer: place a new order.
router.post(
  "/",
  requireAuth,
  requireRole("customer"),
  async (req, res, next) => {
    const reserved: { id: string; quantity: number }[] = [];
    let orderCreated = false;

    try {
      const session = res.locals.authSession as {
        user: { id: string; name?: string; email: string };
      };

      const {
        items,
        customerName,
        phone,
        address,
        city,
        postalCode,
        notes,
        paymentMethod,
        paymentCurrency,
      } = req.body;

      const selectedPaymentMethod: PaymentMethod =
        paymentMethod === undefined ? "cod" : paymentMethod;

      if (
        selectedPaymentMethod !== "cod" &&
        selectedPaymentMethod !== "stripe"
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid payment method.",
        });
        return;
      }

      if (
        selectedPaymentMethod === "stripe" &&
        paymentCurrency !== undefined &&
        !["BDT", "USD"].includes(paymentCurrency)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid payment currency.",
        });
        return;
      }

      const selectedCurrency: PaymentCurrency =
        paymentCurrency === "USD" ? "USD" : "BDT";

      if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
        res.status(400).json({
          success: false,
          message: "Your cart is empty or invalid.",
        });
        return;
      }

      if (
        typeof customerName !== "string" ||
        !customerName.trim() ||
        customerName.trim().length > 100 ||
        typeof phone !== "string" ||
        !phone.trim() ||
        phone.trim().length > 30 ||
        typeof address !== "string" ||
        !address.trim() ||
        address.trim().length > 300 ||
        typeof city !== "string" ||
        !city.trim() ||
        city.trim().length > 100
      ) {
        res.status(400).json({
          success: false,
          message: "Please complete all required delivery details.",
        });
        return;
      }

      const quantities = new Map<string, number>();

      for (const item of items) {
        if (
          !item ||
          !mongoose.isValidObjectId(item.productId) ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 100
        ) {
          res.status(400).json({
            success: false,
            message: "One or more cart items are invalid.",
          });
          return;
        }

        const id = String(item.productId);
        const totalQuantity = (quantities.get(id) || 0) + item.quantity;

        if (totalQuantity > 100) {
          res.status(400).json({
            success: false,
            message: "Maximum quantity per product is 100.",
          });
          return;
        }

        quantities.set(id, totalQuantity);
      }

      const products = await Product.find({
        _id: { $in: [...quantities.keys()] },
        isActive: true,
      });

      if (products.length !== quantities.size) {
        res.status(400).json({
          success: false,
          message:
            "Some products are no longer available. Please refresh your cart.",
        });
        return;
      }

      const orderItems = [];
      let subtotal = 0;

      for (const product of products) {
        const quantity = quantities.get(String(product._id))!;

        if (product.stock < quantity) {
          res.status(400).json({
            success: false,
            message: `${product.name} has only ${product.stock} item(s) in stock.`,
          });
          return;
        }

        const price =
          Math.round(
            product.price * (1 - product.discount / 100) * 100,
          ) / 100;

        subtotal += price * quantity;

        orderItems.push({
          product: product._id,
          name: product.name,
          image: product.image,
          unit: product.unit,
          price,
          quantity,
          store: product.store,
        });
      }

      const deliveryFee = 0;
      subtotal = Math.round(subtotal * 100) / 100;
      const total = Math.round((subtotal + deliveryFee) * 100) / 100;

      if (selectedPaymentMethod === "stripe" && total <= 0) {
        res.status(400).json({
          success: false,
          message: "Order total must be greater than zero.",
        });
        return;
      }

      // Reserve stock atomically.
      for (const [id, quantity] of quantities) {
        const result = await Product.updateOne(
          {
            _id: id,
            isActive: true,
            stock: { $gte: quantity },
          },
          {
            $inc: {
              stock: -quantity,
              salesCount: quantity,
            },
          },
        );

        if (result.modifiedCount !== 1) {
          throw new Error("STOCK_CHANGED");
        }

        reserved.push({ id, quantity });
      }

      const order = await Order.create({
        customerId: session.user.id,
        customerName: customerName.trim(),
        customerEmail: session.user.email,
        phone: phone.trim(),
        address: address.trim(),
        city: city.trim(),
        postalCode:
          typeof postalCode === "string"
            ? postalCode.trim().slice(0, 20)
            : "",
        notes:
          typeof notes === "string"
            ? notes.trim().slice(0, 1000)
            : "",
        items: orderItems,
        subtotal,
        deliveryFee,
        total,
        paymentMethod: selectedPaymentMethod,
        paymentCurrency:
          selectedPaymentMethod === "stripe" ? selectedCurrency : "BDT",
        paymentAmount: 0,
        exchangeRate: 1,
        paymentStatus: "unpaid",
        status: "pending",
      });

      orderCreated = true;

      if (selectedPaymentMethod === "cod") {
        res.status(201).json({
          success: true,
          message: "Your order has been placed successfully.",
          data: order,
        });
        return;
      }

      try {
        const paymentUrl = await startStripePayment(
          order,
          selectedCurrency,
        );

        const updatedOrder = await Order.findById(order._id);

        res.status(201).json({
          success: true,
          message: "Your order was created. Continue to Stripe checkout.",
          data: {
            ...(updatedOrder || order).toObject(),
            paymentUrl,
          },
        });
        return;
      } catch (paymentError) {
        const reason =
          paymentError instanceof Error
            ? paymentError.message
            : "Unable to start Stripe payment.";

        await cancelUnpaidOrderAndRestoreStock(
          String(order._id),
          reason,
          "payment",
        );

        throw new PaymentGatewayError(reason);
      }
    } catch (error) {
      if (!orderCreated) {
        for (const item of reserved) {
          try {
            await Product.updateOne(
              { _id: item.id },
              {
                $inc: {
                  stock: item.quantity,
                  salesCount: -item.quantity,
                },
              },
            );
          } catch (restoreError) {
            console.error(
              `Could not restore stock for product ${item.id}:`,
              restoreError,
            );
          }
        }
      }

      if (error instanceof Error && error.message === "STOCK_CHANGED") {
        res.status(409).json({
          success: false,
          message:
            "Stock changed while placing your order. Please refresh your cart.",
        });
        return;
      }

      if (error instanceof PaymentGatewayError) {
        res.status(502).json({
          success: false,
          message: error.message,
        });
        return;
      }

      next(error);
    }
  },
);

// Admin: list, search and filter orders.
router.get(
  "/admin/all",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const allowedStatuses = [
        "pending",
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "cancelled",
      ];

      const status =
        typeof req.query.status === "string" ? req.query.status : "";

      if (status && !allowedStatuses.includes(status)) {
        res.status(400).json({
          success: false,
          message: "Invalid order status filter.",
        });
        return;
      }

      const search =
        typeof req.query.search === "string"
          ? req.query.search.trim().slice(0, 100)
          : "";

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

      const filter: Record<string, unknown> = {};

      if (status) {
        filter.status = status;
      }

      if (search) {
        const escapedSearch = search.replace(
          /[.*+?^${}()|[\]\\]/g,
          "\\$&",
        );

        const regex = new RegExp(escapedSearch, "i");

        filter.$or = [
          { customerName: regex },
          { customerEmail: regex },
          { phone: regex },
          { city: regex },
          ...(mongoose.isValidObjectId(search)
            ? [{ _id: new mongoose.Types.ObjectId(search) }]
            : []),
        ];
      }

      const [orders, total] = await Promise.all([
        Order.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Order.countDocuments(filter),
      ]);

      res.json({
        success: true,
        data: orders,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Admin: update order status.
router.patch(
  "/admin/:orderId",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const orderId = String(req.params.orderId);
      const { status, paymentStatus } = req.body;

      if (!mongoose.isValidObjectId(orderId)) {
        res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
        return;
      }

      if (paymentStatus !== undefined) {
        res.status(403).json({
          success: false,
          message:
            "Payment status can only be changed through verified payment processing.",
        });
        return;
      }

      const allowedStatuses = [
        "pending",
        "confirmed",
        "processing",
        "shipped",
        "delivered",
        "cancelled",
      ];

      if (
        typeof status !== "string" ||
        !allowedStatuses.includes(status)
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid order status.",
        });
        return;
      }

      if (status === "cancelled") {
        const cancelledOrder = await cancelUnpaidOrderAndRestoreStock(
          orderId,
          "Order cancelled by admin.",
        );

        if (!cancelledOrder) {
          const existingOrder = await Order.findById(orderId).select(
            "status paymentStatus",
          );

          if (!existingOrder) {
            res.status(404).json({
              success: false,
              message: "Order not found.",
            });
            return;
          }

          if (existingOrder.status === "cancelled") {
            res.json({
              success: true,
              message: "Order is already cancelled.",
              data: existingOrder,
            });
            return;
          }

          res.status(409).json({
            success: false,
            message:
              existingOrder.paymentStatus === "paid"
                ? "Paid orders cannot be cancelled without a refund process."
                : "Only pending unpaid orders can be cancelled.",
          });
          return;
        }

        res.json({
          success: true,
          message: "Order cancelled and inventory restored successfully.",
          data: cancelledOrder,
        });
        return;
      }

      const order = await Order.findOneAndUpdate(
        {
          _id: orderId,
          status: { $ne: "cancelled" },
        },
        {
          $set: { status },
        },
        {
          new: true,
          runValidators: true,
        },
      );

      if (!order) {
        res.status(404).json({
          success: false,
          message: "Order not found or already cancelled.",
        });
        return;
      }

      res.json({
        success: true,
        message: "Order status updated successfully.",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  },
);

// Customer: cancel own pending unpaid order.
router.patch(
  "/:orderId/cancel",
  requireAuth,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      const session = res.locals.authSession as {
        user: { id: string };
      };

      const orderId = String(req.params.orderId);

      if (!mongoose.isValidObjectId(orderId)) {
        res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
        return;
      }

      const order = await cancelUnpaidOrderAndRestoreStock(
        orderId,
        "Order cancelled by customer.",
        "cancellation",
        session.user.id,
      );

      if (!order) {
        const existingOrder = await Order.findOne({
          _id: orderId,
          customerId: session.user.id,
        }).select("status paymentStatus");

        if (!existingOrder) {
          res.status(404).json({
            success: false,
            message: "Order not found.",
          });
          return;
        }

        if (existingOrder.status === "cancelled") {
          res.json({
            success: true,
            message: "This order is already cancelled.",
            data: existingOrder,
          });
          return;
        }

        res.status(409).json({
          success: false,
          message:
            existingOrder.paymentStatus === "paid"
              ? "Paid orders cannot be cancelled through this endpoint."
              : "Only pending unpaid orders can be cancelled.",
        });
        return;
      }

      res.json({
        success: true,
        message: "Your order has been cancelled successfully.",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  },
);

// Customer: view own orders.
router.get(
  "/my-orders",
  requireAuth,
  requireRole("customer"),
  async (req, res, next) => {
    try {
      const session = res.locals.authSession as {
        user: { id: string };
      };

      const orders = await Order.find({
        customerId: session.user.id,
      })
        .sort({ createdAt: -1 })
        .lean();

      res.json({
        success: true,
        results: orders.length,
        data: orders,
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
