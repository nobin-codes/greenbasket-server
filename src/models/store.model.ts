
import mongoose, { Schema, type InferSchemaType } from "mongoose";

const storeSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    logo: {
      type: String,
      default: "",
    },
    managerId: {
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
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  },
);

export type StoreDocument = InferSchemaType<typeof storeSchema>;

const Store =
  mongoose.models.Store ||
  mongoose.model("Store", storeSchema);

export default Store;
