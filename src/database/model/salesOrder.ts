import mongoose, { Schema } from "mongoose";
import { ISalesOrder } from "../../types/sales";
import { baseSchemaFields, baseSchemaOptions, commonAdditionalChargeSchema, transactionSummarySchema, salesItemSchema, commonShippingSchema } from "./base";
import { INVOICE_PAYMENT_STATUS, PAYMENT_MODE, SALES_ORDER_STATUS, TAX_TYPE } from "../../common";

const salesOrderItemSchema = new Schema(
  {
    refId: { type: Schema.Types.ObjectId, ref: "estimate" },
    ...salesItemSchema.obj,
  }
);

const SalesOrderSchema = new Schema<ISalesOrder>(
  {
    ...baseSchemaFields,
    salesOrderNo: { type: String, index: true },
    date: { type: Date },
    dueDate: { type: Date },
    customerId: { type: Schema.Types.ObjectId, ref: "contact" },
    placeOfSupply: { type: String },
    billingAddress: { type: Schema.Types.ObjectId },
    shippingAddress: { type: Schema.Types.ObjectId },
    paymentTermsId: { type: mongoose.Schema.Types.ObjectId, ref: "paymentTerms" },
    taxType: { type: String, enum: Object.values(TAX_TYPE) },
    salesManId: { type: Schema.Types.ObjectId, ref: "user" },
    selectedEstimateId: { type: Schema.Types.ObjectId, ref: "estimate" },
    items: [salesOrderItemSchema],
    transactionSummary: { type: transactionSummarySchema },
    additionalCharges: { type: [commonAdditionalChargeSchema] },
    termsAndConditionIds: [{ type: Schema.Types.ObjectId, ref: "terms-condition" }],
    status: { type: String, enum: Object.values(SALES_ORDER_STATUS), default: SALES_ORDER_STATUS.PENDING },
    advanceAmount: { type: Number, default: 0 },
    paidAmount: { type: Number, default: 0 },
    balanceAmount: { type: Number, default: 0 },
    paymentStatus: { type: String, enum: Object.values(INVOICE_PAYMENT_STATUS), default: INVOICE_PAYMENT_STATUS.UNPAID },
    paymentMode: { type: String, enum: Object.values(PAYMENT_MODE), default: PAYMENT_MODE.CASH },
    bankId: { type: Schema.Types.ObjectId, ref: "bank" },
    shippingDetails: { type: commonShippingSchema },
    notes: { type: String },
    reverseCharge: { type: Boolean, default: false }
  },
  baseSchemaOptions,
);

export const SalesOrderModel = mongoose.model<ISalesOrder>("sales-order", SalesOrderSchema);
