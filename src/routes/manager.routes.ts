
import { Router } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";
import Product from "../models/product.model.js";
import Store from "../models/store.model.js";
import Order from "../models/order.model.js";

const router = Router();

router.use(requireAuth, requireRole("manager"));

type ManagerOrderItem = {
  product: mongoose.Types.ObjectId;
  name: string;
  image?: string;
  unit: string;
  price: number;
  quantity: number;
  store?: mongoose.Types.ObjectId;
};

async function getManagerStore(managerId: string) {
  return Store.findOne({ managerId });
}

function createSlug(value: string) {
  return `${value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}-${Date.now().toString(36)}`;
}

const productSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().min(10).max(2000),
  image: z.string().trim().min(1).max(2000),
  category: z.string().refine((value) => mongoose.Types.ObjectId.isValid(value)),
  unit: z.string().trim().min(1).max(50),
  price: z.number().min(0),
  discount: z.number().min(0).max(100).default(0),
  stock: z.number().int().min(0),
});

const statusSchema = z.object({
  status: z.enum([
    "confirmed",
    "processing",
    "shipped",
    "delivered",
    "cancelled",
  ]),
});

// GET /api/manager/overview
router.get("/overview", async (_req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Your store has not been assigned yet.",
      });
      return;
    }

    const storeId = store._id;

    const [
      totalProducts,
      availableProducts,
      lowStockProducts,
      outOfStockProducts,
      totalOrders,
      pendingOrders,
      completedOrders,
      salesResult,
    ] = await Promise.all([
      Product.countDocuments({ store: storeId }),
      Product.countDocuments({
        store: storeId,
        isActive: true,
        stock: { $gt: 0 },
      }),
      Product.countDocuments({
        store: storeId,
        isActive: true,
        stock: { $gt: 0, $lte: 5 },
      }),
      Product.countDocuments({
        store: storeId,
        isActive: true,
        stock: 0,
      }),
      Order.countDocuments({ "items.store": storeId }),
      Order.countDocuments({
        "items.store": storeId,
        status: "pending",
      }),
      Order.countDocuments({
        "items.store": storeId,
        status: "delivered",
      }),
      Order.aggregate([
        { $match: { "items.store": storeId, status: "delivered" } },
        { $unwind: "$items" },
        { $match: { "items.store": storeId } },
        {
          $group: {
            _id: null,
            total: {
              $sum: {
                $multiply: ["$items.price", "$items.quantity"],
              },
            },
          },
        },
      ]),
    ]);

    res.json({
      success: true,
      data: {
        store,
        products: {
          total: totalProducts,
          available: availableProducts,
          lowStock: lowStockProducts,
          outOfStock: outOfStockProducts,
        },
        orders: {
          total: totalOrders,
          pending: pendingOrders,
          completed: completedOrders,
        },
        sales: salesResult[0]?.total ?? 0,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/manager/products
router.get("/products", async (_req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Store not found.",
      });
      return;
    }

    const products = await Product.find({ store: store._id })
      .populate("category", "name slug")
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, data: products });
  } catch (error) {
    next(error);
  }
});

// POST /api/manager/products
router.post("/products", async (req, res, next) => {
  try {
    const parsed = productSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Please provide valid product information.",
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store || !store.isActive) {
      res.status(403).json({
        success: false,
        message: "Your store is unavailable or inactive.",
      });
      return;
    }

    const product = await Product.create({
      ...parsed.data,
      slug: createSlug(parsed.data.name),
      store: store._id,
    });

    res.status(201).json({
      success: true,
      message: "Product added successfully.",
      data: product,
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/manager/products/:productId
router.patch("/products/:productId", async (req, res, next) => {
  try {
    const parsed = productSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Please provide valid product information.",
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.productId)) {
      res.status(400).json({
        success: false,
        message: "Invalid product ID.",
      });
      return;
    }

    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Store not found.",
      });
      return;
    }

    const product = await Product.findOneAndUpdate(
      {
        _id: req.params.productId,
        store: store._id,
      },
      {
        $set: {
          ...parsed.data,
          slug: createSlug(parsed.data.name),
        },
      },
      { new: true, runValidators: true },
    );

    if (!product) {
      res.status(404).json({
        success: false,
        message: "Product not found in your store.",
      });
      return;
    }

    res.json({
      success: true,
      message: "Product updated successfully.",
      data: product,
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/manager/products/:productId
router.delete("/products/:productId", async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.productId)) {
      res.status(400).json({
        success: false,
        message: "Invalid product ID.",
      });
      return;
    }

    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Store not found.",
      });
      return;
    }

    const product = await Product.findOneAndUpdate(
      {
        _id: req.params.productId,
        store: store._id,
      },
      { $set: { isActive: false } },
      { new: true },
    );

    if (!product) {
      res.status(404).json({
        success: false,
        message: "Product not found in your store.",
      });
      return;
    }

    res.json({
      success: true,
      message: "Product removed from your store.",
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/manager/orders
router.get("/orders", async (_req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Store not found.",
      });
      return;
    }

    const orders = await Order.find({
      "items.store": store._id,
    })
      .sort({ createdAt: -1 })
      .lean();

    const data = orders.map((order) => {
      const orderItems = order.items as ManagerOrderItem[];

      const containsOtherStoreItems = orderItems.some(
        (item) => item.store?.toString() !== store._id.toString(),
      );

      const items = orderItems.filter(
        (item) => item.store?.toString() === store._id.toString(),
      );

      const managerSubtotal = items.reduce(
        (sum: number, item: ManagerOrderItem) =>
          sum + item.price * item.quantity,
        0,
      );

      return {
        _id: order._id,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        phone: order.phone,
        address: order.address,
        status: order.status,
        paymentStatus: order.paymentStatus,
        paymentMethod: order.paymentMethod,
        createdAt: order.createdAt,
        containsOtherStoreItems,
        items,
        managerSubtotal,
      };
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/manager/orders/:orderId/status
router.patch("/orders/:orderId/status", async (req, res, next) => {
  try {
    const parsed = statusSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Invalid order status.",
      });
      return;
    }

    if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
      res.status(400).json({
        success: false,
        message: "Invalid order ID.",
      });
      return;
    }

    const session = res.locals.authSession as {
      user: { id: string };
    };

    const store = await getManagerStore(session.user.id);

    if (!store) {
      res.status(404).json({
        success: false,
        message: "Store not found.",
      });
      return;
    }

    const order = await Order.findOne({
      _id: req.params.orderId,
      "items.store": store._id,
    });

    if (!order) {
      res.status(404).json({
        success: false,
        message: "Order not found for your store.",
      });
      return;
    }

    const containsOtherStoreItems = (
      order.items as ManagerOrderItem[]
    ).some(
      (item) => item.store?.toString() !== store._id.toString(),
    );

    if (containsOtherStoreItems) {
      res.status(409).json({
        success: false,
        message:
          "This order contains products from another store and cannot be updated here.",
      });
      return;
    }

    if (
      order.status === "cancelled" ||
      order.status === "delivered"
    ) {
      res.status(409).json({
        success: false,
        message: "This order can no longer be updated.",
      });
      return;
    }

    order.status = parsed.data.status;
    await order.save();

    res.json({
      success: true,
      message: "Order status updated successfully.",
      data: order,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
