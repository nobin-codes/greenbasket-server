import { Router } from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();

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

    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 50
    ) {
      res.status(400).json({ success: false, message: "Your cart is empty or invalid." });
      return;
    }

    if (
      !customerName?.trim() ||
      !phone?.trim() ||
      !address?.trim() ||
      !city?.trim()
    ) {
      res.status(400).json({ success: false, message: "Please complete all required delivery details." });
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
        res.status(400).json({ success: false, message: "One or more cart items are invalid." });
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
      res.status(400).json({ success: false, message: "Some products are no longer available. Please refresh your cart." });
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

      const price = Math.round(product.price * (1 - product.discount / 100) * 100) / 100;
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

    // Reserve stock before creating the order.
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
      // Restore any stock reserved if order creation fails.
      for (const item of reserved) {
        await Product.updateOne(
          { _id: item.id },
          { $inc: { stock: item.quantity, salesCount: -item.quantity } },
        );
      }

      if (error instanceof Error && error.message === "STOCK_CHANGED") {
        res.status(409).json({
          success: false,
          message: "Stock changed while placing your order. Please refresh your cart.",
        });
        return;
      }

      throw error;
    }
  } catch (error) {
    next(error);
  }
});

router.get("/my-orders", requireAuth, async (req, res, next) => {
  try {
    const session = res.locals.authSession as { user: { id: string } };

    const orders = await Order.find({ customerId: session.user.id })
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, results: orders.length, data: orders });
  } catch (error) {
    next(error);
  }
});

export default router;