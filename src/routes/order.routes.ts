
import { Router } from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";

const router = Router();

// Place a customer order
router.post("/", requireAuth, async (req, res, next) => {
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
    } = req.body;

    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      res.status(400).json({
        success: false,
        message: "Your cart is empty or invalid.",
      });
      return;
    }

    if (
      !customerName?.trim() ||
      !phone?.trim() ||
      !address?.trim() ||
      !city?.trim()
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
      quantities.set(id, (quantities.get(id) || 0) + item.quantity);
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
        Math.round(product.price * (1 - product.discount / 100) * 100) /
        100;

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

    const reserved: { id: string; quantity: number }[] = [];

    try {
      for (const [id, quantity] of quantities) {
        const result = await Product.updateOne(
          { _id: id, isActive: true, stock: { $gte: quantity } },
          { $inc: { stock: -quantity, salesCount: quantity } },
        );

        if (result.modifiedCount !== 1) {
          throw new Error("STOCK_CHANGED");
        }

        reserved.push({ id, quantity });
      }

      const deliveryFee = 0;

      const order = await Order.create({
        customerId: session.user.id,
        customerName: customerName.trim(),
        customerEmail: session.user.email,
        phone: phone.trim(),
        address: address.trim(),
        city: city.trim(),
        postalCode: postalCode?.trim() || "",
        notes: notes?.trim() || "",
        items: orderItems,
        subtotal: Math.round(subtotal * 100) / 100,
        deliveryFee,
        total: Math.round((subtotal + deliveryFee) * 100) / 100,
        paymentMethod: "cod",
        paymentStatus: "unpaid",
        status: "pending",
      });

      res.status(201).json({
        success: true,
        message: "Your order has been placed successfully.",
        data: order,
      });
    } catch (error) {
      for (const item of reserved) {
        await Product.updateOne(
          { _id: item.id },
          {
            $inc: {
              stock: item.quantity,
              salesCount: -item.quantity,
            },
          },
        );
      }

      if (error instanceof Error && error.message === "STOCK_CHANGED") {
        res.status(409).json({
          success: false,
          message:
            "Stock changed while placing your order. Please refresh your cart.",
        });
        return;
      }

      throw error;
    }
  } catch (error) {
    next(error);
  }
});

// Admin: list, search and filter all orders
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

      if (status) filter.status = status;

      if (search) {
        const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

// Admin: update order and payment status
router.patch(
  "/admin/:orderId",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const { orderId } = req.params;
      const { status, paymentStatus } = req.body;

      if (!mongoose.isValidObjectId(orderId)) {
        res.status(400).json({
          success: false,
          message: "Invalid order ID.",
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

      const allowedPaymentStatuses = ["unpaid", "paid", "failed"];

      if (
        (status === undefined && paymentStatus === undefined) ||
        (status !== undefined && !allowedStatuses.includes(status)) ||
        (paymentStatus !== undefined &&
          !allowedPaymentStatuses.includes(paymentStatus))
      ) {
        res.status(400).json({
          success: false,
          message: "Invalid order or payment status.",
        });
        return;
      }

      const updates: Record<string, string> = {};

      if (status !== undefined) updates.status = status;
      if (paymentStatus !== undefined) updates.paymentStatus = paymentStatus;

      const order = await Order.findByIdAndUpdate(
        orderId,
        { $set: updates },
        { new: true, runValidators: true },
      );

      if (!order) {
        res.status(404).json({
          success: false,
          message: "Order not found.",
        });
        return;
      }

      res.json({
        success: true,
        message: "Order updated successfully.",
        data: order,
      });
    } catch (error) {
      next(error);
    }
  },
);

// Customer: cancel own pending order and restore reserved stock
router.patch("/:orderId/cancel", requireAuth, async (req, res, next) => {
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

    // Atomically allow only the owner to cancel a pending order.
    const order = await Order.findOneAndUpdate(
      {
        _id: orderId,
        customerId: session.user.id,
        status: "pending",
        paymentStatus: "unpaid",
      },
      { $set: { status: "cancelled" } },
      { new: true },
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

      res.status(409).json({
        success: false,
        message:
          existingOrder.status !== "pending"
            ? "Only pending orders can be cancelled."
            : "This order cannot be cancelled because its payment is not unpaid.",
      });
      return;
    }

    const restored: { id: string; quantity: number }[] = [];

    try {
      for (const item of order.items) {
        const productId = String(item.product);
        const quantity = item.quantity;

        const result = await Product.updateOne(
          { _id: productId },
          {
            $inc: {
              stock: quantity,
              salesCount: -quantity,
            },
          },
        );

        // A deleted product has no remaining stock record to restore.
        if (result.modifiedCount === 1) {
          restored.push({ id: productId, quantity });
        }
      }
    } catch (error) {
      // Compensate if stock restoration fails partway through.
      for (const item of restored) {
        await Product.updateOne(
          { _id: item.id },
          {
            $inc: {
              stock: -item.quantity,
              salesCount: item.quantity,
            },
          },
        );
      }

      await Order.updateOne(
        { _id: order._id, status: "cancelled" },
        { $set: { status: "pending" } },
      );

      throw error;
    }

    res.json({
      success: true,
      message: "Your order has been cancelled successfully.",
      data: order,
    });
  } catch (error) {
    next(error);
  }
});

// Customer: view own orders
router.get("/my-orders", requireAuth, async (req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const orders = await Order.find({ customerId: session.user.id })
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
});

export default router;
