
import { Router } from "express";
import Category from "../models/category.model.js";

const router = Router();

// GET /api/categories
router.get("/", async (_req, res, next) => {
  try {
    const categories = await Category.find({ isActive: true })
      .sort({ sortOrder: 1, name: 1 })
      .select("name slug description image")
      .lean();

    res.status(200).json({
      success: true,
      results: categories.length,
      data: categories,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
