import mongoose, { Schema, type InferSchemaType } from "mongoose";

const managerApplicationSchema = new Schema(
  {
    applicantId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    contactEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    businessName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    contactPhone: {
      type: String,
      required: true,
      trim: true,
    },
    address: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    adminNote: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500,
    },
    reviewedBy: {
      type: String,
      default: null,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

managerApplicationSchema.index({ status: 1, createdAt: -1 });

export type ManagerApplicationDocument =
  InferSchemaType<typeof managerApplicationSchema>;

const ManagerApplication =
  mongoose.models.ManagerApplication ||
  mongoose.model("ManagerApplication", managerApplicationSchema);

export default ManagerApplication;