import "dotenv/config";
import mongoose from "mongoose";
import { connectDatabase } from "../config/database.js";
import Category from "../models/category.model.js";
import Product from "../models/product.model.js";

const categories = [
  {
    name: "Fresh Fruits",
    slug: "fresh-fruits",
    description: "Fresh and naturally sweet fruits.",
    image: "https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=800",
    sortOrder: 1,
  },
  {
    name: "Fresh Vegetables",
    slug: "fresh-vegetables",
    description: "Farm-fresh vegetables for everyday meals.",
    image: "https://images.unsplash.com/photo-1540420773420-3366772f4999?w=800",
    sortOrder: 2,
  },
  {
    name: "Dairy & Eggs",
    slug: "dairy-eggs",
    description: "Everyday dairy products and fresh eggs.",
    image: "https://images.unsplash.com/photo-1628088062854-d1870b4553da?w=800",
    sortOrder: 3,
  },
  {
    name: "Meat & Fish",
    slug: "meat-fish",
    description: "Quality protein for your daily meals.",
    image: "https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?w=800",
    sortOrder: 4,
  },
  {
    name: "Bakery",
    slug: "bakery",
    description: "Freshly baked everyday favourites.",
    image: "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800",
    sortOrder: 5,
  },
  {
    name: "Beverages",
    slug: "beverages",
    description: "Refreshing drinks for every moment.",
    image: "https://images.unsplash.com/photo-1544145945-f90425340c7e?w=800",
    sortOrder: 6,
  },
];

const products = [
  {
    name: "Fresh Red Apples",
    slug: "fresh-red-apples",
    description: "Crisp, juicy red apples selected for freshness and quality.",
    unit: "1 kg",
    price: 280,
    discount: 10,
    stock: 50,
    image: "https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?w=800",
    categorySlug: "fresh-fruits",
  },
  {
    name: "Sweet Bananas",
    slug: "sweet-bananas",
    description: "Naturally sweet bananas, perfect for everyday nutrition.",
    unit: "1 dozen",
    price: 120,
    discount: 0,
    stock: 80,
    image: "https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?w=800",
    categorySlug: "fresh-fruits",
  },
  {
    name: "Fresh Oranges",
    slug: "fresh-oranges",
    description: "Juicy oranges packed with refreshing citrus flavour.",
    unit: "1 kg",
    price: 220,
    discount: 5,
    stock: 40,
    image: "https://images.unsplash.com/photo-1547514701-42782101795e?w=800",
    categorySlug: "fresh-fruits",
  },
  {
    name: "Fresh Tomatoes",
    slug: "fresh-tomatoes",
    description: "Ripe, vibrant tomatoes for salads and everyday cooking.",
    unit: "1 kg",
    price: 70,
    discount: 0,
    stock: 60,
    image: "https://images.unsplash.com/photo-1546094096-0df4bcaaa337?w=800",
    categorySlug: "fresh-vegetables",
  },
  {
    name: "Fresh Broccoli",
    slug: "fresh-broccoli",
    description: "Green, crisp broccoli packed with natural goodness.",
    unit: "500 g",
    price: 110,
    discount: 10,
    stock: 35,
    image: "https://images.unsplash.com/photo-1459411621453-7b03977f4bfc?w=800",
    categorySlug: "fresh-vegetables",
  },
  {
    name: "Fresh Carrots",
    slug: "fresh-carrots",
    description: "Naturally sweet and crunchy fresh carrots.",
    unit: "1 kg",
    price: 80,
    discount: 0,
    stock: 45,
    image: "https://images.unsplash.com/photo-1445282768818-728615cc910a?w=800",
    categorySlug: "fresh-vegetables",
  },
  {
    name: "Farm Fresh Eggs",
    slug: "farm-fresh-eggs",
    description: "Fresh eggs for nutritious everyday meals.",
    unit: "12 pcs",
    price: 155,
    discount: 0,
    stock: 70,
    image: "https://images.unsplash.com/photo-1506976785307-8732e854ad03?w=800",
    categorySlug: "dairy-eggs",
  },
  {
    name: "Fresh Whole Milk",
    slug: "fresh-whole-milk",
    description: "Rich and creamy milk for your daily routine.",
    unit: "1 litre",
    price: 95,
    discount: 5,
    stock: 50,
    image: "https://images.unsplash.com/photo-1563636619-e9143da7973b?w=800",
    categorySlug: "dairy-eggs",
  },
  {
    name: "Fresh Chicken",
    slug: "fresh-chicken",
    description: "Fresh chicken prepared for your favourite recipes.",
    unit: "1 kg",
    price: 320,
    discount: 0,
    stock: 30,
    image: "https://images.unsplash.com/photo-1604503468506-a8da13d82791?w=800",
    categorySlug: "meat-fish",
  },
  {
    name: "Fresh Salmon",
    slug: "fresh-salmon",
    description: "Quality salmon for delicious and healthy meals.",
    unit: "500 g",
    price: 650,
    discount: 8,
    stock: 20,
    image: "https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?w=800",
    categorySlug: "meat-fish",
  },
  {
    name: "Artisan Bread",
    slug: "artisan-bread",
    description: "Soft, freshly baked bread for your breakfast table.",
    unit: "1 loaf",
    price: 120,
    discount: 0,
    stock: 25,
    image: "https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800",
    categorySlug: "bakery",
  },
  {
    name: "Fresh Orange Juice",
    slug: "fresh-orange-juice",
    description: "Refreshing orange juice for a bright start to your day.",
    unit: "1 litre",
    price: 180,
    discount: 10,
    stock: 40,
    image: "https://images.unsplash.com/photo-1600271886742-f049cd451bba?w=800",
    categorySlug: "beverages",
  },
];

async function seedDatabase() {
  try {
    await connectDatabase();

    const categoryDocuments = await Promise.all(
      categories.map((category) =>
        Category.findOneAndUpdate(
          { slug: category.slug },
          { $set: { ...category, isActive: true } },
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ),
      ),
    );

    const categoryMap = new Map(
      categoryDocuments.map((category) => [
        category.slug,
        category._id,
      ]),
    );

    // Demo products are not assigned to a real store.
    // A store must be approved before manager-owned products are created.
    const demoStoreId = new mongoose.Types.ObjectId();

    const productDocuments = products.map((product) => {
      const { categorySlug, ...productData } = product;

      return {
        ...productData,
        category: categoryMap.get(categorySlug),
        store: demoStoreId,
        isActive: true,
      };
    });

    for (const product of productDocuments) {
      await Product.findOneAndUpdate(
        { slug: product.slug },
        { $set: product },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }

    console.log(`Seeded ${categoryDocuments.length} categories.`);
    console.log(`Seeded ${productDocuments.length} products.`);
  } catch (error) {
    console.error("Database seeding failed:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

void seedDatabase();