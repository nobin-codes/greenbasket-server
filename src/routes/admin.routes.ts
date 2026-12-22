
import { Router } from "express";
import { z } from "zod";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../config/auth.js";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";
import ManagerApplication from "../models/manager-application.model.js";
import Store from "../models/store.model.js";

const router = Router();

const reviewSchema = z.object({
  adminNote: z.string().trim().max(500).optional().default(""),
});

function createSlug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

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
      const slug = `${baseSlug}-${application._id
        .toString()
        .slice(-6)}`;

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
            reviewedBy: (
              res.locals.authSession as { user: { id: string } }
            ).user.id,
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

      const adminHeaders = fromNodeHeaders(req.headers);

      await auth.api.adminUpdateUser({
        body: {
          userId: application.applicantId,
          data: {
            managerApplicationStatus: "rejected",
          },
        },
        headers: adminHeaders,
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
