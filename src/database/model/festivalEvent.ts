import mongoose, { Document, Schema } from "mongoose";
import { baseCommonFields, baseSchemaOptions } from "./base";

export interface IFestivalEvent extends Document {
  name: string;
  tag: string;
  year: number;
  startDate: Date;
  endDate: Date;
  isPreset: boolean;
  description?: string;
  companyId?: any;
  createdBy?: any;
  updatedBy?: any;
  isDeleted?: boolean;
  isActive?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const festivalEventSchema = new Schema<IFestivalEvent>(
  {
    ...baseCommonFields,
    name: { type: String, required: true },
    tag: { type: String, required: true, uppercase: true, trim: true },
    year: { type: Number, required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isPreset: { type: Boolean, default: false },
    description: { type: String, default: "" },
    companyId: { type: Schema.Types.ObjectId, ref: "company", default: null },
  },
  baseSchemaOptions,
);

festivalEventSchema.index({ tag: 1, year: 1, companyId: 1 });

export const FestivalEventModel = mongoose.model<IFestivalEvent>("festival-event", festivalEventSchema);
