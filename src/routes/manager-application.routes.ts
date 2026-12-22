import { Router } from "express";
import { z } from "zod";
import ManagerApplication from "../models/manager-application.model.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();

const applicationSchema = z.object({
  businessName: z.string().trim().min(2).max(100),
  description: z.string().trim().min(20).max(1000),
  contactPhone: z.string().trim().min(7).max(20),
  address: z.string().trim().min(5).max(300),
});

// POST /api/manager-applications
router.post("/", requireAuth, async (req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: {
        id: string;
        email: string;
        accountType?: string;
        managerApplicationStatus?: string;
      };
    };

    const user = session.user;

    if (user.accountType !== "customer") {
      res.status(403).json({
        success: false,
        message: "Only customer accounts can apply for store management.",
      });
      return;
    }

    if (user.managerApplicationStatus !== "pending") {
      res.status(403).json({
        success: false,
        message: "You do not have a pending manager application request.",
      });
      return;
    }

    if (!user.email) {
      res.status(400).json({
        success: false,
        message: "Your account email could not be verified.",
      });
      return;
    }

    const parsed = applicationSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: "Please provide valid business information.",
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const existing = await ManagerApplication.findOne({
      applicantId: user.id,
    });

    if (existing) {
      res.status(409).json({
        success: false,
        message: "Your manager application has already been submitted.",
        data: existing,
      });
      return;
    }

    const application = await ManagerApplication.create({
      applicantId: user.id,
      contactEmail: user.email,
      ...parsed.data,
    });

    res.status(201).json({
      success: true,
      message: "Your manager application was submitted successfully.",
      data: application,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/manager-applications/me
router.get("/me", requireAuth, async (_req, res, next) => {
  try {
    const session = res.locals.authSession as {
      user: { id: string };
    };

    const application = await ManagerApplication.findOne({
      applicantId: session.user.id,
    }).lean();

    res.status(200).json({
      success: true,
      data: application,
    });
  } catch (error) {
    next(error);
  }
});

export default router;