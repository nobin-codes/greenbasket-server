
import { Router } from "express";
import Product from "../models/product.model.js";
import Category from "../models/category.model.js";

const router = Router();

// GET /api/products
// Supports search, category, sorting and pagination.
router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));

    const search = String(req.query.search ?? "").trim();
    const categorySlug = String(req.query.category ?? "").trim();
    const sort = String(req.query.sort ?? "newest");

    const filter: Record<string, any> = {
      isActive: true,
    };

    if (search) {
      filter.$text = { $search: search };
    }

    if (categorySlug) {
      const category = await Category.findOne({
        slug: categorySlug,
        isActive: true,
      }).select("_id");

      if (!category) {
        return res.status(200).json({
          success: true,
          data: [],
          pagination: {
            page,
            limit,
            total: 0,
            totalPages: 0,
          },
        });
      }

      filter.category = category._id;
    }

    const sortOptions: Record<string, 1 | -1> = {
      newest: { createdAt: -1 } as any,
      "price-low": { price: 1 } as any,
      "price-high": { price: -1 } as any,
      popular: { salesCount: -1 } as any,
    }[sort] ?? { createdAt: -1 };

    const [products, total] = await Promise.all([
      Product.find(filter)
        .populate("category", "name slug")
        .populate("store", "name slug logo")
        .sort(sortOptions)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      Product.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: products,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/products/:slug
router.get("/:slug", async (req, res, next) => {
  try {
    const product = await Product.findOne({
      slug: req.params.slug,
      isActive: true,
    })
      .populate("category", "name slug")
      .populate("store", "name slug logo address");

    if (!product) {
      return res.status(404).json({
        success: false,
        message: "Product not found.",
      });
    }

    res.status(200).json({
      success: true,
      data: product,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
