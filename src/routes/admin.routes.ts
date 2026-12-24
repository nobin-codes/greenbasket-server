
import { Router } from "express";
import { z } from "zod";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../config/auth.js";
import { mongoDb } from "../config/database.js";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";
import ManagerApplication from "../models/manager-application.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import Store from "../models/store.model.js";

const router = Router();

const reviewSchema = z.object({
  adminNote: z.string().trim().max(500).optional().default(""),
});

const managerStatusSchema = z.object({
  active: z.boolean(),
  reason: z.string().trim().max(500).optional(),
});

const transactionQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  status: z.enum(["unpaid", "paid", "failed"]).optional(),
  paymentMethod: z.enum(["cod", "sslcommerz"]).optional(),
  search: z.string().trim().max(100).optional(),
});

function createSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GET /api/admin/overview
router.get(
  "/overview",
  requireAuth,
  requireRole("admin"),
  async (_req, res, next) => {
    try {
      const users = mongoDb.collection("user");

      const [
        totalCustomers,
        totalManagers,
        totalAdmins,
        totalUsers,
        totalStores,
        totalProducts,
        activeProducts,
        totalOrders,
        pendingOrders,
        confirmedOrders,
        processingOrders,
        shippedOrders,
        deliveredOrders,
        cancelledOrders,
        paidOrders,
        pendingApplications,
        revenueResult,
      ] = await Promise.all([
        users.countDocuments({ accountType: "customer" }),
        users.countDocuments({ accountType: "manager" }),
        users.countDocuments({ role: "admin" }),
        users.countDocuments({}),
        Store.countDocuments({}),
        Product.countDocuments({}),
        Product.countDocuments({ isActive: true }),
        Order.countDocuments({}),
        Order.countDocuments({ status: "pending" }),
        Order.countDocuments({ status: "confirmed" }),
        Order.countDocuments({ status: "processing" }),
        Order.countDocuments({ status: "shipped" }),
        Order.countDocuments({ status: "delivered" }),
        Order.countDocuments({ status: "cancelled" }),
        Order.countDocuments({ paymentStatus: "paid" }),
        ManagerApplication.countDocuments({ status: "pending" }),
        Order.aggregate([
          { $match: { paymentStatus: "paid" } },
          {
            $group: {
              _id: null,
              total: { $sum: "$total" },
            },
          },
        ]),
      ]);

      res.status(200).json({
        success: true,
        data: {
          users: {
            total: totalUsers,
            customers: totalCustomers,
            managers: totalManagers,
            admins: totalAdmins,
          },
          stores: { total: totalStores },
          products: {
            total: totalProducts,
            active: activeProducts,
            inactive: totalProducts - activeProducts,
          },
          orders: {
            total: totalOrders,
            pending: pendingOrders,
            confirmed: confirmedOrders,
            processing: processingOrders,
            shipped: shippedOrders,
            delivered: deliveredOrders,
            cancelled: cancelledOrders,
            paid: paidOrders,
          },
          applications: { pending: pendingApplications },
          revenue: revenueResult[0]?.total ?? 0,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// GET /api/admin/managers
router.get(
  "/managers",
  requireAuth,
  requireRole("admin"),
  async (_req, res, next) => {
    try {
      const users = await mongoDb
        .collection("user")
        .find({ accountType: "manager" })
        .toArray();

      const managerIds = users.map((user) => String(user.id));

      const stores = await Store.find({
        managerId: { $in: managerIds },
      }).lean();

      const storeMap = new Map(
        stores.map((store) => [store.managerId, store]),
      );

      const managers = users.map((user) => {
        const id = String(user.id);
        const store = storeMap.get(id);

        const banExpires = user.banExpires
          ? new Date(user.banExpires)
          : null;

        const isCurrentlyBanned =
          user.banned === true &&
          (!banExpires ||
            Number.isNaN(banExpires.getTime()) ||
            banExpires.getTime() > Date.now());

        return {
          id,
          name: user.name || "Unnamed manager",
          email: user.email || "",
          image: user.image || "",
          isActive: !isCurrentlyBanned,
          banReason: user.banReason || "",
          banExpires: user.banExpires || null,
          createdAt: user.createdAt || null,
          store: store
            ? {
                id: store._id.toString(),
                name: store.name,
                slug: store.slug,
                isActive: store.isActive,
              }
            : null,
        };
      });

      res.status(200).json({
        success: true,
        data: managers,
      });
    } catch (error) {
      next(error);
    }
  },
);

// PATCH /api/admin/managers/:managerId/status
router.patch(
  "/managers/:managerId/status",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const parsed = managerStatusSchema.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: "Invalid manager status information.",
          errors: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const managerId = req.params.managerId;

      const manager = await mongoDb.collection("user").findOne({
        id: managerId,
        accountType: "manager",
      });

      if (!manager) {
        res.status(404).json({
          success: false,
          message: "Manager account not found.",
        });
        return;
      }

      const headers = fromNodeHeaders(req.headers);

      if (parsed.data.active) {
        await auth.api.unbanUser({
          body: { userId: managerId },
          headers,
        });
      } else {
        await auth.api.banUser({
          body: {
            userId: managerId,
            banReason:
              parsed.data.reason ||
              "Deactivated by marketplace administrator.",
          },
          headers,
        });
      }

      res.status(200).json({
        success: true,
        message: parsed.data.active
          ? "Manager account activated successfully."
          : "Manager account deactivated successfully.",
      });
    } catch (error) {
      next(error);
    }
  },
);

// GET /api/admin/transactions
router.get(
  "/transactions",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const parsed = transactionQuerySchema.safeParse(req.query);

      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: "Invalid transaction filters.",
          errors: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const { page, limit, status, paymentMethod, search } = parsed.data;

      const filter: Record<string, any> = {};

      if (status) {
        filter.paymentStatus = status;
      }

      if (paymentMethod) {
        filter.paymentMethod = paymentMethod;
      }

      if (search) {
        const searchRegex = new RegExp(escapeRegex(search), "i");

        const searchConditions: Record<string, unknown>[] = [
          { transactionId: searchRegex },
          { customerName: searchRegex },
          { customerEmail: searchRegex },
        ];

        if (/^[a-f\d]{24}$/i.test(search)) {
          searchConditions.push({ _id: search });
        }

        filter.$or = searchConditions;
      }

      const skip = (page - 1) * limit;

      const [orders, total] = await Promise.all([
        Order.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select(
            "_id customerId customerName customerEmail total paymentMethod paymentStatus transactionId paymentCompletedAt paymentFailureReason cancellationReason status createdAt",
          )
          .lean(),

        Order.countDocuments(filter),
      ]);

      const transactions = orders.map((order) => {
        const storedPaymentFailureReason = order.paymentFailureReason || "";

        // Older records stored cancellation messages in paymentFailureReason.
        const isLegacyCancellation =
          !order.cancellationReason &&
          /^Order cancelled by (customer|admin)\./i.test(
            storedPaymentFailureReason,
          );

        const cancellationReason =
          order.cancellationReason ||
          (isLegacyCancellation ? storedPaymentFailureReason : "");

        const paymentFailureReason = isLegacyCancellation
          ? ""
          : storedPaymentFailureReason;

        return {
          orderId: order._id.toString(),
          transactionId: order.transactionId || null,
          customer: {
            id: order.customerId,
            name: order.customerName,
            email: order.customerEmail,
          },
          amount: order.total,
          currency: "BDT",
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          paymentFailureReason,
          cancellationReason,
          orderStatus: order.status,
          createdAt: order.createdAt,
          paymentCompletedAt: order.paymentCompletedAt || null,
        };
      });

      res.status(200).json({
        success: true,
        data: transactions,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNextPage: page * limit < total,
          hasPreviousPage: page > 1,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// GET /api/admin/manager-applications
router.get(
  "/manager-applications",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const status = z
        .enum(["pending", "approved", "rejected"])
        .optional()
        .safeParse(req.query.status);

      if (!status.success) {
        res.status(400).json({
          success: false,
          message: "Invalid application status filter.",
        });
        return;
      }

      const filter = status.data ? { status: status.data } : {};

      const applications = await ManagerApplication.find(filter)
        .sort({ createdAt: -1 })
        .lean();

      res.status(200).json({
        success: true,
        data: applications,
      });
    } catch (error) {
      next(error);
    }
  },
);

// PATCH /api/admin/manager-applications/:applicationId/approve
router.patch(
  "/manager-applications/:applicationId/approve",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    let createdStoreId: string | null = null;

    try {
      const parsed = reviewSchema.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: "Invalid review information.",
        });
        return;
      }

      const application = await ManagerApplication.findById(
        req.params.applicationId,
      );

      if (!application) {
        res.status(404).json({
          success: false,
          message: "Manager application not found.",
        });
        return;
      }

      if (application.status !== "pending") {
        res.status(409).json({
          success: false,
          message: "This application has already been reviewed.",
        });
        return;
      }

      const existingStore = await Store.findOne({
        managerId: application.applicantId,
      });

      if (existingStore) {
        res.status(409).json({
          success: false,
          message: "This applicant already manages a store.",
        });
        return;
      }

      const baseSlug = createSlug(application.businessName);
      const slug = `${baseSlug}-${application._id.toString().slice(-6)}`;

      const store = await Store.create({
        name: application.businessName,
        slug,
        description: application.description,
        managerId: application.applicantId,
        contactEmail: application.contactEmail,
        contactPhone: application.contactPhone,
        address: application.address,
      });

      createdStoreId = store._id.toString();

      const adminSession = res.locals.authSession as {
        user: { id: string };
      };

      await auth.api.adminUpdateUser({
        body: {
          userId: application.applicantId,
          data: {
            accountType: "manager",
            managerApplicationStatus: "approved",
            storeId: createdStoreId,
          },
        },
        headers: fromNodeHeaders(req.headers),
      });

      application.status = "approved";
      application.adminNote = parsed.data.adminNote;
      application.reviewedBy = adminSession.user.id;
      application.reviewedAt = new Date();

      await application.save();

      res.status(200).json({
        success: true,
        message: "Manager approved and store created successfully.",
        data: {
          application,
          store,
        },
      });
    } catch (error) {
      if (createdStoreId) {
        await Store.findByIdAndDelete(createdStoreId).catch(() => null);
      }

      next(error);
    }
  },
);

// PATCH /api/admin/manager-applications/:applicationId/reject
router.patch(
  "/manager-applications/:applicationId/reject",
  requireAuth,
  requireRole("admin"),
  async (req, res, next) => {
    try {
      const parsed = reviewSchema.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: "Invalid review information.",
        });
        return;
      }

      const application = await ManagerApplication.findOneAndUpdate(
        {
          _id: req.params.applicationId,
          status: "pending",
        },
        {
          $set: {
            status: "rejected",
            adminNote: parsed.data.adminNote,
            reviewedBy: (res.locals.authSession as { user: { id: string } })
              .user.id,
            reviewedAt: new Date(),
          },
        },
        { new: true, runValidators: true },
      );

      if (!application) {
        res.status(404).json({
          success: false,
          message: "Pending application not found.",
        });
        return;
      }

      await auth.api.adminUpdateUser({
        body: {
          userId: application.applicantId,
          data: {
            managerApplicationStatus: "rejected",
          },
        },
        headers: fromNodeHeaders(req.headers),
      });

      res.status(200).json({
        success: true,
        message: "Manager application rejected.",
        data: application,
      });
    } catch (error) {
      next(error);
    }
  },
);

export default router;
